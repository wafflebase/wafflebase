import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { DocumentService } from '../../document/document.service';
import { YorkieService } from '../../yorkie/yorkie.service';
import {
  DocsYorkieRoot,
  readDocsRoot,
  writeDocsRoot,
} from '../../yorkie/docs-tree';
import {
  SlidesYorkieRoot,
  readSlidesRoot,
  writeSlidesRoot,
} from '../../yorkie/slides-tree';
import {
  NoteDocument,
  NoteYorkieRoot,
  readNoteRoot,
  writeNoteRoot,
} from '../../yorkie/note-content';
import {
  BoardDocument,
  BoardYorkieRoot,
  initialBoardRoot,
  readBoardRoot,
  writeBoardRoot,
} from '../../yorkie/board-tree';
import type {
  DocsDocument,
  SlidesDocument,
} from '../../yorkie/yorkie.types';

import {
  AUTHORED_SPACING_FIELDS,
  BLOCK_ALIGNMENTS,
  BLOCK_STYLE_NUMERIC_FIELDS,
  BLOCK_STYLE_FLAGS,
  isPageOrientation,
  MAX_TAB_STOPS,
  isTabStops,
  TABLE_ROW_FLAGS,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_NESTING_DEPTH,
  isBlockAlignment,
  isListNumbering,
  normalizeListStart,
  readDefaultTab,
  readTabStops,
  isPaintableImageSize,
  normalizeFloat,
  normalizeCellPadding,
  normalizeColumnRatio,
  bandRunExtras,
  normalizeCaps,
  normalizeHangulFaces,
  normalizeCharScale,
  normalizeFontSize,
  normalizeLineHeight,
  normalizeLineHeightPt,
  normalizeListLevel,
  normalizeRowHeight,
  normalizeTableSpan,
  REGION_KEYS,
} from '@wafflebase/docs';
import {
  readImportedComments,
  readMedia,
  readTextColumns,
} from '@wafflebase/slides';
import { applyImportedThreads, type ThreadMap } from '../../yorkie/comment-ops';

import { YORKIE_DOC_KEY_PREFIXES } from '../../yorkie/yorkie-doc-key';

const DOC_KEY_PREFIX = YORKIE_DOC_KEY_PREFIXES.doc;
const SLIDES_KEY_PREFIX = YORKIE_DOC_KEY_PREFIXES.slides;
const NOTE_KEY_PREFIX = YORKIE_DOC_KEY_PREFIXES.note;
const BOARD_KEY_PREFIX = YORKIE_DOC_KEY_PREFIXES.board;

const TYPE_MISMATCH_BODY = {
  error: {
    code: 'TYPE_MISMATCH',
    message: "Use 'sheets cells get' for spreadsheet documents",
  },
};

type ContentDocument =
  | DocsDocument
  | SlidesDocument
  | NoteDocument
  | BoardDocument;

type ContentType = 'doc' | 'slides' | 'note' | 'board';

/**
 * Read/write the canonical content JSON for word-processor (`doc`), slides
 * (`slides`), and note (`note`) documents.
 *
 * The PUT body shape is determined by the persisted document type — the
 * controller loads the document's `type` from Postgres and dispatches to
 * the matching writer. Sheets are rejected with `TYPE_MISMATCH` because
 * they expose the `cells` endpoints instead.
 *
 * All flows attach to the same Yorkie document the editor uses (key
 * `doc-<id>` for word-processor docs, `slides-<id>` for decks, `note-<id>`
 * for notes — see `packages/frontend/src/app/docs/docs-detail.tsx`,
 * `packages/frontend/src/app/slides/slides-detail.tsx`, and
 * `packages/frontend/src/app/notes/notes-detail.tsx`). The CLI consumes
 * these endpoints so it never needs to ship a Yorkie SDK dependency.
 */
@Controller('api/v1/workspaces/:workspaceId/documents/:documentId/content')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
export class ApiV1DocsContentController {
  constructor(
    private readonly documentService: DocumentService,
    private readonly yorkieService: YorkieService,
  ) {}

  // TODO(perf): each request makes two round-trips (Postgres metadata
  // lookup + Yorkie attach). If this endpoint becomes hot we can cache the
  // document type by id or short-circuit the type check when the caller is
  // already known to be a content-shaped client.
  private async loadContentType(
    workspaceId: string,
    documentId: string,
  ): Promise<ContentType> {
    const meta = await this.documentService.getDocumentOrThrow({
      id: documentId,
      workspaceId,
    });
    if (
      meta.type !== 'doc' &&
      meta.type !== 'slides' &&
      meta.type !== 'note' &&
      meta.type !== 'board'
    ) {
      throw new ConflictException(TYPE_MISMATCH_BODY);
    }
    return meta.type;
  }

  @Get()
  async getContent(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
  ): Promise<ContentDocument> {
    const type = await this.loadContentType(workspaceId, documentId);
    if (type === 'doc') {
      return this.yorkieService.withDocument<DocsDocument, DocsYorkieRoot>(
        documentId,
        (doc) => readDocsRoot(doc.getRoot()),
        { docKeyPrefix: DOC_KEY_PREFIX, syncMode: 'readonly' },
      );
    }
    if (type === 'note') {
      return this.yorkieService.withDocument<NoteDocument, NoteYorkieRoot>(
        documentId,
        (doc) => readNoteRoot(doc.getRoot()),
        { docKeyPrefix: NOTE_KEY_PREFIX, syncMode: 'readonly' },
      );
    }
    if (type === 'board') {
      return this.yorkieService.withDocument<BoardDocument, BoardYorkieRoot>(
        documentId,
        (doc) => readBoardRoot(doc.getRoot()),
        { docKeyPrefix: BOARD_KEY_PREFIX, syncMode: 'readonly' },
      );
    }
    return this.yorkieService.withDocument<SlidesDocument, SlidesYorkieRoot>(
      documentId,
      (doc) => readSlidesRoot(doc.getRoot()),
      { docKeyPrefix: SLIDES_KEY_PREFIX, syncMode: 'readonly' },
    );
  }

