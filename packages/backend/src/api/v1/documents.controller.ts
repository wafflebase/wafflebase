import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Document, Prisma } from '@prisma/client';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { DocumentService } from '../../document/document.service';
import { DocumentCopyService } from '../../document/document-copy.service';
import { FolderService } from '../../folder/folder.service';
import { isDocumentManager } from '../../document/document-access';
import { WorkspaceService } from '../../workspace/workspace.service';
import { AuthenticatedRequest } from '../../auth/auth.types';
import { YorkieAdminService } from '../../yorkie/yorkie-admin.service';
import { yorkieDocKey } from '../../yorkie/yorkie-doc-key';
import { FileService } from '../../file/file.service';
import { documentBlobIds } from '../../file/document-blobs';
import { withThumbnail } from '../../document/document-thumbnail';
import {
  DocumentSearchService,
  parseTypes,
} from '../../document/document-search';
import {
  ApiV1CreateDocumentDto,
  ApiV1UpdateDocumentDto,
} from './documents.dto';

@Controller('api/v1/workspaces/:workspaceId/documents')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
export class ApiV1DocumentsController {
  constructor(
    private readonly documentService: DocumentService,
    private readonly yorkieAdminService: YorkieAdminService,
    private readonly workspaceService: WorkspaceService,
    private readonly fileService: FileService,
    private readonly documentCopyService: DocumentCopyService,
    private readonly folderService: FolderService,
    private readonly documentSearchService: DocumentSearchService,
  ) {}

  /**
   * List the workspace's live documents. Who is editing each one is opt-in
   * (`?include=editors`): resolving it asks Yorkie about every document, which
   * fans out a cluster RPC and a document rebuild per key. On a large
   * workspace a single poll from a script cost hundreds of those and still
   * blew the presence timeout, and API/CLI callers never render the avatars
   * the field exists for. `include` is a comma-separated list so later
   * expansions can share it; unknown values are ignored.
   *
   * `?q=` turns the list into the web's title search (the same
   * `DocumentSearchService`, docs/design/document-search.md): ranked exact,
   * prefix, then substring, capped at `?limit=` (default 50, max 100). Any
   * member may see every live document of the workspace, so — as for the
   * JWT search — `WorkspaceScopeGuard`'s membership check is the whole
   * visibility filter. `?type=` narrows either form to a comma list of
   * document types; an unknown type is a 400 rather than an empty list. The
   * row shape is the same with or without them.
   */
  @Get()
  async list(
    @Param('workspaceId') workspaceId: string,
    @Query('include') include?: unknown,
    @Query('q') q?: unknown,
    @Query('type') type?: unknown,
    @Query('limit') limit?: unknown,
  ) {
    const query = typeof q === 'string' ? q.trim() : '';
    if (query.length > MAX_QUERY_LENGTH) {
      throw new BadRequestException(
        `'q' must be at most ${MAX_QUERY_LENGTH} characters`,
      );
    }
    const typeList = typeof type === 'string' && type !== '' ? type : undefined;
    const types = parseTypes(typeList);
    const docs: Document[] = query
      ? (
          await this.documentSearchService.search(workspaceId, {
            q: query,
            types: typeList,
            limit: parseLimit(limit),
          })
        ).documents.map(withoutAuthor)
      : // Recency first, like the web list: the editors lookup only covers
        // the first MAX_SUMMARY_KEYS documents, so the likeliest-edited must
        // lead.
        await this.documentService.documents({
          where: {
            workspaceId,
            ...(types.length > 0 && { type: { in: types } }),
          },
          orderBy: [
            { updatedAt: 'desc' },
            { createdAt: 'desc' },
            { id: 'asc' },
          ],
        });
    // Express's extended query parser can hand over an object or nested
    // array (`?include[x]=y`); anything that is not a string is ignored.
    const wantsEditors = [include ?? []]
      .flat()
      .filter((value): value is string => typeof value === 'string')
      .flatMap((value) => value.split(','))
      .some((part) => part.trim() === 'editors');
    // Every response carries the public preview fields, never the internal
    // blob ids behind them (`withThumbnail`).
    const items = docs.map(withThumbnail);
    if (!wantsEditors || docs.length === 0) return items;
    const keys = docs.map((d) => yorkieDocKey(d.type, d.id));
    const editorsByKey = await this.yorkieAdminService.getEditors(keys);
    return items.map((d, i) => {
      const editors = editorsByKey.get(keys[i]);
      return editors ? { ...d, editors } : d;
    });
  }

