import type { TreePosStructRange } from '@yorkie-js/sdk';
import type {
  CommentAnchor as SheetCellAnchorBase,
  Thread as BaseThread,
} from '@wafflebase/sheets';
import type { SlideCommentAnchor } from '@wafflebase/slides';

// `Comment`/`CommentAuthor` and the base `Thread` shape are owned by
// `@wafflebase/sheets` (the lowest package in the dependency graph). The
// frontend re-exports them and only adds the anchor variants its richer
// consumers (docs ranges) need, so there is a single thread declaration
// rather than two coincidentally-identical ones.
export type { Comment, CommentAuthor } from '@wafflebase/sheets';

/**
 * Sheet-cell anchor — owned by `@wafflebase/sheets`; positions survive
 * row/column shifts because `rowId` / `colId` are stable axis ids, not
 * numeric indices.
 */
export type SheetCellAnchor = SheetCellAnchorBase;

/**
 * Docs text-range anchor. `posRange` is the authoritative CRDT-stable
 * position from Yorkie Tree; `blockId` is a hint captured at creation
 * (may go stale after structural edits); `quotedText` is an immutable
 * snapshot of the anchored text, used by the side-panel orphan card when
 * the range no longer resolves.
 */
export type DocsRangeAnchor = {
  kind: 'docs-range';
  blockId: string;
  posRange: TreePosStructRange;
  quotedText: string;
};

/** A rectangle in [0,1] page-relative coordinates (zoom/scale independent). */
export type PdfRect = { x: number; y: number; w: number; h: number };

/**
 * PDF region anchor — a rectangle on a given page. Unlike docs ranges, a
 * PDF anchor never moves (pages/coordinates are static), so it never
 * orphans except when `pageIndex` is out of range for the loaded file.
 */
export type PdfRegionAnchor = {
  kind: 'pdf-region';
  pageIndex: number;
  rect: PdfRect;
};

/**
 * PDF text anchor — a comment on selected *text*, the way one comments in a
 * word processor, as opposed to a hand-drawn box.
 *
 * The anchor is stored as geometry, not as text offsets, because a PDF's
 * bytes are immutable: the same file always lays out to the same boxes, so
 * there is nothing for an offset-based anchor to survive that geometry does
 * not. It also makes rendering a highlight the same job as rendering a
 * region — draw the rectangles — and keeps the whole selection independent
 * of zoom and render scale, exactly like `PdfRegionAnchor`.
 *
 * `rects` holds one box per selected line (a selection spanning three lines
 * yields three), so the highlight follows the text instead of swallowing the
 * whole block between the first and last character. `quote` is the selected
 * text, kept for the side panel and so a thread still says what it is about
 * when its page is out of range.
 */
export type PdfTextAnchor = {
  kind: 'pdf-text';
  pageIndex: number;
  rects: PdfRect[];
  quote: string;
};

/** Either way of anchoring a comment onto a PDF page. */
export type PdfAnchor = PdfRegionAnchor | PdfTextAnchor;

/**
 * Board comment anchor — a pin on an element or on the open plane.
 *
 * - `elementId` set: the pin rides that top-level element at `(u, v)`, a
 *   fraction of its unrotated frame, so it moves, scales and rotates with
 *   it.
 * - `elementId` absent: the pin sits at the world point `(x, y)`.
 *
 * `x`/`y` are always present: for an element anchor they are the pin's
 * last known world position, refreshed when the element is deleted, so
 * an orphan thread keeps its pin where the element was.
 */
export type BoardAnchor = {
  kind: 'board';
  elementId?: string;
  u?: number;
  v?: number;
  x: number;
  y: number;
};

/** A pin on a slide, an element or a point of one; owned by `@wafflebase/slides`. */
export type SlideAnchor = SlideCommentAnchor;

/**
 * Discriminated union of all supported comment anchor types. New
 * consumers add their variant alongside the existing ones — the shared
 * comment helpers stay anchor-generic.
 */
export type CommentAnchor =
  | SheetCellAnchor
  | DocsRangeAnchor
  | PdfRegionAnchor
  | PdfTextAnchor
  | BoardAnchor
  | SlideAnchor;

/**
 * Comment thread — aliases the base shape owned by `@wafflebase/sheets`
 * so the sheets store's `Thread` and this shared type are literally the
 * same type (no bridging casts needed).
 *
 * Invariants enforced by every store implementation:
 * - `comments.length >= 1` — deleting `comments[0]` deletes the whole
 *   thread.
 * - `comments[i].body` is non-empty after trim.
 * - `comments[i].createdAt` is a Unix millisecond timestamp; replies
 *   are appended in author order.
 * - `resolved === true` implies `resolvedAt` and `resolvedBy` are set;
 *   reopening clears both.
 * - `editedAt > createdAt` when present.
 */
export type Thread<A extends CommentAnchor = CommentAnchor> = BaseThread<A>;