  @Put()
  async putContent(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ): Promise<ContentDocument> {
    // This route is a *destructive replace* of a document's whole content.
    // `ApiKeyWriteScopeGuard` on the controller has already refused a
    // read-scoped API key before this handler runs.
    //
    // Hand-rolled shape guard. `@Body()` is compile-time typed only, so a
    // malformed payload would otherwise reach the writer and surface as
    // HTTP 500 deep inside Yorkie. We validate just the fields the writer
    // unconditionally dereferences. Validation runs *before* the document
    // type lookup so a totally bogus payload (e.g. `{}`) gets a 400 with a
    // useful message regardless of the target document's type — but we
    // can't pick the right validator until we know the type, so we peek
    // at the body's shape: a `blocks` array means docs, a `slides` array
    // means slides. If neither is present, we surface a single error
    // mentioning both — the caller is sending an unrecognised payload.
    const shape = sniffBodyShape(body);
    if (shape === null) {
      throw new BadRequestException(
        "Invalid content payload: must contain 'blocks' (docs), 'slides' (slides), 'elements' (board), or 'content' (note)",
      );
    }
    if (shape === 'doc') {
      assertValidDocsBody(body);
    } else if (shape === 'note') {
      assertValidNoteBody(body);
    } else if (shape === 'board') {
      assertValidBoardBody(body);
    } else {
      assertValidSlidesBody(body);
    }
    const type = await this.loadContentType(workspaceId, documentId);
    if (type !== shape) {
      throw new BadRequestException(
        `Body shape '${shape}' does not match document type '${type}'`,
      );
    }
    // Echo the request body back so the CLI sees "what they sent" rather
    // than a re-read of stored state. The docs, note and board writers are
    // identity on the JSON shape for valid input, so this is equivalent to a
    // re-read for well-formed payloads — and avoids a second Yorkie attach.
    // The slides writer is not: it validates and clamps the optional `meta`
    // fields, so that arm re-reads inside the same attach instead.
    if (type === 'doc') {
      await this.yorkieService.withDocument<void, DocsYorkieRoot>(
        documentId,
        (doc) => {
          doc.update((root) => {
            writeDocsRoot(root as DocsYorkieRoot, body as DocsDocument);
          });
        },
        { docKeyPrefix: DOC_KEY_PREFIX },
      );
      return body as DocsDocument;
    }
    if (type === 'note') {
      await this.yorkieService.withDocument<void, NoteYorkieRoot>(
        documentId,
        (doc) => {
          doc.update((root) => {
            writeNoteRoot(root as NoteYorkieRoot, body as NoteDocument);
          });
        },
        { docKeyPrefix: NOTE_KEY_PREFIX },
      );
      return body as NoteDocument;
    }
    if (type === 'board') {
      await this.yorkieService.withDocument<void, BoardYorkieRoot>(
        documentId,
        (doc) => {
          doc.update((root) => {
            writeBoardRoot(root as BoardYorkieRoot, body as BoardDocument);
          });
        },
        { docKeyPrefix: BOARD_KEY_PREFIX, initialRoot: initialBoardRoot() },
      );
      return body as BoardDocument;
    }
    // An importer sends the review comments of the file along. The document
    // keeps them beside the deck; whoever the body names, they become plain
    // names, so nobody can write a comment as somebody else this way.
    const threads = readImportedComments(
      (body as { comments?: unknown }).comments,
    );
    return this.yorkieService.withDocument<SlidesDocument, SlidesYorkieRoot>(
      documentId,
      (doc) => {
        doc.update((root) => {
          writeSlidesRoot(root as SlidesYorkieRoot, body as SlidesDocument);
          if (threads.length === 0) return;
          const commented = root as { comments?: ThreadMap };
          if (!commented.comments) commented.comments = {};
          applyImportedThreads(commented.comments, threads);
        });
        return readSlidesRoot(doc.getRoot());
      },
      { docKeyPrefix: SLIDES_KEY_PREFIX },
    );
  }
}

/**
 * Pick the validator + writer arm based on the *body's* shape rather
 * than the document's persisted type. Returns `null` if neither anchor
 * field is recognisable; the caller surfaces this as a 400.
 */
function sniffBodyShape(body: unknown): ContentType | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  // `slides` is the unambiguous anchor for slides decks — docs bodies
  // never carry a `slides` array. Once we've routed to the slides arm,
  // `assertValidSlidesBody` validates the rest of the payload (including
  // `meta` and the other required arrays).
  if (Array.isArray(b.slides)) return 'slides';
  if (Array.isArray(b.blocks)) return 'doc';
  // A board is one flat `elements` array and no slides — checked after the
  // `slides` anchor so a deck (whose slides each hold their own `elements`,
  // never a top-level one) cannot be mistaken for a board.
  if (Array.isArray(b.elements)) return 'board';
  // A note body is just `{ content: <markdown string> }`. Checked last so
  // the array anchors above win; docs/slides bodies never carry a
  // top-level string `content` field.
  if (typeof b.content === 'string') return 'note';
  return null;
}

/**
 * Throw a 400 with the offending block path on the first shape problem
 * we find. Stops at the first failure to keep the response small —
 * fix-and-retry workflows don't gain much from a list of every error.
 */
/**
 * A note payload is minimal: `{ content: string }`. The whole markdown doc
 * lives in one string, so there is nothing else to validate.
 */
export function assertValidNoteBody(body: unknown): asserts body is NoteDocument {
  if (!body || typeof body !== 'object') {
    throw new BadRequestException(
      'Invalid note content payload: not an object',
    );
  }
  if (typeof (body as { content?: unknown }).content !== 'string') {
    throw new BadRequestException(
      "Invalid note content payload: 'content' must be a string",
    );
  }
}

export function assertValidDocsBody(body: unknown): asserts body is DocsDocument {
  if (!body || typeof body !== 'object') {
    throw new BadRequestException('Invalid docs content payload: not an object');
  }
  const blocks = (body as { blocks?: unknown }).blocks;
  if (!Array.isArray(blocks)) {
    throw new BadRequestException(
      "Invalid docs content payload: 'blocks' must be an array",
    );
  }
  for (let i = 0; i < blocks.length; i++) {
    assertValidBlock(blocks[i], `blocks[${i}]`);
  }
  // `writeDocsRoot` persists the blocks of every header and footer through the
  // very same `buildBlockNode`, so a payload that smuggles a malformed block
  // (or an out-of-range alignment) into a header would otherwise bypass every
  // check above and surface as a 500 from inside Yorkie. Validate all
  // regions with the same walker, and their `marginFromEdge` too — the writer
  // reads it verbatim.
  for (const key of REGION_KEYS) {
    assertValidHeaderFooter((body as Record<string, unknown>)[key], key);
  }
  assertValidFootnotes((body as Record<string, unknown>).footnotes);
}

/** The writer keeps what it knows of the rest: the spacing, and what follows a number. */
function assertValidFootnotes(footnotes: unknown): void {
  if (footnotes === undefined || footnotes === null) return;
  const notes = (footnotes as { notes?: unknown }).notes;
  if (typeof footnotes !== 'object' || !Array.isArray(notes)) {
    throw new BadRequestException(
      "Invalid docs content payload: 'footnotes.notes' must be an array",
    );
  }
  notes.forEach((note: { id?: unknown; blocks?: unknown } | null, i) => {
    const path = `footnotes.notes[${i}]`;
    if (!note || typeof note.id !== 'string' || note.id.length === 0) {
      throw new BadRequestException(
        `Invalid docs content payload: '${path}.id' must be a non-empty string`,
      );
    }
    if (!Array.isArray(note.blocks)) {
      throw new BadRequestException(
        `Invalid docs content payload: '${path}.blocks' must be an array`,
      );
    }
    note.blocks.forEach((block, b) =>
      assertValidBlock(block, `${path}.blocks[${b}]`),
    );
  });
}

function assertValidHeaderFooter(region: unknown, path: string): void {
  if (region === undefined || region === null) return;
  if (typeof region !== 'object') {
    throw new BadRequestException(
      `Invalid docs content payload: '${path}' must be an object`,
    );
  }
  const r = region as Record<string, unknown>;
  if (!Array.isArray(r.blocks)) {
    throw new BadRequestException(
      `Invalid docs content payload: '${path}.blocks' must be an array`,
    );
  }
  if (
    r.marginFromEdge !== undefined &&
    (typeof r.marginFromEdge !== 'number' ||
      !Number.isFinite(r.marginFromEdge))
  ) {
    throw new BadRequestException(
      `Invalid docs content payload: '${path}.marginFromEdge' must be a finite number`,
    );
  }
  for (let i = 0; i < r.blocks.length; i++) {
    assertValidBlock(r.blocks[i], `${path}.blocks[${i}]`);
  }
}

/**
 * Validate the *values* a block style carries, not just its shape. Every
 * field is optional (`style: {}` is a valid partial the reader fills from
 * `DEFAULT_BLOCK_STYLE`), but a present field has to be something the writer
 * can express: `alignment` reaches an OOXML attribute via the DOCX exporter,
 * and the geometry fields reach the layout engine as numbers. The writer
 * drops what it cannot express and the exporters clamp at their own sinks, so
 * this is defence in depth — its job is to hand the caller a 400 instead of
 * silently rewriting their style. Reached for body, header, footer and
 * table-cell blocks alike, since `assertValidBlock` recurses into cells — and
 * for the block styles inside slide text bodies, which are the same
 * `BlockStyle` shape reaching the same layout engine (see
 * `assertValidTextBodyBlocks`).
 *
 * The alignment allowlist is the same set the CRDT codec
 * (`@wafflebase/docs` `model/crdt-attrs.ts`) will emit and read back, so a
 * `GET` → edit → `PUT` round-trip of a docs document can never hit this 400:
 * the reader drops anything outside the set before the caller ever sees it.
 *
 * Two deliberate tolerances keep this from rejecting what the *readers* hand
 * back:
 *
 * - `null` is treated as absent for every field. It is how JSON spells "no
 *   value" and how a cleared style field comes back over the wire, and
 *   `serializeBlockStyleAttrs` already skips it (`raw === null` → continue),
 *   so a `null` here is a field the writer drops, not a 400.
 * - Slide text bodies pass `alignmentRule: 'string'`. Unlike docs blocks they
 *   are persisted *and read back* verbatim — there is no attribute codec to
 *   drop an out-of-set alignment on read — so applying the allowlist would
 *   400 a `GET` → edit → `PUT` round-trip of any deck already carrying one.
 *   The exporters resolve alignment through closed `Map` lookups
 *   (`packages/docs/src/export/docx`, `packages/slides/src/export/pptx/text.ts`),
 *   so an alignment they do not know falls back to the default at the sink
 *   rather than reaching an OOXML attribute.
 */
