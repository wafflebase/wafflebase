import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { RevisionSummary } from '@yorkie-js/sdk';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { AuthenticatedRequest } from '../../auth/auth.types';
import { DocumentService } from '../../document/document.service';
import { YorkieService } from '../../yorkie/yorkie.service';
import { yorkieDocKeyPrefix } from '../../yorkie/yorkie-doc-key';
import {
  RevisionKind,
  type RevisionVia,
  SAFETY_LABEL,
  readRevisionMeta,
  writeRevisionMeta,
} from '../../yorkie/revision-meta';
import { ApiV1CreateRevisionDto } from './revisions.dto';
import { actingClientOf } from '../../oauth/oauth-token.types';

/** The document types that are one Yorkie document with history. */
const CRDT_TYPES: ReadonlySet<string> = new Set([
  'sheet',
  'doc',
  'slides',
  'note',
  'board',
  'form',
]);

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const DEFAULT_LABEL = 'API snapshot';

/** What Yorkie's revision ids look like, loosely; anything else is unknown. */
const REVISION_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Connect codes Yorkie answers an unknown revision id with. */
const CONNECT_INVALID_ARGUMENT = 3;
const CONNECT_NOT_FOUND = 5;

export type ApiV1RevisionSummary = {
  id: string;
  label: string;
  /** The caller's note, or a description some other writer stored. */
  description?: string;
  /** `named` and `safety` are ours; `automatic` is one Yorkie took itself. */
  kind: RevisionKind;
  createdAt: string;
};

/**
 * Version history for the CRDT document types (docs/design/revision-history.md),
 * so an agent can snapshot a document before a risky edit and roll it back
 * after (docs/design/remote-mcp.md).
 *
 * These are the same Yorkie revisions the web Version history panel lists:
 * a snapshot taken here carries the panel's `{"v":1,"by","kind":"named"}`
 * description and so shows there as a named version, and a restore first
 * takes the panel's `Before restore` safety revision, so — as in the editor —
 * a restore is never destructive. The RPCs run on the backend's own
 * document-scoped Yorkie client (`withDocument`); membership in the route's
 * workspace is the gate, the same editor-or-member bar the auth webhook
 * applies to the revision RPCs, and `ApiKeyWriteScopeGuard` holds the two
 * POSTs to a key with `write`.
 *
 * Blob types (pdf, image, file) are a 400: their bytes never change, so
 * there is nothing to version.
 */
@Controller('api/v1/workspaces/:workspaceId/documents/:documentId/revisions')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
export class ApiV1RevisionsController {
  constructor(
    private readonly documentService: DocumentService,
    private readonly yorkieService: YorkieService,
  ) {}

  /** Newest first, `?limit=` (1–100, default 50) from `?offset=`. */
  @Get()
  async list(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Query('limit') limit?: unknown,
    @Query('offset') offset?: unknown,
  ): Promise<{ revisions: ApiV1RevisionSummary[] }> {
    const type = await this.assertCrdtDocument(workspaceId, documentId);
    const pageSize = parseInteger(limit, 'limit', 1, MAX_PAGE_SIZE);
    const from = parseInteger(offset, 'offset', 0, Number.MAX_SAFE_INTEGER);
    const revisions = await this.yorkieService.withDocument(
      documentId,
      (doc, client) =>
        client.listRevisions(doc, {
          pageSize: pageSize ?? DEFAULT_PAGE_SIZE,
          offset: from ?? 0,
          isForward: false,
        }),
      { docKeyPrefix: yorkieDocKeyPrefix(type), syncMode: 'readonly' },
    );
    return { revisions: revisions.map(toSummary) };
  }

  /** Snapshot the document as it stands on the server now. */
  @Post()
  async create(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: ApiV1CreateRevisionDto,
  ): Promise<ApiV1RevisionSummary> {
    const type = await this.assertCrdtDocument(workspaceId, documentId);
    const label = body?.label?.trim() || DEFAULT_LABEL;
    const note = body?.description?.trim() || undefined;
    const created = await this.yorkieService.withDocument(
      documentId,
      (doc, client) =>
        client.createRevision(
          doc,
          label,
          writeRevisionMeta('named', Number(req.user.id), note, viaOf(req)),
        ),
      // Server-side: nothing local to push.
      { docKeyPrefix: yorkieDocKeyPrefix(type), syncMode: 'readonly' },
    );
    return toSummary(created);
  }

  /**
   * Restore the document to a revision, after first snapshotting the current
   * state as `Before restore` so the restore itself can be undone.
   *
   * Runs as a write (not `readonly`) so the restore is noted in the webhook
   * loop guard against the calling key, like any other `/api/v1` content
   * write; the follow-up sync has no local change to push and only pulls the
   * restored root.
   */
  @Post(':revisionId/restore')
  async restore(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('revisionId') revisionId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ restored: string; safetyRevision: ApiV1RevisionSummary }> {
    const type = await this.assertCrdtDocument(workspaceId, documentId);
    if (!REVISION_ID.test(revisionId)) {
      throw new NotFoundException('Revision not found');
    }
    const safety = await this.yorkieService.withDocument(
      documentId,
      async (doc, client) => {
        const taken = await client.createRevision(
          doc,
          SAFETY_LABEL,
          writeRevisionMeta(
            'safety',
            Number(req.user.id),
            undefined,
            viaOf(req),
          ),
        );
        try {
          await client.restoreRevision(doc, revisionId);
        } catch (err) {
          if (isUnknownRevision(err)) {
            throw new NotFoundException('Revision not found');
          }
          throw err;
        }
        return taken;
      },
      { docKeyPrefix: yorkieDocKeyPrefix(type) },
    );
    return { restored: revisionId, safetyRevision: toSummary(safety) };
  }

  private async assertCrdtDocument(
    workspaceId: string,
    documentId: string,
  ): Promise<string> {
    const meta = await this.documentService.getDocumentOrThrow({
      id: documentId,
      workspaceId,
    });
    if (!CRDT_TYPES.has(meta.type)) {
      throw new BadRequestException(
        `Revisions are only available on sheet, doc, slides, note, board and form ` +
          `documents; "${documentId}" is a "${meta.type}" document.`,
      );
    }
    return meta.type;
  }
}

/** The OAuth app the caller came through, recorded next to `by`. */
function viaOf(req: AuthenticatedRequest): RevisionVia | undefined {
  const client = actingClientOf(req.user);
  return client
    ? { kind: 'oauth', clientId: client.id, clientName: client.name }
    : undefined;
}

function toSummary(revision: RevisionSummary): ApiV1RevisionSummary {
  const meta = readRevisionMeta(revision.description);
  return {
    id: revision.id,
    label: revision.label,
    ...(meta.note !== undefined && { description: meta.note }),
    kind: meta.kind,
    createdAt: new Date(revision.createdAt).toISOString(),
  };
}

function parseInteger(
  raw: unknown,
  name: string,
  min: number,
  max: number,
): number | undefined {
  if (raw === undefined || raw === '') return undefined;
  const n = typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new BadRequestException(
      `'${name}' must be an integer from ${min} to ${max}`,
    );
  }
  return n;
}

function isUnknownRevision(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === CONNECT_NOT_FOUND || code === CONNECT_INVALID_ARGUMENT;
}
