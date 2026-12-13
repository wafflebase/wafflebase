import { randomInt } from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { parseMarkdownToBlocks } from '@wafflebase/docs';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { DocumentService } from '../../document/document.service';
import { YorkieService } from '../../yorkie/yorkie.service';
import type { DocsYorkieRoot } from '../../yorkie/docs-tree';
import type { NoteYorkieRoot } from '../../yorkie/note-content';
import {
  DocsBlockNotFoundError,
  DocsLastBlockError,
  TooManyReplacementsError,
  deleteDocsBlock,
  insertDocsBlocks,
  listDocsBlocks,
  replaceDocsText,
  type DocsBlockSummary,
} from '../../yorkie/docs-tree-edit';
import { appendNoteText, replaceNoteText } from '../../yorkie/note-text-edit';
import { YORKIE_DOC_KEY_PREFIXES } from '../../yorkie/yorkie-doc-key';
import type { DocsBlock } from '../../yorkie/yorkie.types';
import {
  ApiV1AppendNoteDto,
  ApiV1InsertDocsBlocksDto,
  ApiV1ReplaceTextDto,
} from './docs-edit.dto';

const DOC_KEY_PREFIX = YORKIE_DOC_KEY_PREFIXES.doc;
const NOTE_KEY_PREFIX = YORKIE_DOC_KEY_PREFIXES.note;

/**
 * Most blocks — table cell paragraphs included — one insert may add. Every
 * block is several CRDT nodes, and Yorkie's document cap is on node count
 * (see `docs/design/remote-mcp.md`), so an agent cannot grow a shared
 * document by tens of thousands of nodes in one call.
 */
export const MAX_INSERT_BLOCKS = 500;
/** Most replacements one replace-text call may make. */
export const MAX_REPLACEMENTS = 1000;

type EditableType = 'doc' | 'note';

/**
 * Block ids for API inserts. Same `block-<ms>-<n>` shape as the editor's
 * `generateBlockId`, but with a random suffix instead of a per-process
 * counter: several backend replicas (and every open editor) mint ids for the
 * same document, and two counters started at 0 collide within a millisecond.
 */
function newBlockId(): string {
  return `block-${Date.now()}-${randomInt(0, 2 ** 31)}`;
}

function countBlocks(blocks: DocsBlock[]): number {
  let n = 0;
  for (const b of blocks) {
    n += 1;
    for (const row of b.tableData?.rows ?? []) {
      for (const cell of row.cells) n += countBlocks(cell.blocks);
    }
  }
  return n;
}

/**
 * Granular, non-destructive content edits for word-processor (`doc`) and
 * note (`note`) documents — the routes agents use instead of the
 * whole-content `PUT .../content` (docs/design/remote-mcp.md, "Granular edit
 * routes"). Each edit touches only the blocks or text ranges it names, so
 * collaborators' concurrent edits survive.
 *
 * Same guards, document lookup and Yorkie attach as
 * `ApiV1DocsContentController`; `YorkieService.withDocument` records the
 * API-key writer for the webhook loop guard.
 *
 * Docs documents have a single body today; `tabId` is accepted so callers
 * can pass one forward-compatibly, and any value is refused with 400 rather
 * than silently editing the wrong place.
 *
 * Responses:
 * - `GET  content/blocks` → `{ blocks: [{ id, type, text, headingLevel?,
 *   listKind?, listLevel? }] }` (top-level body blocks).
 * - `POST content/blocks` → 201 `{ blockIds }`.
 * - `DELETE content/blocks/:blockId` → 200 `{ id, deleted: true }`.
 * - `POST content/replace-text` → 200 `{ replacements }` (0 when nothing
 *   matched — not a 404).
 * - `POST content/append` → 200 `{ length }` (the note's new length).
 */
@Controller('api/v1/workspaces/:workspaceId/documents/:documentId/content')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
export class ApiV1DocsEditController {
  constructor(
    private readonly documentService: DocumentService,
    private readonly yorkieService: YorkieService,
  ) {}

  private async requireType<T extends EditableType>(
    workspaceId: string,
    documentId: string,
    allowed: readonly T[],
    route: string,
  ): Promise<T> {
    const meta = await this.documentService.getDocumentOrThrow({
      id: documentId,
      workspaceId,
    });
    if (!(allowed as readonly string[]).includes(meta.type)) {
      const names = allowed.map((t) => `'${t}'`).join(' and ');
      throw new BadRequestException(
        `${route} supports ${names} documents only; this document is '${meta.type}'`,
      );
    }
    return meta.type as T;
  }