function assertValidBlockStyle(
  style: Record<string, unknown>,
  path: string,
  alignmentRule: 'allowlist' | 'string' = 'allowlist',
): void {
  const alignment = style.alignment;
  if (alignment !== undefined && alignment !== null) {
    const ok =
      alignmentRule === 'allowlist'
        ? isBlockAlignment(alignment)
        : typeof alignment === 'string';
    if (!ok) {
      throw new BadRequestException(
        alignmentRule === 'allowlist'
          ? `Invalid block at ${path}: 'style.alignment' must be one of ${BLOCK_ALIGNMENTS.join(', ')}`
          : `Invalid block at ${path}: 'style.alignment' must be a string`,
      );
    }
  }
  if (style.justifyKind != null && typeof style.justifyKind !== 'string') {
    throw new BadRequestException(
      `Invalid block at ${path}: 'style.justifyKind' must be a string`,
    );
  }
  if (style.pageOrientation != null && !isPageOrientation(style.pageOrientation)) {
    throw new BadRequestException(
      `Invalid block at ${path}: 'style.pageOrientation' must be 'portrait' or 'landscape'`,
    );
  }
  for (const field of BLOCK_STYLE_NUMERIC_FIELDS) {
    const value = style[field as string];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new BadRequestException(
        `Invalid block at ${path}: 'style.${field}' must be a finite number`,
      );
    }
  }
  // A slide's stops are repaired instead (`bandSlideParagraph`).
  if (alignmentRule === 'allowlist' && style.tabStops != null && !isTabStops(style.tabStops)) {
    throw new BadRequestException(
      `Invalid block at ${path}: 'style.tabStops' must be a list of at most ${MAX_TAB_STOPS} tab stops`,
    );
  }
  // The authored-spacing markers say whether the paragraph itself chose its
  // space-before / space-after / leading, or whether its named style supplies
  // it (see `BlockStyle` in `@wafflebase/docs`). They have to be accepted here
  // for the documented `GET` → edit → `PUT` identity to hold: `GET` emits them,
  // so rejecting them would make a round-trip of an untouched body a 400. Only
  // booleans are accepted — anything else would ride the codec into layout as
  // a truthy non-boolean — and absence is preserved as "no information" rather
  // than defaulted, which is what keeps older bodies falling back to the value
  // sentinel. Note this same function validates slides text-body blocks, where
  // the markers are inert but equally harmless.
  for (const field of [...AUTHORED_SPACING_FIELDS, ...BLOCK_STYLE_FLAGS]) {
    const value = style[field as string];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'boolean') {
      throw new BadRequestException(
        `Invalid block at ${path}: 'style.${field}' must be a boolean`,
      );
    }
  }
}

function assertValidBlock(block: unknown, path: string, depth = 0): void {
  // A table cell holds blocks of its own, so this walk recurses through
  // `tableData.rows[].cells[]` exactly as the element walk recurses through
  // `data.children`, and for the same reason it is capped — see
  // {@link MAX_ELEMENT_DEPTH} for why an uncapped walk is a `RangeError` on an
  // authenticated endpoint.
  //
  // The ceiling here is the *shared* `MAX_TABLE_NESTING_DEPTH` rather than
  // this file's own constant, because the writer this validates for is a
  // producer of the same Yorkie tree the editor reads: the readers materialize
  // tables at depth `0 … MAX_TABLE_NESTING_DEPTH - 1`, and `writeDocsRoot`
  // refuses a document holding one deeper. A locally-chosen 32 checked with
  // `>` admitted exactly one level more than that — a body that validated,
  // then either wrote a table the editor truncates on read or was refused by
  // the writer as a 500. Refusing it here is the 400 it always was.
  if (depth >= MAX_TABLE_NESTING_DEPTH) {
    throw new BadRequestException(
      `Invalid block at ${path}: blocks are nested too deeply`,
    );
  }
  if (!block || typeof block !== 'object') {
    throw new BadRequestException(`Invalid block at ${path}: not an object`);
  }
  const b = block as Record<string, unknown>;
  if (typeof b.id !== 'string' || b.id.length === 0) {
    throw new BadRequestException(`Invalid block at ${path}: 'id' must be a non-empty string`);
  }
  if (typeof b.type !== 'string') {
    throw new BadRequestException(`Invalid block at ${path}: 'type' must be a string`);
  }
  if (!b.style || typeof b.style !== 'object') {
    throw new BadRequestException(`Invalid block at ${path}: 'style' must be an object`);
  }
  assertValidBlockStyle(b.style as Record<string, unknown>, path);
  if (b.type === 'table') {
    const td = b.tableData as Record<string, unknown> | undefined;
    if (!td || typeof td !== 'object') {
      throw new BadRequestException(`Invalid block at ${path}: 'tableData' is required for type:'table'`);
    }
    if (!Array.isArray(td.columnWidths)) {
      throw new BadRequestException(`Invalid block at ${path}: 'tableData.columnWidths' must be an array`);
    }
    if (!Array.isArray(td.rows)) {
      throw new BadRequestException(`Invalid block at ${path}: 'tableData.rows' must be an array`);
    }
    for (let r = 0; r < td.rows.length; r++) {
      const row = td.rows[r] as Record<string, unknown> & { cells?: unknown };
      if (!row || !Array.isArray(row.cells)) {
        throw new BadRequestException(
          `Invalid block at ${path}.tableData.rows[${r}]: 'cells' must be an array`,
        );
      }
      for (const flag of TABLE_ROW_FLAGS) {
        if (row[flag] === undefined || row[flag] === null || typeof row[flag] === 'boolean') continue;
        throw new BadRequestException(
          `Invalid block at ${path}.tableData.rows[${r}]: '${flag}' must be a boolean`,
        );
      }
      for (let c = 0; c < row.cells.length; c++) {
        const cell = row.cells[c] as { blocks?: unknown; style?: unknown };
        if (!cell || !Array.isArray(cell.blocks)) {
          throw new BadRequestException(
            `Invalid block at ${path}.tableData.rows[${r}].cells[${c}]: 'blocks' must be an array`,
          );
        }
        for (let cb = 0; cb < cell.blocks.length; cb++) {
          assertValidBlock(
            cell.blocks[cb],
            `${path}.tableData.rows[${r}].cells[${c}].blocks[${cb}]`,
            depth + 1,
          );
        }
        // `serializeCellStyle` dereferences `cell.style` unconditionally, so
        // a cell without one is a 500 from inside the writer rather than a
        // 400 here. Checked after the nested blocks so the innermost problem
        // is still the one reported.
        if (!cell.style || typeof cell.style !== 'object') {
          throw new BadRequestException(
            `Invalid block at ${path}.tableData.rows[${r}].cells[${c}]: 'style' must be an object`,
          );
        }
      }
    }
    return;
  }
  if (!Array.isArray(b.inlines)) {
    throw new BadRequestException(`Invalid block at ${path}: 'inlines' must be an array`);
  }
  // `buildInlineNode` reads `inline.text.length` and `serializeInlineStyle`
  // reads every key off `inline.style`, both unconditionally — an element
  // missing either turns a malformed PUT into a 500 from inside the writer.
  for (let i = 0; i < b.inlines.length; i++) {
    const inline = b.inlines[i] as { text?: unknown; style?: unknown } | null;
    if (!inline || typeof inline !== 'object') {
      throw new BadRequestException(
        `Invalid block at ${path}.inlines[${i}]: not an object`,
      );
    }
    if (typeof inline.text !== 'string') {
      throw new BadRequestException(
        `Invalid block at ${path}.inlines[${i}]: 'text' must be a string`,
      );
    }
    if (!inline.style || typeof inline.style !== 'object') {
      throw new BadRequestException(
        `Invalid block at ${path}.inlines[${i}]: 'style' must be an object`,
      );
    }
    const { footnote } = inline.style as { footnote?: unknown };
    if (footnote != null && typeof footnote !== 'string') {
      throw new BadRequestException(
        `Invalid block at ${path}.inlines[${i}]: 'style.footnote' must be a string`,
      );
    }
  }
}