  @Post()
  async create(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: ApiV1CreateDocumentDto,
  ) {
    if (body.folderId) {
      await this.folderService.assertSameWorkspace(body.folderId, workspaceId);
    }
    const created = await this.documentService.createDocument(
      {
        title: body.title,
        type:
          body.type === 'doc' ||
          body.type === 'slides' ||
          body.type === 'note' ||
          body.type === 'board' ||
          body.type === 'form'
            ? body.type
            : 'sheet',
        workspace: { connect: { id: workspaceId } },
        author: { connect: { id: Number(req.user.id) } },
        ...(body.folderId
          ? { folder: { connect: { id: body.folderId } } }
          : {}),
      },
      { actorId: Number(req.user.id), source: { kind: 'blank' } },
    );
    return withThumbnail(created);
  }

  @Get(':documentId')
  async get(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
  ) {
    return withThumbnail(
      await this.documentService.getDocumentOrThrow({
        id: documentId,
        workspaceId,
      }),
    );
  }

  /**
   * Duplicate a document into the same workspace and folder as
   * `<title> (copy)` — the same engine the web "Make a copy" runs
   * (docs/design/document-copy.md).
   *
   * Declared before `:documentId` routes that could swallow it is not a
   * concern here (`copy` is a second segment, not an id), but the gate is:
   * membership only, deliberately **not** the manager check `remove` applies.
   * A copy neither modifies, moves, nor destroys the source, so anyone who can
   * read the document can duplicate it — and `WorkspaceScopeGuard` has already
   * established the caller belongs to the workspace it lives in.
   */
  @Post(':documentId/copy')
  async copy(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const doc = await this.documentService.getDocumentOrThrow({
      id: documentId,
      workspaceId,
    });
    return withThumbnail(
      await this.documentCopyService.copy(doc, Number(req.user.id)),
    );
  }

  @Patch(':documentId')
  async update(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: ApiV1UpdateDocumentDto,
  ) {
    const doc = await this.documentService.getDocumentOrThrow({
      id: documentId,
      workspaceId,
    });

    // Build the update explicitly rather than spreading `body`. The DTO on the
    // parameter above is what makes the global pipe strip a hostile key, but
    // this surface writes straight into `prisma.document.update`, so the
    // handler names the columns it is allowed to touch too. Assigned
    // conditionally, never as `{ title: undefined }` — `updateDocument` counts
    // the keys to decide whether to bump `updatedAt`, and a no-op PATCH must
    // not re-sort the document to the top of the list.
    const data: Prisma.DocumentUpdateInput = {};
    if (body.title !== undefined) data.title = body.title;
    if (body.folderId !== undefined) {
      // Renaming is an edit any member may do; filing the document somewhere
      // else is manager-only, the same split the web surface draws. An API key
      // is held to the same bar as its minter (see `remove` below).
      const userId = Number(req.user.id);
      const member = await this.workspaceService.assertMember(
        workspaceId,
        userId,
      );
      if (!isDocumentManager(member.role, doc.authorID, userId)) {
        throw new ForbiddenException(
          'Only the workspace owner or document owner can move this document',
        );
      }
      if (body.folderId === null) {
        data.folder = { disconnect: true };
      } else {
        // There is no cross-workspace move on this surface — an API key is
        // bound to one workspace — so the target folder is checked against the
        // document's own workspace.
        await this.folderService.assertSameWorkspace(
          body.folderId,
          workspaceId,
        );
        data.folder = { connect: { id: body.folderId } };
      }
    }

    return withThumbnail(
      await this.documentService.updateDocument(
        { where: { id: documentId }, data },
        Number(req.user.id),
      ),
    );
  }

