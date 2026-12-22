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
import {
  collectMarkdownImageSources,
  parseMarkdownToBlocks,
  type MarkdownImageOptions,
} from '@wafflebase/docs';
import { imageNaturalSize } from '@wafflebase/core/image-size';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { DocumentService } from '../../document/document.service';
import { ImageService } from '../../image/image.service';
import { VALID_IMAGE_ID_PATTERN } from '../../image/image.constants';
import { configuredPublicApiUrl } from '../../oauth/oauth-config';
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
/**
 * Most stored images one insert reads to learn their natural size. Each read
 * fetches the whole object (up to the 10 MB upload cap), one at a time, so
 * this bounds both latency and memory; images past it get the importer's
 * default size and a warning.
 */
export const MAX_IMAGE_SIZE_READS = 10;
/** Longest image URL accepted in inserted Markdown. */
const MAX_IMAGE_SRC_LENGTH = 2048;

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
 * - `POST content/blocks` → 201 `{ blockIds, warnings? }` — `warnings` lists
 *   content kept in a degraded form (an image that could not be embedded or
 *   whose size had to be guessed); absent when there is none.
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
    private readonly imageService: ImageService,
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
  ): Promise<{ blockIds: string[]; warnings?: string[] }> {
    rejectTabId(body.tabId);
    if (body.afterBlockId !== undefined && body.position !== undefined) {
      throw new BadRequestException(
        "Pass either 'afterBlockId' or 'position', not both",
      );
    }
    const warnings: string[] = [];
    const images = await this.markdownImages(workspaceId, body.markdown);
    const blocks = parseMarkdownToBlocks(body.markdown, {
      generateId: newBlockId,
      images,
      onWarning: (w) => warnings.push(w),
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
    return warnings.length > 0 ? { blockIds, warnings } : { blockIds };
  }

  /**
   * How the Markdown's images are embedded (see `classifyImageSrc`). Stored
   * images are read for their natural size, so they keep their aspect ratio;
   * external https images are hotlinked as the editor's "insert image by URL"
   * does and never fetched here (no server-side request to a caller-chosen
   * URL), so they take the author's `"WxH"` or the importer's default size.
   */
  private async markdownImages(
    workspaceId: string,
    markdown: string,
  ): Promise<MarkdownImageOptions> {
    const publicApi = configuredPublicApiUrl();
    const refs = new Map<string, ImageRef>();
    const sizes = new Map<string, { width: number; height: number }>();
    let reads = 0;
    for (const src of collectMarkdownImageSources(markdown)) {
      const ref = classifyImageSrc(src, workspaceId, publicApi);
      refs.set(src, ref);
      if (!ref || ref.key === undefined || reads >= MAX_IMAGE_SIZE_READS) {
        continue;
      }
      reads++;
      try {
        const { body } = await this.imageService.getObject(ref.key);
        const size = imageNaturalSize(body);
        if (size) sizes.set(src, { width: size.w, height: size.h });
      } catch (e) {
        // A missing image would embed as a broken picture: refuse it so it
        // degrades to a link with a warning. Any other storage error only
        // costs the size.
        if (isMissingObject(e)) refs.set(src, null);
      }
    }
    return {
      resolveSrc: (src) => refs.get(src)?.stored ?? null,
      naturalSize: (src) => sizes.get(src),
    };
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

/**
 * An image source the insert can embed: the `src` to store and, for an image
 * held in our storage, the object key to read its size from. `null` refuses.
 */
type ImageRef = { stored: string; key?: string } | null;

/**
 * Which Markdown image sources may become inline images.
 *
 * - This workspace's images, `/api/v1/workspaces/:ws/images/:id` (what
 *   `upload_image` returns), relative or on the API's public URL, are stored
 *   as the editor stores them (`resolveImageUrl`): on the public API URL when
 *   one is configured, because the frontend is another origin in production;
 *   relative on a same-origin install. Another workspace's image is refused —
 *   this document's readers may not be able to load it.
 * - The public image route `/images/:id` (the editor's own uploads), alike.
 * - Any other `https:` URL is hotlinked as is, like the editor's "insert image
 *   by URL". `http:` (mixed content), `data:` and other schemes are refused.
 */
export function classifyImageSrc(
  src: string,
  workspaceId: string,
  publicApi: string | null,
): ImageRef {
  if (src.length > MAX_IMAGE_SRC_LENGTH) return null;
  let path: string | undefined;
  if (/^\/(?![/\\])/.test(src) && !src.includes('\\')) {
    path = src;
  } else if (publicApi && src.startsWith(`${publicApi}/`)) {
    path = src.slice(publicApi.length);
  }
  if (path !== undefined) {
    path = path.split(/[?#]/)[0];
    const base = publicApi ?? '';
    const ws = /^\/api\/v1\/workspaces\/([^/]+)\/images\/([^/]+)$/.exec(path);
    if (ws) {
      if (safeDecode(ws[1]) !== workspaceId) return null;
      if (!VALID_IMAGE_ID_PATTERN.test(ws[2])) return null;
      return {
        stored: `${base}/api/v1/workspaces/${encodeURIComponent(workspaceId)}/images/${ws[2]}`,
        key: `${workspaceId}/${ws[2]}`,
      };
    }
    const pub = /^\/images\/([^/]+)$/.exec(path);
    if (pub && VALID_IMAGE_ID_PATTERN.test(pub[1])) {
      return { stored: `${base}/images/${pub[1]}`, key: pub[1] };
    }
    // Any other path on our own API is not an image we can vouch for (and
    // the editor loads API-origin images with credentials); a relative one
    // would resolve against the frontend.
    return null;
  }
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return null;
  }
  return url.protocol === 'https:' ? { stored: url.toString() } : null;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** S3 saying the key does not exist (both spellings the SDK uses). */
function isMissingObject(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404;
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