/**
 * Validate the top-level shape of a `SlidesDocument`. We only check what
 * `writeSlidesRoot` dereferences (`meta.{title,themeId,masterId}`,
 * `themes`/`masters`/`layouts`/`slides` arrays, plus the minimal shape of
 * each slide) so a clearly malformed payload returns a 400 instead of a
 * 500 from inside the Yorkie assignment.
 */
export function assertValidSlidesBody(body: unknown): asserts body is SlidesDocument {
  if (!body || typeof body !== 'object') {
    throw new BadRequestException(
      'Invalid slides content payload: not an object',
    );
  }
  const b = body as Record<string, unknown>;
  const meta = b.meta as Record<string, unknown> | undefined;
  if (!meta || typeof meta !== 'object') {
    throw new BadRequestException(
      "Invalid slides content payload: 'meta' must be an object",
    );
  }
  for (const key of ['title', 'themeId', 'masterId'] as const) {
    if (typeof meta[key] !== 'string' || (meta[key] as string).length === 0) {
      throw new BadRequestException(
        `Invalid slides content payload: 'meta.${key}' must be a non-empty string`,
      );
    }
  }
  for (const arr of ['themes', 'masters', 'layouts', 'slides'] as const) {
    if (!Array.isArray(b[arr])) {
      throw new BadRequestException(
        `Invalid slides content payload: '${arr}' must be an array`,
      );
    }
  }
  for (const arr of ['sections', 'comments'] as const) {
    if (b[arr] !== undefined && b[arr] !== null && !Array.isArray(b[arr])) {
      throw new BadRequestException(
        `Invalid slides content payload: '${arr}' must be an array`,
      );
    }
  }
  const slides = b.slides as unknown[];
  for (let i = 0; i < slides.length; i++) {
    assertValidSlide(slides[i], `slides[${i}]`);
  }
  // A slide is not the only place a deck stores docs `Block`s and elements.
  // `Layout.placeholders` / `Layout.staticElements` hold the same element
  // shapes (with the same text bodies) and are persisted verbatim through the
  // same PUT into the same layout engine and exporters, so validating only
  // `slides[*].elements` would leave a hole that accepts through `layouts`
  // exactly what it rejects through `slides`.
  //
  // A `Master` is `{ id, themeId, background, placeholderStyles }`
  // (packages/slides/src/model/master.ts), plus the `staticElements` an
  // imported one decorates its slides with, which take the same walk. It also
  // carries the numerics that *become* a `Block`: every `PlaceholderStyle` holds a `fontSize` and a
  // `lineHeight`, and `seedPlaceholderBlocks` copies both verbatim into a docs
  // `Block` the moment someone types in a placeholder
  // (packages/slides/src/model/placeholder-blocks.ts). They reach the same
  // layout engine through a different door, so they take the same band.
  const masters = b.masters as unknown[];
  for (let i = 0; i < masters.length; i++) {
    bandMasterPlaceholderStyles(masters[i], `masters[${i}]`);
    assertValidElementLists(masters[i], ['staticElements'], `masters[${i}]`);
  }
  const layouts = b.layouts as unknown[];
  for (let i = 0; i < layouts.length; i++) {
    assertValidLayout(layouts[i], `layouts[${i}]`);
  }
}

/**
 * Band the typography one `Master.placeholderStyles` carries.
 *
 * Only the two numerics that reach the docs layout engine, and only through
 * the shared normalizers — the collection is stored verbatim and was never
 * validated here, so anything else about a master's shape is left exactly as
 * it was rather than newly demanded. A style entry that is not a record is
 * skipped for the same reason: there is nothing in it to band.
 *
 * The rule is the one {@link normalizeSlideInlines} applies: a wrong-typed
 * value is a 400 naming the field, and a number out of band is repaired by its
 * own normalizer (clamped at the ceiling; dropped when there is no edge to
 * clamp toward, which leaves the placeholder on the resolved default).
 */
function bandMasterPlaceholderStyles(master: unknown, path: string): void {
  if (!master || typeof master !== 'object' || Array.isArray(master)) return;
  const styles = (master as Record<string, unknown>).placeholderStyles;
  if (!styles || typeof styles !== 'object' || Array.isArray(styles)) return;
  for (const [slot, entry] of Object.entries(
    styles as Record<string, unknown>,
  )) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const style = entry as Record<string, unknown>;
    const slotPath = `${path}.placeholderStyles.${slot}`;
    for (const field of ['fontSize', 'lineHeight'] as const) {
      const raw = style[field];
      if (raw === undefined || raw === null) continue;
      if (typeof raw !== 'number') {
        throw new BadRequestException(
          `Invalid master at ${slotPath}: '${field}' must be a number`,
        );
      }
      const banded =
        field === 'fontSize'
          ? normalizeFontSize(asFiniteNumber(raw))
          : normalizeLineHeight(asFiniteNumber(raw));
      if (banded === undefined) delete style[field];
      else style[field] = banded;
    }
  }
}

/**
 * Validate a board body: `{ meta: { title }, elements: Element[] }`.
 *
 * A board is one unbounded canvas, so there is no deck scaffolding to check —
 * but its elements are the *same* slides `Element`s, laid out and rendered by
 * the same scene engine, so they go through the same walk a slide's do rather
 * than a second, looser copy of it.
 */
function assertValidBoardBody(body: unknown): asserts body is BoardDocument {
  if (!body || typeof body !== 'object') {
    throw new BadRequestException(
      'Invalid board content payload: not an object',
    );
  }
  const b = body as Record<string, unknown>;
  const meta = b.meta as Record<string, unknown> | undefined;
  if (!meta || typeof meta !== 'object') {
    throw new BadRequestException(
      "Invalid board content payload: 'meta' must be an object",
    );
  }
  if (typeof meta.title !== 'string' || meta.title.length === 0) {
    throw new BadRequestException(
      "Invalid board content payload: 'meta.title' must be a non-empty string",
    );
  }
  if (meta.unit !== undefined && meta.unit !== 'in' && meta.unit !== 'cm') {
    throw new BadRequestException(
      "Invalid board content payload: 'meta.unit' must be 'in' or 'cm'",
    );
  }
  if (
    meta.recentColors !== undefined &&
    (!Array.isArray(meta.recentColors) ||
      meta.recentColors.some((c) => typeof c !== 'string'))
  ) {
    throw new BadRequestException(
      "Invalid board content payload: 'meta.recentColors' must be an array of strings",
    );
  }
  const elements = b.elements as unknown[];
  for (let i = 0; i < elements.length; i++) {
    assertValidElement(elements[i], `elements[${i}]`);
  }
}

function assertValidLayout(layout: unknown, path: string): void {
  if (!layout || typeof layout !== 'object') {
    throw new BadRequestException(`Invalid layout at ${path}: not an object`);
  }
  assertValidElementLists(layout, ['placeholders', 'staticElements'], path);
}