  /**
   * Move a document to the trash — or, with `?permanent=true`, delete it for
   * good together with its blob. The same contract as the web
   * `DELETE /documents/:id` (docs/design/document-trash.md): a permanent
   * delete reaches only a document already in the trash, and re-checks that
   * in the delete itself, so a live (or just-restored) document is a 404
   * rather than destroyed.
   */
  @Delete(':documentId')
  async remove(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
    @Query('permanent') permanent?: string,
  ) {
    // Only the literal `true` destroys; anything else lands in the trash.
    const hard = permanent === 'true';
    const doc = hard
      ? await this.documentService.trashedDocument({
          id: documentId,
          workspaceId,
        })
      : await this.documentService.document({ id: documentId, workspaceId });
    if (!doc) throw new NotFoundException('Document not found');
    await this.assertManager(workspaceId, doc, req, 'delete');
    if (!hard) {
      await this.documentService.trashDocuments(
        [documentId],
        Number(req.user.id),
      );
      const trashed = await this.documentService.documentIncludingTrashed({
        id: documentId,
      });
      if (!trashed) throw new NotFoundException('Document not found');
      return withThumbnail(trashed);
    }
    if (
      !(await this.documentService.purgeTrashedDocument(
        documentId,
        Number(req.user.id),
      ))
    ) {
      // Restored or purged by somebody else between the read and the write.
      throw new NotFoundException('Document not found in trash');
    }
    // Same cleanup the JWT delete does — the file and any preview
    // renditions. It became routine here once `POST /files` let this surface
    // create blob documents in the first place; without it every CLI delete
    // leaks its bytes. Best-effort — a failed cleanup must not fail the
    // delete, but log it so an orphaned object has operational visibility.
    // Only on a permanent delete: a trashed document can be restored, so its
    // bytes must survive.
    for (const blobId of documentBlobIds(doc)) {
      await this.fileService.delete(blobId).catch((err) => {
        console.warn(
          `[ApiV1DocumentsController] Failed to delete blob ${blobId}:`,
          err instanceof Error ? err.message : err,
        );
      });
    }
    return withThumbnail(doc);
  }

  /** Restore a trashed document. 404 when it is missing or not trashed. */
  @Post(':documentId/restore')
  async restore(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const doc = await this.documentService.documentIncludingTrashed({
      id: documentId,
      workspaceId,
    });
    if (!doc || doc.deletedAt === null) {
      throw new NotFoundException('Document not found in trash');
    }
    await this.assertManager(workspaceId, doc, req, 'restore');
    const restored = await this.documentService.restoreDocument(
      documentId,
      Number(req.user.id),
    );
    if (!restored) throw new NotFoundException('Document not found in trash');
    return withThumbnail(restored);
  }

  /**
   * Only a manager — the workspace owner or the document's author — may
   * trash, restore or delete. An API key carries the authority of the user
   * who minted it, resolved against their membership *now* rather than at
   * mint time. Any member may mint one, so the role is read here and not
   * assumed: a live owner's key deletes as before, a plain member's key
   * deletes only their own documents, and a key whose minter was removed
   * deletes nothing. `ApiKeyWriteScopeGuard` has already rejected a key
   * without the `write` scope before this handler runs; that is a separate
   * gate.
   */
  private async assertManager(
    workspaceId: string,
    doc: { authorID: number | null },
    req: AuthenticatedRequest,
    verb: 'delete' | 'restore',
  ): Promise<void> {
    const userId = Number(req.user.id);
    const member = await this.workspaceService.assertMember(
      workspaceId,
      userId,
    );
    if (!isDocumentManager(member.role, doc.authorID, userId)) {
      throw new ForbiddenException(
        `Only the workspace owner or document owner can ${verb} this document`,
      );
    }
  }
}

/** The JWT search DTO's bound on `q` (`document-search.dto.ts`). */
const MAX_QUERY_LENGTH = 200;

/** `?limit=` for a search: a whole number from 1 to 100, else a 400. */
function parseLimit(raw: unknown): number | undefined {
  if (raw === undefined || raw === '') return undefined;
  const n = typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 100) {
    throw new BadRequestException("'limit' must be an integer from 1 to 100");
  }
  return n;
}

/**
 * A search row in the list's shape: the search loads each document with its
 * author for the web list, which this surface has never returned.
 */
function withoutAuthor<T extends { author?: unknown }>(
  doc: T,
): Omit<T, 'author'> {
  const row = { ...doc };
  Reflect.deleteProperty(row, 'author');
  return row;
}