  /**
   * Run one mutation in a single `doc.update` (one change, one undo unit for
   * collaborators) and translate the helpers' domain errors to HTTP errors.
   */
  private async edit<T, R extends Record<string, unknown>>(
    documentId: string,
    docKeyPrefix: string,
    mutate: (root: R) => T,
  ): Promise<T> {
    try {
      return await this.yorkieService.withDocument<T, R>(
        documentId,
        (doc) => {
          let result!: T;
          doc.update((root) => {
            result = mutate(root as unknown as R);
          });
          return result;
        },
        { docKeyPrefix },
      );
    } catch (e) {
      throw toHttpError(e);
    }
  }

  @Get('blocks')
  async listBlocks(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Query('tabId') tabId?: string,
  ): Promise<{ blocks: DocsBlockSummary[] }> {
    rejectTabId(tabId);
    await this.requireType(workspaceId, documentId, ['doc'], 'content/blocks');
    const blocks = await this.yorkieService.withDocument<
      DocsBlockSummary[],
      DocsYorkieRoot
    >(documentId, (doc) => listDocsBlocks(doc.getRoot()), {
      docKeyPrefix: DOC_KEY_PREFIX,
      syncMode: 'readonly',
    });
    return { blocks };
  }

  @Post('blocks')
  async insertBlocks(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body() body: ApiV1InsertDocsBlocksDto,
  ): Promise<{ blockIds: string[] }> {
    rejectTabId(body.tabId);
    if (body.afterBlockId !== undefined && body.position !== undefined) {
      throw new BadRequestException(
        "Pass either 'afterBlockId' or 'position', not both",
      );
    }
    const blocks = parseMarkdownToBlocks(body.markdown, {
      generateId: newBlockId,
    });
    if (blocks.length === 0) {
      throw new BadRequestException('markdown produced no blocks');
    }
    const count = countBlocks(blocks);
    if (count > MAX_INSERT_BLOCKS) {
      throw new BadRequestException(
        `markdown produced ${count} blocks; at most ${MAX_INSERT_BLOCKS} ` +
          'may be inserted per request',
      );
    }
    await this.requireType(workspaceId, documentId, ['doc'], 'content/blocks');
    const where =
      body.afterBlockId !== undefined
        ? { afterBlockId: body.afterBlockId }
        : { position: body.position ?? ('end' as const) };
    const blockIds = await this.edit<string[], DocsYorkieRoot>(
      documentId,
      DOC_KEY_PREFIX,
      (root) => insertDocsBlocks(root, blocks, where),
    );
    return { blockIds };
  }

  @Delete('blocks/:blockId')
  async deleteBlock(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('blockId') blockId: string,
    @Query('tabId') tabId?: string,
  ): Promise<{ id: string; deleted: true }> {
    rejectTabId(tabId);
    await this.requireType(workspaceId, documentId, ['doc'], 'content/blocks');
    await this.edit<void, DocsYorkieRoot>(documentId, DOC_KEY_PREFIX, (root) =>
      deleteDocsBlock(root, blockId),
    );
    return { id: blockId, deleted: true };
  }

  @Post('replace-text')
  @HttpCode(200)
  async replaceText(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body() body: ApiV1ReplaceTextDto,
  ): Promise<{ replacements: number }> {
    rejectTabId(body.tabId);
    const type = await this.requireType(
      workspaceId,
      documentId,
      ['doc', 'note'] as const,
      'content/replace-text',
    );
    const opts = { all: body.all === true, maxReplacements: MAX_REPLACEMENTS };
    const replacements =
      type === 'doc'
        ? await this.edit<number, DocsYorkieRoot>(
            documentId,
            DOC_KEY_PREFIX,
            (root) => replaceDocsText(root, body.find, body.replace, opts),
          )
        : await this.edit<number, NoteYorkieRoot>(
            documentId,
            NOTE_KEY_PREFIX,
            (root) => replaceNoteText(root, body.find, body.replace, opts),
          );
    return { replacements };
  }

  @Post('append')
  @HttpCode(200)
  async append(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body() body: ApiV1AppendNoteDto,
  ): Promise<{ length: number }> {
    await this.requireType(workspaceId, documentId, ['note'], 'content/append');
    const length = await this.edit<number, NoteYorkieRoot>(
      documentId,
      NOTE_KEY_PREFIX,
      (root) => appendNoteText(root, body.markdown),
    );
    return { length };
  }
}

function rejectTabId(tabId: string | undefined): void {
  if (tabId !== undefined && tabId !== '') {
    throw new BadRequestException(
      'This document has a single body and no tabs; omit tabId',
    );
  }
}

/** The edit helpers' domain errors as HTTP errors; anything else as is. */
function toHttpError(e: unknown): unknown {
  if (e instanceof DocsBlockNotFoundError)
    return new NotFoundException(e.message);
  if (e instanceof DocsLastBlockError) return new ConflictException(e.message);
  if (e instanceof TooManyReplacementsError) {
    return new BadRequestException(e.message);
  }
  return e;
}