/** Walk the id-less element lists a layout or master holds under `keys`. */
function assertValidElementLists(owner: unknown, keys: string[], path: string): void {
  // The collections are optional on the wire and are stored verbatim, so we
  // only walk them when they are arrays — the point is the text bodies inside,
  // not a structural contract this endpoint never enforced before.
  for (const key of keys) {
    const list = (owner as Record<string, unknown> | null | undefined)?.[key];
    if (!Array.isArray(list)) continue;
    for (let i = 0; i < list.length; i++) {
      // A `PlaceholderSpec` is an `ElementInit` — it has no `id` at all — so
      // these go through the nested (identity-free) walk.
      assertValidNestedElement(list[i], `${path}.${key}[${i}]`);
    }
  }
}

function assertValidSlide(slide: unknown, path: string): void {
  if (!slide || typeof slide !== 'object') {
    throw new BadRequestException(`Invalid slide at ${path}: not an object`);
  }
  const s = slide as Record<string, unknown>;
  if (typeof s.id !== 'string' || s.id.length === 0) {
    throw new BadRequestException(
      `Invalid slide at ${path}: 'id' must be a non-empty string`,
    );
  }
  if (typeof s.layoutId !== 'string' || s.layoutId.length === 0) {
    throw new BadRequestException(
      `Invalid slide at ${path}: 'layoutId' must be a non-empty string`,
    );
  }
  if (!s.background || typeof s.background !== 'object') {
    throw new BadRequestException(
      `Invalid slide at ${path}: 'background' must be an object`,
    );
  }
  if (!Array.isArray(s.elements)) {
    throw new BadRequestException(
      `Invalid slide at ${path}: 'elements' must be an array`,
    );
  }
  if (!Array.isArray(s.notes)) {
    throw new BadRequestException(
      `Invalid slide at ${path}: 'notes' must be an array`,
    );
  }
  // Per-element shape check. The frontend's `migrateElement` cleans up
  // most malformed elements at read time, but a totally bogus entry
  // (missing `type` or `frame`) breaks renderer assumptions. Block
  // those at the boundary so they never reach Yorkie.
  for (let i = 0; i < s.elements.length; i++) {
    assertValidElement(s.elements[i], `${path}.elements[${i}]`);
  }
  // `Slide.notes` is `Block[]` — the very same docs blocks, laid out by the
  // same engine and exported through `notesSlideToXml` → `textBodyToXml`.
  assertValidSlideBlocks(s.notes, `${path}.notes`);
  assertValidMotion(s, path);
}

/**
 * The parts of a slide's motion that every reader checks the content of
 * (`readTiming`, `transitionEffect`, `readSound`, `slideTriggers`): only their types here.
 */
function assertValidMotion(slide: Record<string, unknown>, path: string): void {
  const mustBeString = (owner: unknown, key: string, at: string) => {
    const record = owner as Record<string, unknown> | null | undefined;
    if (!record || typeof record !== 'object') return;
    if (record[key] === null) delete record[key];
    else if (record[key] !== undefined && typeof record[key] !== 'string') {
      throw new BadRequestException(
        `Invalid slide at ${at}: '${key}' must be a string`,
      );
    }
  };
  const animations = (list: unknown, at: string) => {
    if (!Array.isArray(list)) return;
    list.forEach((a, i) => {
      mustBeString(a, 'timing', `${at}[${i}]`);
      mustBeString(a, 'sound', `${at}[${i}]`);
    });
  };
  mustBeString(slide.transition, 'effect', `${path}.transition`);
  mustBeString(slide.transition, 'sound', `${path}.transition`);
  animations(slide.animations, `${path}.animations`);
  if (slide.triggers === null) delete slide.triggers;
  if (slide.triggers === undefined) return;
  if (!Array.isArray(slide.triggers)) {
    throw new BadRequestException(
      `Invalid slide at ${path}: 'triggers' must be an array`,
    );
  }
  (slide.triggers as ({ animations?: unknown } | null)[]).forEach((t, i) =>
    animations(t?.animations, `${path}.triggers[${i}].animations`),
  );
}

function assertValidElement(element: unknown, path: string): void {
  if (!element || typeof element !== 'object') {
    throw new BadRequestException(`Invalid element at ${path}: not an object`);
  }
  const e = element as Record<string, unknown>;
  if (typeof e.id !== 'string' || e.id.length === 0) {
    throw new BadRequestException(
      `Invalid element at ${path}: 'id' must be a non-empty string`,
    );
  }
  if (typeof e.type !== 'string') {
    throw new BadRequestException(
      `Invalid element at ${path}: 'type' must be a string`,
    );
  }
  if (!e.frame || typeof e.frame !== 'object') {
    throw new BadRequestException(
      `Invalid element at ${path}: 'frame' must be an object`,
    );
  }
  assertValidElementData(e, path);
}

/**
 * Walk an element that is *nested* inside another one — a group child, or a
 * layout placeholder / static element.
 *
 * Deliberately identity-free: unlike a slide's own `elements`, these were
 * never validated before, are persisted verbatim, and legitimately lack the
 * fields `assertValidElement` demands (a `PlaceholderSpec` is an
 * `ElementInit`, i.e. an element *without* `id`; a group child imported from
 * PPTX may predate any of it). Holding them to the full contract would turn a
 * `GET` → edit → `PUT` round-trip of an existing deck into a 400. What we do
 * check is the same thing we check everywhere else: the text bodies inside.
 */
function assertValidNestedElement(
  element: unknown,
  path: string,
  depth = 0,
): void {
  if (!element || typeof element !== 'object') {
    throw new BadRequestException(`Invalid element at ${path}: not an object`);
  }
  assertValidElementData(element as Record<string, unknown>, path, depth);
}

/**
 * Depth ceiling for the element walk. Group nesting is a handful of levels in
 * any real deck (PPTX and Google Slides both keep it shallow), but the walk
 * recurses through `data.children` and the JSON body limit is 25 MB — enough
 * for a compact payload to exhaust the stack on an authenticated endpoint.
 *
 * The two *block* walks share it, because they recurse the same way and cost
 * the same: a table cell holds blocks of its own, so `assertValidBlock` and
 * `assertValidSlideBlocks` → `assertValidTextBodyBlocks` descend through
 * `tableData.rows[].cells[]` without bound. One nested level is ~50 bytes of
 * JSON, so ~50k levels — well under the body limit — is a `RangeError` from
 * inside `PUT /content` rather than a 400. The counters are independent (a
 * block cannot contain an element), which is why nesting both at their ceiling
 * still costs a few hundred frames rather than their product.
 */
const MAX_ELEMENT_DEPTH = 32;

/**
 * Validate the text bodies an element's `data` carries.
 *
 * Slide text lives in docs `Block`s — the *same* shape the docs arm
 * validates above, read back by `packages/slides` through the same
 * `normalizeBlockStyle` (a bare spread) and laid out by the same docs
 * layout engine. `writeSlidesRoot` stores them as plain JSON verbatim, so
 * without this walk the slides arm of this endpoint is a hole through which
 * a `NaN` margin reaches the deck.
 *
 * `Element.data` is required by the model for *every* type and the renderer
 * dereferences it unconditionally (`element.data.effects?.shadow` in
 * `packages/slides/src/view/canvas/element-renderer.ts` runs for shape / image
 * / text / table alike), so an absent one is a TypeError for every viewer of
 * the stored deck — `migrateElement` repairs nothing but shapes. It therefore
 * gets the same repair the text bodies below get: the empty shape its own type
 * demands (`{ blocks: [] }` for a text element, whose `data` *is* its
 * `TextBody` and is read as `el.data.blocks` by `isElementEmpty`;
 * `{ rows: [], columnWidths: [] }` for a table, whose `data.columnWidths.length`
 * and `data.rows` are read by `drawTable` and the PDF exporter;
 * `{ children: [] }` for a group, whose `data.children` is walked by
 * `flattenElements`; `{}` otherwise).
 *
 * An array is rejected rather than repaired: `typeof [] === 'object'`, so a
 * repair would land as an array expando that JSON serialization drops, leaving
 * the crashing shape stored anyway.
 */
function assertValidElementData(
  e: Record<string, unknown>,
  path: string,
  depth = 0,
): void {
  if (depth > MAX_ELEMENT_DEPTH) {
    throw new BadRequestException(
      `Invalid element at ${path}: elements are nested too deeply`,
    );
  }
  const raw = e.data;
  if (Array.isArray(raw)) {
    throw new BadRequestException(
      `Invalid element at ${path}: 'data' must be an object`,
    );
  }
  if (raw === undefined || raw === null) {
    e.data = emptyElementData(e.type);
    return;
  }
  if (typeof raw !== 'object') {
    throw new BadRequestException(
      `Invalid element at ${path}: 'data' must be an object`,
    );
  }
  const data = raw as Record<string, unknown>;
  if (e.type === 'text') {
    assertValidTextBodyBlocks(data, `${path}.data`);
    return;
  }
  if (e.type === 'shape') {
    // A shape's inline text body is lazily created, so it is often absent.
    if (data.text !== undefined && data.text !== null) {
      assertValidTextBody(data.text, `${path}.data.text`);
    }
  } else if (e.type === 'image') {
    if (data.media === null) delete data.media;
    else if (data.media !== undefined) {
      const media = readMedia(data.media);
      if (!media) {
        throw new BadRequestException(
          `Invalid element at ${path}.data: 'media' must be a video or sound stored under /media/`,
        );
      }
      data.media = media;
    }
  } else if (e.type === 'table') {
    assertValidTableData(data, path);
  } else if (e.type === 'chart') {
    // `drawChart` reads `data.series` and `data.categories` unconditionally
    // (`packages/slides/src/view/canvas/chart-renderer.ts`), so they get the
    // same treatment as a table's `rows` / `columnWidths`.
    for (const key of ['categories', 'series'] as const) {
      const value = data[key];
      if (value === undefined || value === null) {
        data[key] = [];
      } else if (!Array.isArray(value)) {
        throw new BadRequestException(
          `Invalid element at ${path}.data: '${key}' must be an array`,
        );
      }
    }
    // Its content is checked by every reader (`readChartFormat`).
    if (data.format === null) delete data.format;
    else if (data.format !== undefined && typeof data.format !== 'string') {
      throw new BadRequestException(
        `Invalid element at ${path}.data: 'format' must be a string`,
      );
    }
    if (data.pictures === null) delete data.pictures;
    else if (data.pictures !== undefined && !Array.isArray(data.pictures)) {
      throw new BadRequestException(
        `Invalid element at ${path}.data: 'pictures' must be an array`,
      );
    }
  } else if (e.type === 'group') {
    const children = data.children;
    if (children === undefined || children === null) {
      data.children = [];
      return;
    }
    if (!Array.isArray(children)) {
      throw new BadRequestException(
        `Invalid element at ${path}.data: 'children' must be an array`,
      );
    }
    for (let i = 0; i < children.length; i++) {
      assertValidNestedElement(
        children[i],
        `${path}.data.children[${i}]`,
        depth + 1,
      );
    }
  }
}

/**
 * The empty `data` an element of `type` must carry for its readers.
 *
 * A `Map` rather than a chain of `===` on an object literal lookup, so the
 * untrusted `type` string can never reach a prototype key.
 */
const EMPTY_ELEMENT_DATA = new Map<string, () => Record<string, unknown>>([
  ['text', () => ({ blocks: [] })],
  ['table', () => ({ rows: [], columnWidths: [] })],
  ['group', () => ({ children: [] })],
  ['chart', () => ({ categories: [], series: [] })],
]);

function emptyElementData(type: unknown): Record<string, unknown> {
  const build =
    typeof type === 'string' ? EMPTY_ELEMENT_DATA.get(type) : undefined;
  return build ? build() : {};
}

/**
 * Validate — and where merely absent, repair — a table element's `data`.
 *
 * Every field touched here is read unconditionally by a *reader* of the
 * stored deck, earlier in the same pass than the cell body:
 * `drawTable` reads `data.columnWidths.length` and `data.rows.length`
 * before anything else, `paintCellFills` reads `cell.style.fill` and
 * `paddingOf` reads `cell.style.padding`
 * (`packages/slides/src/view/canvas/table-renderer.ts`), the PDF exporter
 * walks `row.cells` and reads `cell.body` on every entry
 * (`packages/slides/src/export/pdf.ts`), and `scaleElementHeight` iterates
 * `data.rows` (`packages/slides/src/model/slide-size.ts`). Repairing only the
 * body would leave the same stored crash the repair exists to prevent.
 *
 * A `null` cell is repaired rather than skipped for the same reason: the
 * canvas renderer tolerates one (`if (!cell || isCovered(cell)) continue`) but
 * the PDF exporter's `for (const cell of row.cells) bodies.push(cell.body)`
 * does not.
 */
function assertValidTableData(data: Record<string, unknown>, path: string): void {
  const widths = data.columnWidths;
  if (widths === undefined || widths === null) {
    data.columnWidths = [];
  } else if (!Array.isArray(widths)) {
    throw new BadRequestException(
      `Invalid element at ${path}.data: 'columnWidths' must be an array`,
    );
  } else {
    // Capped on count for the reason a docs *block* table's `columnWidths` is
    // (see `bandSlideBlockNumerics`): this array's length is
    // `computeTableLayout`'s `nCols`, which allocates `nCols + 1` offsets and
    // then loops once per (row, column) pair whether or not a cell exists
    // there — so a compact `[0,0,0,…]` in a 25 MB body is a hung paint for
    // every viewer of the stored deck. A width with no usable reading becomes
    // `0` rather than being dropped, so every later column keeps its index
    // (`colX` is a running sum, and one `NaN` poisons every boundary after
    // it). No magnitude ceiling: unlike the docs ratios these are absolute
    // slide units, where a legitimate full-bleed column is wider than any
    // ratio band allows and an absurd finite one paints offscreen.
    data.columnWidths = (widths as unknown[])
      .slice(0, MAX_TABLE_COLUMNS)
      .map((width) => Math.max(0, asFiniteNumber(width) ?? 0));
  }
  const rows = data.rows;
  if (rows === undefined || rows === null) {
    data.rows = [];
    return;
  }
  if (!Array.isArray(rows)) {
    throw new BadRequestException(
      `Invalid element at ${path}.data: 'rows' must be an array`,
    );
  }
  for (let r = 0; r < rows.length; r++) {
    const rowPath = `${path}.data.rows[${r}]`;
    const row = rows[r] as Record<string, unknown> | null | undefined;
    if (row === undefined || row === null) {
      rows[r] = { height: 0, cells: [] };
      continue;
    }
    if (typeof row !== 'object' || Array.isArray(row)) {
      throw new BadRequestException(
        `Invalid element at ${rowPath}: not an object`,
      );
    }
    const cells = row.cells;
    if (cells === undefined || cells === null) {
      row.cells = [];
      continue;
    }
    if (!Array.isArray(cells)) {
      throw new BadRequestException(
        `Invalid element at ${rowPath}: 'cells' must be an array`,
      );
    }
    for (let c = 0; c < cells.length; c++) {
      const cellPath = `${rowPath}.cells[${c}]`;
      const cell = cells[c] as Record<string, unknown> | null | undefined;
      if (cell === undefined || cell === null) {
        cells[c] = { body: { blocks: [] }, style: {} };
        continue;
      }
      if (typeof cell !== 'object' || Array.isArray(cell)) {
        throw new BadRequestException(
          `Invalid element at ${cellPath}: not an object`,
        );
      }
      if (cell.style === undefined || cell.style === null) {
        // Every paint pass reads `cell.style` before the body — fill in the
        // empty shape rather than 400 a round-trip, exactly like `block.style`.
        cell.style = {};
      } else if (typeof cell.style !== 'object' || Array.isArray(cell.style)) {
        throw new BadRequestException(
          `Invalid element at ${cellPath}: 'style' must be an object`,
        );
      }
      if (cell.body === undefined || cell.body === null) {
        // `TableCell.body` is required by the model and the table renderer
        // reads `cell.body.blocks` unconditionally, so an absent body crashes
        // every viewer of the stored deck. Fill in the same empty shape the
        // store itself writes (`MemSlidesStore` clears a cell to
        // `{ blocks: [] }`).
        cell.body = { blocks: [] };
        continue;
      }
      assertValidTextBody(cell.body, `${cellPath}.body`);
    }
  }
}

function assertValidTextBody(body: unknown, path: string, depth = 0): void {
  // An array is rejected rather than walked: `typeof [] === 'object'`, so the
  // `blocks` repair below would land as an array expando that JSON
  // serialization drops, storing the crashing shape anyway.
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException(
      `Invalid element at ${path}: text body must be an object`,
    );
  }
  assertValidTextBodyBlocks(body as Record<string, unknown>, path, depth);
}

/**
 * Validate the block *styles* inside a slide text body.
 *
 * Deliberately narrower than the docs arm's `assertValidBlock`: slide text
 * bodies are persisted verbatim as JSON (there is no attribute codec to
 * normalize them on read), so requiring fields the docs writer dereferences —
 * `id` — would 400 a `GET` → edit → `PUT` round-trip of any deck whose stored
 * blocks predate them. What it does check is every value that would otherwise
 * reach the layout engine unusable: a `style` that is not an object, and the
 * alignment/geometry values inside it.
 *
 * The fields the shared consumers cannot survive missing — a body's `blocks`,
 * a block's `inlines` and `style`, an inline's `style` — are *filled in* with
 * their empty shape rather than demanded, for the same reason: absence must
 * not 400 a round-trip, but it must not be stored either. `TextBody.blocks` is
 * required by the model and every reader of a stored deck dereferences it
 * unconditionally (`body.blocks.map` in the slides text renderer,
 * `for (const block of body.blocks)` in the PDF exporter,
 * `data.blocks.length` in the animation paragraph counter), so an absent
 * `blocks` is the same TypeError-for-every-viewer as an absent `inlines`.
 * See {@link normalizeSlideInlines}.
 */
function assertValidTextBodyBlocks(
  body: Record<string, unknown>,
  path: string,
  depth = 0,
): void {
  reread(body, 'columns', readTextColumns);
  reread(body, 'rotation', asFiniteNumber);
  const blocks = body.blocks;
  if (blocks === undefined || blocks === null) {
    body.blocks = [];
    return;
  }
  if (!Array.isArray(blocks)) {
    throw new BadRequestException(
      `Invalid element at ${path}: 'blocks' must be an array`,
    );
  }
  assertValidSlideBlocks(blocks, `${path}.blocks`, depth);
}

/** A payload value this model can do arithmetic with, or nothing. */
function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Band the numerics a stored slide block carries into the docs layout engine.
 *
 * This walk is the *only* boundary that can do it. A docs body is written and
 * read back through the Tree attribute codec, which bands `fontSize`,
 * `lineHeight`, cell `padding`, `rowHeights`, the column ratios, the merge
 * spans and `listLevel` on every read (`@wafflebase/docs`,
 * `model/crdt-tree.ts`). A slide text body is persisted *verbatim* as JSON by
 * `writeSlidesRoot` and read back verbatim — it passes through no codec at all
 * — while reaching the very same `computeLayout` / `paginateLayout`. So a
 * `PUT` carrying `fontSize: 1e9`, or a `rowSpan` of `Infinity`, is stored as
 * written and is then a hung or blank render for every viewer of that deck,
 * not just for the caller. The bands the docs codec applies on read are
 * applied here on write instead.
 *
 * Repaired rather than rejected, unlike the present-but-wrong values around
 * it: the endpoint echoes this same object back, so what the caller sees is
 * what is stored, and a `GET` → edit → `PUT` of a deck that *already* holds an
 * out-of-band value has to keep working. The repair is the same one every
 * reader of a docs document would have applied anyway.
 */
function bandSlideBlockNumerics(block: Record<string, unknown>): void {
  const style = block.style;
  if (style && typeof style === 'object' && !Array.isArray(style)) {
    const record = style as Record<string, unknown>;
    const lineHeight = normalizeLineHeight(asFiniteNumber(record.lineHeight));
    if (lineHeight === undefined) delete record.lineHeight;
    else record.lineHeight = lineHeight;
    for (const field of ['lineHeightPt', 'minLineHeightPt']) {
      if (record[field] === undefined) continue;
      const pitch = normalizeLineHeightPt(asFiniteNumber(record[field]));
      if (pitch === undefined) delete record[field];
      else record[field] = pitch;
    }
  }
  if (block.listLevel !== undefined && block.listLevel !== null) {
    block.listLevel = normalizeListLevel(asFiniteNumber(block.listLevel));
  }
  bandSlideParagraph(block);
  const tableData = block.tableData;
  if (!tableData || typeof tableData !== 'object' || Array.isArray(tableData)) {
    return;
  }
  const table = tableData as Record<string, unknown>;
  if (Array.isArray(table.rowHeights)) {
    table.rowHeights = (table.rowHeights as unknown[]).map((height) =>
      normalizeRowHeight(asFiniteNumber(height)),
    );
  }
  reread(table, 'anchorHeight', (v) => normalizeRowHeight(asFiniteNumber(v)));
  if (Array.isArray(table.columnWidths)) {
    // Capped on count as well as magnitude: the length is
    // `computeTableLayout`'s `numCols`, which allocates a cell per
    // (row, column) pair. An unusable ratio becomes 0 rather than being
    // dropped, so every later column keeps its index.
    table.columnWidths = (table.columnWidths as unknown[])
      .slice(0, MAX_TABLE_COLUMNS)
      .map((ratio) => normalizeColumnRatio(asFiniteNumber(ratio)) ?? 0);
  }
}

/** Replace `record[key]` by what its reader makes of it, or drop it. */
function reread(
  record: Record<string, unknown>,
  key: string,
  read: (value: unknown) => unknown,
): void {
  if (record[key] === undefined) return;
  const value = read(record[key]);
  if (value === undefined) delete record[key];
  else record[key] = value;
}

/**
 * Tab stops and list numbering of a slide paragraph. Tab stops bound how many
 * steps laying out a tab takes.
 */
function bandSlideParagraph(block: Record<string, unknown>): void {
  const { style, marker } = block;
  if (style && typeof style === 'object') {
    reread(style as Record<string, unknown>, 'tabStops', readTabStops);
    reread(style as Record<string, unknown>, 'defaultTab', readDefaultTab);
  }
  if (marker && typeof marker === 'object') {
    const record = marker as Record<string, unknown>;
    reread(record, 'numbering', (v) => (isListNumbering(v) ? v : undefined));
    reread(record, 'startAt', normalizeListStart);
    reread(record, 'sizeShare', asFiniteNumber);
    reread(record, 'textRoom', (v) => {
      const room = asFiniteNumber(v);
      return room !== undefined && room > 0 ? room : undefined;
    });
  }
}

/** Band the numerics one stored table cell carries. See {@link bandSlideBlockNumerics}. */
function bandSlideCellNumerics(cell: Record<string, unknown>): void {
  const style = cell.style;
  if (style && typeof style === 'object' && !Array.isArray(style)) {
    const record = style as Record<string, unknown>;
    for (const key of ['padding', 'paddingY'] as const) {
      const padding = normalizeCellPadding(asFiniteNumber(record[key]));
      if (padding === undefined) delete record[key];
      else record[key] = padding;
    }
  }
  for (const key of ['colSpan', 'rowSpan'] as const) {
    if (cell[key] === undefined || cell[key] === null) continue;
    // An `Infinity` span is the sharpest of these: it becomes the bound of
    // `expandCellRangeForMerges`' fixed-point loop, which then never
    // terminates for anyone who selects cells in the table.
    const span = normalizeTableSpan(asFiniteNumber(cell[key]));
    if (span === undefined) delete cell[key];
    else cell[key] = span;
  }
}

/**
 * Walk a list of docs `Block`s stored inside a deck — a text body's `blocks`,
 * or a slide's `notes`. `path` names the list itself; entries are reported as
 * `${path}[i]`.
 *
 * `depth` counts the table-cell nesting this walk has already descended
 * through, since a cell's body re-enters it. Capped for the reason the element
 * walk is — see {@link MAX_ELEMENT_DEPTH}.
 */
function assertValidSlideBlocks(
  blocks: unknown,
  path: string,
  depth = 0,
): void {
  if (depth > MAX_ELEMENT_DEPTH) {
    throw new BadRequestException(
      `Invalid block at ${path}: blocks are nested too deeply`,
    );
  }
  if (!Array.isArray(blocks)) return;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i] as Record<string, unknown> | null;
    if (!block || typeof block !== 'object') {
      throw new BadRequestException(
        `Invalid block at ${path}[${i}]: not an object`,
      );
    }
    if (block.style === undefined || block.style === null) {
      // `Block.style` is required by the model and the PPTX exporter reads it
      // unconditionally (`ALGN.get(block.style.alignment)` in
      // packages/slides/src/export/pptx/text.ts), so an absent one throws when
      // the stored deck is exported. Fill in the empty shape — every reader
      // resolves the individual fields through `normalizeBlockStyle`'s
      // defaults anyway, so `{}` is semantically identical to absent.
      block.style = {};
    } else {
      if (typeof block.style !== 'object' || Array.isArray(block.style)) {
        throw new BadRequestException(
          `Invalid block at ${path}[${i}]: 'style' must be an object`,
        );
      }
      assertValidBlockStyle(
        block.style as Record<string, unknown>,
        `${path}[${i}]`,
        'string',
      );
    }
    normalizeSlideInlines(block, `${path}[${i}]`);
    bandSlideBlockNumerics(block);
    // A docs table block inside a slide text body holds blocks of its own.
    const rows = (block.tableData as { rows?: unknown } | undefined)?.rows;
    if (!Array.isArray(rows)) continue;
    for (let r = 0; r < rows.length; r++) {
      const cells = (rows[r] as { cells?: unknown })?.cells;
      if (!Array.isArray(cells)) continue;
      for (let c = 0; c < cells.length; c++) {
        const cellPath = `${path}[${i}].tableData.rows[${r}].cells[${c}]`;
        const cell = cells[c] as Record<string, unknown> | null;
        if (cell === undefined || cell === null) continue;
        // Rejected rather than skipped for the same reason a text body is:
        // `typeof [] === 'object'`, so the `blocks` repair inside would land
        // as an array expando that JSON serialization drops, leaving the
        // crashing shape stored.
        if (typeof cell !== 'object' || Array.isArray(cell)) {
          throw new BadRequestException(
            `Invalid block at ${cellPath}: not an object`,
          );
        }
        bandSlideCellNumerics(cell);
        assertValidTextBodyBlocks(cell, cellPath, depth + 1);
      }
    }
  }
}

/**
 * Validate — and where the value is merely *absent*, repair — the inline runs
 * of a `Block` stored inside a deck.
 *
 * The docs layout engine is shared, and it dereferences both fields
 * unconditionally: `resolveBlockInlines` calls `block.inlines.map`
 * (`packages/docs/src/view/layout.ts`), `measureSegments` reads
 * `inline.style.image`, `resolveColorAtPosition` reads `inline.style.color`
 * (`packages/docs/src/model/color.ts`) and the PDF/PPTX exporters walk
 * `block.inlines` / `inline.style.fontFamily` (`packages/slides/src/export/pdf.ts`).
 * Slide text bodies are persisted verbatim as JSON by `writeSlidesRoot` — no
 * codec normalizes them on read — so a stored block missing `inlines`, or an
 * inline missing `style`, is a `TypeError` for *every* viewer of that deck,
 * not just the caller who PUT it.
 *
 * Rejecting an absent `inlines`/`style` outright would 400 a `GET` → edit →
 * `PUT` round-trip of a deck that already stores one, which is why the rest of
 * this walk tolerates them. So instead of a 400 we *fill the empty shape in*:
 * `inlines` defaults to `[]` and an inline's `style` to `{}` — exactly what
 * the readers would have to assume anyway, and semantically identical to the
 * value that was missing. Validation runs before `writeSlidesRoot` and the
 * endpoint echoes this same object back, so what the caller sees is what is
 * stored, and no deck can be persisted in the crashing shape.
 *
 * A value that is *present but wrong* is still a 400: it cannot be repaired
 * without silently rewriting the caller's content.
 */
function normalizeSlideInlines(
  block: Record<string, unknown>,
  path: string,
): void {
  const inlines = block.inlines;
  if (inlines === undefined || inlines === null) {
    block.inlines = [];
    return;
  }
  if (!Array.isArray(inlines)) {
    throw new BadRequestException(
      `Invalid block at ${path}: 'inlines' must be an array`,
    );
  }
  for (let i = 0; i < inlines.length; i++) {
    const inline = inlines[i] as Record<string, unknown> | null;
    if (!inline || typeof inline !== 'object') {
      throw new BadRequestException(
        `Invalid block at ${path}.inlines[${i}]: not an object`,
      );
    }
    if (typeof inline.text !== 'string') {
      throw new BadRequestException(
        `Invalid block at ${path}.inlines[${i}]: 'text' must be a string`,
      );
    }
    if (inline.style === undefined || inline.style === null) {
      inline.style = {};
      continue;
    }
    if (typeof inline.style !== 'object') {
      throw new BadRequestException(
        `Invalid block at ${path}.inlines[${i}]: 'style' must be an object`,
      );
    }
    // A run's font size becomes its line's height, and nothing downstream of
    // here bands it for a deck — see {@link bandSlideBlockNumerics}.
    //
    // A *wrong-typed* size is refused rather than deleted: deleting it
    // discards content the caller sent, and every other numeric in this file
    // answers a non-number with a 400 naming the field
    // (`assertValidBlockStyle`). Only a *number* out of band is repaired,
    // which is the band's own rule — and one the readers already apply, so
    // a `GET` → edit → `PUT` cannot be 400ed by it.
    const style = inline.style as Record<string, unknown>;
    for (const key of ['fontSize', 'charScale'] as const) {
      if (
        style[key] !== undefined &&
        style[key] !== null &&
        typeof style[key] !== 'number'
      ) {
        throw new BadRequestException(
          `Invalid block at ${path}.inlines[${i}]: 'style.${key}' must be a number`,
        );
      }
    }
    const fontSize = normalizeFontSize(asFiniteNumber(style.fontSize));
    if (fontSize === undefined) delete style.fontSize;
    else style.fontSize = fontSize;
    const charScale = normalizeCharScale(asFiniteNumber(style.charScale));
    if (charScale === undefined) delete style.charScale;
    else style.charScale = charScale;
    if (normalizeCaps(style.caps) === undefined) delete style.caps;
    if (normalizeHangulFaces(style.hangulFaces) === undefined) delete style.hangulFaces;
    bandRunExtras(style);
    // An inline image's height becomes its line's height too
    // (`measureSegments`), so the band the readers apply to the pair belongs
    // here as well — `bandBlockNumerics`, this walk's client-side twin, drops
    // it, and without it a `PUT` stores a 1e9-pixel image every reader then
    // has to drop. *Dropped* rather than clamped, matching that reader: one
    // edge of a pair cannot be clamped without restretching the picture
    // (see `isPaintableImageSize`).
    const image = style.image;
    if (image && typeof image === 'object' && !Array.isArray(image)) {
      const size = image as Record<string, unknown>;
      if (
        !isPaintableImageSize(
          asFiniteNumber(size.width) ?? NaN,
          asFiniteNumber(size.height) ?? NaN,
        )
      ) {
        delete style.image;
      } else if (size.float !== undefined) {
        const float = normalizeFloat(size.float);
        if (float) size.float = float;
        else delete size.float;
      }
    }
  }
}
