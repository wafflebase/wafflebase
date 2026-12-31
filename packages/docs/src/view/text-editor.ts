import type { Block, BlockCellInfo, BlockType, CellAddress, DocPosition, DocRange, Footnote, ImageData, Inline, InlineStyle, HeadingLevel, TableCell } from '../model/types.js';
import { generateBlockId, getBlockText, getBlockTextLength, CLEAR_INLINE_STYLE, DEFAULT_BLOCK_STYLE, createBlock, createTableBlock, normalizeTableMerges, isStructuralInline, besideStyle } from '../model/types.js';
import { Doc, type EditContext } from '../model/document.js';
import { setBlocksType, toggleBlocksList, allBlocksAtHeadingLevel } from '../model/block-commands.js';
import { sectionMark, withoutSectionMark } from '../model/section-mark.js';
import { cloneBlockWithFreshIds, mergeDropsHeadingMemory } from '../store/block-helpers.js';
import { serializeClipboard, deserializeClipboard, dropCellFields, dropPresentationFields, capTableNesting, capTableCellsNesting, cloneTableCells, parseHtmlToBlocks, parseHtmlTableToTableCells, parseMarkdownTableToTableCells, parseMarkdownWithTables, WAFFLEDOCS_MIME } from './clipboard.js';
import { Cursor } from './cursor.js';
import {
  Selection,
  expandCellRangeForMerges,
  findMergeTopLeft,
  MAX_MERGE_EXPANSION_CELLS,
} from './selection.js';
import { expandRangeForLinks } from './link-run.js';
import type { ComposingContext, DocumentLayout, LayoutBlock } from './layout.js';
import { getBlockIndexForLine } from './table-geometry.js';
import type { PaginatedLayout } from './pagination.js';
import { regionKeyAt } from '../model/page-regions.js';
import { footnoteIds, footnotePosition, hasBlock, inHiddenFootnote, shownFootnotes, withNewFootnotes, withoutFootnotes } from '../model/footnotes.js';
import { nearestPart, noteAt, noteParts, type NotePart } from './footnote-edit.js';
import { layoutForPage } from './header-footer-layout.js';
import { paginatedPixelToPosition, findPageForPosition, getPageYOffset, getPageXOffset, getTextLeft, blockTextLeft, getHeaderYStart, getFooterYStart, getTableOriginYForPageLine, isOnHangingLine, resolveClickTarget } from './pagination.js';
import { resolveInlineFont } from './layout.js';
import { measureDrawnText } from './drawn-text.js';
import { parseAnchorHeight, parseRowFlags } from '../model/crdt-attrs.js';
import { repeatedRowTarget } from './table-paging.js';
import { NO_LINK, runExtrasEqual } from '../model/run-extras.js';
import type { TextMeasurer } from './measurer.js';
import { HangulAssembler, isJamo, type HangulResult } from './hangul.js';
import { detectUrlBeforeCursor, isSafeUrl } from './url-detect.js';
import { findNextWordBoundary, findPrevWordBoundary, getWordRange } from './word-boundary.js';
import { findVisualLine, hitTestLineAffinity, ownsCaret } from './visual-line.js';
import { columnUnit, detectTableBorder, createDragState, isOverTable, type BorderDragState } from './table-resize.js';
import { computeCellLineLayouts } from './table-renderer.js';
import { resolveNestedTableLayout } from './table-layout.js';
import type { PendingStyle } from './pending-style.js';
import { visitStyledRunsInRange } from '../model/range-runs.js';
import { dirtyBlockIdsForRange } from '../model/range-slices.js';
import { planListLevelChanges } from '../model/list-level.js';
import { caretInlineStyle, caretStyleDefaults, isAtLinkTrailingEdge } from '../model/caret-style.js';
import { yieldToPaintedFrame } from '../export/yield.js';
import { isImeKeyEvent, isMac, isModPressed } from '@wafflebase/core/keymap';
import { matchDocsKeyCommand, type DocsKeyCommand } from './keymap.js';

/**
 * What a clipboard payload resolves to, decided before anything is written.
 * `dropStaleStyleOff` marks the internal-clipboard plans, the only ones that
 * can carry an explicit `italic: false` into a block whose named style does
 * not supply italic (#749).
 */
type PastePlan =
  | { kind: 'tableCells'; cells: TableCell[][]; footnotes?: Footnote[]; dropStaleStyleOff?: boolean }
  | { kind: 'blocks'; blocks: Block[]; footnotes?: Footnote[]; dropStaleStyleOff?: boolean }
  | { kind: 'text'; text: string };

/**
 * Clipboard payload characters above which the host's busy indicator is
 * offered. Characters, not blocks: parsing is about half a large paste's cost
 * and runs before any block count exists, so a block-count gate would leave
 * the first half of the freeze unreported.
 *
 * Measured totals (parse + write, docs/tasks/…-docs-large-paste-perf-lessons.md):
 * ~190 ms for a 1000-block paste, ~390 ms at 2000, ~1.5 s at 4000, ~3.8 s at
 * 8000. Only the last two want an indicator, and 4000 blocks is at least
 * ~400 K characters in any format. Below that a toast would only flicker.
 */
const LARGE_PASTE_WEIGHT_THRESHOLD = 400_000;

/**
 * The block a caret entering `block` from *above* should land on: the first
 * block of the first row's cell at `colIndex`. `undefined` when the table has
 * nothing to enter.
 *
 * A table with no rows is not hypothetical. Every reader materializes a table
 * nested at or past `MAX_TABLE_NESTING_DEPTH` as `{ ...tableData, rows: [] }`
 * (`treeNodeToBlock`), and a peer can put one there with ordinary Tree writes,
 * so a rowless table block arrives in the model of a document nobody in this
 * tab did anything unusual to. Every "the next block is a table, so enter it"
 * path below used to reach `rows[0].cells[0].blocks[0]` unguarded, which turns
 * that table into a `TypeError` on the first arrow key aimed at it. Answering
 * `undefined` lets each caller fall back to what it already does for a block
 * it cannot enter: land on the block itself, or stay put.
 *
 * A `colIndex` past the row's cells falls back to the row's first cell, and a
 * cell with no blocks at all (the other shape a truncating reader can leave)
 * to `undefined`, so neither needs a check at the call site.
 */
function firstCellBlock(block: Block, colIndex = 0): Block | undefined {
  const cells = block.tableData?.rows[0]?.cells;
  if (!cells) return undefined;
  return (cells[colIndex] ?? cells[0])?.blocks[0];
}

/** `y`, or the nearest one on a line when it is between two of them. */
function insideLine({ blocks }: DocumentLayout, y: number): number {
  const lines = blocks.flatMap((lb) => (lb.layoutTable
    ? [{ top: lb.y, bottom: lb.y + lb.layoutTable.totalHeight }]
    : lb.lines.map((line) => ({ top: lb.y + line.y, bottom: lb.y + line.y + line.height }))));
  const above = lines.filter(({ bottom }) => bottom <= y).pop();
  const below = lines.find(({ top }) => top > y);
  if (!above || !below || lines.some(({ top, bottom }) => y >= top && y < bottom)) return y;
  return y - above.bottom < below.top - y ? above.bottom - 0.5 : below.top;
}

/**
 * `firstCellBlock`'s mirror for a caret entering from *below*: the last block
 * of the last row's cell at `colIndex`, defaulting to that row's last cell.
 */
function lastCellBlock(block: Block, colIndex?: number): Block | undefined {
  const rows = block.tableData?.rows;
  const row = rows?.[rows.length - 1];
  if (!row) return undefined;
  const cell =
    (colIndex === undefined ? undefined : row.cells[colIndex]) ??
    row.cells[row.cells.length - 1];
  return cell?.blocks[cell.blocks.length - 1];
}

/**
 * The `headingLevel` the destination block ends up with when a pasted block is
 * folded into it (`insertBlocks`' head and tail blocks, which adopt the pasted
 * block's block-level attrs).
 *
 * A `list-item`'s level is a *memory* of the heading it was bulleted from, and
 * it only describes that block's own text (see `Block.headingLevel`). Paste
 * folds the pasted block into a destination block that keeps its own text on
 * one side of the caret, so the pasted memory would then describe text that was
 * never a heading and removing the list would promote it — the same provenance
 * rule `mergeDropsHeadingMemory` enforces on the merge path. Drop it whenever
 * the destination contributes text of its own; a whole-block paste into an
 * empty destination still carries the memory across.
 *
 * Symmetrically, a destination that keeps its own text keeps its *own* memory:
 * the pasted bullet must not overwrite the level of the bulleted heading the
 * caret sits in, or exiting the list would flatten a heading the paste never
 * touched. A destination that is still a real `heading` hands its level over
 * as that memory: the fold bullets the destination's own text, which is the
 * same move `toggleList` makes on a heading, and it remembers the level there.
 *
 * A pasted `heading` keeps its own level outright, or the paste would leave a
 * heading with no level at all.
 */
function foldedHeadingLevel(
  dest: Block,
  pasted: Block,
  destOwnTextLen: number,
): HeadingLevel | undefined {
  if (pasted.type === 'heading') return pasted.headingLevel;
  // Every other type the fold produces carries no level of its own.
  if (pasted.type !== 'list-item') return undefined;
  if (destOwnTextLen > 0) {
    return dest.type === 'list-item' || dest.type === 'heading'
      ? dest.headingLevel
      : undefined;
  }
  return pasted.headingLevel;
}

/**
 * Composition (IME) state tracker.
 *
 * During IME composition (e.g. Korean, Japanese, Chinese input),
 * text goes through intermediate states before being committed.
 * We track the composing text separately and only commit on compositionend.
 */
interface CompositionState {
  /** Whether we are currently in a composition session */
  active: boolean;
  /** Cursor position where composition started */
  startPosition: DocPosition;
  /**
   * The current view-local composing text. NOT written to the document
   * model — it is injected into the layout for rendering only, so one
   * composed character commits as a single undo unit. See
   * docs/design/docs/docs-ime-undo-history.md.
   */
  composingText: string;
}

/**
 * A pixel hit-test resolved into a table cell: the cell's inner block, the
 * character offset within it, and which visual line the click belongs to
 * when the offset sits on a soft-wrap boundary.
 */
interface CellHitTest {
  blockId: string;
  offset: number;
  lineAffinity: 'forward' | 'backward';
}

/**
 * Where a pointer gesture anchored inside a table cell should land: still
 * inside the anchor's own cell (ordinary text selection), or across cells
 * (a cell rectangle).
 *
 * One shape for both gestures that produce it — drag and shift+click — because
 * resolving it two ways is what left shift+click covering only top-level
 * tables while the drag path already handled nested ones (#1049).
 */
type CellGestureTarget =
  | { kind: 'text'; resolved: CellHitTest }
  | {
      kind: 'cells';
      tableCellRange: NonNullable<DocRange['tableCellRange']>;
      focus: DocPosition;
    };

/** Open a link in a new tab. False when its scheme is not a safe one. */
function openUrl(href: string): boolean {
  if (!isSafeUrl(href)) return false;
  window.open(href, '_blank', 'noopener,noreferrer');
  return true;
}

/**
 * Input handling for the document editor.
 * Uses a hidden textarea for keyboard input capture.
 *
 * IME composition (Korean, Japanese, Chinese) is handled via
 * compositionstart/compositionend events. During composition,
 * the `input` event reads `textarea.value` to replace the preview
 * text — this works reliably across desktop and mobile Safari,
 * unlike compositionupdate which fires inconsistently on mobile.
 */
export class TextEditor {
  private textarea: HTMLTextAreaElement;
  private isMouseDown = false;
  private dragScrollRAF: number | null = null;
  private lastMouseClientY = 0;
  private clickCount = 0;
  private lastClickTime = 0;
  private lastClickX = 0;
  private lastClickY = 0;
  private borderDragState: BorderDragState | null = null;
  private static readonly DOUBLE_CLICK_MS = 500;
  private static readonly DOUBLE_CLICK_DIST = 5;
  private composition: CompositionState = {
    active: false,
    startPosition: { blockId: '', offset: 0 },
    composingText: '',
  };
  /**
   * Set by the editor to receive the view-local IME composing text so it
   * can be injected into the layout of the caret's block (never written
   * to the model). Called with `null` when composition ends or aborts.
   */
  onComposingContextChange:
    | ((ctx: ComposingContext | null) => void)
    | null = null;
  /**
   * When true, all input events are ignored until the next microtask.
   * Set after compositionend to prevent post-composition duplicate insertion.
   * Unlike a simple boolean flag, the microtask-based approach catches ALL
   * synchronous input events the browser fires after compositionend (some
   * browsers fire more than one).
   */
  private ignoreInputUntilNextTick = false;
  /** Format painter — see `copyFormat()`. Never assign directly. */
  private styleBuffer: Partial<InlineStyle> | null = null;
  private copiedFormatListeners: Array<() => void> = [];

  // Software Hangul assembler for browsers that don't fire composition events
  // (e.g., Mobile Safari with hidden textarea sends raw jamo as insertText).
  private hangulAssembler = new HangulAssembler();
  private hangulStartPos: DocPosition = { blockId: '', offset: 0 };
  /** View-local software-Hangul composing preview (not written to model). */
  private hangulComposingText = '';
  private handleFocus: (() => void) | null = null;
  private handleBlur: (() => void) | null = null;
  /** Track shift key state for paste handler (ClipboardEvent lacks shiftKey). */
  private shiftHeld = false;
  /** Current editing context: body, header, or footer. */
  private editContext: EditContext = 'body';
  /** Which page the header/footer editing is active on. */
  /**
   * View-only mode (viewer / read-only share links). All mutating paths
   * (typing, IME, paste, cut, border resize, header/footer edit-context
   * switching) are gated off; drag selection, copy, and hyperlink opening
   * stay enabled so readers can review the document. See issue #482.
   */
  private readOnly = false;
  /** Read-only for now: a phone's reading mode, which the user can leave. */
  private reading = false;
  /** Whether edits are refused, for good (`readOnly`) or for now (`reading`). */
  private get viewOnly(): boolean {
    return this.readOnly || this.reading;
  }
  /** Whether the press being handled came from a finger or a pen. */
  private touchPress = false;
  /**
   * Whether the host stores the paragraph fields only a presentation has. A
   * document does not, so a paste into one leaves them behind; kept, they
   * would show until the next read of the shared tree, and to no one else.
   */
  presentation = false;
  /**
   * Link href under the pointer at read-only `mousedown`, resolved back on
   * `mouseup` to open the link on a pure click (no drag). `null` when the
   * press did not land on a link.
   */
  private readOnlyPendingLinkHref: string | null = null;

  private container: HTMLElement;
  private doc: Doc;
  private cursor: Cursor;
  private selection: Selection;
  private getLayout: () => DocumentLayout;
  private getPaginatedLayout: () => PaginatedLayout;
  private getMeasurer: () => TextMeasurer;
  private getCanvasWidth: () => number;
  private getScaleFactor: () => number;
  /** See {@link setContainerRotation}. */
  private containerRotation = 0;
  private getCanvasOffsetTop: () => number;
  private requestRender: () => void;
  /**
   * The host's real layout+paint. `requestRender` is a wrapper around it that
   * holds the call while an undo unit is open — see {@link withUndoUnit}.
   */
  private hostRequestRender: () => void;
  /** Depth of the open {@link withUndoUnit} grouping; 0 outside one. */
  private undoUnitDepth = 0;
  /** A `requestRender()` arrived while an undo unit was open. */
  private renderAfterUndoUnit = false;
  /**
   * Recompute the host's layout WITHOUT painting.
   *
   * The paint can wait for the open undo unit to commit; the *layout* cannot.
   * `getLayout()` returns the host's last computed layout, and the rest of a
   * unit reads it — `blockParentMap` (`isInCell` / `getCellInfo`, which the
   * paste path branches on) and wrap affinity. Before {@link withUndoUnit}
   * held renders, the interior `requestRender()` refreshed both synchronously;
   * this seam keeps that true while the paint stays outside the batch.
   *
   * Optional: a host whose own `requestRender` is already asynchronous (the
   * slides text-box editor rAF-schedules it) never had a fresh layout
   * mid-action to begin with, so leaving it unwired changes nothing there.
   */
  requestLayoutRefresh?: () => void;
  /**
   * Render variant for layout-only changes that do NOT move the caret
   * (e.g. table border resize). The default `requestRender` pulls the
   * cursor into view, which causes the viewport to jump back to the
   * cursor's page when the user resizes a row on a different page than
   * where the caret lives.
   *
   * IMPORTANT: hosts MUST wire this. The fallback to `requestRender`
   * exists only so the editor still functions if the wiring is missed
   * during refactors — but it silently re-introduces the page-snap
   * bug. Treat unset as a wiring error and add the assignment in
   * `editor.ts`.
   */
  requestRenderNoCursorScroll?: () => void;
  /**
   * Render variant for pure caret navigation (arrow keys, Home/End) that
   * moves the cursor/selection without changing any document content. The
   * cached layout is still valid, so this can repaint instead of
   * re-measuring the whole document — the difference between O(1) and
   * O(document) per keypress on a large body.
   *
   * Falls back to `requestRender` when a host does not wire it (e.g. slides
   * text boxes), which is always correct, just not optimized. Only wire it
   * from callsites that are guaranteed not to mutate the document.
   */
  requestCursorRender?: () => void;
  private saveSnapshot: () => void;
  private undoAction: () => void;
  private redoAction: () => void;
  private markDirty: (blockId: string) => void;
  private invalidateLayout: () => void;
  private getHeaderLayout: () => DocumentLayout | null;
  private getFooterLayout: () => DocumentLayout | null;
  /**
   * Optional controller for pending inline style (collapsed-caret toggle).
   * Set via setPendingStyle from the host editor; null in standalone
   * contexts (slides text boxes) where pending behavior is not wired.
   */
  private pending: PendingStyle | null = null;

  /** Callback invoked when Cmd/Ctrl+K is pressed to request link insertion. */
  onLinkRequest?: () => void;

  /** Offered every link that is followed; `true` when the host took it. */
  onFollowLink?: (href: string) => boolean;

  /** Callback invoked when Cmd/Ctrl+F is pressed to open find bar. */
  onFindRequest?: () => void;

  /**
   * Callback invoked when the find & replace chord is pressed (⌘⇧H on a
   * Mac, Ctrl+H elsewhere) to open the find & replace bar.
   */
  onFindReplaceRequest?: () => void;

  /**
   * Callback invoked by Mod+G / Mod+Shift+G to step to the next (`1`) or
   * previous (`-1`) find match. Unset, the chord keeps the browser default.
   */
  onFindStepRequest?: (direction: 1 | -1) => void;

  /**
   * Callback invoked by Mod+Shift+. / Mod+Shift+, to step the selection's
   * font size by `delta`. The host owns the legal size range; unset, the
   * chord is left to the browser.
   */
  onFontSizeStepRequest?: (delta: number) => void;

  /** Callback to update the drag guideline overlay in the editor paint loop. */
  onDragGuideline?: (pos: { x?: number; y?: number } | null) => void;

  /**
   * Optional pre-handler for key events. When set, called at the very
   * top of `handleKeyDown` (after the IME guard). Returning `true` marks
   * the event as fully consumed — the normal text-editor path is
   * skipped. The parent editor uses this to let an active image
   * selection absorb Delete/Backspace/Escape without routing through
   * text editing.
   */
  imageKeyHandler: ((e: KeyboardEvent) => boolean) | null = null;

  /**
   * Reads the parent editor's image selection — an image the user clicked,
   * which is view-local state the text `Selection` knows nothing about. The
   * copy/cut handlers consult it when there is no text selection, so
   * Cmd/Ctrl+C over a selected image writes the image instead of nothing
   * (issue #870). Returns null when no image is selected.
   */
  imageSelectionProvider: (() => { blockId: string; offset: number; image: ImageData } | null) | null = null;

  /**
   * Removes whatever `imageSelectionProvider` reports, as one undo unit.
   * Only `handleCut` calls it; the parent editor owns the deletion because it
   * also owns the selection state that has to be cleared with it.
   */
  imageDeleteHandler: (() => void) | null = null;

  /**
   * Drops the parent editor's image selection without touching the document.
   * `handleCut`'s text path calls it: a text selection and a click-selected
   * image can both be live, and the text path — which wins — deletes text and
   * so shifts the offsets the image selection is expressed in. Left set, it
   * would name whatever inline landed on that offset. `applyPastePlan` calls
   * it for the same reason, on behalf of every paste path. `handleCopy` needs
   * no such call; it mutates nothing.
   */
  imageSelectionClearer: (() => void) | null = null;

  /**
   * The header/footer selection's rects, in the same document space the
   * body's `getSelectionRects` returns. The host paints them (it owns the
   * header/footer geometry), so the hit test asks it rather than redoing
   * the math. Null hosts have no header/footer editing.
   */
  regionCaretProvider: (() => { x: number; y: number; height: number } | undefined) | null = null;
  hfSelectionRectsProvider: (() => Array<{ x: number; y: number; width: number; height: number }>) | null = null;

  /**
   * Optional handler for image files pasted from the clipboard. When
   * set and the paste carries at least one `kind === 'file'` item
   * with an image MIME type, the handler is invoked with the first
   * matching file and the paste is considered fully handled — the
   * existing rich-text paste flow is skipped. When the paste has no
   * image file, the handler is never called and paste proceeds
   * normally.
   */
  imageFilePasteHandler: ((file: File, position: { blockId: string; offset: number }) => void) | null = null;

  /**
   * Optional busy-indicator hook for pastes big enough to block the tab for a
   * perceptible time. Called before the payload is parsed or written; the host
   * paints whatever it wants (a toast) and returns a dismiss function the
   * editor calls when the paste is done.
   *
   * It takes no size argument on purpose — nothing countable in document terms
   * exists this early, and parsing first to get one would put half the freeze
   * ahead of the indicator. It is indeterminate because the work it covers is
   * a handful of synchronous store writes with no interruption point, not
   * because there is a single transaction underneath — reporting a fraction
   * would mean splitting those writes into many, which is the cost this whole
   * change removed.
   *
   * The editor waits for a painted frame after invoking this — a host that
   * paints without one would show nothing, since what follows is synchronous.
   *
   * Left unset (slides text boxes, tests) the whole path stays synchronous.
   */
  largePasteHandler: (() => () => void) | null = null;

  /**
   * True only across the one macrotask a large paste yields so its busy
   * indicator can paint. Input queued behind the paste would otherwise run
   * against a caret the pending write is about to move, so the mutating
   * handlers drop events while it is set.
   */
  private pasting = false;

  /**
   * Set by `dispose()`. Read by the two writes that can outlive the editor:
   * the deferred paste job, scheduled a frame ahead, and the Cmd+Shift+V
   * clipboard read, which resumes whenever the browser answers it. The host
   * may unmount in between either.
   */
  private disposed = false;

  /**
   * Optional hover pre-handler invoked inside `handleMouseMove` right
   * before the default `setCanvasCursor('text')` call. Returning
   * `true` signals that the image overlay owns the cursor for this
   * pointer position (e.g. hovering a resize handle) — the text
   * cursor reset is skipped so the resize cursor stays visible.
   * Returning `false` falls through to the normal text-cursor path.
   */
  imageHoverHandler: ((e: MouseEvent) => boolean) | null = null;

  /** Callback invoked when edit context changes (body/header/footer). */
  private editContextChangeCallback?: (context: EditContext) => void;

  /** Listeners notified when an IME composition session starts. */
  private compositionStartListeners: Array<(startPos: DocPosition) => void> = [];

  /** Listeners notified when an IME composition session ends. */
  private compositionEndListeners: Array<() => void> = [];

  /**
   * Optional cursor-style target. When set, `setCanvasCursor` writes the
   * CSS cursor on this element directly. When unset, the editor falls
   * back to a `canvas[data-role="doc-canvas"]` query inside its
   * container — the long-standing behaviour that `initialize` (the
   * full-document factory) relies on.
   *
   * The slides-friendly `initializeTextBox` factory passes its
   * per-textbox canvas here so multiple text-boxes can coexist on the
   * same slide without fighting over the `[data-role="doc-canvas"]`
   * selector.
   */
  private cursorTarget: HTMLElement | null = null;

  getBorderDragState(): BorderDragState | null {
    return this.borderDragState;
  }

  getEditContext(): EditContext {
    return this.editContext;
  }

  getHFActivePageIndex(): number {
    return this.doc.editPageIndex;
  }

  /**
   * Which page's header/footer the caret is in. Production sets this from the
   * double-click that entered the region (see `onPointerDown`); this setter
   * exists so a test can reach page 2 without a synthetic pointer against a
   * real page rectangle.
   */
  setHFActivePageIndex(index: number): void {
    this.doc.editPageIndex = index;
  }

  setEditContext(context: EditContext): void {
    const prev = this.editContext;
    this.editContext = context;
    this.doc.editContext = context;
    if (prev !== context) this.editContextChangeCallback?.(context);
  }

  onEditContextChange(cb: (context: EditContext) => void): void {
    this.editContextChangeCallback = cb;
  }

  // ─── Format painter ────────────────────────────────────────────────────────
  // The buffer itself is driven from two places — the Mod+Alt+C /
  // Cmd/Ctrl+Alt+V key handlers and (through `EditorAPI`) a toolbar toggle —
  // so the four operations live here rather than inline in `handleKeyDown`,
  // and every mutation notifies listeners. A toolbar button that did not see
  // the keyboard's writes would render an "off" state over a held format.

  /**
   * Pick up the inline format at the caret (Mod+Alt+C). Replaces any
   * previously held format.
   */
  copyFormat(): void {
    this.styleBuffer = this.captureFormatAtCursor(this.formatSourcePosition());
    this.notifyCopiedFormatChange();
  }

  /**
   * Where the painter reads the format from: the first *selected* character
   * when there is a selection, else the caret.
   *
   * `this.cursor.position` sits at the selection's focus, so a right-to-left
   * drag would otherwise pick up the run immediately before the highlighted
   * text — the user sees one format highlighted and copies another. The `+1`
   * is what makes it the first selected character rather than the boundary:
   * `caretInlineStyle` resolves an offset that sits exactly between two runs
   * to the *preceding* one (correct for a caret, wrong for a range whose
   * first character belongs to the following run).
   *
   * Two cases the bare `+1` got wrong, both of them the very bug it exists to
   * prevent, wearing a different hat:
   *
   *  - **A selection starting at a block's end.** Dragging from the end of
   *    one paragraph into the next leaves `start.offset === len`, so `+1`
   *    lands past every run; `caretInlineStyle` falls through to the block's
   *    *last* run — the run immediately before the selection. Nothing in that
   *    block is selected at all, so the source is the first block after it
   *    that has text.
   *  - **A table cell rectangle.** `normalizeRange` orders the row/column
   *    indices of a cell rectangle but passes `start`/`end` through as the
   *    raw anchor and focus, so a rectangle dragged up-and-left reads the
   *    cell the user finished on. Worse, for a down-left drag the rectangle's
   *    first cell is neither endpoint. The ordered rectangle already names
   *    the right cell, so read from that instead of from either endpoint.
   */
  private formatSourcePosition(): DocPosition {
    const layout = this.getActiveLayout();
    // Bounded: this only picks a cell to *read* a style from, and it runs on
    // every toolbar refresh — i.e. per keystroke — over a table a peer sized.
    // A rectangle that stopped growing early names a different cell of the
    // same selection, which is a different seed style at worst, never a write.
    const normalized = this.selection.getNormalizedRange(
      layout,
      MAX_MERGE_EXPANSION_CELLS,
    );
    if (!normalized) return this.cursor.position;

    // A cell rectangle's first cell is (start.rowIndex, start.colIndex) of
    // the *ordered* rectangle, which is independent of drag direction.
    const rect = normalized.tableCellRange;
    if (rect) {
      const table = this.doc.findBlock(rect.blockId)?.tableData;
      const cell = table?.rows[rect.start.rowIndex]?.cells[rect.start.colIndex];
      const first = cell?.blocks.find((b) => getBlockTextLength(b) > 0)
        ?? cell?.blocks[0];
      if (first) return { blockId: first.id, offset: 1 };
    }

    const startBlock = this.doc.findBlock(normalized.start.blockId);
    const startLen = startBlock ? getBlockTextLength(startBlock) : 0;
    if (normalized.start.offset < startLen) {
      return {
        blockId: normalized.start.blockId,
        offset: normalized.start.offset + 1,
      };
    }

    // The selection starts past the last character of its start block, so
    // that block contributes nothing to it. Walk forward to the first block
    // that actually holds selected text, stopping at the selection's end.
    const blocks = this.doc.getContextBlocks();
    const startIdx = blocks.findIndex((b) => b.id === normalized.start.blockId);
    const endIdx = blocks.findIndex((b) => b.id === normalized.end.blockId);
    if (startIdx !== -1 && endIdx >= startIdx) {
      for (let i = startIdx + 1; i <= endIdx; i++) {
        if (getBlockTextLength(blocks[i]) > 0) {
          return { blockId: blocks[i].id, offset: 1 };
        }
      }
    }

    // Nothing selected carries text (an empty block, or a selection the
    // layout cannot place). The block's own last run is the honest answer.
    return { blockId: normalized.start.blockId, offset: normalized.start.offset };
  }

  /**
   * Apply the held format to the current selection (Cmd/Ctrl+Alt+V), as one
   * undo step. Returns whether anything was written — nothing is held, or
   * nothing is selected, is a silent no-op.
   *
   * The buffer deliberately survives the write: the keyboard flow lets one
   * pick-up be pasted onto several selections in a row. Callers that want
   * single-shot semantics call `clearCopiedFormat()` afterwards.
   */
  pasteFormat(): boolean {
    // View-only mode: block the programmatic write, the same way
    // `insertText()` does. The keydown handler already returns early in
    // read-only and `initialize()` neuters the `EditorAPI` entry point, but
    // this class is publicly exported and the guard belongs on the mutator
    // rather than on each of its call sites.
    if (this.viewOnly) return false;
    if (!this.styleBuffer) return false;
    if (!this.selection.hasSelection() || !this.selection.range) return false;
    this.saveSnapshot();
    // Through the shared write path so a cell rectangle restyles the
    // selected cells, not the whole table.
    this.applyStyleToSelection(this.selection.range, this.styleBuffer);
    return true;
  }

  /** Discard the held format. No-op when nothing is held. */
  clearCopiedFormat(): void {
    if (this.styleBuffer === null) return;
    this.styleBuffer = null;
    this.notifyCopiedFormatChange();
  }

  /** Is a format currently held by the painter? */
  hasCopiedFormat(): boolean {
    return this.styleBuffer !== null;
  }

  /**
   * Register a listener fired whenever the held format is picked up or
   * discarded. Returns an unsubscribe function.
   */
  onCopiedFormatChange(cb: () => void): () => void {
    this.copiedFormatListeners.push(cb);
    return () => {
      const i = this.copiedFormatListeners.indexOf(cb);
      if (i !== -1) this.copiedFormatListeners.splice(i, 1);
    };
  }

  private notifyCopiedFormatChange(): void {
    for (const cb of [...this.copiedFormatListeners]) cb();
  }

  onCompositionStart(cb: (startPos: DocPosition) => void): void {
    this.compositionStartListeners.push(cb);
  }

  onCompositionEnd(cb: () => void): void {
    this.compositionEndListeners.push(cb);
  }

  /**
   * Replace the cached composition start position. The collaboration layer
   * calls this after a remote change so that subsequent composition input
   * lands at the resolved (drift-corrected) offset.
   */
  setCompositionStartPosition(pos: DocPosition): void {
    if (!this.composition.active) return;
    const prevBlockId = this.composition.startPosition.blockId;
    this.composition.startPosition = { ...pos };
    // Move the caret back to the end of the composing text (start + length).
    // A remote change first restores the local cursor to the *clamped* model
    // position (the composing text isn't in the model, so the clamp lands it
    // before the preview); without this the caret would sit in front of the
    // injected composing run while the preview renders after it.
    const caretPos = this.composingEndPos(pos, this.composition.composingText);
    this.cursor.moveTo(caretPos, this.getWrapAffinity(caretPos));
    // Re-publish the view-local composing injection at the corrected
    // position so the preview does not render at the stale offset until the
    // next input event. Mark both the old and new block dirty so the old
    // block sheds its injection and the new one picks it up.
    this.markDirty(prevBlockId);
    this.markDirty(pos.blockId);
    this.emitComposingContext();
    this.requestRender();
  }

  isComposing(): boolean {
    return this.composition.active;
  }

  /**
   * Position at the end of composing text that starts at `start` — i.e.
   * where the caret sits while a composition of `text` is in progress (or
   * just after it commits). Centralises the `start + length` offset math
   * shared by the browser-IME and software-Hangul paths.
   */
  private composingEndPos(start: DocPosition, text: string): DocPosition {
    return { blockId: start.blockId, offset: start.offset + text.length };
  }

  /**
   * Set the element whose CSS `cursor` style the text editor mutates
   * during hover (text / col-resize / row-resize). When unset the
   * editor falls back to its container's `canvas[data-role="doc-canvas"]`
   * descendant — preserving the existing `initialize` factory's
   * behaviour. Slides text-boxes call this with their per-textbox
   * canvas so each text-box owns its own cursor style.
   */
  setCursorTarget(el: HTMLElement | null): void {
    this.cursorTarget = el;
  }

  /** CSS rotation (radians) of the container, taken out of pointer positions. */
  setContainerRotation(rotation: number): void {
    this.containerRotation = rotation;
  }

  /**
   * Wire in the pending-style controller. When set, the editor will
   * apply a recorded pending inline style to text inserted at the
   * matching anchor and clear it on non-typing caret moves.
   */
  setPendingStyle(pending: PendingStyle): void {
    this.pending = pending;
  }

  /**
   * Wrap `doc.insertText` with pending-style consume. After every
   * insert, if a pending style is anchored at the insertion point,
   * apply it to the just-inserted range and advance the anchor.
   * Anchor-mismatch inserts clear the pending state automatically.
   */
  private docInsertText(pos: DocPosition, data: string): void {
    const before = pos.offset;
    const blockId = pos.blockId;
    this.doc.insertText(pos, data);
    this.pending?.consumeForInsert(blockId, before, before + data.length);
  }

  /**
   * Wrap `doc.deleteText`. By default clears pending — backspace,
   * word-delete, and selection-delete are non-typing edits that
   * should drop the pending state. IME composing cycles pass
   * `{ keepPending: true }` so the anchor is rewound to track the
   * delete-then-reinsert pattern instead.
   */
  private docDeleteText(
    pos: DocPosition,
    n: number,
    opts?: { keepPending?: boolean },
  ): void {
    if (opts?.keepPending) {
      this.pending?.rewindAnchor(pos.blockId, n);
    } else {
      this.pending?.clear();
    }
    this.doc.deleteText(pos, n);
  }

  /**
   * Wrap `doc.splitBlock`. Pending state is preserved across Enter
   * splits — the anchor is rebound to the new block at offset 0 so
   * the first character typed in the new block still picks up the
   * pending style.
   */
  private docSplitBlock(blockId: string, offset: number): string {
    const newBlockId = this.doc.splitBlock(blockId, offset);
    this.pending?.rebindAnchor(newBlockId);
    return newBlockId;
  }

  private setCanvasCursor(cursor: string): void {
    const target = this.cursorTarget
      ?? (this.container.querySelector('canvas[data-role="doc-canvas"]') as HTMLCanvasElement | null);
    if (target) target.style.cursor = cursor;
  }

  constructor(
    container: HTMLElement,
    doc: Doc,
    cursor: Cursor,
    selection: Selection,
    getLayout: () => DocumentLayout,
    getPaginatedLayout: () => PaginatedLayout,
    getMeasurer: () => TextMeasurer,
    getCanvasWidth: () => number,
    getScaleFactor: () => number,
    getCanvasOffsetTop: () => number,
    requestRender: () => void,
    saveSnapshot: () => void,
    undoAction: () => void,
    redoAction: () => void,
    markDirty: (blockId: string) => void,
    invalidateLayout: () => void,
    getHeaderLayout?: () => DocumentLayout | null,
    getFooterLayout?: () => DocumentLayout | null,
    readOnly: boolean = false,
  ) {
    this.readOnly = readOnly;
    this.container = container;
    this.doc = doc;
    this.cursor = cursor;
    this.selection = selection;
    this.getLayout = getLayout;
    this.getPaginatedLayout = getPaginatedLayout;
    this.getMeasurer = getMeasurer;
    this.getCanvasWidth = getCanvasWidth;
    this.getScaleFactor = getScaleFactor;
    this.getCanvasOffsetTop = getCanvasOffsetTop;
    this.hostRequestRender = requestRender;
    // Every internal `requestRender()` goes through this wrapper so an undo
    // unit can hold layout and paint until its batch has committed. See
    // {@link withUndoUnit}.
    this.requestRender = () => {
      if (this.undoUnitDepth > 0) {
        this.renderAfterUndoUnit = true;
        // Paint later, measure now — the remainder of the unit reads
        // `getLayout()`. See {@link requestLayoutRefresh}.
        this.requestLayoutRefresh?.();
        return;
      }
      this.hostRequestRender();
    };
    this.saveSnapshot = saveSnapshot;
    this.undoAction = undoAction;
    this.redoAction = redoAction;
    this.markDirty = markDirty;
    this.invalidateLayout = invalidateLayout;
    this.getHeaderLayout = getHeaderLayout ?? (() => null);
    this.getFooterLayout = getFooterLayout ?? (() => null);
    this.textarea = document.createElement('textarea');
    // Keep textarea within the viewport (not off-screen) so iOS IME works
    // correctly. font-size:16px prevents iOS auto-zoom on focus.
    // Use position:fixed so the browser never scrolls the container
    // to bring the textarea into view when text is entered.
    this.textarea.style.cssText =
      'position:fixed;top:0;left:0;width:1px;height:1px;' +
      'font-size:16px;opacity:0;border:0;padding:0;margin:0;' +
      'resize:none;overflow:hidden;';
    // The document's own input: a host's zoom shortcuts (which skip text
    // entry outside a `[data-zoom-surface]`) still zoom from here, while
    // the host's own inputs in the same container keep the browser's keys.
    this.textarea.dataset.zoomSurface = '';
    // An invisible input proxy: the OS must not rewrite what passes through
    // it (macOS smart quotes, autocorrect, auto-capitalisation) or draw
    // squiggles nobody can see — the canvas runs its own spellchecker. IME
    // composition is unaffected.
    this.textarea.spellcheck = false;
    this.textarea.setAttribute('autocorrect', 'off');
    this.textarea.setAttribute('autocapitalize', 'off');
    this.textarea.setAttribute('autocomplete', 'off');
    this.syncInputMode();
    container.appendChild(this.textarea);

    this.textarea.addEventListener('input', this.handleInput);
    this.textarea.addEventListener('keydown', this.handleKeyDown);
    this.textarea.addEventListener('compositionstart', this.handleCompositionStart);
    this.textarea.addEventListener('compositionend', this.handleCompositionEnd);
    this.textarea.addEventListener('copy', this.handleCopy);
    this.textarea.addEventListener('cut', this.handleCut);
    this.textarea.addEventListener('paste', this.handlePaste);
    container.addEventListener('mousedown', this.handleMouseDown);
    container.addEventListener('mousemove', this.handleMouseMove);
    container.addEventListener('mouseup', this.handleMouseUp);
  }

  focus(): void {
    // The paint pass scrolls the caret into view; the browser's own reveal
    // would move the page under the software keyboard.
    this.textarea.focus({ preventScroll: true });
  }

  blur(): void {
    this.textarea.blur();
  }

  /** Enter or leave reading mode: edits refused, taps never take focus. */
  setReading(reading: boolean): void {
    this.reading = reading;
    this.borderDragState = null;
    this.syncInputMode();
  }

  /** Focus without edits (copy from a menu) must not raise the keyboard. */
  private syncInputMode(): void {
    this.textarea.inputMode = this.viewOnly ? 'none' : '';
  }

  /** Whether the last press came from a finger or a pen. */
  isTouchPress(): boolean {
    return this.touchPress;
  }

  /**
   * Copy the selection from a menu. WebKit runs `execCommand('copy')` only
   * over a real selection, so the hidden textarea lends it one;
   * `handleCopy` writes what is actually copied.
   */
  copySelection(): void {
    // With nothing to copy, the lent space itself would reach the clipboard.
    if (!this.selection.hasSelection() && !this.imageSelectionProvider?.()) return;
    const hadFocus = document.activeElement === this.textarea;
    this.focus();
    if (!this.composition.active) {
      this.textarea.value = ' ';
      this.textarea.select();
    }
    try {
      document.execCommand('copy');
    } finally {
      if (!this.composition.active) this.textarea.value = '';
      if (this.reading && !hadFocus) this.blur();
    }
  }

  /**
   * Register focus/blur callbacks on the hidden textarea.
   */
  onFocusChange(onFocus: () => void, onBlur: () => void): void {
    this.handleFocus = onFocus;
    this.handleBlur = onBlur;
    this.textarea.addEventListener('focus', this.handleFocus);
    this.textarea.addEventListener('blur', this.handleBlur);
  }

  // --- IME Composition handlers ---

  /**
   * Push the current view-local composing text (browser IME or software
   * Hangul) to the editor so it can be injected into the layout. Emits
   * `null` when there is nothing composing, clearing any injection.
   */
  private emitComposingContext(): void {
    if (!this.onComposingContextChange) return;
    if (this.composition.active && this.composition.composingText.length > 0) {
      this.onComposingContextChange({
        blockId: this.composition.startPosition.blockId,
        offset: this.composition.startPosition.offset,
        text: this.composition.composingText,
      });
    } else if (this.hangulComposingText.length > 0) {
      this.onComposingContextChange({
        blockId: this.hangulStartPos.blockId,
        offset: this.hangulStartPos.offset,
        text: this.hangulComposingText,
      });
    } else {
      this.onComposingContextChange(null);
    }
  }

  /**
   * Programmatically insert plain text at the current caret position.
   * Used by slides' type-to-edit entry to forward the printable key that
   * triggered the edit into the freshly mounted text-box, replacing the
   * earlier textarea + synthetic-input dispatch (which was brittle to
   * future inputType gating and could erroneously route a lone Hangul
   * jamo through the software composition assembler).
   *
   * Behaviour matches `handleInput`'s non-composition, non-jamo path:
   * flushes any pending Hangul preview, snapshots for undo, deletes the
   * current selection, inserts, advances the caret, marks the block dirty,
   * and requests a render. Auto-link / markdown auto-convert are skipped
   * because this path serves programmatic injection, not real typing.
   */
  insertText(text: string): void {
    if (text === '') return;
    // View-only mode: block programmatic text injection, mirroring handleInput.
    if (this.viewOnly) return;
    this.flushHangul();
    this.saveSnapshot();
    // Delete + insert are one undo unit, as on the keyboard path.
    this.withUndoUnit(() => {
      this.deleteSelection();
      const pos = this.cursor.position;
      const blockId = pos.blockId;
      this.docInsertText(pos, text);
      const newPos = { blockId, offset: pos.offset + text.length };
      this.markDirty(blockId);
      this.cursor.moveTo(newPos, this.getWrapAffinity(newPos));
      this.requestRender();
    });
  }

  /**
   * Abort any in-progress IME composition — used on blur, where a
   * `compositionend` is not guaranteed to fire. Commits the currently
   * visible composing text (so an in-progress character is not lost) and
   * clears the view-local layout injection so no ghost text is left
   * rendered. A no-op when nothing is composing; normally `compositionend`
   * fires before blur and this finds nothing to do.
   */
  cancelComposition(): void {
    // Software Hangul: flush commits the in-progress syllable and clears
    // its view-local preview (and already emits + re-renders).
    if (this.hangulAssembler.isComposing) {
      this.flushHangul();
    }
    if (!this.composition.active) return;
    const { startPosition, composingText } = this.composition;
    this.composition.active = false;
    this.composition.composingText = '';
    if (composingText.length > 0) {
      // Commit the visible preview (no compositionend e.data is available
      // here) as a single insert → one undo unit.
      this.docInsertText(startPosition, composingText);
      const endPos = this.composingEndPos(startPosition, composingText);
      this.markDirty(startPosition.blockId);
      this.cursor.moveTo(endPos, this.getWrapAffinity(endPos));
    }
    // Drop the now-committed preedit from the hidden textarea so a later
    // non-IME `input` (after refocus) doesn't re-read and reinsert it.
    this.textarea.value = '';
    this.emitComposingContext();
    // Notify listeners that composition ended so the collaboration layer
    // clears its cached composition-start anchor (otherwise a blur-aborted
    // composition leaves a stale anchor behind).
    for (const cb of this.compositionEndListeners) cb();
    this.requestRender();
  }

  private handleCompositionStart = (): void => {
    // View-only mode: never begin a composition so no IME text is committed
    // on compositionend (its `active` guard then makes the end a no-op).
    if (this.viewOnly) return;
    // A large paste is mid-yield; its write owns the caret. See `pasting`.
    // The `handleKeyDown` guard does not cover this: an IME dispatches
    // keydown with keyCode 229 and `preventDefault()` on it does not
    // suppress the composition, so without this a CJK keystroke landing in
    // the gap would `deleteSelection()` the range the paste is about to
    // replace and then commit its character at a stale position.
    if (this.pasting) return;
    // Cancel any pending post-compositionend ignore — a new composition is
    // starting (e.g. syllable boundary in Korean: compositionend → compositionstart).
    this.ignoreInputUntilNextTick = false;
    this.saveSnapshot();
    // A selection present at composition start is deleted here as its own
    // edit (its own undo unit); the composed character commits as a second
    // unit on compositionend. See docs-ime-undo-history.md Open Question #1.
    this.deleteSelection();
    const startPosition: DocPosition = { ...this.cursor.position };
    this.composition = {
      active: true,
      startPosition,
      composingText: '',
    };
    for (const cb of this.compositionStartListeners) cb({ ...startPosition });
  };

  private handleCompositionEnd = (e: CompositionEvent): void => {
    if (!this.composition.active) return;

    // Use e.data (reliable across all browsers) as the source of truth for
    // the final committed text, replacing whatever the input events put in
    // the model during composition. This corrects any drift caused by
    // browser-specific textarea.value quirks (e.g. accumulation on iOS).
    const finalText = e.data || '';
    const { startPosition } = this.composition;

    // Interim composing text was never written to the model (it was only
    // injected into the layout for rendering), so there is nothing to
    // delete first. Commit the final text in a single insert → exactly one
    // doc.update() → one Yorkie undo unit. This is the issue #318 fix.
    if (finalText.length > 0) {
      this.docInsertText(startPosition, finalText);
    }
    const endPos = this.composingEndPos(startPosition, finalText);

    // Clear the view-local composing state and its layout injection before
    // re-render so the block lays out from the now-committed model text.
    this.composition.active = false;
    this.composition.composingText = '';
    this.emitComposingContext();

    this.markDirty(startPosition.blockId);
    this.cursor.moveTo(endPos, this.getWrapAffinity(endPos));

    for (const cb of this.compositionEndListeners) cb();
    this.requestRender();

    // Ignore ALL input events fired synchronously after compositionend.
    // A microtask runs after the current task completes, so every
    // post-compositionend input event (some browsers fire >1) is skipped.
    this.ignoreInputUntilNextTick = true;
    queueMicrotask(() => {
      this.ignoreInputUntilNextTick = false;
      // Only clear textarea if no new composition started in the meantime
      // (at a syllable boundary, compositionstart fires before this microtask).
      if (!this.composition.active) {
        this.textarea.value = '';
      }
    });
  };

  // --- Event handlers ---

  private handleInput = (): void => {
    // View-only mode: never write to the model. Drop whatever the browser
    // put in the hidden textarea (e.g. a stray keystroke while focused for
    // copy) so nothing is inserted.
    if (this.viewOnly) {
      this.textarea.value = '';
      return;
    }
    // A large paste is mid-yield; its write owns the caret. See `pasting`.
    if (this.pasting) {
      this.textarea.value = '';
      return;
    }
    // Ignore all input events fired synchronously after compositionend
    if (this.ignoreInputUntilNextTick) return;

    // Non-editable blocks: create a paragraph and continue input there
    const currentBlock = this.doc.getBlock(this.cursor.position.blockId);
    if (currentBlock.type === 'horizontal-rule' || currentBlock.type === 'page-break') {
      this.ensureEditableBlock();
    }

    if (this.composition.active) {
      // Browser IME path: read textarea.value which contains the current
      // composing text as managed by the browser's native IME system.
      // The interim text is kept view-local (injected into the layout for
      // rendering) and is NOT written to the model, so it produces no undo
      // units; only the final compositionend commit does. (issue #318)
      const newText = this.textarea.value;
      const { startPosition } = this.composition;

      this.composition.composingText = newText;
      const compPos = this.composingEndPos(startPosition, newText);
      this.markDirty(startPosition.blockId);
      this.emitComposingContext();
      this.cursor.moveTo(compPos, this.getWrapAffinity(compPos));
      this.requestRender();
      return;
    }

    const data = this.textarea.value;
    this.textarea.value = '';
    if (!data) return;

    // Software Hangul assembly: when the browser sends raw jamo without
    // composition events (Mobile Safari), assemble them into syllables.
    if (data.length === 1 && isJamo(data)) {
      const result = this.hangulAssembler.feed(data);
      this.applyHangulResult(result);
      return;
    }

    // Non-jamo input: flush any pending Hangul composition first
    this.flushHangul();

    this.saveSnapshot();
    // Typing over a selection is ONE user action: the delete and the insert
    // that replaces it are one undo unit. Before this, a select-all over a
    // ~100-paragraph document cost ~102 units and blew past Yorkie's 50-entry
    // cap, losing the tail of the document for good (issue #1045).
    // `saveSnapshot()` stays above the unit — see `withUndoUnit`.
    this.withUndoUnit(() => {
      this.deleteSelection();
      const blockId = this.cursor.position.blockId;

      // A space typed right at the end of a hyperlink should exit link
      // formatting rather than silently extending it into the space and
      // whatever is typed after.
      if (data === ' ') {
        this.exitLinkIfAtTrailingEdge(this.cursor.position);
      }
      this.docInsertText(this.cursor.position, data);
      const newPos = {
        blockId: this.cursor.position.blockId,
        offset: this.cursor.position.offset + data.length,
      };
      this.markDirty(blockId);
      // Markdown-style auto-conversion: check after each space
      if (data === ' ' && this.tryAutoConvert(blockId)) {
        this.requestRender();
        return;
      }
      // URL auto-detection: after typing a space, check if the preceding token
      // is a URL and convert it to a hyperlink.
      if (data === ' ') {
        this.tryAutoLinkBeforeCursor(blockId, newPos.offset - 1);
      }
      this.cursor.moveTo(newPos, this.getWrapAffinity(newPos));
      this.requestRender();
    });
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.shiftHeld = e.shiftKey;
    // Don't intercept keys during IME composition (keyCode 229 covers the
    // keydown that starts or ends one, which `isComposing` misses)
    if (this.composition.active || isImeKeyEvent(e)) return;

    // A large paste is mid-yield; its write owns the caret. See `pasting`.
    if (this.pasting) {
      e.preventDefault();
      return;
    }

    // Image selection consumes certain keys (Delete / Backspace / Escape)
    // before the text-editor path sees them. For any other key, the
    // handler clears the image selection and returns false so the event
    // continues to the text editor — this matches Google Docs where
    // typing while an image is selected replaces the image with text.
    if (this.imageKeyHandler && this.imageKeyHandler(e)) {
      return;
    }

    // Guard: if the cursor references a block that no longer exists
    // (e.g. deleted by a remote collaborator), reset to the first block.
    if (!this.doc.findBlock(this.cursor.position.blockId)) {
      this.pending?.clear();
      const blocks = this.doc.getContextBlocks();
      if (blocks.length > 0) {
        this.cursor.moveTo({ blockId: blocks[0].id, offset: 0 });
        this.selection.setRange(null);
        this.invalidateLayout();
        this.requestRender();
      }
      return;
    }

    const { metaKey, shiftKey } = e;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const mod = isModPressed(e, isMac);
    // Word-level modifier: Option on Mac, Ctrl on Windows/Linux
    const wordMod = isMac ? e.altKey : e.ctrlKey;
    const chord = matchDocsKeyCommand(e, isMac);

    // View-only mode: permit caret navigation, select-all, and find; let
    // plain Cmd/Ctrl+C fall through to the browser `copy` event (handleCopy
    // stays enabled). Everything else — typing, deletion, formatting,
    // undo/redo, paste — is a no-op so the document can't be mutated.
    if (this.viewOnly) {
      const isNav =
        key === 'ArrowLeft' || key === 'ArrowRight' ||
        key === 'ArrowUp' || key === 'ArrowDown' ||
        key === 'Home' || key === 'End';
      if (!isNav) {
        if (chord?.readOnly && this.runKeyCommand(chord.command)) {
          e.preventDefault();
        }
        // Plain Cmd/Ctrl+C is intentionally not preventDefault-ed here so
        // the browser fires the `copy` event handled by handleCopy.
        return;
      }
      // Navigation keys fall through to the shared switch below.
    }

    // Flush software Hangul composition before processing special keys
    if (this.hangulAssembler.isComposing) {
      if (key === 'Backspace' || key === 'Delete' || key === 'Enter' ||
          key.startsWith('Arrow') || key === 'Home' || key === 'End' ||
          key === 'Escape' || mod) {
        this.flushHangul();
      }
    }

    if (key === 'Escape' && this.editContext === 'footnote') {
      this.leaveFootnote();
      e.preventDefault();
      return;
    }

    // Escape exits header/footer editing
    if (key === 'Escape' && this.editContext !== 'body') {
      this.setEditContext('body');
      const bodyBlocks = this.doc.document.blocks;
      if (bodyBlocks.length > 0) {
        this.cursor.moveTo({ blockId: bodyBlocks[0].id, offset: 0 });
      }
      this.selection.setRange(null);
      this.invalidateLayout();
      this.requestRender();
      e.preventDefault();
      return;
    }

    // Chords (see `keymap.ts`). A command that declines — paste-as-plain
    // waiting for the native `paste` event, a host hook nobody wired — keeps
    // the browser default.
    if (chord) {
      if (this.runKeyCommand(chord.command)) e.preventDefault();
      return;
    }

    switch (key) {
      case 'Backspace':
        e.preventDefault();
        if (isMac && metaKey) {
          this.handleLineBackspace();
        } else if (wordMod) {
          this.handleWordBackspace();
        } else {
          this.handleBackspace();
        }
        break;
      case 'Delete':
        e.preventDefault();
        if (wordMod) {
          this.handleWordDelete();
        } else {
          this.handleDelete();
        }
        break;
      case 'Enter':
        // Mod+Enter (page break) and Shift+Enter (soft break) are chords.
        e.preventDefault();
        this.handleEnter();
        break;
      case 'Tab':
        e.preventDefault();
        this.handleTab(shiftKey);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (isMac && metaKey) {
          this.handleHome(shiftKey);
        } else {
          this.handleArrow('left', shiftKey, wordMod);
        }
        break;
      case 'ArrowRight':
        e.preventDefault();
        if (isMac && metaKey) {
          this.handleEnd(shiftKey);
        } else {
          this.handleArrow('right', shiftKey, wordMod);
        }
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (isMac && metaKey) {
          this.handleDocStart(shiftKey);
        } else {
          this.handleArrow('up', shiftKey, wordMod);
        }
        break;
      case 'ArrowDown':
        e.preventDefault();
        if (isMac && metaKey) {
          this.handleDocEnd(shiftKey);
        } else {
          this.handleArrow('down', shiftKey, wordMod);
        }
        break;
      case 'Home':
        e.preventDefault();
        if (mod) {
          this.handleDocStart(shiftKey);
        } else {
          this.handleHome(shiftKey);
        }
        break;
      case 'End':
        e.preventDefault();
        if (mod) {
          this.handleDocEnd(shiftKey);
        } else {
          this.handleEnd(shiftKey);
        }
        break;
    }
  };

  /**
   * Run a chord's command. Returns whether it consumed the key — false
   * leaves the browser default alone.
   */
  private runKeyCommand(command: DocsKeyCommand): boolean {
    switch (command) {
      case 'selectAll':
        this.selectAll();
        return true;
      case 'find':
        this.onFindRequest?.();
        return true;
      case 'findReplace':
        // View-only has no replace: answer with plain find.
        if (this.viewOnly) this.onFindRequest?.();
        else this.onFindReplaceRequest?.();
        return true;
      case 'findNext':
      case 'findPrevious':
        if (!this.onFindStepRequest) return false;
        this.onFindStepRequest(command === 'findNext' ? 1 : -1);
        return true;
      case 'undo':
        this.undoAction();
        return true;
      case 'redo':
        this.redoAction();
        return true;
      case 'copyFormat':
        this.copyFormat();
        return true;
      case 'pasteFormat':
        this.pasteFormat();
        return true;
      case 'pastePlain':
        // The native `paste` event follows; `shiftHeld` (set at the top of
        // handleKeyDown) makes `handlePaste` drop the rich formats. Reading
        // the clipboard here instead would cost a permission prompt.
        return false;
      case 'bold':
        this.toggleStyle({ bold: true });
        return true;
      case 'italic':
        this.toggleStyle({ italic: true });
        return true;
      case 'underline':
        this.toggleStyle({ underline: true });
        return true;
      case 'strikethrough':
        this.toggleStyle({ strikethrough: true });
        return true;
      case 'superscript':
        this.toggleStyle({ superscript: true });
        return true;
      case 'subscript':
        this.toggleStyle({ subscript: true });
        return true;
      case 'fontSizeUp':
      case 'fontSizeDown':
        if (!this.onFontSizeStepRequest) return false;
        this.onFontSizeStepRequest(command === 'fontSizeUp' ? 1 : -1);
        return true;
      case 'link':
        this.onLinkRequest?.();
        return true;
      case 'clearFormatting':
        this.clearFormatting();
        return true;
      case 'alignLeft':
        this.handleAlign('left');
        return true;
      case 'alignCenter':
        this.handleAlign('center');
        return true;
      case 'alignRight':
        this.handleAlign('right');
        return true;
      case 'justify':
        this.handleAlign('justify');
        return true;
      case 'orderedList':
        this.toggleList('ordered');
        return true;
      case 'unorderedList':
        this.toggleList('unordered');
        return true;
      case 'outdent':
        this.handleOutdent();
        return true;
      case 'indent':
        this.handleIndent();
        return true;
      case 'paragraph':
        this.setSelectionBlockType('paragraph');
        return true;
      case 'heading1':
      case 'heading2':
      case 'heading3':
      case 'heading4':
      case 'heading5':
      case 'heading6': {
        const level = Number(command.slice('heading'.length)) as HeadingLevel;
        // Like Google Docs: the chord toggles off only when every selected
        // block is already at that level; a mixed selection all becomes it.
        if (allBlocksAtHeadingLevel(this.walkSelection, level)) this.setSelectionBlockType('paragraph');
        else this.setSelectionBlockType('heading', { headingLevel: level });
        return true;
      }
      case 'pageBreak':
        // No page breaks in header/footer
        if (this.editContext === 'body') this.handlePageBreak();
        return true;
      case 'softBreak':
        this.handleSoftBreak();
        return true;
      case 'footnote':
        this.insertFootnote();
        return true;
    }
  }

  /** The notes `blocks` refer to, for the clipboard. */
  private footnotesOf(blocks: Block[]): Footnote[] {
    const ids = new Set(footnoteIds(blocks));
    return ids.size === 0 ? [] : shownFootnotes(this.doc.document).filter(({ id }) => ids.has(id));
  }

  /**
   * Pasted `blocks` with notes of their own: a copy of each, since two
   * references to one note would share its text. Only the body can refer to one.
   */
  private takeFootnotes(blocks: Block[], footnotes: Footnote[] = []): Block[] {
    if (this.editContext !== 'body' || this.presentation) return withoutFootnotes(blocks);
    const { blocks: renamed, ids } = withNewFootnotes(blocks);
    const notes = footnotes.flatMap((note) => {
      const id = ids.get(note.id);
      return id ? [{ id, blocks: note.blocks.map(cloneBlockWithFreshIds) }] : [];
    });
    if (notes.length > 0) this.doc.addFootnotes(notes);
    return renamed;
  }

  private handleCopy = (e: ClipboardEvent): void => {
    this.pending?.clear();
    // Establish that the clipboard is writable *before* claiming the event.
    // `preventDefault()` with a null `clipboardData` is the worst outcome
    // available: the native copy is suppressed and nothing is written, so the
    // shortcut silently wipes whatever the user had on the system clipboard.
    const clipboard = e.clipboardData;
    if (!clipboard) return;

    if (!this.selection.hasSelection()) {
      // An image selected by clicking it is view-local state, not a text
      // selection, so the copy used to write nothing at all (issue #870).
      const selected = this.imageSelectionProvider?.();
      if (!selected) return;
      e.preventDefault();
      this.writeImageToClipboard(e, selected.image);
      return;
    }
    e.preventDefault();

    const tableCells = this.getSelectedTableCells();
    if (tableCells) {
      const cloned = cloneTableCells(tableCells);
      const json = serializeClipboard({ blocks: [], tableCells: cloned, footnotes: this.footnotesOf(cloned.flat().flatMap((cell) => cell.blocks)) });
      clipboard.setData(WAFFLEDOCS_MIME, json);
      clipboard.setData('text/plain', this.selection.getSelectedText(this.getActiveLayout()));
      return;
    }

    const selectedBlocks = this.getSelectedBlocks();
    const json = serializeClipboard({ blocks: selectedBlocks, footnotes: this.footnotesOf(selectedBlocks) });
    clipboard.setData(WAFFLEDOCS_MIME, json);
    clipboard.setData('text/plain', this.selection.getSelectedText(this.getActiveLayout()));
  };

  private handleCut = (e: ClipboardEvent): void => {
    // View-only mode: cutting would delete content — block it. (Copy is
    // still available via the separate `copy` event / Cmd/Ctrl+C.)
    if (this.viewOnly) {
      e.preventDefault();
      return;
    }
    this.pending?.clear();
    // Same ordering rule as `handleCopy`, and here it also guards the
    // document: a cut that suppresses the native event, finds it cannot write,
    // and deletes anyway destroys content that reached no clipboard.
    const clipboard = e.clipboardData;
    if (!clipboard) return;

    if (!this.selection.hasSelection()) {
      // Mirror of the image branch in `handleCopy`, plus the removal.
      const selected = this.imageSelectionProvider?.();
      if (!selected) return;
      e.preventDefault();
      this.writeImageToClipboard(e, selected.image);
      this.imageDeleteHandler?.();
      return;
    }
    e.preventDefault();
    // The text path wins over a coexisting image selection, and is about to
    // move the text that selection's offset is measured against.
    this.imageSelectionClearer?.();

    const tableCells = this.getSelectedTableCells();
    if (tableCells) {
      const cloned = cloneTableCells(tableCells);
      const json = serializeClipboard({ blocks: [], tableCells: cloned, footnotes: this.footnotesOf(cloned.flat().flatMap((cell) => cell.blocks)) });
      clipboard.setData(WAFFLEDOCS_MIME, json);
      clipboard.setData('text/plain', this.selection.getSelectedText(this.getActiveLayout()));
      this.saveSnapshot();
      this.deleteSelection();
      this.requestRender();
      return;
    }

    const selectedBlocks = this.getSelectedBlocks();
    const json = serializeClipboard({ blocks: selectedBlocks, footnotes: this.footnotesOf(selectedBlocks) });
    clipboard.setData(WAFFLEDOCS_MIME, json);
    clipboard.setData('text/plain', this.selection.getSelectedText(this.getActiveLayout()));
    this.saveSnapshot();
    this.deleteSelection();
    this.requestRender();
  };

  /**
   * Put a single image on the clipboard as a one-inline paragraph — the same
   * shape an in-document image copy produces, so it pastes back through the
   * ordinary `WAFFLEDOCS_MIME` path with no special case at the other end.
   */
  private writeImageToClipboard(e: ClipboardEvent, image: ImageData): void {
    const block: Block = {
      id: generateBlockId(),
      type: 'paragraph',
      // ORC — an image inline is exactly one character (see `ImageData`).
      inlines: [{ text: '\uFFFC', style: { image } }],
      style: { ...DEFAULT_BLOCK_STYLE },
    };
    e.clipboardData?.setData(WAFFLEDOCS_MIME, serializeClipboard({ blocks: [block] }));
    // Nothing readable to hand a plain-text consumer beyond the alt text.
    e.clipboardData?.setData('text/plain', image.alt ?? '');
  }

  /**
   * Decide what a clipboard payload should become, without writing anything.
   * Split from the write so `pasteFromParts` can size the job (and put a busy
   * indicator on screen) before it blocks the tab — parsing is cheap relative
   * to the write, and doing it first is what makes the size knowable.
   */
  private planPaste(opts: { html?: string; text?: string }): PastePlan | null {
    // Try HTML paste (unless shift is held for plain-text paste)
    if (!this.shiftHeld && opts.html) {
      // Try HTML table first
      const tableCells = parseHtmlTableToTableCells(opts.html);
      if (tableCells) return { kind: 'tableCells', cells: tableCells };

      const blocks = parseHtmlToBlocks(opts.html);
      if (blocks.length > 0) return { kind: 'blocks', blocks };
    }

    // Fall through to plain text handling
    const text = opts.text;
    if (!text) return null;

    // Try markdown table parsers (skip when shift is held — force plain-text)
    if (!this.shiftHeld) {
      // Try pure markdown table (enables cell-by-cell paste into existing tables)
      const mdTableCells = parseMarkdownTableToTableCells(text);
      if (mdTableCells) return { kind: 'tableCells', cells: mdTableCells };

      // Try mixed markdown with tables (e.g. full document with tables)
      const mdBlocks = parseMarkdownWithTables(text);
      if (mdBlocks) return { kind: 'blocks', blocks: mdBlocks };
    }

    return { kind: 'text', text };
  }

  /**
   * Write a planned paste. Fully synchronous, so nothing can interleave.
   *
   * One undo unit. `insertBlocks()` still splits the destination, rewrites the
   * head, inserts the batch and rewrites the tail as separate store writes,
   * and a paste over a selection deletes first — but `withUndoUnit` folds all
   * of them into a single `doc.update()`. Pinned by
   * `tests/app/docs/editor-undo-selection.test.ts` in the frontend, which also
   * keeps the older, weaker property that the cost never grows with the size
   * of the paste.
   */
  private applyPastePlan(plan: PastePlan): void {
    // Every paste — the keyboard one, the programmatic `pasteContent` the
    // context menu uses — lands here, and all of them shift the offsets a
    // click-selected image is expressed in. The Cmd/Ctrl+V keydown clears the
    // selection on the keyboard path, but nothing does on the programmatic
    // one, so the clear belongs at the mutation instead.
    this.imageSelectionClearer?.();
    this.saveSnapshot();
    this.withUndoUnit(() => {
      this.deleteSelection();
      if (plan.kind === 'text') {
        this.insertPlainText(plan.text);
      } else {
        if (plan.kind === 'tableCells') {
          const [table] = this.takeFootnotes([{ ...createTableBlock(1, 1), tableData: { columnWidths: [], rows: plan.cells.map((cells) => ({ cells })) } }], plan.footnotes);
          this.pasteTableCells(table.tableData!.rows.map((row) => row.cells));
        } else {
          this.insertBlocks(this.takeFootnotes(plan.blocks, plan.footnotes));
        }
        // The internal clipboard is the one paste payload that preserves an
        // explicit `italic: false` (the HTML/markdown parsers only ever write
        // `true`), so a run copied out of a Heading 6 can land in a block whose
        // named style does not supply italic — a dead flag (#749). Same cleanup
        // a block-type change runs; a no-op when nothing is stale. Set only on
        // the internal-clipboard plans, which are the ones that can carry it.
        if (plan.dropStaleStyleOff) this.doc.dropStaleStyleOffAll();
      }
      this.selection.setRange(null);
      this.requestRender();
    });
  }

  /**
   * Run `job` — the whole synchronous cost of a paste — behind a host busy
   * indicator when `weight` says it will be felt.
   *
   * Both halves of a paste are blocking (parsing and the write are roughly
   * even), so the indicator has to go up before *either*, which is why the
   * caller passes an unparsed weight rather than a block count.
   *
   * The wait is `yieldToPaintedFrame`, not a bare macrotask: a single long
   * block right after `yieldToPaint()` can swallow the frame entirely, and an
   * indicator that never paints is the whole feature failing.
   *
   * `pasting` guards that gap: input events queued behind the paste (a keyup,
   * an autorepeat) would otherwise run against a caret the paste is about to
   * move.
   */
  private runPaste(weight: number, job: () => void): void {
    const dismiss =
      weight >= LARGE_PASTE_WEIGHT_THRESHOLD ? this.largePasteHandler?.() : undefined;
    if (!dismiss) {
      // Deliberately not `async`: this is the path every ordinary paste
      // takes, and it must stay synchronous so a parser or store failure
      // propagates out of the event handler to `window.onerror` rather than
      // becoming a discarded rejection.
      job();
      return;
    }
    this.pasting = true;
    void this.deferPaste(job, dismiss);
  }

  /** The deferred half of {@link runPaste}. Only reached above the threshold. */
  private async deferPaste(job: () => void, dismiss: () => void): Promise<void> {
    try {
      await yieldToPaintedFrame();
      // The host can unmount during the frame this waited for; writing
      // through a disposed editor would mutate a document nothing renders.
      if (!this.disposed) job();
    } catch (err) {
      // `void`-ing this call would bury a failure in an unhandled rejection,
      // a channel most error reporting does not watch. Rethrow from a bare
      // task so it surfaces as an uncaught error, the way the synchronous
      // path's throw does.
      setTimeout(() => {
        throw err;
      });
    } finally {
      this.pasting = false;
      dismiss();
    }
  }

  /**
   * Weight of a raw clipboard payload — characters, the only size available
   * before parsing. A proxy, and deliberately a loose one: characters per
   * block swing widely by source (heavy Google Docs HTML runs several hundred
   * per paragraph, plain text a few dozen), so the threshold is set high
   * enough that a false positive costs a brief toast on a paste that turned
   * out to be quick, never a missed indicator on one that was not.
   */
  private static payloadWeight(opts: { html?: string; text?: string }): number {
    return Math.max(opts.html?.length ?? 0, opts.text?.length ?? 0);
  }

  /**
   * Shared HTML/text paste logic used by both the keyboard paste path
   * (`handlePaste`) and the programmatic paste API (`pasteContent`).
   * `html` and `text` are the respective clipboard payloads; both may be
   * undefined when the caller could not read the clipboard format.
   * `shiftHeld` suppresses HTML/markdown processing (force plain-text paste).
   */
  private pasteFromParts(opts: { html?: string; text?: string }): void {
    this.runPaste(TextEditor.payloadWeight(opts), () => {
      const plan = this.planPaste(opts);
      if (plan) this.applyPastePlan(plan);
    });
  }

  /**
   * Paste rich content obtained externally (e.g. via `navigator.clipboard.read()`).
   * Called by `EditorAPI.paste()` so the frontend context menu can trigger a
   * paste without synthesizing a ClipboardEvent. Prefers HTML; falls back to
   * plain text. Skips the internal WAFFLEDOCS_MIME format (not available from
   * the Clipboard API) and image-file handling (the caller is responsible for
   * routing image items separately). `shiftHeld` is read from the current
   * keyboard state to respect the "paste as plain text" modifier.
   */
  pasteContent(opts: { html?: string; text?: string }): void {
    // A disposed editor must not write, and this is the one entry point
    // where that is reachable from *outside* the class. `EditorAPI.paste()`
    // awaits `navigator.clipboard.read()` — an await that can span a browser
    // permission prompt, i.e. arbitrarily long — and only then calls here.
    // `EditorAPI.dispose()` neuters `api.paste`, but that replaces the entry
    // point for *future* calls only: a call already suspended at the await
    // resumes in its own closure, on the `TextEditor` it captured, and
    // reaches this method directly. So the host rebuilding the editor
    // because the share role dropped to viewer would otherwise still see the
    // stale paste land in the shared CRDT.
    if (this.disposed) return;
    // View-only mode: block programmatic paste, mirroring handlePaste.
    if (this.viewOnly) return;
    // A large paste is already mid-yield; a second one would interleave,
    // and its `finally` would clear `pasting` while the first is still
    // pending. Mirrors handlePaste.
    if (this.pasting) return;
    this.pending?.clear();
    this.pasteFromParts(opts);
  }

  private handlePaste = (e: ClipboardEvent): void => {
    // View-only mode: pasting would insert content — block it.
    if (this.viewOnly) {
      e.preventDefault();
      return;
    }
    // A large paste is already mid-yield; a second one would interleave.
    if (this.pasting) {
      e.preventDefault();
      return;
    }
    this.pending?.clear();
    e.preventDefault();

    // Image file paste — takes priority over any text payload. Many
    // screenshot tools populate both `image/png` and `text/plain` on
    // the clipboard; the text is usually garbage ("Image") and the
    // user expects the picture to land in the doc.
    if (this.imageFilePasteHandler && e.clipboardData) {
      for (const item of e.clipboardData.items) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            this.imageFilePasteHandler(file, { blockId: this.cursor.position.blockId, offset: this.cursor.position.offset });
            return;
          }
        }
      }
    }

    // Try rich internal paste first (editor-to-editor copy within the same
    // browser tab; not available from navigator.clipboard.read()).
    // Read every format up front. `clipboardData` is only readable during the
    // event's synchronous lifetime, and a large paste defers its work past
    // that — so nothing below may reach back into the event.
    const json = e.clipboardData?.getData(WAFFLEDOCS_MIME) || undefined;
    const html = e.clipboardData?.getData('text/html') || undefined;
    const text = e.clipboardData?.getData('text/plain') || undefined;

    this.runPaste(
      Math.max(json?.length ?? 0, TextEditor.payloadWeight({ html, text })),
      () => {
        // Rich internal paste first (editor-to-editor copy within the same
        // browser tab; not available from navigator.clipboard.read()). Its
        // `JSON.parse` runs here rather than before the indicator because on
        // a large internal copy it is itself part of the freeze.
        // Paste-as-plain (Mod+Shift+V) skips it like the HTML format.
        if (json && !this.shiftHeld) {
          const data = deserializeClipboard(json);
          dropCellFields(data);
          if (!this.presentation) dropPresentationFields(data);
          // `dropStaleStyleOff` on both: `cloneTableCells` carries each
          // block's `type`/`headingLevel`, so a same-document paste keeps its
          // overrides live and the sweep is a no-op — but a paste from a
          // document whose Heading 6 is not italic strands the flag exactly
          // as a block-type change would.
          if (data.tableCells && data.tableCells.length > 0) {
            this.applyPastePlan({
              kind: 'tableCells',
              cells: data.tableCells,
              footnotes: data.footnotes,
              dropStaleStyleOff: true,
            });
            return;
          }
          if (data.blocks.length > 0) {
            this.applyPastePlan({
              kind: 'blocks',
              blocks: data.blocks,
              footnotes: data.footnotes,
              dropStaleStyleOff: true,
            });
            return;
          }
          // An internal payload carrying nothing falls through to the
          // HTML/text formats on the same clipboard rather than dropping the
          // paste.
        }
        const plan = this.planPaste({ html, text });
        if (plan) this.applyPastePlan(plan);
      },
    );
  };

  private resolveTableFromMouse(e: MouseEvent): {
    tableBlockId: string;
    localX: number;
    localY: number;
    layout: import('./table-layout.js').LayoutTable;
    tableOriginX: number;
    tableOriginY: number;
    pageFirstRow: number;
    pageLastRow: number;
  } | null {
    const at = this.containerPoint(e.clientX, e.clientY);
    const s = this.getScaleFactor();
    const mouseX = (at.x + this.container.scrollLeft) / s;
    const mouseY = (at.y - this.getCanvasOffsetTop()) / s + this.container.scrollTop / s;

    const layout = this.getLayout();
    const paginatedLayout = this.getPaginatedLayout();

    // Multi-page tables need per-page hit testing: a table splits into
    // separate row bands across pages, so we can only map mouseY to a
    // valid table-logical Y relative to the page the cursor is actually
    // over. Walk each page's row bands for every table block and only
    // resolve when mouseY falls inside one.
    for (const lb of layout.blocks) {
      if (lb.block.type !== 'table' || !lb.layoutTable) continue;
      const tl = lb.layoutTable;
      const blockIndex = layout.blocks.indexOf(lb);

      const tableOriginX = blockTextLeft(paginatedLayout, this.getCanvasWidth(), blockIndex);
      if (!isOverTable(tl, tableOriginX, mouseX)) continue;

      for (const page of paginatedLayout.pages) {
        const pageY = getPageYOffset(paginatedLayout, page.pageIndex);
        let firstPl: import('./pagination.js').PageLine | undefined;
        let lastPl: import('./pagination.js').PageLine | undefined;
        for (const pl of page.lines) {
          if (pl.blockIndex !== blockIndex) continue;
          if (!firstPl) firstPl = pl;
          lastPl = pl;
        }
        if (!firstPl || !lastPl) continue;

        // bandTop/bandBottom must hug the actually rendered area on
        // this page. When the last PageLine is a split fragment that
        // continues onto the next page, use rowSplitHeight (the
        // fragment's painted height) instead of line.height (the full
        // logical row height) so the hit area stops at the page break
        // rather than spilling into the next page.
        const bandTop = pageY + firstPl.y;
        const lastHeight = lastPl.rowSplitHeight ?? lastPl.line.height;
        const bandBottom = pageY + lastPl.y + lastHeight;
        if (mouseY < bandTop || mouseY > bandBottom) continue;

        // Reconstruct the virtual tableOriginY using the same formula
        // as the renderer. For a split-fragment continuation as the
        // first PageLine on the page, this subtracts rowSplitOffset so
        // localY = mouseY - tableOriginY lines up with rowYOffsets[r]
        // for rows actually drawn on this page.
        const tableOriginY = getTableOriginYForPageLine(pageY, firstPl, tl.rowYOffsets);
        return {
          tableBlockId: lb.block.id,
          localX: mouseX - tableOriginX,
          localY: mouseY - tableOriginY,
          layout: tl,
          tableOriginX,
          tableOriginY,
          pageFirstRow: firstPl.lineIndex,
          pageLastRow: lastPl.lineIndex,
        };
      }
    }
    return null;
  }

  /**
   * Record the link under the pointer so `handleMouseUp` can follow it on a
   * pure click. No-op outside read-only.
   *
   * Public because `handleMouseDown` is no longer the only press that has to
   * arm it: the editor's capture-phase image hit test claims image clicks
   * with `stopImmediatePropagation()` — in read-only too, since a viewer may
   * select an image to copy it — so a click on a *hyperlinked* image never
   * reaches the listener below. Without this call the viewer's click on such
   * an image would do nothing, where before it opened the link.
   */
  recordReadOnlyLinkAtMouse(e: MouseEvent): void {
    if (!this.viewOnly) return;
    this.readOnlyPendingLinkHref = this.getLinkHrefAtMouse(e) ?? null;
  }

  /**
   * Press-and-hold on a touch screen opens the context menu at the finger,
   * with the word under it selected — the touch twin of a right-click.
   * Opt-in (`enableTouchHold`): the docs editor turns it on, while the
   * slides text box host runs its own hold. iOS Safari fires no
   * `contextmenu` for a held canvas, so the hold is timed here and a
   * synthetic one is dispatched for the menus to hear; Android fires its
   * own at about the same moment, and whichever comes first wins (see
   * `handleTouchContextMenu`), so a hold opens the menu once.
   */
  enableTouchHold(): void {
    if (this.touchHoldEnabled) return;
    this.touchHoldEnabled = true;
    this.container.addEventListener('pointerdown', this.notePointerType, true);
    this.container.addEventListener('touchstart', this.handleTouchStart, { passive: true });
    this.container.addEventListener('touchmove', this.handleTouchMove, { passive: true });
    // Not passive: a fired hold cancels the compatibility mouse events,
    // whose mousedown would move the caret and close the menu it opened.
    this.container.addEventListener('touchend', this.handleTouchEnd, { passive: false });
    this.container.addEventListener('touchcancel', this.cancelTouchHold, { passive: true });
    this.container.addEventListener('contextmenu', this.handleTouchContextMenu, true);
    this.container.addEventListener('mousedown', this.endLateMenuWindow, true);
    this.container.addEventListener('keydown', this.endLateMenuWindow, true);
  }

  private notePointerType = (e: PointerEvent): void => {
    this.touchPress = e.pointerType !== 'mouse';
  };

  private touchHoldEnabled = false;
  private touchHold: {
    x: number;
    y: number;
    timer: ReturnType<typeof setTimeout> | null;
    fired: boolean;
  } | null = null;
  /** Set while this editor dispatches its own `contextmenu`. */
  private dispatchingContextMenu = false;
  private static readonly TOUCH_HOLD_MS = 500;
  /** Travel past this is a scroll, not a hold. */
  private static readonly TOUCH_HOLD_SLOP_PX = 10;
  /**
   * When the last fired hold's finger lifted. Android can deliver its own
   * `contextmenu` just after `touchend`; inside this window it is still
   * the same hold and is swallowed rather than opening the menu again.
   */
  private touchHoldLiftedAt = -Infinity;
  private static readonly TOUCH_HOLD_LATE_MENU_MS = 800;

  /**
   * A mouse press or a key after the lift means the next `contextmenu` is
   * that input's own (a right-click or the menu key on a hybrid device),
   * not the hold's late duplicate. The fired hold cancelled its touchend,
   * so no compatibility mousedown of the hold itself reaches here.
   */
  private endLateMenuWindow = (): void => {
    this.touchHoldLiftedAt = -Infinity;
    this.otherInputSinceTouch = true;
  };
  /**
   * A mouse press or key since the current touch began: while the finger
   * is still down, a `contextmenu` after it is that input's own, so the
   * active hold neither swallows it nor takes it over. The hold itself
   * stays, so its lift is still suppressed.
   */
  private otherInputSinceTouch = false;

  private handleTouchStart = (e: TouchEvent): void => {
    this.cancelTouchHold();
    this.otherInputSinceTouch = false;
    const t = e.touches[0];
    if (e.touches.length !== 1 || !t || this.isChromeTarget(e.target)) return;
    const hold = { x: t.clientX, y: t.clientY, timer: null as ReturnType<typeof setTimeout> | null, fired: false };
    hold.timer = setTimeout(() => {
      hold.timer = null;
      this.fireTouchHold(hold);
      this.openTouchMenu(hold.x, hold.y);
    }, TextEditor.TOUCH_HOLD_MS);
    this.touchHold = hold;
  };

  /**
   * Ask the host for its context menu at a client point. The menus listen for
   * `contextmenu` on the docs container; aim it at whatever is under the
   * finger so it bubbles the same way a native one would.
   */
  openTouchMenu(clientX: number, clientY: number): void {
    const under = document.elementFromPoint(clientX, clientY);
    const target = under && this.container.contains(under) ? under : this.container;
    this.dispatchingContextMenu = true;
    try {
      target.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        button: 2,
      }));
    } finally {
      this.dispatchingContextMenu = false;
    }
  }

  /**
   * Put the caret in the body text nearest this client point. Over a page's
   * margin a click would do nothing, or edit the header.
   */
  placeCaretAt(clientX: number, clientY: number): void {
    this.clickCount = 1;
    this.placeAtPointer(new MouseEvent('mousedown', { clientX, clientY }), false, true);
  }

  private handleTouchMove = (e: TouchEvent): void => {
    const hold = this.touchHold;
    const t = e.touches[0];
    if (!hold || hold.fired || !t) return;
    if (Math.hypot(t.clientX - hold.x, t.clientY - hold.y) > TextEditor.TOUCH_HOLD_SLOP_PX) {
      this.cancelTouchHold();
    }
  };

  private handleTouchEnd = (e: TouchEvent): void => {
    if (this.touchHold?.fired) {
      if (e.cancelable) e.preventDefault();
      this.touchHoldLiftedAt = performance.now();
    }
    this.cancelTouchHold();
  };

  private cancelTouchHold = (): void => {
    if (this.touchHold?.timer) clearTimeout(this.touchHold.timer);
    this.touchHold = null;
  };

  /**
   * Capture phase on the container, so it runs before the menus' own
   * listeners. A native `contextmenu` during a touch is Android's hold:
   * if it beats the timer it takes the hold over (selecting first, so the
   * menu reads the new selection); if the timer already fired, it is the
   * second opening of the same hold and is swallowed.
   */
  private handleTouchContextMenu = (e: MouseEvent): void => {
    const hold = this.touchHold;
    if (this.dispatchingContextMenu) return;
    if (!hold) {
      // A late native `contextmenu` of a hold that already fired and lifted.
      if (performance.now() - this.touchHoldLiftedAt < TextEditor.TOUCH_HOLD_LATE_MENU_MS) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      return;
    }
    if (this.otherInputSinceTouch) return;
    if (hold.fired) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (hold.timer) clearTimeout(hold.timer);
    hold.timer = null;
    this.fireTouchHold(hold);
  };

  /**
   * Select what the hold landed on. A hold inside the current selection
   * keeps it — the user double-tapped a range and now wants "Comment" or
   * "Copy" on it; anywhere else selects the word under the finger, as a
   * held word does in a native text view.
   */
  private fireTouchHold(hold: NonNullable<TextEditor['touchHold']>): void {
    hold.fired = true;
    if (this.pasting || this.isPointInSelection(hold.x, hold.y)) return;
    // A real mousedown would have cleared it in the host's capture-phase
    // image handler; this synthetic one never reaches the DOM.
    this.imageSelectionClearer?.();
    const e = new MouseEvent('mousedown', { clientX: hold.x, clientY: hold.y });
    this.pending?.clear();
    this.flushHangul();
    this.clickCount = 2;
    // A later tap must not count as this hold's third click.
    this.lastClickTime = 0;
    this.placeAtPointer(e, true);
    this.isMouseDown = false;
  }

  /**
   * A client-space point relative to the container's top-left corner, in
   * container CSS pixels, with the container's rotation taken out.
   */
  private containerPoint(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.container.getBoundingClientRect();
    if (this.containerRotation === 0) {
      return { x: clientX - rect.left, y: clientY - rect.top };
    }
    // The bounds of a rotated box share its centre, but not its size.
    const dx = clientX - (rect.left + rect.width / 2);
    const dy = clientY - (rect.top + rect.height / 2);
    const cos = Math.cos(this.containerRotation);
    const sin = Math.sin(this.containerRotation);
    return {
      x: dx * cos + dy * sin + this.container.offsetWidth / 2,
      y: dy * cos - dx * sin + this.container.offsetHeight / 2,
    };
  }

  private isPointInSelection(clientX: number, clientY: number): boolean {
    if (!this.selection.hasSelection()) return false;
    const at = this.containerPoint(clientX, clientY);
    const s = this.getScaleFactor();
    const x = (at.x + this.container.scrollLeft) / s;
    const y = (at.y - this.getCanvasOffsetTop()) / s + this.container.scrollTop / s;
    const rects = this.editContext === 'body'
      ? this.selection.getSelectionRects(
        this.getPaginatedLayout(), this.getLayout(), this.getMeasurer(), this.getCanvasWidth(),
      )
      : this.hfSelectionRectsProvider?.() ?? [];
    return rects.some((r) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height);
  }

  /**
   * UI the host renders inside the editor container (menu rows, popovers,
   * side panels, composer fields) — presses there are theirs, not the
   * canvas's.
   */
  private isChromeTarget(t: EventTarget | null): boolean {
    const target = t as HTMLElement | null;
    if (!target || target === this.textarea) return true;
    return (
      target.tagName === 'BUTTON' ||
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      !!target.closest?.(
        'button, [role="menu"], [role="menuitem"], [role="dialog"], [data-comments-overlay]',
      )
    );
  }

  private handleMouseDown = (e: MouseEvent): void => {
    // A large paste is mid-yield; moving the caret now would land the
    // pending write wherever the user clicked. See `pasting`.
    if (this.pasting) return;
    this.pending?.clear();
    if (e.target === this.textarea) return;

    // Ignore clicks on non-canvas UI elements (context menu buttons,
    // floating popovers, side panels, composer textareas). Without
    // letting them through the editor would call preventDefault() and
    // strip focus from anything the user actually clicked on.
    if (this.isChromeTarget(e.target)) return;

    // Right-click: preserve the existing selection so context menus
    // (table cell merge, "Insert comment" on a text range) can operate
    // on the range the user already had. Without this, the mousedown
    // path below would move the caret to the click point and clear
    // any active range before the contextmenu event fires.
    if (e.button === 2) return;

    // Ctrl+Click (or Cmd+Click on Mac) on a link opens it in a new tab
    if (e.ctrlKey || e.metaKey) {
      const href = this.getLinkHrefAtMouse(e);
      if (href && (this.onFollowLink?.(href) || openUrl(href))) {
        e.preventDefault();
        return;
      }
    }

    // View-only mode: remember the link under the pointer so a pure click
    // (no drag) opens it on mouseup — Google-Docs viewer behavior, where a
    // plain click follows the link rather than placing an editing caret.
    this.recordReadOnlyLinkAtMouse(e);

    e.preventDefault();

    // Table border resize is an edit — skip it in view-only mode. A reflowed
    // table is not the size it has on its page, so a drag there would write
    // the phone's row height into the document.
    // Check for border resize drag
    const tableInfo = this.viewOnly || this.getPaginatedLayout().continuous
      ? null
      : this.resolveTableFromMouse(e);
    if (tableInfo) {
      const tableData = this.doc.getBlock(tableInfo.tableBlockId).tableData;
      const hit = detectTableBorder(
        tableInfo.layout,
        tableInfo.localX,
        tableInfo.localY,
        tableData,
        tableInfo.pageFirstRow,
        tableInfo.pageLastRow,
      );
      if (hit) {
        const pixel = hit.type === 'column'
          ? tableInfo.tableOriginX + tableInfo.layout.columnXOffsets[hit.index] + tableInfo.layout.columnPixelWidths[hit.index]
          : tableInfo.tableOriginY + tableInfo.layout.rowYOffsets[hit.index] + tableInfo.layout.rowHeights[hit.index];
        this.borderDragState = createDragState(
          hit,
          tableInfo.tableBlockId,
          tableInfo.layout,
          pixel,
          hit.type === 'column' ? tableInfo.tableOriginX : tableInfo.tableOriginY,
        );
        this.isMouseDown = true;
        // Listen on document so drag works even if mouse leaves the editor
        document.addEventListener('mousemove', this.handleMouseMove);
        document.addEventListener('mouseup', this.handleMouseUp);
        return;
      }
    }

    this.flushHangul();
    // A tap in a view-only document has nothing to type into, and focus is
    // what raises the software keyboard.
    if (!(this.viewOnly && this.touchPress)) this.focus();
    this.isMouseDown = true;

    // Track click count for double/triple click
    const now = Date.now();
    const dx = e.clientX - this.lastClickX;
    const dy = e.clientY - this.lastClickY;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (now - this.lastClickTime < TextEditor.DOUBLE_CLICK_MS &&
        dist < TextEditor.DOUBLE_CLICK_DIST) {
      this.clickCount++;
    } else {
      this.clickCount = 1;
    }
    this.lastClickTime = now;
    this.lastClickX = e.clientX;
    this.lastClickY = e.clientY;

    this.placeAtPointer(e, false);
  };

  /**
   * Move the caret or selection to the pointer, per `this.clickCount`
   * (1 caret, 2 word, 3 paragraph) — the hit-testing half of a press.
   * `hold` is a touch press-and-hold, which selects the word like a double
   * click but must not also enter a header/footer the way one does: the
   * hold is asking for the context menu, not for a new editing region.
   */
  private placeAtPointer(e: MouseEvent, hold: boolean, bodyOnly = false): void {
    // Header/footer context switching via click target detection.
    // Entering a header/footer is an edit-context change (and can create
    // the region via ensureHeader/ensureFooter), so it is view-only-gated;
    // in read-only the body stays the sole selectable/copyable context.
    if (!this.viewOnly && !bodyOnly) {
      const at = this.containerPoint(e.clientX, e.clientY);
      const s = this.getScaleFactor();
      const canvasX = (at.x + this.container.scrollLeft) / s;
      const canvasY = (at.y - this.getCanvasOffsetTop()) / s + this.container.scrollTop / s;
      const paginatedLayout = this.getPaginatedLayout();
      // Always detect margin areas so double-click can create header/footer
      const target = resolveClickTarget(
        paginatedLayout, canvasX, canvasY, this.getCanvasWidth(),
        true,
        true,
      );

      // Determine which page was clicked
      let clickedPageIndex = 0;
      for (const page of paginatedLayout.pages) {
        const py = getPageYOffset(paginatedLayout, page.pageIndex);
        if (canvasY >= py && canvasY <= py + page.height) {
          clickedPageIndex = page.pageIndex;
          break;
        }
      }

      if (target === 'footnote') {
        const id = noteAt(paginatedLayout, this.getCanvasWidth(), canvasX, canvasY);
        if (id && (this.editContext !== 'footnote' || this.doc.editFootnoteId !== id)) this.enterFootnote(id);
      }

      if (!hold && this.clickCount >= 2 && (target === 'header' || target === 'footer') && target !== this.editContext) {
        // Double-click on header/footer: enter edit mode (only if not already in it)
        this.enterRegion(target, clickedPageIndex);
        return;
      }

      if (!e.shiftKey && target !== 'body' && target !== 'footnote' && target === this.editContext && clickedPageIndex !== this.doc.editPageIndex) {
        // The caret goes to the clicked page, and with it the editing to the
        // header or footer that page shows. An empty one takes a double-click.
        if (this.doc.document[regionKeyAt(this.doc.document, target, clickedPageIndex)]?.blocks.length) {
          this.doc.editPageIndex = clickedPageIndex;
        } else {
          if (!hold && this.clickCount >= 2) this.enterRegion(target, clickedPageIndex);
          return;
        }
      }

      if (target === 'body' && this.editContext !== 'body') {
        // Click on body exits header/footer editing
        this.setEditContext('body');
        this.selection.setRange(null);
      }

      if (target !== 'body' && target !== this.editContext) {
        // Single-click on inactive header/footer region: ignore, unless the
        // body's caret line hangs there.
        const hanging = target === 'footer' && this.editContext === 'body'
          && isOnHangingLine(paginatedLayout, clickedPageIndex, canvasY);
        if (!hanging) return;
      }
    }

    const result = this.getPositionFromMouse(e);
    if (!result) return;

    const { lineAffinity } = result;
    // Carry the hit's affinity on the position: at a visual wrap boundary
    // it is the only record of which line the user actually clicked, and
    // selection painting needs it as much as the caret does.
    const pos: DocPosition = {
      blockId: result.blockId,
      offset: result.offset,
      lineAffinity,
    };

    // Table cell click detection: resolve which cell was clicked
    const clickedBlock = this.doc.document.blocks.find((b) => b.id === pos.blockId);

    if (clickedBlock?.type === 'table' && clickedBlock.tableData) {
      const layout = this.getLayout();
      const lb = layout.blocks.find((b) => b.block.id === pos.blockId);
      if (lb?.layoutTable) {
        const at = this.containerPoint(e.clientX, e.clientY);
        const s = this.getScaleFactor();
        const mouseX = (at.x + this.container.scrollLeft) / s;
        const mouseY = (at.y - this.getCanvasOffsetTop()) / s + this.container.scrollTop / s;

        const cellAddr = this.resolveTableCellClick(pos.blockId, mouseX, mouseY);
        if (cellAddr) {
          const tableBlock = this.doc.getBlock(pos.blockId);
          const cellRow = tableBlock.tableData?.rows[cellAddr.rowIndex];
          if (!cellRow) {
            this.cursor.moveTo(pos);
            this.selection.setRange(null);
            this.requestRender();
            return;
          }
          const cell = cellRow.cells[cellAddr.colIndex];

          if (this.clickCount === 3) {
            // Triple-click: select all text in the clicked cell block
            const resolved = this.resolveOffsetInCell(pos.blockId, cellAddr, e);
            const cellBlock = this.doc.getBlock(resolved.blockId);
            const bLen = getBlockTextLength(cellBlock);
            const start: DocPosition = { blockId: resolved.blockId, offset: 0 };
            const end: DocPosition = { blockId: resolved.blockId, offset: bLen };
            const snapped = this.setSnappedRange({ anchor: start, focus: end }, start);
            this.cursor.moveTo(snapped.focus);
          } else if (this.clickCount === 2) {
            // Double-click: select word in cell block
            const resolved = this.resolveOffsetInCell(pos.blockId, cellAddr, e);
            if (!hold && this.openFootnoteAt(resolved, e)) return;
            const cellBlock = this.doc.getBlock(resolved.blockId);
            const blockText = getBlockText(cellBlock);
            const [start, end] = getWordRange(blockText, resolved.offset);
            const anchor: DocPosition = { blockId: resolved.blockId, offset: start };
            const focus: DocPosition = { blockId: resolved.blockId, offset: end };
            const snapped = this.setSnappedRange({ anchor, focus }, anchor);
            this.cursor.moveTo(snapped.focus);
          } else if (e.shiftKey) {
            // Shift+click: extend selection within cell
            const anchor =
              this.selection.rawAnchor ?? this.selection.range?.anchor ?? this.cursor.position;
            const anchorCellInfo = this.getCellInfo(anchor.blockId);
            // Shift+click lands wherever the equivalent drag would, merges,
            // nesting and all — it goes through the same resolver, so the two
            // gestures cannot drift apart again. Without this the caret merely
            // moved and no cell range was created (#1049); `pos.blockId` is
            // always a *top-level* table block, so the shift+click copy this
            // replaces never fired for an anchor inside a nested table.
            const target = anchorCellInfo
              ? this.resolveCellGesture(anchor.blockId, anchorCellInfo, pos.blockId, cellAddr, mouseX, mouseY)
              : undefined;
            if (target?.kind === 'text') {
              const focus: DocPosition = {
                blockId: target.resolved.blockId,
                offset: target.resolved.offset,
                lineAffinity: target.resolved.lineAffinity,
              };
              const snapped = this.setSnappedRange({ anchor, focus });
              this.cursor.moveTo(
                snapped.focus,
                snapped.focus.lineAffinity ?? target.resolved.lineAffinity,
              );
            } else if (target?.kind === 'cells') {
              this.setSnappedRange({
                anchor,
                focus: target.focus,
                tableCellRange: target.tableCellRange,
              });
              this.cursor.moveTo(target.focus);
            } else {
              const firstBlockId = cell.blocks[0].id;
              this.cursor.moveTo({ blockId: firstBlockId, offset: 0 });
              this.selection.setRange(null);
            }
          } else {
            // Single click — resolve character offset from mouse position
            const resolved = this.resolveOffsetInCell(pos.blockId, cellAddr, e);
            const cellPos: DocPosition = {
              blockId: resolved.blockId,
              offset: resolved.offset,
              lineAffinity: resolved.lineAffinity,
            };

            this.cursor.moveTo(cellPos, resolved.lineAffinity);
            // Set anchor for drag selection (same as non-cell single click)
            this.selection.setRange({ anchor: cellPos, focus: cellPos });
            this.selection.rawAnchor = cellPos;
          }
          this.requestRender();
          return;
        }
      }
    }

    if (this.clickCount === 3) {
      // Triple-click: select entire paragraph
      const block = this.doc.getBlock(pos.blockId);
      const len = getBlockTextLength(block);
      const start: DocPosition = { blockId: pos.blockId, offset: 0 };
      const end: DocPosition = { blockId: pos.blockId, offset: len };
      // Routed through the snap for the same reason as every other pointer
      // gesture, though a whole paragraph already covers every link inside
      // it: what this actually buys is the raw anchor, so a shift+click
      // afterwards extends from the paragraph start the user can see.
      const snapped = this.setSnappedRange({ anchor: start, focus: end }, start);
      this.cursor.moveTo(snapped.focus);
    } else if (this.clickCount === 2) {
      if (!hold && this.openFootnoteAt(pos, e)) return;
      // Double-click: select word. `getWordRange` breaks a URL at its
      // punctuation, so without the snap double-clicking inside
      // `https://example.com` selects `example` — a partially covered link,
      // the very state #1038 makes unreachable by drag.
      const block = this.doc.getBlock(pos.blockId);
      const text = getBlockText(block);
      const [start, end] = getWordRange(text, pos.offset);
      const anchor: DocPosition = { blockId: pos.blockId, offset: start };
      const focus: DocPosition = { blockId: pos.blockId, offset: end };
      const snapped = this.setSnappedRange({ anchor, focus }, anchor);
      this.cursor.moveTo(snapped.focus);
    } else if (e.shiftKey) {
      // Shift+click: extend selection
      const anchor =
        this.selection.rawAnchor ?? this.selection.range?.anchor ?? this.cursor.position;
      const snapped = this.setSnappedRange({ anchor, focus: pos });
      this.cursor.moveTo(snapped.focus, snapped.focus.lineAffinity ?? lineAffinity);
    } else {
      // Single click
      this.cursor.moveTo(pos, lineAffinity);
      this.selection.setRange({ anchor: pos, focus: pos });
      this.selection.rawAnchor = pos;
    }
    this.requestRender();
  }

  private handleMouseMove = (e: MouseEvent): void => {
    // View-only mode: no border-resize cursor (resize is disabled). Show a
    // pointer over links, a text I-beam elsewhere, and keep drag selection.
    if (this.viewOnly) {
      const href = this.getLinkHrefAtMouse(e);
      this.setCanvasCursor(href ? 'pointer' : 'text');
      if (this.isMouseDown && this.selection.range) {
        this.lastMouseClientY = e.clientY;
        this.updateDragSelection(e.clientX, e.clientY);
        this.startDragScroll();
      }
      return;
    }

    // During border drag: update drag position and guideline
    if (this.borderDragState) {
      const at = this.containerPoint(e.clientX, e.clientY);
      const s = this.getScaleFactor();
      const pixel = this.borderDragState.type === 'column'
        ? (at.x + this.container.scrollLeft) / s
        : (at.y - this.getCanvasOffsetTop()) / s + this.container.scrollTop / s;
      this.borderDragState.currentPixel = Math.max(
        this.borderDragState.minPixel,
        Math.min(this.borderDragState.maxPixel, pixel),
      );
      if (this.borderDragState.type === 'column') {
        this.onDragGuideline?.({ x: this.borderDragState.currentPixel });
      } else {
        this.onDragGuideline?.({ y: this.borderDragState.currentPixel });
      }
      return;
    }

    // Cursor style: check for border proximity first, then fall back
    // to the image overlay hover handler (which may claim the cursor
    // for a resize handle), and finally the default text cursor.
    const tableInfo = this.resolveTableFromMouse(e);
    if (tableInfo) {
      const tableData = this.doc.getBlock(tableInfo.tableBlockId).tableData;
      const hit = detectTableBorder(
        tableInfo.layout,
        tableInfo.localX,
        tableInfo.localY,
        tableData,
        tableInfo.pageFirstRow,
        tableInfo.pageLastRow,
      );
      if (hit) {
        this.setCanvasCursor(hit.type === 'column' ? 'col-resize' : 'row-resize');
      } else if (this.imageHoverHandler && this.imageHoverHandler(e)) {
        // Image overlay owns the cursor for this position.
      } else {
        this.setCanvasCursor('text');
      }
    } else if (this.imageHoverHandler && this.imageHoverHandler(e)) {
      // Image overlay owns the cursor for this position.
    } else {
      this.setCanvasCursor('text');
    }

    // Existing drag selection logic
    if (!this.isMouseDown || !this.selection.range) return;
    this.lastMouseClientY = e.clientY;
    this.updateDragSelection(e.clientX, e.clientY);
    this.startDragScroll();
  };

  private handleMouseUp = (): void => {
    if (this.borderDragState) {
      document.removeEventListener('mousemove', this.handleMouseMove);
      document.removeEventListener('mouseup', this.handleMouseUp);
      this.applyBorderDrag();
      this.borderDragState = null;
      this.isMouseDown = false;
      this.onDragGuideline?.(null);
      return;
    }
    this.isMouseDown = false;
    this.stopDragScroll();

    // View-only mode: a pure click (no drag → collapsed selection) on a
    // link follows it. A drag creates a non-collapsed range, so text
    // selection over/around links still works.
    if (this.viewOnly && this.readOnlyPendingLinkHref) {
      const href = this.readOnlyPendingLinkHref;
      this.readOnlyPendingLinkHref = null;
      const range = this.selection.range;
      const collapsed =
        !range ||
        (range.anchor.blockId === range.focus.blockId &&
          range.anchor.offset === range.focus.offset);
      if (collapsed && !this.onFollowLink?.(href)) openUrl(href);
    }
  };

  private applyBorderDrag(): void {
    const drag = this.borderDragState;
    if (!drag) return;

    const deltaPx = drag.currentPixel - drag.startPixel;
    if (Math.abs(deltaPx) < 1) return;

    this.saveSnapshot();

    if (drag.type === 'column') {
      const layout = this.getLayout();
      const lb = layout.blocks.find((b) => b.block.id === drag.tableBlockId);
      if (!lb?.layoutTable) return;
      const tl = lb.layoutTable;
      const contentWidth = columnUnit(tl, this.doc.getBlock(drag.tableBlockId).tableData?.columnWidths ?? []);
      const oldLeftWidth = tl.columnPixelWidths[drag.index];
      const oldRightWidth = tl.columnPixelWidths[drag.index + 1];
      const newLeftWidth = oldLeftWidth + deltaPx;
      const newRightWidth = oldRightWidth - deltaPx;
      const newLeftRatio = newLeftWidth / contentWidth;
      const newRightRatio = newRightWidth / contentWidth;
      this.doc.resizeColumn(drag.tableBlockId, drag.index, newLeftRatio, newRightRatio);
    } else {
      const layout = this.getLayout();
      const lb = layout.blocks.find((b) => b.block.id === drag.tableBlockId);
      if (!lb?.layoutTable) return;
      const tl = lb.layoutTable;
      const currentHeight = tl.rowHeights[drag.index];
      const newHeight = Math.max(currentHeight + deltaPx, 20);
      this.doc.setRowHeight(drag.tableBlockId, drag.index, newHeight);
    }

    this.markDirty(drag.tableBlockId);
    // Resize doesn't move the caret, so don't pull the viewport back
    // to where the cursor lives. Fall back to the regular render if
    // the host hasn't wired the no-scroll variant.
    (this.requestRenderNoCursorScroll ?? this.requestRender)();
  }

  /** The pointer's x while a touch handle is dragged, for the edge scroll. */
  private handleDragX: number | null = null;

  /**
   * Start dragging the touch handle at `edge` of the selection: the other end
   * is held and this one follows {@link moveHandleDrag}, as a mouse drag does.
   */
  beginHandleDrag(edge: 'start' | 'end'): boolean {
    const range = this.selection.getNormalizedRange(this.getLayout());
    if (!range || range.tableCellRange) return false;
    const held = edge === 'start' ? range.end : range.start;
    const moved = edge === 'start' ? range.start : range.end;
    this.selection.setRange({ anchor: held, focus: moved });
    this.selection.rawAnchor = held;
    this.isMouseDown = true;
    return true;
  }

  moveHandleDrag(clientX: number, clientY: number): void {
    if (!this.isMouseDown) return;
    this.handleDragX = clientX;
    this.lastMouseClientY = clientY;
    this.updateDragSelection(clientX, clientY);
    this.startDragScroll();
  }

  endHandleDrag(): void {
    this.isMouseDown = false;
    this.handleDragX = null;
    this.stopDragScroll();
  }

  /** A selection change leaves the layout valid; repaint without measuring. */
  private renderSelection(): void {
    (this.requestCursorRender ?? this.requestRender)();
  }

  private updateDragSelection(clientX: number, clientY: number): void {
    // Header/footer drag selection
    if (this.editContext !== 'body') {
      const fakeEvent = { clientX, clientY, target: this.container } as unknown as MouseEvent;
      const result = this.getHFPositionFromMouse(fakeEvent);
      if (result && this.selection.range) {
        const pos: DocPosition = {
          blockId: result.blockId,
          offset: result.offset,
          lineAffinity: result.lineAffinity,
        };
        // Snapped like the body drag below: a header/footer paragraph can
        // hold a hyperlink too, and `findBlock` reaches those blocks, so
        // "a pointer selection never partially covers a link" (#1038) has
        // to hold in this context as well. A range spanning two
        // header/footer blocks is left alone by `expandRangeForLinks`,
        // whose `anchorComesFirst` declines to order what
        // `getBlockIndex` cannot see.
        const snapped = this.setSnappedRange({
          anchor: this.selection.range.anchor,
          focus: pos,
        });
        this.cursor.moveTo(
          snapped.focus,
          snapped.focus.lineAffinity ?? result.lineAffinity,
        );
        this.renderSelection();
      }
      return;
    }

    const at = this.containerPoint(clientX, clientY);
    const s = this.getScaleFactor();
    const x = (at.x + this.container.scrollLeft) / s;
    const y = (at.y - this.getCanvasOffsetTop()) / s;
    const scrollY = this.container.scrollTop / s;
    const result = paginatedPixelToPosition(
      this.getPaginatedLayout(), this.getLayout(), x, y + scrollY, this.getCanvasWidth(),
    );
    if (result && this.selection.range) {
      const anchor = this.selection.range.anchor;
      let pos: DocPosition = {
        blockId: result.blockId,
        offset: result.offset,
        lineAffinity: result.lineAffinity,
      };
      let tableCellRange: DocRange['tableCellRange'] = undefined;

      const anchorCellInfo = this.getCellInfo(anchor.blockId);

      if (anchorCellInfo) {
        const tableBlockId = anchorCellInfo.tableBlockId;
        const outermostTableId = this.findOutermostTableId(tableBlockId);

        // Check if mouse is still in the same table (or its outermost ancestor)

        if (result.blockId === tableBlockId || result.blockId === outermostTableId) {
          // For nested tables, use the outermost table for coordinate
          // resolution since resolveTableCellClick only works with
          // top-level table blocks.
          const resolveTableId = outermostTableId;
          const layout = this.getLayout();
          const lb = layout.blocks.find((b) => b.block.id === resolveTableId);
          if (lb?.layoutTable) {
            const outerCA = this.resolveTableCellClick(resolveTableId, x, y + scrollY);

            if (outerCA) {
              const target = this.resolveCellGesture(
                anchor.blockId, anchorCellInfo, resolveTableId, outerCA, x, y + scrollY,
              );
              if (target?.kind === 'text') {
                // Same cell — text selection mode. The affinity has to
                // travel on the endpoint: `result` describes the table
                // block, not the line inside the cell that was dragged to.
                pos = {
                  blockId: target.resolved.blockId,
                  offset: target.resolved.offset,
                  lineAffinity: target.resolved.lineAffinity,
                };
              } else if (target?.kind === 'cells') {
                tableCellRange = target.tableCellRange;
                pos = target.focus;
              }
            }
          }
        } else {
          // Mouse left the table — block-range selection including
          // the whole table and external content. Drop cell-level anchor so
          // buildRects treats the table as a whole-block highlight.
          this.selection.setRange({
            anchor: { blockId: tableBlockId, offset: 0 },
            focus: pos,
          });
          this.cursor.moveTo(pos, result.lineAffinity);
          this.renderSelection();
          return;
        }
      }

      const snapped = this.setSnappedRange({ anchor, focus: pos, tableCellRange });
      this.cursor.moveTo(
        snapped.focus,
        snapped.focus.lineAffinity ?? result.lineAffinity,
      );
      this.renderSelection();
    }
  }

  /**
   * Store a pointer-driven range, grown so that a partially covered
   * hyperlink is covered whole (#1038), and carry the gesture's raw anchor
   * across the write so the correction stays idempotent and reversible as
   * the drag continues.
   *
   * `raw` is the anchor this gesture *itself* pressed at, and is passed by
   * the gestures that establish a new anchor rather than continue one —
   * word and paragraph select, whose anchor is snapped to a boundary the
   * preceding single click's `rawAnchor` knows nothing about. Drag and
   * shift+click omit it and re-use the stored one.
   */
  private setSnappedRange(range: DocRange, raw?: DocPosition): DocRange {
    const rawAnchor = raw ?? this.selection.rawAnchor ?? range.anchor;
    const snapped = expandRangeForLinks(this.doc, { ...range, anchor: rawAnchor });
    this.selection.setRange(snapped);
    this.selection.rawAnchor = rawAnchor;
    return snapped;
  }

  private startDragScroll(): void {
    if (this.dragScrollRAF !== null) return;

    const scrollStep = () => {
      if (!this.isMouseDown) {
        this.dragScrollRAF = null;
        return;
      }

      const rect = this.container.getBoundingClientRect();
      const relativeY = this.lastMouseClientY - rect.top;
      const edgeZone = 40;
      const maxSpeed = 20;

      let scrollDelta = 0;
      if (relativeY < edgeZone) {
        // Near top edge — scroll up
        const ratio = Math.max(0, (edgeZone - relativeY) / edgeZone);
        scrollDelta = -Math.ceil(ratio * maxSpeed);
      } else if (relativeY > rect.height - edgeZone) {
        // Near bottom edge — scroll down
        const ratio = Math.max(0, (relativeY - (rect.height - edgeZone)) / edgeZone);
        scrollDelta = Math.ceil(ratio * maxSpeed);
      }

      if (scrollDelta !== 0) {
        const before = this.container.scrollTop;
        this.container.scrollTop += scrollDelta;
        // A text box does not scroll; there the pointer still names the focus.
        if (this.container.scrollTop !== before) {
          this.updateDragSelection(
            this.handleDragX ?? this.container.getBoundingClientRect().left + 1,
            this.lastMouseClientY,
          );
        }
      }

      this.dragScrollRAF = requestAnimationFrame(scrollStep);
    };

    this.dragScrollRAF = requestAnimationFrame(scrollStep);
  }

  private stopDragScroll(): void {
    if (this.dragScrollRAF !== null) {
      cancelAnimationFrame(this.dragScrollRAF);
      this.dragScrollRAF = null;
    }
  }

  // --- Text operations ---

  private handleBackspace(): void {
    this.saveSnapshot();
    if (this.deleteSelection()) return;

    // Table cell backspace: delete within cell block, merge blocks, or no-op
    const bsCellInfo = this.getCellInfo(this.cursor.position.blockId);
    if (bsCellInfo) {
      const pos = this.cursor.position;
      if (pos.offset > 0) {
        this.docDeleteText({ blockId: pos.blockId, offset: pos.offset - 1 }, 1);
        this.cursor.moveTo({
          blockId: pos.blockId,
          offset: pos.offset - 1,
        });
      } else {
        // At start of block: find previous block in same cell
        const tableBlock = this.doc.getBlock(bsCellInfo.tableBlockId);
        const cell = tableBlock.tableData!.rows[bsCellInfo.rowIndex].cells[bsCellInfo.colIndex];
        const blockIdx = cell.blocks.findIndex(b => b.id === pos.blockId);
        if (blockIdx > 0) {
          // Merge with previous block in cell
          const prevBlock = cell.blocks[blockIdx - 1];
          const prevLen = getBlockTextLength(prevBlock);
          this.doc.mergeBlocks(prevBlock.id, pos.blockId);
          this.cursor.moveTo({
            blockId: prevBlock.id,
            offset: prevLen,
          });
          this.invalidateLayout();
        } else {
          return; // At start of first block in cell — no-op
        }
      }
      this.markDirty(bsCellInfo.tableBlockId);
      this.requestRender();
      return;
    }

    const blockId = this.cursor.position.blockId;
    const isInBlock = this.cursor.position.offset > 0;
    if (!isInBlock) {
      this.invalidateLayout();
    }
    const newPos = this.doc.deleteBackward(this.cursor.position);
    if (isInBlock) {
      this.markDirty(blockId);
    }
    this.cursor.moveTo(newPos);
    this.requestRender();
  }

  private handleDelete(): void {
    this.saveSnapshot();
    if (this.deleteSelection()) return;

    // Table cell delete: delete within cell block, merge blocks, or no-op
    const delCellInfo = this.getCellInfo(this.cursor.position.blockId);
    if (delCellInfo) {
      const pos = this.cursor.position;
      const blockLen = getBlockTextLength(this.doc.getBlock(pos.blockId));
      if (pos.offset < blockLen) {
        this.docDeleteText(pos, 1);
      } else {
        // At end of block: merge with next block in cell if exists
        const tableBlock = this.doc.getBlock(delCellInfo.tableBlockId);
        const tableCell = tableBlock.tableData!.rows[delCellInfo.rowIndex].cells[delCellInfo.colIndex];
        const blockIdx = tableCell.blocks.findIndex(b => b.id === pos.blockId);
        if (blockIdx + 1 < tableCell.blocks.length) {
          const nextBlock = tableCell.blocks[blockIdx + 1];
          this.doc.mergeBlocks(pos.blockId, nextBlock.id);
          this.invalidateLayout();
        } else {
          return; // At end of last block in cell — no-op
        }
      }
      this.markDirty(delCellInfo.tableBlockId);
      this.requestRender();
      return;
    }

    const block = this.doc.getBlock(this.cursor.position.blockId);
    const len = getBlockTextLength(block);
    if (this.cursor.position.offset < len) {
      this.docDeleteText(this.cursor.position, 1);
      this.markDirty(this.cursor.position.blockId);
    } else {
      // At end of block — merge with next (structural change). Resolve the
      // sibling within the active context so this works in header/footer too
      // (getBlockIndex is already context-aware).
      const ctxBlocks = this.doc.getContextBlocks();
      const idx = this.doc.getBlockIndex(this.cursor.position.blockId);
      if (idx < ctxBlocks.length - 1) {
        const nextBlock = ctxBlocks[idx + 1];
        this.invalidateLayout();
        this.doc.mergeBlocks(this.cursor.position.blockId, nextBlock.id);
      }
    }
    this.requestRender();
  }

  private handleWordBackspace(): void {
    this.saveSnapshot();
    if (this.deleteSelection()) return;
    const pos = this.cursor.position;
    if (pos.offset > 0) {
      const text = getBlockText(this.doc.getBlock(pos.blockId));
      const boundary = findPrevWordBoundary(text, pos.offset);
      const count = pos.offset - boundary;
      this.docDeleteText({ blockId: pos.blockId, offset: boundary }, count);
      this.cursor.moveTo({ blockId: pos.blockId, offset: boundary });
      this.markDirty(pos.blockId);
    } else {
      // At start of block — merge with previous (same as normal backspace)
      if (this.doc.getBlockIndex(pos.blockId) === 0) return;
      this.invalidateLayout();
      const newPos = this.doc.deleteBackward(pos);
      this.cursor.moveTo(newPos);
    }
    this.requestRender();
  }

  private handleWordDelete(): void {
    this.saveSnapshot();
    if (this.deleteSelection()) return;
    const pos = this.cursor.position;
    const block = this.doc.getBlock(pos.blockId);
    const len = getBlockTextLength(block);
    if (pos.offset < len) {
      const text = getBlockText(block);
      const boundary = findNextWordBoundary(text, pos.offset);
      const count = boundary - pos.offset;
      this.docDeleteText(pos, count);
      this.markDirty(pos.blockId);
    } else {
      // At end of block — merge with next (same as normal delete),
      // context-aware so header/footer paragraphs merge correctly.
      const ctxBlocks = this.doc.getContextBlocks();
      const idx = this.doc.getBlockIndex(pos.blockId);
      if (idx < ctxBlocks.length - 1) {
        this.invalidateLayout();
        this.doc.mergeBlocks(pos.blockId, ctxBlocks[idx + 1].id);
      }
    }
    this.requestRender();
  }

  private handleEnter(): void {
    // In a table cell: split block within cell
    const enterCellInfo = this.getCellInfo(this.cursor.position.blockId);
    if (enterCellInfo) {
      this.saveSnapshot();
      // Replacing a selection with a split is one action — see `withUndoUnit`.
      this.withUndoUnit(() => {
        this.deleteSelection();
        const pos = this.cursor.position;
        // URL auto-detection before splitting the block on Enter — mirrors
        // the top-level branch below; this cell branch previously skipped
        // straight to exitLinkIfAtTrailingEdge, so a URL typed into a table
        // cell never got auto-linked.
        this.tryAutoLinkBeforeCursor(pos.blockId, pos.offset);
        this.exitLinkIfAtTrailingEdge(pos);
        const newBlockId = this.docSplitBlock(pos.blockId, pos.offset);
        this.cursor.moveTo({
          blockId: newBlockId,
          offset: 0,
        });
        this.selection.setRange(null);
        this.markDirty(enterCellInfo.tableBlockId);
        this.invalidateLayout();
        this.requestRender();
      });
      return;
    }

    this.saveSnapshot();
    this.withUndoUnit(() => {
      this.deleteSelection();
      this.invalidateLayout();

      // Auto-convert "---" to horizontal rule on Enter
      const enterPos = this.cursor.position;
      const enterBlock = this.doc.getBlock(enterPos.blockId);
      if (enterBlock && enterBlock.type === 'paragraph' && getBlockText(enterBlock) === '---') {
        this.docDeleteText({ blockId: enterPos.blockId, offset: 0 }, 3);
        this.doc.setBlockType(enterPos.blockId, 'horizontal-rule');
        const newId = this.docSplitBlock(enterPos.blockId, 0);
        this.cursor.moveTo({ blockId: newId, offset: 0 });
        this.selection.setRange(null);
        this.requestRender();
        return;
      }

      // URL auto-detection before splitting the block on Enter
      const pos = this.cursor.position;
      this.tryAutoLinkBeforeCursor(pos.blockId, pos.offset);
      this.exitLinkIfAtTrailingEdge(pos);
      const newBlockId = this.docSplitBlock(pos.blockId, pos.offset);

      if (newBlockId === pos.blockId) {
        // Block was converted in-place (e.g., empty list → paragraph)
        this.cursor.moveTo({ blockId: pos.blockId, offset: 0 });
      } else {
        this.cursor.moveTo({ blockId: newBlockId, offset: 0 });
      }
      this.selection.setRange(null);
      this.requestRender();
    });
  }

  /**
   * Shift+Enter: a soft line break (`\n` in the run) wraps the line without
   * splitting the paragraph. Layout renders it; see `MeasuredSegment.softBreak`.
   */
  private handleSoftBreak(): void {
    this.saveSnapshot();
    this.withUndoUnit(() => {
      this.deleteSelection();
      this.ensureEditableBlock();
      const pos = this.cursor.position;
      this.exitLinkIfAtTrailingEdge(pos);
      this.docInsertText(pos, '\n');
      const next = { blockId: pos.blockId, offset: pos.offset + 1 };
      this.markDirty(pos.blockId);
      this.selection.setRange(null);
      this.cursor.moveTo(next, this.getWrapAffinity(next));
      this.requestRender();
    });
  }

  private handlePageBreak(): void {
    // Cannot insert page-break inside table cell
    const cellInfo = this.getCellInfo(this.cursor.position.blockId);
    if (cellInfo) return;

    this.saveSnapshot();
    this.withUndoUnit(() => {
      this.deleteSelection();
      this.invalidateLayout();

      const pos = this.cursor.position;
      // Split at cursor position first
      const newBlockId = this.docSplitBlock(pos.blockId, pos.offset);

      // Insert a page-break block between the two halves
      const blocks = this.doc.document.blocks;
      const splitIndex = blocks.findIndex((b) => b.id === newBlockId);
      const pageBreakBlock = createBlock('page-break');
      this.doc.insertBlockAt(splitIndex, pageBreakBlock);

      // Move cursor to the block after the page-break
      this.cursor.moveTo({ blockId: newBlockId, offset: 0 });
      this.selection.setRange(null);
      this.requestRender();
    });
  }

  private handleTab(shift: boolean): void {
    // Table cell Tab/Shift+Tab navigation
    if (this.isInCell(this.cursor.position.blockId)) {
      this.pending?.clear();
      if (shift) {
        this.moveToPrevCell();
      } else {
        this.moveToNextCell(true);
      }
      this.selection.setRange(null);
      this.requestRender();
      return;
    }

    // Gate on the focus block: Tab is the list-level shortcut, not the
    // general indent (Cmd+] / handleIndent is). When focus lands on a
    // plain paragraph, no-op even if the selection extends into bullets
    // behind it — keeps Tab quiet in non-list contexts.
    const cursorBlock = this.doc.getBlock(this.cursor.position.blockId);
    if (cursorBlock.type !== 'list-item') return;

    // `saveSnapshot()` stays above the unit, never inside it: it also flushes
    // the pre-edit caret into presence, and that write is dropped inside an
    // open batch — see `withUndoUnit`.
    this.saveSnapshot();
    // One Tab moves a whole subtree, so it is N `setBlockType` writes — see
    // `applyListLevelChanges` for why they have to share one undo unit.
    this.withUndoUnit(() => {
      this.applyListLevelChanges(shift ? -1 : 1);
    });
    this.invalidateLayout();
    this.requestRender();
  }

  /**
   * Move every selected list item's level by `delta`, carrying its nested
   * children so the subtree's relative depth survives (#1050). The plan
   * is computed from the pre-edit levels before anything is written.
   *
   * Callers must wrap this in `doc.batch()`: it writes once per block in
   * the subtree, and `YorkieDocStore.setBlockType` opens its own
   * `withUpdate`, so unbatched each carried child would be its own Yorkie
   * change and its own `doc.history` entry — one Cmd+Z would leave the
   * subtree half-moved.
   */
  private applyListLevelChanges(delta: 1 | -1): void {
    const changes = planListLevelChanges(
      (fn) => this.forEachBlockInSelection(fn),
      delta,
    );
    for (const change of changes) {
      this.doc.setBlockType(change.block.id, 'list-item', {
        listKind: change.block.listKind,
        listLevel: change.listLevel,
      });
    }
  }

  /**
   * The block chords act on every block in the selection, as the toolbar
   * controls do, and cost one undo unit — see {@link withUndoUnit}.
   */
  private handleAlign(alignment: 'left' | 'center' | 'right' | 'justify'): void {
    this.saveSnapshot();
    this.withUndoUnit(() => {
      this.forEachBlockInSelection((block) => {
        this.doc.applyBlockStyle(block.id, { alignment });
      });
    });
    this.invalidateLayout();
    this.requestRender();
  }

  private toggleList(kind: 'ordered' | 'unordered'): void {
    this.saveSnapshot();
    this.withUndoUnit(() => toggleBlocksList(this.doc, this.walkSelection, kind));
    this.invalidateLayout();
    this.requestRender();
  }

  /** Set every selected block's type in one undo unit. */
  private setSelectionBlockType(
    type: BlockType,
    opts?: { headingLevel?: HeadingLevel },
  ): void {
    this.saveSnapshot();
    this.withUndoUnit(() => setBlocksType(this.doc, this.walkSelection, type, opts));
    this.invalidateLayout();
    this.requestRender();
  }

  /** {@link forEachBlockInSelection}, bound for the shared block commands. */
  private readonly walkSelection = (fn: (block: Block) => void): void =>
    this.forEachBlockInSelection(fn);

  private handleIndent(): void {
    const INDENT_STEP = 36;
    // `saveSnapshot()` above the unit — see `withUndoUnit`.
    this.saveSnapshot();
    // One undo unit for the whole gesture — see `applyListLevelChanges`.
    this.withUndoUnit(() => {
      this.applyListLevelChanges(1);
      this.forEachBlockInSelection((block) => {
        if (block.type === 'list-item') return;
        this.doc.applyBlockStyle(block.id, {
          marginLeft: (block.style.marginLeft ?? 0) + INDENT_STEP,
        });
      });
    });
    this.invalidateLayout();
    this.requestRender();
  }

  private handleOutdent(): void {
    const INDENT_STEP = 36;
    // `saveSnapshot()` above the unit — see `withUndoUnit`.
    this.saveSnapshot();
    // One undo unit for the whole gesture — see `applyListLevelChanges`.
    this.withUndoUnit(() => {
      this.applyListLevelChanges(-1);
      this.forEachBlockInSelection((block) => {
        if (block.type === 'list-item') return;
        const current = block.style.marginLeft ?? 0;
        if (current <= 0) return;
        this.doc.applyBlockStyle(block.id, {
          marginLeft: Math.max(0, current - INDENT_STEP),
        });
      });
    });
    this.invalidateLayout();
    this.requestRender();
  }

  /**
   * Invoke fn for every leaf block in the current selection, with the
   * sibling array that contains it — list nesting is implied by adjacency
   * within one container, so callers that walk a subtree need both.
   * Handles cell-internal blocks, cross-table selections, and cursor-only.
   */
  private forEachBlockInSelection(
    fn: (block: Block, siblings: ReadonlyArray<Block>) => void,
  ): void {
    if (this.selection.hasSelection() && this.selection.range) {
      const range = this.selection.range;
      // Cell-range selection
      if (range.tableCellRange) {
        const cr = range.tableCellRange;
        const tableBlock = this.doc.getBlock(cr.blockId);
        if (tableBlock.tableData) {
          const minR = Math.min(cr.start.rowIndex, cr.end.rowIndex);
          const maxR = Math.max(cr.start.rowIndex, cr.end.rowIndex);
          const minC = Math.min(cr.start.colIndex, cr.end.colIndex);
          const maxC = Math.max(cr.start.colIndex, cr.end.colIndex);
          for (let r = minR; r <= maxR; r++) {
            for (let c = minC; c <= maxC; c++) {
              const cell = tableBlock.tableData.rows[r]?.cells[c];
              if (!cell || cell.colSpan === 0) continue;
              for (const cellBlock of cell.blocks) {
                fn(cellBlock, cell.blocks);
              }
            }
          }
          return;
        }
      }
      // Same-cell cross-block selection
      const anchorCI = this.getCellInfo(range.anchor.blockId);
      const focusCI = this.getCellInfo(range.focus.blockId);
      if (anchorCI && focusCI &&
          anchorCI.tableBlockId === focusCI.tableBlockId &&
          anchorCI.rowIndex === focusCI.rowIndex &&
          anchorCI.colIndex === focusCI.colIndex) {
        const tableBlock = this.doc.getBlock(anchorCI.tableBlockId);
        const cell = tableBlock.tableData!.rows[anchorCI.rowIndex].cells[anchorCI.colIndex];
        const aIdx = cell.blocks.findIndex(b => b.id === range.anchor.blockId);
        const fIdx = cell.blocks.findIndex(b => b.id === range.focus.blockId);
        const lo = Math.min(aIdx, fIdx);
        const hi = Math.max(aIdx, fIdx);
        for (let i = lo; i <= hi; i++) {
          fn(cell.blocks[i], cell.blocks);
        }
        return;
      }
      // Top-level multi-block (with table traversal)
      const startIdx = this.doc.getBlockIndex(range.anchor.blockId);
      const endIdx = this.doc.getBlockIndex(range.focus.blockId);
      if (startIdx >= 0 && endIdx >= 0) {
        const lo = Math.min(startIdx, endIdx);
        const hi = Math.max(startIdx, endIdx);
        // `getContextBlocks()`, not `document.blocks`: `getBlockIndex` above
        // resolves against the *active* context, so a header/footer selection
        // yields indices into the header/footer array. Reading the body array
        // with them would visit unrelated body blocks — or `undefined` past
        // its end — instead of the selected header items. Same container the
        // cursor-only fallback resolves through (`siblingsOf`), and the same
        // one `editor.ts`'s equivalent walker uses.
        const contextBlocks = this.doc.getContextBlocks();
        for (let i = lo; i <= hi; i++) {
          const b = contextBlocks[i];
          if (b.type === 'table' && b.tableData) {
            for (const row of b.tableData.rows) {
              for (const cell of row.cells) {
                if (cell.colSpan === 0) continue;
                for (const cellBlock of cell.blocks) {
                  fn(cellBlock, cell.blocks);
                }
              }
            }
          } else {
            fn(b, contextBlocks);
          }
        }
        return;
      }
    }
    const cursorBlock = this.doc.getBlock(this.cursor.position.blockId);
    fn(cursorBlock, this.siblingsOf(cursorBlock));
  }

  /**
   * The array that holds `block` next to its neighbours — the cell it
   * lives in, or its region's top-level blocks.
   *
   * `Doc.siblingBlocksOf`, not a parent-map lookup here: the caret can sit
   * in a header/footer list, whose blocks live outside the body array, and
   * the map is only as fresh as the last layout pass. Guessing the region's
   * top-level array when the map misses hands back an array that does not
   * contain `block`, and the subtree planner then finds nothing to do —
   * silently turning the whole gesture into a no-op. The model's lookup
   * keeps the same full-walk fallback `findBlock` does, and resolves the
   * parent table without throwing, so a table a peer removed since the last
   * layout cannot escape the middle of a Tab. Same helper `editor.ts`'s
   * equivalent walker uses, so the two cannot drift.
   */
  private siblingsOf(block: Block): ReadonlyArray<Block> {
    return this.doc.siblingBlocksOf(block.id) ?? [block];
  }

  private tryAutoConvert(blockId: string): boolean {
    const block = this.doc.getBlock(blockId);
    // The number of a footnote is stored as a `*`.
    if (!block || block.type !== 'paragraph' || block.inlines.some(isStructuralInline)) return false;
    const text = getBlockText(block);

    // Heading: "# " through "###### "
    const headingMatch = text.match(/^(#{1,6}) $/);
    if (headingMatch) {
      const level = headingMatch[1].length as HeadingLevel;
      this.docDeleteText({ blockId, offset: 0 }, text.length);
      this.doc.setBlockType(blockId, 'heading', { headingLevel: level });
      this.cursor.moveTo({ blockId, offset: 0 });
      this.invalidateLayout();
      return true;
    }

    // Unordered list: "- " or "* "
    if (text === '- ' || text === '* ') {
      this.docDeleteText({ blockId, offset: 0 }, text.length);
      this.doc.setBlockType(blockId, 'list-item', { listKind: 'unordered', listLevel: 0 });
      this.cursor.moveTo({ blockId, offset: 0 });
      this.invalidateLayout();
      return true;
    }

    // Ordered list: "1. "
    if (text === '1. ') {
      this.docDeleteText({ blockId, offset: 0 }, text.length);
      this.doc.setBlockType(blockId, 'list-item', { listKind: 'ordered', listLevel: 0 });
      this.cursor.moveTo({ blockId, offset: 0 });
      this.invalidateLayout();
      return true;
    }

    return false;
  }

  /**
   * Check if the token immediately before `cursorOffset` in the given block
   * is a URL, and if so apply an `href` inline style to convert it into a
   * clickable hyperlink.
   */
  private tryAutoLinkBeforeCursor(blockId: string, cursorOffset: number): void {
    const block = this.doc.getBlock(blockId);
    if (!block) return;
    const text = getBlockText(block);
    const match = detectUrlBeforeCursor(text, cursorOffset);
    if (!match) return;

    const range = {
      anchor: { blockId, offset: match.start },
      focus: { blockId, offset: match.end },
    };
    this.doc.applyInlineStyle(range, { href: match.url });
    this.markDirty(blockId);
  }

  /**
   * Repaint after a caret-only move (no document mutation). Prefers the
   * host's paint-only `requestCursorRender` (reuses cached layout) and falls
   * back to a full `requestRender` when unwired. Only call from paths that
   * are guaranteed not to change document content.
   */
  private requestCaretRender(): void {
    (this.requestCursorRender ?? this.requestRender)();
  }

  private handleArrow(
    direction: 'left' | 'right' | 'up' | 'down',
    shiftKey: boolean,
    wordMod = false,
  ): void {
    this.pending?.clear();
    try {
      this.handleArrowInner(direction, shiftKey, wordMod);
    } catch {
      // Stale blockParentMap data (e.g. table rows removed by remote edit).
      // Rebuild layout so the next keypress has fresh data.
      this.invalidateLayout();
      this.requestRender();
    }
  }

  private handleArrowInner(
    direction: 'left' | 'right' | 'up' | 'down',
    shiftKey: boolean,
    wordMod = false,
  ): void {
    const pos = this.cursor.position;

    // Table cell arrow key handling: keep cursor within cell boundaries
    const arrowCellInfo = this.getCellInfo(pos.blockId);
    if (arrowCellInfo) {
      let newPos: DocPosition | undefined;
      const tableBlockId = arrowCellInfo.tableBlockId;

      if (direction === 'left') {
        if (wordMod) {
          newPos = this.moveWordLeft(pos);
        } else {
          const moved = this.moveLeft(pos);
          if (moved === pos) {
            if (shiftKey) {
              // Shift+Left at cell start: move to previous cell for cross-cell selection
              const prevCellPos = this.getPrevCellLastPosition(arrowCellInfo);
              if (prevCellPos) {
                newPos = prevCellPos;
              } else {
                // At first cell: exit table upward (region-aware).
                newPos = this.getPositionBeforeTable(tableBlockId);
              }
            } else if (this.moveToPrevCell()) {
              this.selection.setRange(null);
              this.requestRender();
              return;
            }
            if (!newPos) return;
          } else {
            newPos = moved;
          }
        }
      } else if (direction === 'right') {
        if (wordMod) {
          newPos = this.moveWordRight(pos);
        } else {
          const moved = this.moveRight(pos);
          if (moved === pos) {
            if (shiftKey) {
              // Shift+Right at cell end: move to next cell for cross-cell selection
              const nextCellPos = this.getNextCellFirstPosition(arrowCellInfo);
              if (nextCellPos) {
                newPos = nextCellPos;
              } else {
                // At last cell: exit table downward (region-aware).
                newPos = this.getPositionAfterTable(tableBlockId);
              }
            } else if (this.moveToNextCell()) {
              this.selection.setRange(null);
              this.requestRender();
              return;
            }
            if (!newPos) return;
          } else {
            newPos = moved;
          }
        }
      } else if (direction === 'up') {
        const tableBlock = this.doc.getBlock(tableBlockId);
        const cell = tableBlock.tableData!.rows[arrowCellInfo.rowIndex].cells[arrowCellInfo.colIndex];
        const tl = this.getActiveLayout().blocks.find(b => b.block.id === tableBlockId)?.layoutTable;
        const layoutCell = tl?.cells[arrowCellInfo.rowIndex]?.[arrowCellInfo.colIndex];

        // Try line-by-line navigation within the cell first
        if (layoutCell && !layoutCell.merged) {
          const prevLine = this.moveCellLine(pos, layoutCell, cell, -1);
          if (prevLine) {
            newPos = prevLine;
            // Skip the block-level fallback below
          }
        }

        if (!newPos) {
        // Fall back to block/cell navigation
        const blockIdx = cell.blocks.findIndex(b => b.id === pos.blockId);
        if (blockIdx > 0) {
          const prevBlock = cell.blocks[blockIdx - 1];
          // If previous block is a nested table, enter its last row — unless
          // it has none to enter, in which case the caret lands on the table
          // block itself, exactly as it would on any non-table block.
          const td = prevBlock.tableData;
          const enteredPrev =
            prevBlock.type === 'table' && td
              ? lastCellBlock(
                  prevBlock,
                  arrowCellInfo.colIndex < td.columnWidths.length
                    ? arrowCellInfo.colIndex
                    : 0,
                )
              : undefined;
          const prevTarget = enteredPrev ?? prevBlock;
          newPos = {
            blockId: prevTarget.id,
            offset: Math.min(pos.offset, getBlockTextLength(prevTarget)),
          };
        } else {
          // At first block — move to cell above or exit table
          if (arrowCellInfo.rowIndex > 0) {
            const aboveRow = arrowCellInfo.rowIndex - 1;
            let aboveCell = tableBlock.tableData!.rows[aboveRow].cells[arrowCellInfo.colIndex];
            // Resolve covered cell to its merge top-left
            if (aboveCell?.colSpan === 0) {
              const tl = findMergeTopLeft(tableBlock.tableData!, aboveRow, arrowCellInfo.colIndex);
              aboveCell = tableBlock.tableData!.rows[tl.rowIndex].cells[tl.colIndex];
            }
            const lastBlock = aboveCell.blocks[aboveCell.blocks.length - 1];
            // If last block is a nested table, enter it — or land on it when
            // it has no rows to enter (see `lastCellBlock`).
            const innerTd = lastBlock.tableData;
            const enteredAbove =
              lastBlock.type === 'table' && innerTd
                ? lastCellBlock(
                    lastBlock,
                    Math.min(arrowCellInfo.colIndex, innerTd.columnWidths.length - 1),
                  )
                : undefined;
            const aboveTarget = enteredAbove ?? lastBlock;
            newPos = {
              blockId: aboveTarget.id,
              offset: Math.min(pos.offset, getBlockTextLength(aboveTarget)),
            };
          } else {
            // Exit table upward (region-aware: body, header, or footer).
            const parentCellInfo = this.getActiveLayout().blockParentMap.get(tableBlockId);
            if (parentCellInfo) {
              // Nested table — move to the block before this table in parent cell
              const parentTable = this.doc.getBlock(parentCellInfo.tableBlockId);
              const parentCell = parentTable.tableData!.rows[parentCellInfo.rowIndex].cells[parentCellInfo.colIndex];
              const idx = parentCell.blocks.findIndex(b => b.id === tableBlockId);
              if (idx > 0) {
                const prevBlock = parentCell.blocks[idx - 1];
                newPos = { blockId: prevBlock.id, offset: getBlockTextLength(prevBlock) };
              } else if (parentCellInfo.rowIndex > 0) {
                // Move to the cell above in the outer table
                const aboveRow = parentCellInfo.rowIndex - 1;
                let aboveCell = parentTable.tableData!.rows[aboveRow].cells[parentCellInfo.colIndex];
                if (aboveCell?.colSpan === 0) {
                  const tl = findMergeTopLeft(parentTable.tableData!, aboveRow, parentCellInfo.colIndex);
                  aboveCell = parentTable.tableData!.rows[tl.rowIndex].cells[tl.colIndex];
                }
                const lastBlock = aboveCell.blocks[aboveCell.blocks.length - 1];
                newPos = { blockId: lastBlock.id, offset: getBlockTextLength(lastBlock) };
              } else {
                // Exit outer table
                const outerIdx = this.doc.getBlockIndex(parentCellInfo.tableBlockId);
                if (outerIdx > 0) {
                  const prevBlock = this.doc.getContextBlocks()[outerIdx - 1];
                  newPos = { blockId: prevBlock.id, offset: getBlockTextLength(prevBlock) };
                }
              }
            } else {
              const blockIndex = this.doc.getBlockIndex(tableBlockId);
              if (blockIndex > 0) {
                const prevBlock = this.doc.getContextBlocks()[blockIndex - 1];
                newPos = { blockId: prevBlock.id, offset: getBlockTextLength(prevBlock) };
              }
            }
          }
        }
        } // end if (!newPos)
      } else if (direction === 'down') {
        const tableBlock = this.doc.getBlock(tableBlockId);
        const cell = tableBlock.tableData!.rows[arrowCellInfo.rowIndex].cells[arrowCellInfo.colIndex];
        const tl2 = this.getActiveLayout().blocks.find(b => b.block.id === tableBlockId)?.layoutTable;
        const layoutCell2 = tl2?.cells[arrowCellInfo.rowIndex]?.[arrowCellInfo.colIndex];

        // Try line-by-line navigation within the cell first
        if (layoutCell2 && !layoutCell2.merged) {
          const nextLine = this.moveCellLine(pos, layoutCell2, cell, 1);
          if (nextLine) {
            newPos = nextLine;
          }
        }

        if (!newPos) {
        const blockIdx = cell.blocks.findIndex(b => b.id === pos.blockId);
        if (blockIdx < cell.blocks.length - 1) {
          const nextBlock = cell.blocks[blockIdx + 1];
          // If next block is a nested table, enter its first row — or land on
          // it when it has none (see `firstCellBlock`).
          const nextTd = nextBlock.tableData;
          const enteredNext =
            nextBlock.type === 'table' && nextTd
              ? firstCellBlock(
                  nextBlock,
                  Math.min(arrowCellInfo.colIndex, nextTd.columnWidths.length - 1),
                )
              : undefined;
          const nextTarget = enteredNext ?? nextBlock;
          newPos = {
            blockId: nextTarget.id,
            offset: Math.min(pos.offset, getBlockTextLength(nextTarget)),
          };
        } else {
          // At last block — move to cell below or exit table
          const td = tableBlock.tableData!;
          const currentCell = td.rows[arrowCellInfo.rowIndex].cells[arrowCellInfo.colIndex];
          const nextRow = arrowCellInfo.rowIndex + (currentCell.rowSpan ?? 1);
          if (nextRow < td.rows.length) {
            let belowCell = td.rows[nextRow].cells[arrowCellInfo.colIndex];
            // Resolve covered cell to its merge top-left
            if (belowCell?.colSpan === 0) {
              const tl = findMergeTopLeft(td, nextRow, arrowCellInfo.colIndex);
              belowCell = td.rows[tl.rowIndex].cells[tl.colIndex];
            }
            const firstBlock = belowCell.blocks[0];
            // If first block is a nested table, enter it — or land on it when
            // it has no rows to enter (see `firstCellBlock`).
            const innerTd = firstBlock.tableData;
            const enteredBelow =
              firstBlock.type === 'table' && innerTd
                ? firstCellBlock(
                    firstBlock,
                    Math.min(arrowCellInfo.colIndex, innerTd.columnWidths.length - 1),
                  )
                : undefined;
            const belowTarget = enteredBelow ?? firstBlock;
            newPos = {
              blockId: belowTarget.id,
              offset: Math.min(pos.offset, getBlockTextLength(belowTarget)),
            };
          } else {
            // Exit table downward (region-aware: body, header, or footer).
            const parentCellInfo = this.getActiveLayout().blockParentMap.get(tableBlockId);
            if (parentCellInfo) {
              // Nested table — move to the block after this table in parent cell
              const parentTable = this.doc.getBlock(parentCellInfo.tableBlockId);
              const parentCell = parentTable.tableData!.rows[parentCellInfo.rowIndex].cells[parentCellInfo.colIndex];
              const idx = parentCell.blocks.findIndex(b => b.id === tableBlockId);
              if (idx + 1 < parentCell.blocks.length) {
                const nextBlock = parentCell.blocks[idx + 1];
                newPos = { blockId: nextBlock.id, offset: 0 };
              } else {
                // No more blocks — move to cell below in outer table
                const outerTd = parentTable.tableData!;
                const outerCell = outerTd.rows[parentCellInfo.rowIndex].cells[parentCellInfo.colIndex];
                const outerNextRow = parentCellInfo.rowIndex + (outerCell.rowSpan ?? 1);
                if (outerNextRow < outerTd.rows.length) {
                  let belowCell = outerTd.rows[outerNextRow].cells[parentCellInfo.colIndex];
                  if (belowCell?.colSpan === 0) {
                    const tl = findMergeTopLeft(outerTd, outerNextRow, parentCellInfo.colIndex);
                    belowCell = outerTd.rows[tl.rowIndex].cells[tl.colIndex];
                  }
                  newPos = { blockId: belowCell.blocks[0].id, offset: 0 };
                } else {
                  // Exit outer table
                  const outerIdx = this.doc.getBlockIndex(parentCellInfo.tableBlockId);
                  const nextId = this.doc.ensureBlockAfter(outerIdx);
                  newPos = { blockId: nextId, offset: 0 };
                }
              }
            } else {
              const blockIndex = this.doc.getBlockIndex(tableBlockId);
              const nextId = this.doc.ensureBlockAfter(blockIndex);
              newPos = { blockId: nextId, offset: 0 };
            }
          }
        }
        } // end if (!newPos) for down
      }

      if (newPos) {
        if (shiftKey) {
          // No link snapping here, deliberately — unlike the pointer
          // gestures and unlike the merged-cell expansion two lines down
          // (#1038). Shift+arrow advances the focus one character per
          // keypress, so a snap would make the first Shift+Right into a
          // link swallow the whole link and the next Shift+Left re-snap
          // it: the selection could express no intermediate state and a
          // pointer, which can always be moved back out, has no such
          // problem. A cell range has no sub-cell granularity to lose,
          // which is why merges do snap on shift+arrow.
          const anchor = this.selection.range?.anchor ?? pos;
          const anchorCI = this.getCellInfo(anchor.blockId);
          const newPosCI = this.getCellInfo(newPos.blockId);
          // Detect cross-cell shift selection
          if (anchorCI && newPosCI &&
              anchorCI.tableBlockId === newPosCI.tableBlockId &&
              (anchorCI.rowIndex !== newPosCI.rowIndex ||
               anchorCI.colIndex !== newPosCI.colIndex)) {
            // Cross-cell: use tableCellRange, expanded to cover any merges it touches
            this.selection.setRange({
              anchor, focus: newPos,
              tableCellRange: expandCellRangeForMerges(
                {
                  blockId: anchorCI.tableBlockId,
                  start: { rowIndex: anchorCI.rowIndex, colIndex: anchorCI.colIndex },
                  end: { rowIndex: newPosCI.rowIndex, colIndex: newPosCI.colIndex },
                },
                this.doc.getBlock(anchorCI.tableBlockId).tableData!,
              ),
            });
          } else if (anchorCI && !newPosCI) {
            // Exiting table: block-range with anchor at table boundary
            this.selection.setRange({
              anchor: { blockId: anchorCI.tableBlockId, offset: 0 },
              focus: newPos,
            });
          } else {
            this.selection.setRange({ anchor, focus: newPos });
          }
        } else {
          this.selection.setRange(null);
        }
        this.cursor.moveTo(newPos);
        this.requestRender();
      }
      return;
    }

    const move = (p: DocPosition): DocPosition => {
      switch (direction) {
        case 'left': return wordMod ? this.moveWordLeft(p) : this.moveLeft(p);
        case 'right': return wordMod ? this.moveWordRight(p) : this.moveRight(p);
        case 'up': return this.moveVertical(p, -1);
        case 'down': return this.moveVertical(p, 1);
      }
    };

    // For left/right, affinity is known statically. For up/down,
    // moveVertical sets cursor.lineAffinity from paginatedPixelToPosition,
    // so we must not overwrite it.
    const isVertical = direction === 'up' || direction === 'down';
    const hAffinity = direction === 'right' ? 'forward' as const : 'backward' as const;

    if (shiftKey) {
      const newPos = move(pos);
      const anchor = this.selection.range?.anchor ?? pos;
      const focusAffinity = isVertical ? this.cursor.lineAffinity : hAffinity;
      this.selection.setRange({
        anchor,
        focus: { ...newPos, lineAffinity: focusAffinity },
      });
      this.cursor.moveTo(newPos, focusAffinity);
    } else if (this.selection.hasSelection() && this.selection.range) {
      // Collapse selection to the appropriate boundary. Bounded: this reads
      // `start`/`end` only — the raw anchor and focus, which the merge
      // expansion never touches — and a plain arrow key runs it on every
      // press, over a table whose size is a peer's to choose.
      const layout = this.getActiveLayout();
      const normalized = this.selection.getNormalizedRange(
        layout,
        MAX_MERGE_EXPANSION_CELLS,
      );
      if (normalized) {
        const collapsePos = (direction === 'left' || direction === 'up')
          ? normalized.start
          : normalized.end;
        this.cursor.moveTo(collapsePos);
      }
      this.selection.setRange(null);
    } else {
      const newPos = move(pos);
      this.selection.setRange(null);
      this.cursor.moveTo(newPos, isVertical ? this.cursor.lineAffinity : hAffinity);
    }

    // Non-table caret move: no document content changed, so reuse the cached
    // layout instead of re-measuring the whole body.
    this.requestCaretRender();
  }

  private handleHome(shiftKey: boolean): void {
    this.pending?.clear();
    const newPos = this.getVisualLineStart(this.cursor.position);
    if (shiftKey) {
      const anchor = this.selection.range?.anchor ?? this.cursor.position;
      // A visual line start is a wrap boundary whenever the line is a
      // continuation, so the focus needs the same forward affinity the
      // caret gets — otherwise the highlight paints on the line above.
      this.selection.setRange({
        anchor,
        focus: { ...newPos, lineAffinity: 'forward' },
      });
    } else {
      this.selection.setRange(null);
    }
    this.cursor.moveTo(newPos, 'forward');
    this.requestCaretRender();
  }

  private handleEnd(shiftKey: boolean): void {
    this.pending?.clear();
    const newPos = this.getVisualLineEnd(this.cursor.position);
    if (shiftKey) {
      const anchor = this.selection.range?.anchor ?? this.cursor.position;
      this.selection.setRange({ anchor, focus: newPos });
    } else {
      this.selection.setRange(null);
    }
    this.cursor.moveTo(newPos);
    this.requestCaretRender();
  }

  private handleDocStart(shiftKey: boolean): void {
    this.pending?.clear();
    const blocks = this.doc.getContextBlocks();
    if (blocks.length === 0) return;
    const newPos: DocPosition = { blockId: blocks[0].id, offset: 0 };
    if (shiftKey) {
      const anchor = this.selection.range?.anchor ?? this.cursor.position;
      this.selection.setRange({ anchor, focus: newPos });
    } else {
      this.selection.setRange(null);
    }
    this.cursor.moveTo(newPos);
    this.requestCaretRender();
  }

  private handleDocEnd(shiftKey: boolean): void {
    this.pending?.clear();
    const blocks = this.doc.getContextBlocks();
    if (blocks.length === 0) return;
    const lastBlock = blocks[blocks.length - 1];
    const newPos: DocPosition = { blockId: lastBlock.id, offset: getBlockTextLength(lastBlock) };
    if (shiftKey) {
      const anchor = this.selection.range?.anchor ?? this.cursor.position;
      this.selection.setRange({ anchor, focus: newPos });
    } else {
      this.selection.setRange(null);
    }
    this.cursor.moveTo(newPos);
    this.requestCaretRender();
  }

  private handleLineBackspace(): void {
    this.saveSnapshot();
    if (this.deleteSelection()) return;
    const pos = this.cursor.position;
    const lineStart = this.getVisualLineStart(pos);
    if (lineStart.offset < pos.offset) {
      const count = pos.offset - lineStart.offset;
      this.docDeleteText(lineStart, count);
      // Forward, as `handleHome` does for this same value: a continuation
      // line's start IS a wrap boundary, and reading it backward would draw
      // the caret at the end of the line above the one just emptied.
      this.cursor.moveTo(lineStart, 'forward');
      this.markDirty(pos.blockId);
    } else if (pos.offset > 0) {
      // Cursor is at visual line start but not block start — delete to block start
      this.docDeleteText({ blockId: pos.blockId, offset: 0 }, pos.offset);
      this.cursor.moveTo({ blockId: pos.blockId, offset: 0 });
      this.markDirty(pos.blockId);
    } else {
      if (this.doc.getBlockIndex(pos.blockId) === 0) return;
      this.invalidateLayout();
      const newPos = this.doc.deleteBackward(pos);
      this.cursor.moveTo(newPos);
    }
    this.requestRender();
  }

  private selectAll(): void {
    this.pending?.clear();
    const blocks = this.doc.getContextBlocks();
    if (blocks.length === 0) return;
    const firstBlock = blocks[0];
    const lastBlock = blocks[blocks.length - 1];
    this.selection.setRange({
      anchor: { blockId: firstBlock.id, offset: 0 },
      focus: {
        blockId: lastBlock.id,
        offset: getBlockTextLength(lastBlock),
      },
    });
    this.cursor.moveTo({
      blockId: lastBlock.id,
      offset: getBlockTextLength(lastBlock),
    });
    this.requestRender();
  }

  /**
   * Cmd/Ctrl+\ — the keyboard half of Clear formatting.
   *
   * Shares `CLEAR_INLINE_STYLE` with the toolbar button
   * (`EditorAPI.clearInlineFormatting`) and the slides text-box entry, so
   * all three clear exactly the same keys. This used to keep its own
   * hand-rolled list, which had drifted — it omitted `fontSize`,
   * `fontFamily`, `color` and `backgroundColor`, so the shortcut cleared
   * strictly less than the button, and it carried `href`, so it deleted
   * hyperlinks (issue #1051).
   */
  private clearFormatting(): void {
    if (!this.selection.hasSelection() || !this.selection.range) {
      // Collapsed caret — pending the cleared style so the next typed
      // run is plain. Same key set as the range path, so typing after
      // the caret lands wherever the range write would have left it.
      //
      // With one addition. `pending.set` *replaces* the pending state
      // rather than merging into it, and `CLEAR_INLINE_STYLE` no longer
      // carries an `href` key at all — so at a link's trailing edge this
      // would wipe the `href: undefined` that `exitLinkIfAtTrailingEdge`
      // armed, and the next typed character would inherit the link from
      // the run behind the caret. Not removing a hyperlink is the point
      // of #1051; silently *extending* one is not, so re-arm the exit
      // (`setPendingStyleGuarded`).
      this.setPendingStyleGuarded(CLEAR_INLINE_STYLE);
      this.requestRender();
      return;
    }
    this.saveSnapshot();
    this.applyStyleToSelection(this.selection.range, CLEAR_INLINE_STYLE);
  }

  /**
   * `pending.set` for a collapsed caret, with the link-extension guard.
   *
   * Every collapsed-caret seed here is derived from the caret's own run
   * style, and at a hyperlink's trailing edge that run *is* the link — so
   * the seed carries its `href` and the next typed character silently
   * extends the hyperlink. `pending.set` also replaces rather than merges,
   * so an unguarded write discards the `href: undefined` that
   * `exitLinkIfAtTrailingEdge` already armed there.
   *
   * The docs toolbar half solves this on its own shared seed
   * (`pendingStyleFor` in `view/editor.ts`); this is the keyboard half, so
   * Cmd+B/I/U/S and Cmd+\ agree with it on where a link ends. Both read the
   * same `isAtLinkTrailingEdge`. No caller here ever writes an `href` of its
   * own — insert/remove-link goes through the link commands, not pending —
   * so there is no "the write means it" case to exempt.
   */
  private setPendingStyleGuarded(seed: Partial<InlineStyle>): void {
    const prev = this.pending?.get();
    const exitsLink =
      isAtLinkTrailingEdge(this.doc, this.cursor.position) ||
      !!(prev && 'href' in prev && prev.href === undefined);
    this.pending?.set(
      exitsLink ? { ...seed, ...NO_LINK } : seed,
      this.cursor.position,
    );
  }

  private toggleStyle(style: Partial<InlineStyle>): void {
    // Resolve the visual style at the caret — caret's inline style with
    // any pending-style overrides layered on so re-toggling reads the
    // currently *displayed* state (toolbar buttons + pending) and not
    // the stale doc-level style underneath. Pending is collapsed-only:
    // the common selection-creating paths (handleMouseDown, handleArrow,
    // selectAll) clear it before extending. When `selection.hasSelection()`
    // is true the merge is therefore expected to be a no-op — the
    // unguarded form is defense-in-depth, not a behaviour change.
    const base = this.getStyleAtCursor();
    const visual = this.pending?.has()
      ? { ...base, ...this.pending.get()! }
      : base;
    // What the caret *renders*: the block's named-style inline defaults
    // under the visual style. Used only to decide add-vs-remove — `visual`
    // itself stays raw, because it is what gets stored as the pending style
    // and baking a style default into a run breaks the lazy cascade when the
    // named style is later redefined (see `getSelectionStyleImpl`). Without
    // this layer, Cmd+I inside a Heading 6 (whose built-in style supplies
    // italic) computed `!false` and re-applied italic — a permanent visual
    // no-op, and the opposite verdict from the toolbar's summary.
    const effectiveVisual = { ...this.styleDefaultsAtCursor(), ...visual };
    const resolved: Partial<InlineStyle> = {};
    for (const key of Object.keys(style) as (keyof InlineStyle)[]) {
      if (typeof style[key] === 'boolean') {
        // Decide add-vs-remove from the *range* whenever there is one —
        // the caret style is only a fallback (collapsed caret, or a range
        // holding no text runs). See `isStyleOnInSelection` for why.
        const inRange = this.isStyleOnInSelection(key);
        (resolved as Record<string, unknown>)[key] = !(
          inRange ?? !!effectiveVisual[key]
        );
      } else {
        (resolved as Record<string, unknown>)[key] = style[key];
      }
    }
    // Superscript and subscript are exclusive. The store enforces it on a
    // range write (`resolveScriptExclusion`), but the collapsed path below
    // layers `resolved` over the caret style into pending, where a
    // subscript caret would otherwise show — and seed — both.
    if (resolved.superscript) resolved.subscript = false;
    else if (resolved.subscript) resolved.superscript = false;

    if (!this.selection.hasSelection() || !this.selection.range) {
      // Collapsed caret — record the toggle in pending so the next
      // typed character picks it up. Mirrors the toolbar's collapsed
      // path through editor.applyStyle, guard included: `visual` is
      // caret-derived, so at a link's trailing edge it carries the link's
      // `href` and Cmd+B would re-arm the hyperlink the caret just left.
      this.setPendingStyleGuarded({ ...visual, ...resolved });
      this.requestRender();
      return;
    }
    this.applyStyleToSelection(this.selection.range, resolved);
  }

  /**
   * Write an inline style over a selection, whatever shape it has.
   *
   * The single write path for every keyboard style command — the B/I/U/S
   * toggles, clear formatting (Cmd+\) and the format painter's apply
   * (Cmd+Alt+V). Routing lives here because `Doc.applyInlineStyle` ignores
   * `range.tableCellRange` by contract: handed a cell rectangle it normalizes
   * the endpoints to the parent *table* block and rewrites every cell in the
   * table. Clear-formatting and the format painter used to call it directly
   * and did exactly that.
   *
   * Dirty-marking follows the shape too: a rectangle marks its table, every
   * other shape marks whatever `dirtyBlockIdsForRange` derives from the very
   * slices the write covered.
   *
   * Both writes go through {@link withUndoUnit}: `Doc.applyInlineStyle` and
   * `applyInlineStyleToCells` call `store.applyStyle` once per *slice*, so
   * bolding a select-all cost one Cmd+Z per block and, past Yorkie's 50-entry
   * cap, dropped the oldest slices outright (issue #1045).
   *
   * A caller that snapshots does so *before* this, never inside one — see
   * `withUndoUnit`. Two of the three do (`clearFormatting`, the format
   * painter's apply); `toggleStyle` deliberately does not, and no caller may
   * snapshot from within. What `saveSnapshot()` buys on `YorkieDocStore` is a
   * reverse *caret*: it stages the pre-edit position, and the store records it
   * with `addToHistory` on the next write. A style toggle moves no offsets and
   * no caret, so there is nothing to reverse.
   *
   * What an unstaged write records is *usually* nothing at all — and only
   * usually, which is the honest form of this claim. `consumePendingCursor()`
   * clears the staged position on every write, so an unstaged toggle that
   * follows a write finds nothing staged, skips `recordHistoryPresence`
   * entirely, and undo leaves the caret where the toggle left it. The
   * exception is a `saveSnapshot()` whose path then returned without writing
   * — `handleBackspace` at the first block of a table cell, a table border
   * drag under a pixel — which leaves a position staged for the next write to
   * consume as *its* reverse caret. That predates this batch and belongs to
   * the staging protocol, not to style: the same stale caret would reach any
   * write that followed. The undo *unit* is unaffected either way, since it
   * comes from the batch here.
   */
  private applyStyleToSelection(
    range: DocRange,
    style: Partial<InlineStyle>,
  ): void {
    // Cell rectangle — `Doc` walks it with the same `visitCellRectangleSlices`
    // `isStyleOnInSelection` reads through, so the add-vs-remove decision
    // covers the cells this writes.
    if (range.tableCellRange) {
      const cellRange = range.tableCellRange;
      this.withUndoUnit(() => {
        this.doc.applyInlineStyleToCells(cellRange, style);
      });
      this.markDirty(cellRange.blockId);
      this.requestRender();
      return;
    }

    this.withUndoUnit(() => {
      this.doc.applyInlineStyle(range, style);
    });
    // Repaint exactly what was written — same traversal, so the two cannot
    // drift apart (see `dirtyBlockIdsForRange`). Read after the unit commits,
    // so it walks what the store really holds.
    for (const id of dirtyBlockIdsForRange(this.doc, range)) this.markDirty(id);
    this.requestRender();
  }

  /**
   * The raw run style at the caret, read through the one shared caret walk
   * (`model/caret-style.ts`) that `view/editor.ts` and the slides text-box
   * editor drive too. Raw, not effective: callers here *store* the result
   * (pending style, format painter), and baking a named-style default into a
   * run breaks the lazy cascade when the style is later redefined.
   */
  private getStyleAtCursor(): Partial<InlineStyle> {
    return caretInlineStyle(this.doc, this.cursor.position);
  }

  /**
   * The format the painter (Mod+Alt+C) copies.
   *
   * Applied as a *merge patch* over the target runs, so an absent key means
   * "leave the target's value alone" — a buffer holding only the flags the
   * source happens to have can add bold but can never take it away. Every
   * boolean is therefore made explicit: `true` where the source shows the
   * flag, `false` where it does not, which is exactly the "turn it off"
   * patch `Doc.applyInlineStyle` already knows how to write.
   *
   * The value read is the *effective* one — the run's own flag, else the
   * block's named-style default — so painting from an italic Heading 6 makes
   * the target italic instead of clearing it. Only the booleans are baked
   * this way; the other keys stay raw, keeping the lazy cascade intact.
   *
   * `image`, `pageNumber` and `href` are dropped: they are structural inline
   * kinds — *what the run is* — not how it looks, which is why
   * `CLEAR_INLINE_STYLE` leaves all three out too. The buffer is merged
   * over every run of the target selection, so carrying them would graft the
   * source's image / page-number field / hyperlink onto each of those runs.
   */
  private captureFormatAtCursor(
    position: DocPosition = this.cursor.position,
  ): Partial<InlineStyle> {
    const full = caretInlineStyle(this.doc, position);
    const defaults = caretStyleDefaults(this.doc, position);
    const on = (key: keyof InlineStyle): boolean =>
      ((full[key] ?? defaults[key]) as boolean | undefined) === true;
    const {
      href: _href,
      ...raw
    } = besideStyle(full);
    return {
      ...raw,
      bold: on('bold'),
      italic: on('italic'),
      underline: on('underline'),
      strikethrough: on('strikethrough'),
      superscript: raw.superscript === undefined && full.superscript ? false : on('superscript'),
      subscript: on('subscript'),
    };
  }

  /**
   * Named-style inline defaults of the caret's block — the layer the
   * renderer paints under each run's explicit style. Kept separate from
   * `getStyleAtCursor` so callers that *store* the caret style (pending
   * style, style application) keep writing raw runs.
   */
  private styleDefaultsAtCursor(): Partial<InlineStyle> {
    return caretStyleDefaults(this.doc, this.cursor.position);
  }

  /**
   * Is a boolean inline style set on every text run of the selection?
   *
   * The keyboard shortcuts (Cmd/Ctrl+B / I / U, Cmd/Ctrl+Shift+X) must
   * decide add-vs-remove from the *range*, not from the caret: with a
   * backward (right-to-left) selection the caret sits at the range's start,
   * where `getStyleAtCursor()` resolves the run *preceding* the selection.
   * The shortcut therefore inverted the wrong value and re-applying a style
   * could stay a permanent no-op (issue #715). Shares `getRangeStyleSummary`'s
   * walk (`visitStyledRunsInRange`) — same runs, same named-style inline
   * defaults layered under each run — so keyboard and toolbar agree: a mixed
   * range (some runs on, some off) counts as *not* applied, so the next
   * press styles the whole range.
   *
   * Returns `undefined` when there is no selection, or when the range holds
   * no text runs — the caller then falls back to the caret style.
   */
  private isStyleOnInSelection(key: keyof InlineStyle): boolean | undefined {
    const range = this.selection.range;
    if (!this.selection.hasSelection() || !range) return undefined;

    let sawRun = false;
    let allOn = true;
    visitStyledRunsInRange(this.doc, range, (style) => {
      sawRun = true;
      if (!(style as Record<string, unknown>)[key]) allOn = false;
    });

    return sawRun ? allOn : undefined;
  }

  // --- Cell helpers ---

  private isInCell(blockId: string): boolean {
    return this.getActiveLayout().blockParentMap.has(blockId);
  }

  private getCellInfo(blockId: string): BlockCellInfo | undefined {
    // Use the active (body / header / footer) layout so table cell editing
    // works in every region. In body context this is the body layout, so
    // behavior is unchanged there.
    return this.getActiveLayout().blockParentMap.get(blockId);
  }

  /**
   * Move the cursor one visual line up (direction=-1) or down (direction=1)
   * within a table cell. Returns undefined if already at the first/last line
   * of the cell, so the caller can fall back to block/cell navigation.
   */
  private moveCellLine(
    pos: DocPosition,
    layoutCell: import('./table-layout.js').LayoutTableCell,
    cell: import('../model/types.js').TableCell,
    direction: -1 | 1,
  ): DocPosition | undefined {
    // Find which cell line the cursor is on
    const blockIdx = cell.blocks.findIndex(b => b.id === pos.blockId);
    if (blockIdx < 0) return undefined;

    const lineStart = layoutCell.blockBoundaries[blockIdx] ?? 0;
    const lineEnd = layoutCell.blockBoundaries[blockIdx + 1] ?? layoutCell.lines.length;

    // Find the current line within this block, respecting lineAffinity
    // so that at a wrap boundary the cursor stays on the correct visual line.
    let remaining = pos.offset;
    let currentLine = lineStart;
    for (let li = lineStart; li < lineEnd; li++) {
      let lineChars = 0;
      for (const run of layoutCell.lines[li].runs) lineChars += run.text.length;
      if (remaining < lineChars || (remaining === lineChars && li === lineEnd - 1)) {
        currentLine = li;
        break;
      }
      // At a wrap boundary with forward affinity, the cursor belongs to
      // the next line — keep iterating.
      if (remaining === lineChars && this.cursor.lineAffinity === 'forward' && li < lineEnd - 1) {
        remaining = 0;
        currentLine = li + 1;
        break;
      }
      remaining -= lineChars;
      currentLine = li;
    }

    const targetLine = currentLine + direction;

    // Check bounds: can we move within the cell's lines?
    if (targetLine < 0 || targetLine >= layoutCell.lines.length) return undefined;

    // If the target line is in a different block, compute the new position
    // within that block.
    let targetBlockIdx = blockIdx;
    for (let bi = layoutCell.blockBoundaries.length - 1; bi >= 0; bi--) {
      if (targetLine >= (layoutCell.blockBoundaries[bi] ?? 0)) {
        targetBlockIdx = bi;
        break;
      }
    }
    const targetBlock = cell.blocks[targetBlockIdx];
    if (!targetBlock) return undefined;

    // Skip nested table lines — fall back to block navigation
    if (layoutCell.lines[targetLine].nestedTable) return undefined;

    // Compute character offset: count chars from target block start to
    // target line, then clamp the cursor's column position to the line length.
    const targetLineStart = layoutCell.blockBoundaries[targetBlockIdx] ?? 0;
    let charsBeforeTargetLine = 0;
    for (let li = targetLineStart; li < targetLine; li++) {
      for (const run of layoutCell.lines[li].runs) charsBeforeTargetLine += run.text.length;
    }
    let targetLineChars = 0;
    for (const run of layoutCell.lines[targetLine].runs) targetLineChars += run.text.length;

    // `remaining` is the cursor's column position within the current line
    const offset = charsBeforeTargetLine + Math.min(remaining, targetLineChars);

    return { blockId: targetBlock.id, offset };
  }

  /**
   * Get the last cursor position in a cell, entering nested tables if the
   * last block is a table.
   *
   * The descent goes through `lastCellBlock` rather than reaching for
   * `rows[rows.length - 1].cells[...]` itself, because a table with no rows is
   * a shape this model really holds: every reader materializes a table nested
   * at or past `MAX_TABLE_NESTING_DEPTH` as `{ ...tableData, rows: [] }`, and
   * a peer can put one at the end of a cell with ordinary Tree writes. The
   * raw walk turned that into a `TypeError` on the first Shift-Tab aimed at
   * the cell before it. `undefined` means there is nothing to enter, so the
   * caret lands on the table block itself — what it already does for any
   * block it cannot descend into.
   */
  private lastPositionInCell(cell: import('../model/types.js').TableCell): DocPosition {
    let lastBlock = cell.blocks[cell.blocks.length - 1];
    while (lastBlock?.type === 'table' && lastBlock.tableData) {
      const entered = lastCellBlock(lastBlock);
      if (!entered) break;
      lastBlock = entered;
    }
    return { blockId: lastBlock.id, offset: getBlockTextLength(lastBlock) };
  }

  /**
   * Walk up the blockParentMap chain from a (possibly nested) block to find
   * its cell address within a specific outer table.
   */
  private findOuterCellAddress(blockId: string, outerTableId: string): CellAddress | undefined {
    const map = this.getLayout().blockParentMap;
    let currentId = blockId;
    const seen = new Set<string>([currentId]);
    while (true) {
      const info = map.get(currentId);
      if (!info) return undefined;
      if (info.tableBlockId === outerTableId) {
        return { rowIndex: info.rowIndex, colIndex: info.colIndex };
      }
      currentId = info.tableBlockId;
      // Block ids come from peer-written CRDT attributes, so a parent chain
      // that loops is representable; bail out rather than spin. Same guard as
      // `resolveNestedTableLayout`'s walk.
      if (seen.has(currentId)) return undefined;
      seen.add(currentId);
    }
  }

  /**
   * The top-level table enclosing `tableBlockId` (itself, if it is top-level).
   *
   * Hit-testing only works against top-level table blocks, so both pointer
   * gestures have to climb out of a nested table first.
   */
  private findOutermostTableId(tableBlockId: string): string {
    const map = this.getLayout().blockParentMap;
    let outermost = tableBlockId;
    const seen = new Set<string>([outermost]);
    while (true) {
      const parentInfo = map.get(outermost);
      if (!parentInfo || seen.has(parentInfo.tableBlockId)) break;
      outermost = parentInfo.tableBlockId;
      seen.add(outermost);
    }
    return outermost;
  }

  /**
   * Resolve a pointer gesture anchored in `anchorCellInfo`'s cell and ending
   * at `outerCA` of the top-level table `resolveTableId` (logical coordinates
   * `x`/`y`) into what it should select.
   *
   * Shared by the drag and the shift+click paths. They used to each construct
   * the cell rectangle themselves, and the shift+click copy only knew about
   * top-level tables — so shift+click inside a *nested* table, the very case
   * the drag path handles here, collapsed the caret instead (#1049).
   *
   * Returns `undefined` when the gesture names no cell of the anchor's table
   * tree at all, which the callers treat as "no cell selection".
   */
  private resolveCellGesture(
    anchorBlockId: string,
    anchorCellInfo: BlockCellInfo,
    resolveTableId: string,
    outerCA: CellAddress,
    x: number,
    y: number,
  ): CellGestureTarget | undefined {
    const layout = this.getLayout();
    // Resolve the full position (handles nested tables internally)
    const resolved = this.resolveOffsetInCellAtXY(resolveTableId, outerCA, x, y);
    const resolvedCellInfo = layout.blockParentMap.get(resolved.blockId);
    const anchorTableId = anchorCellInfo.tableBlockId;

    if (resolvedCellInfo && resolvedCellInfo.tableBlockId === anchorTableId) {
      if (resolvedCellInfo.rowIndex === anchorCellInfo.rowIndex &&
          resolvedCellInfo.colIndex === anchorCellInfo.colIndex) {
        // Same cell — text selection mode.
        return { kind: 'text', resolved };
      }

      // Different cell in the SAME table (e.g., inner table cell-range
      // selection) — use that table for cell-range mode.
      const innerTableData = this.doc.getBlock(anchorTableId).tableData;
      if (!innerTableData) return undefined;
      const tableCellRange = expandCellRangeForMerges(
        {
          blockId: anchorTableId,
          start: { rowIndex: anchorCellInfo.rowIndex, colIndex: anchorCellInfo.colIndex },
          end: { rowIndex: resolvedCellInfo.rowIndex, colIndex: resolvedCellInfo.colIndex },
        },
        innerTableData,
      );
      const targetCell = innerTableData.rows[resolvedCellInfo.rowIndex]
        ?.cells[resolvedCellInfo.colIndex];
      if (!targetCell) return undefined;
      return {
        kind: 'cells',
        tableCellRange,
        focus: { blockId: targetCell.blocks[0].id, offset: 0 },
      };
    }

    // Different cell in different tables or outer table — cell-range mode
    // within the outermost table.
    const outerAnchorCA = this.findOuterCellAddress(anchorBlockId, resolveTableId);
    if (!outerAnchorCA) return undefined;
    const tableData = this.doc.getBlock(resolveTableId).tableData;
    if (!tableData) return undefined;
    const tableCellRange = expandCellRangeForMerges(
      { blockId: resolveTableId, start: outerAnchorCA, end: outerCA },
      tableData,
    );
    const targetCell = tableData.rows[outerCA.rowIndex]?.cells[outerCA.colIndex];
    if (!targetCell) return undefined;
    return {
      kind: 'cells',
      tableCellRange,
      focus: { blockId: targetCell.blocks[0].id, offset: 0 },
    };
  }

  // --- Helpers ---

  /**
   * Run the store writes of ONE user action so they cost ONE undo unit.
   *
   * `YorkieDocStore` takes an undo unit per `doc.update()`, and its
   * `snapshot()` is a no-op, so an action that writes per block costs one
   * Cmd+Z per block. That is not only a granularity annoyance: Yorkie's undo
   * stack is capped at 50 entries (`MaxUndoRedoStackDepth`) and `pushUndo`
   * `shift()`s the *oldest* entry once it is full. `deleteSelection()` deletes
   * from the last block backwards, so on a select-all over ~100 paragraphs the
   * entries dropped first were the ones holding the tail of the document —
   * unrecoverable by any number of undo presses (issue #1045).
   *
   * `DocStore.batch()` folds the whole body into one store write on both
   * stores. Nested calls short-circuit, which is what lets the primitive
   * (`deleteSelection`) batch itself while a composite action (typing, paste,
   * Enter) still costs one unit for delete + insert together.
   *
   * Two rules the callers depend on:
   *
   * - **The paint stays outside the batch**, the same rule
   *   `withNamedStyleChange` documents. Interior `requestRender()` calls are
   *   held and replayed once — at most once — after the outermost unit
   *   commits, including after a throw, so the screen always shows what the
   *   store really holds. The *layout* is not held with it: each held render
   *   still runs `requestLayoutRefresh()`, because the rest of the unit reads
   *   `getLayout()` (`blockParentMap`, wrap affinity).
   *
   *   That hold carries more than the paint. A render is also what fires the
   *   host's cursor-move subscribers (`afterCursorRender` in `editor.ts`), and
   *   the docs host publishes the *live* caret from one — a presence write
   *   with no `addToHistory`, which is exactly the kind an open batch drops
   *   (the ordering rule below says why). So the hold is also what gets the
   *   caret peers see out of the batch: with the render left inside it, the
   *   only caret published is the bare `{blockId, offset}` each store write
   *   stages for history, and the caret's wrap-boundary reading never reaches
   *   them. Pinned by `tests/app/docs/editor-undo-selection.test.ts` in the
   *   frontend ("a batched edit publishes the caret it ends at"). The general
   *   rule is worth stating once: a non-history presence write is
   *   unpublishable *anywhere* inside a unit, not only at the one call site
   *   that first showed it.
   * - **`saveSnapshot()` must be called before opening a unit, never inside
   *   one.** On `YorkieDocStore` it also flushes the *pre-edit* caret and
   *   selection into presence, which is what Yorkie records as the reverse of
   *   the change; inside an open batch that presence write is held back
   *   (`skipNonHistoryPresence`) until after the change commits, so it is not
   *   what Yorkie reverses and undo would restore the post-edit caret. The
   *   hold is what keeps the *end-of-action* caret this unit's own
   *   `cursor.moveTo()` publishes — the live broadcast peers see — from
   *   erasing that reverse presence; it is replayed once the batch commits
   *   (`YorkieDocStore.flushDeferredCursorPublish`), which only does the right
   *   thing for a caret the action ended on. That ordering costs nothing on `YorkieDocStore` (its `snapshot()` is a
   *   no-op) and nothing on `MemDocStore` either: `MemDocStore.batch()` adopts
   *   a checkpoint taken immediately before it rather than pushing a second,
   *   identical one — see the comment there, and
   *   `test/store/memory.test.ts`'s "snapshot() immediately before a batch"
   *   case, which pins it.
   */
  private withUndoUnit(fn: () => void): void {
    this.undoUnitDepth++;
    try {
      this.doc.batch(fn);
    } finally {
      this.undoUnitDepth--;
      if (this.undoUnitDepth === 0 && this.renderAfterUndoUnit) {
        this.renderAfterUndoUnit = false;
        this.requestRender();
      }
    }
  }

  /**
   * Delete currently selected text. Returns true if there was a selection.
   *
   * One undo unit however many blocks the selection spans — see
   * {@link withUndoUnit}. Callers that write more as part of the same action
   * open their own unit around this one; the nested batch short-circuits.
   */
  private deleteSelection(): boolean {
    if (!this.selection.hasSelection()) return false;
    let deleted = false;
    this.withUndoUnit(() => {
      deleted = this.deleteSelectionImpl();
    });
    return deleted;
  }

  /** The write body of {@link deleteSelection}, always run inside a unit. */
  private deleteSelectionImpl(): boolean {
    // Header/footer: handle directly without layout-based normalization
    if (this.editContext !== 'body' && this.selection.range) {
      const range = this.selection.range;
      const anchor = range.anchor;
      const focus = range.focus;

      if (anchor.blockId === focus.blockId) {
        // Same block — simple text deletion
        const start = Math.min(anchor.offset, focus.offset);
        const end = Math.max(anchor.offset, focus.offset);
        if (start !== end) {
          this.docDeleteText({ blockId: anchor.blockId, offset: start }, end - start);
          this.markDirty(anchor.blockId);
        }
      } else {
        // Multi-block deletion in header/footer
        this.invalidateLayout();
        const blocks = this.doc.getContextBlocks();
        const anchorIdx = blocks.findIndex((b) => b.id === anchor.blockId);
        const focusIdx = blocks.findIndex((b) => b.id === focus.blockId);
        const startIdx = Math.min(anchorIdx, focusIdx);
        const endIdx = Math.max(anchorIdx, focusIdx);
        const startPos = anchorIdx <= focusIdx ? anchor : focus;
        const endPos = anchorIdx <= focusIdx ? focus : anchor;

        // Delete from start offset to end of first block
        const firstBlock = this.doc.getBlock(startPos.blockId);
        const firstLen = getBlockTextLength(firstBlock);
        if (startPos.offset < firstLen) {
          this.docDeleteText(startPos, firstLen - startPos.offset);
        }
        // Delete from beginning of last block to end offset
        if (endPos.offset > 0) {
          this.docDeleteText({ blockId: endPos.blockId, offset: 0 }, endPos.offset);
        }
        // Remove middle blocks (reverse order)
        for (let i = endIdx - 1; i > startIdx; i--) {
          this.doc.deleteBlock(blocks[i].id);
        }
        // Merge first and last
        const updatedBlocks = this.doc.getContextBlocks();
        if (startIdx + 1 < updatedBlocks.length) {
          this.doc.mergeBlocks(updatedBlocks[startIdx].id, updatedBlocks[startIdx + 1].id);
        }
      }

      // Move cursor to selection start
      const a = this.selection.range.anchor;
      const f = this.selection.range.focus;
      let cursorTarget: DocPosition;
      if (a.blockId === f.blockId) {
        cursorTarget = { blockId: a.blockId, offset: Math.min(a.offset, f.offset) };
      } else {
        const blocks = this.doc.getContextBlocks();
        const aIdx = blocks.findIndex((b) => b.id === a.blockId);
        const fIdx = blocks.findIndex((b) => b.id === f.blockId);
        if (fIdx === -1) {
          cursorTarget = { blockId: a.blockId, offset: a.offset };
        } else if (aIdx === -1) {
          cursorTarget = { blockId: f.blockId, offset: f.offset };
        } else {
          cursorTarget = aIdx <= fIdx ? { blockId: a.blockId, offset: a.offset } : { blockId: f.blockId, offset: f.offset };
        }
      }
      this.cursor.moveTo(cursorTarget);
      this.selection.setRange(null);
      this.requestRender();
      return true;
    }

    const layout = this.getLayout();
    const normalized = this.selection.getNormalizedRange(layout);
    if (!normalized) return false;

    // Cell-range mode: clear content of all selected cells
    if (normalized.tableCellRange) {
      const cr = normalized.tableCellRange;
      const block = this.doc.getBlock(cr.blockId);
      if (!block.tableData) return false;
      for (let r = cr.start.rowIndex; r <= cr.end.rowIndex; r++) {
        for (let c = cr.start.colIndex; c <= cr.end.colIndex; c++) {
          const cell = block.tableData.rows[r]?.cells[c];
          if (!cell || cell.colSpan === 0) continue;
          cell.blocks = [{
            id: generateBlockId(),
            type: 'paragraph',
            inlines: [{ text: '', style: {} }],
            style: { ...DEFAULT_BLOCK_STYLE },
          }];
        }
      }
      this.doc.updateBlockDirect(cr.blockId, block);
      // Move cursor to the first block of the first cell in the range
      const firstCell = block.tableData.rows[cr.start.rowIndex].cells[cr.start.colIndex];
      this.cursor.moveTo({
        blockId: firstCell.blocks[0].id,
        offset: 0,
      });
      this.selection.setRange(null);
      this.markDirty(cr.blockId);
      this.requestRender();
      return true;
    }

    const { start, end } = normalized;

    // Cell-internal cross-block deletion
    const startCellInfo = this.getCellInfo(start.blockId);
    const endCellInfo = this.getCellInfo(end.blockId);
    if (startCellInfo && endCellInfo &&
        startCellInfo.tableBlockId === endCellInfo.tableBlockId &&
        startCellInfo.rowIndex === endCellInfo.rowIndex &&
        startCellInfo.colIndex === endCellInfo.colIndex) {
      const tableBlock = this.doc.getBlock(startCellInfo.tableBlockId);
      const cell = tableBlock.tableData!.rows[startCellInfo.rowIndex].cells[startCellInfo.colIndex];
      const startIdx = cell.blocks.findIndex((b) => b.id === start.blockId);
      const endIdx = cell.blocks.findIndex((b) => b.id === end.blockId);

      if (startIdx === endIdx) {
        // Same block within cell
        this.docDeleteText(start, end.offset - start.offset);
        this.markDirty(startCellInfo.tableBlockId);
      } else {
        this.invalidateLayout();

        // Delete from start offset to end of first block
        const firstBlock = cell.blocks[startIdx];
        const firstLen = getBlockTextLength(firstBlock);
        if (start.offset < firstLen) {
          this.docDeleteText(start, firstLen - start.offset);
        }
        // Delete from beginning of last block to end offset
        if (end.offset > 0) {
          this.docDeleteText({ blockId: end.blockId, offset: 0 }, end.offset);
        }
        // Remove middle blocks (reverse order)
        for (let i = endIdx - 1; i > startIdx; i--) {
          this.doc.deleteBlock(cell.blocks[i].id);
        }
        // Merge first and last
        // Re-read cell blocks after deletions
        const updatedTable = this.doc.getBlock(startCellInfo.tableBlockId);
        const updatedCell = updatedTable.tableData!.rows[startCellInfo.rowIndex].cells[startCellInfo.colIndex];
        if (startIdx + 1 < updatedCell.blocks.length) {
          this.doc.mergeBlocks(updatedCell.blocks[startIdx].id, updatedCell.blocks[startIdx + 1].id);
        }
        this.markDirty(startCellInfo.tableBlockId);
      }

      this.cursor.moveTo(start);
      this.selection.setRange(null);
      this.requestRender();
      return true;
    }

    const startBlockIdx = this.doc.getBlockIndex(start.blockId);
    const endBlockIdx = this.doc.getBlockIndex(end.blockId);

    if (startBlockIdx === endBlockIdx) {
      // Same block — mark dirty for incremental layout
      this.docDeleteText(start, end.offset - start.offset);
      this.markDirty(start.blockId);
    } else {
      // Multi-block structural change — force full layout recompute
      this.invalidateLayout();

      // Check if entire document is selected (all blocks from first to last,
      // at offset 0 and end). Replace with a single empty paragraph.
      const blocks = this.doc.document.blocks;
      const firstBlock = this.doc.getBlock(start.blockId);
      const lastBlock = this.doc.getBlock(end.blockId);
      const isFullSelection = startBlockIdx === 0
        && endBlockIdx === blocks.length - 1
        && start.offset === 0
        && end.offset === getBlockTextLength(lastBlock);

      if (isFullSelection) {
        // Replace everything with a single empty paragraph
        const emptyBlock = createBlock();
        this.doc.insertBlockAt(0, emptyBlock);
        // Remove all original blocks (now shifted to indices 1..length-1)
        const remaining = this.doc.document.blocks.length;
        for (let i = remaining - 1; i > 0; i--) {
          this.doc.deleteBlockByIndex(i);
        }
        this.cursor.moveTo({ blockId: emptyBlock.id, offset: 0 });
        this.selection.setRange(null);
        this.requestRender();
        return true;
      }

      // Delete from start to end of first block
      const firstLen = getBlockTextLength(firstBlock);
      if (start.offset < firstLen) {
        this.docDeleteText(start, firstLen - start.offset);
      }

      // Delete from beginning to end position in last block
      if (end.offset > 0) {
        this.docDeleteText({ blockId: end.blockId, offset: 0 }, end.offset);
      }

      // Remove middle blocks
      for (let i = endBlockIdx - 1; i > startBlockIdx; i--) {
        this.doc.deleteBlockByIndex(i);
      }

      // Merge first and last blocks
      const lastBlockId = this.doc.document.blocks[startBlockIdx + 1]?.id;
      if (lastBlockId) {
        this.doc.mergeBlocks(start.blockId, lastBlockId);
      }
    }

    this.cursor.moveTo(start);
    this.selection.setRange(null);
    this.requestRender();
    return true;
  }

  /**
   * Extract selected table cells as a 2D array when a tableCellRange is active.
   */
  private getSelectedTableCells(): TableCell[][] | null {
    // See `getSelectedBlocks()` — the cell-rectangle copy shape resolved its
    // table block through the body layout too, so a rectangle drawn across a
    // header table's cells wrote nothing.
    const layout = this.getActiveLayout();
    const normalized = this.selection.getNormalizedRange(layout);
    if (!normalized?.tableCellRange) return null;

    const cr = normalized.tableCellRange;
    // And for the same reason `normalizeRange()` stopped resolving the table
    // with a flat `layout.blocks` lookup: a *nested* table is not in
    // `layout.blocks` at all, so a cell rectangle painted inside one copied
    // nothing while the delete path happily cleared it (#1049). Fall back to
    // the resolver the painter uses, so what is copied is what is painted.
    const td =
      layout.blocks.find((b) => b.block.id === cr.blockId)?.block.tableData ??
      resolveNestedTableLayout(cr.blockId, layout)?.dataBlock.tableData;
    if (!td) return null;

    const rows: TableCell[][] = [];
    for (let r = cr.start.rowIndex; r <= cr.end.rowIndex; r++) {
      const row: TableCell[] = [];
      for (let c = cr.start.colIndex; c <= cr.end.colIndex; c++) {
        const cell = td.rows[r]?.cells[c];
        if (cell) {
          row.push(cell);
        }
      }
      rows.push(row);
    }
    return rows;
  }

  /**
   * Extract the selected blocks with formatting, trimming the first and last
   * block to the selection boundaries. Block IDs are regenerated.
   */
  private getSelectedBlocks(): Block[] {
    // `getActiveLayout()`, not `getLayout()`: a header or footer block is not
    // in the *body* layout's `blocks` or `blockParentMap`, so every id lookup
    // below missed and a header selection copied an empty payload — a plain
    // header paragraph, not just a header table cell. Its siblings
    // (`isInTable()`, `getVisualLineRange()`, …) already follow the edit
    // context; this path and `getSelectedTableCells()` were the two that did
    // not, which is what confined the issue #872 fix to the body.
    const layout = this.getActiveLayout();
    const normalized = this.selection.getNormalizedRange(layout);
    if (!normalized) return [];

    const { start, end } = normalized;

    // A selection inside a table cell names blocks that are *not* in
    // `layout.blocks` — cell content is its own block list hanging off the
    // table block (issue #872). Resolve those through `blockParentMap`, the
    // same path `isInTable()` / `getSelectedText()` already walk, or the
    // block lookup below fails and the clipboard loses every style and image.
    // `normalizeRange` guarantees both endpoints share one cell whenever
    // either of them is in one, so the start's cell is the whole range's.
    const cellInfo = layout.blockParentMap.get(start.blockId);
    if (cellInfo) {
      // `resolveNestedTableLayout` (not `layout.blocks.find`) so a cell inside
      // a nested table resolves too.
      const resolved = resolveNestedTableLayout(cellInfo.tableBlockId, layout);
      const cell = resolved?.dataBlock.tableData
        ?.rows[cellInfo.rowIndex]?.cells[cellInfo.colIndex];
      if (!cell) return [];
      return this.sliceBlockRange(cell.blocks, start, end);
    }

    // The laid-out blocks give the order, the document the content: a text box
    // lays out transformed copies (scaled sizes, private font names), which
    // must not reach the clipboard.
    const stored = new Map(this.doc.getContextBlocks().map((b) => [b.id, b]));
    const blocks = layout.blocks.map((lb) => stored.get(lb.block.id) ?? lb.block);
    return this.sliceBlockRange(blocks, start, end);
  }

  /**
   * Clone `blocks[start..end]`, trimming the first and last to the selection
   * offsets. Shared by the body and table-cell copy paths — the two differ
   * only in which block list the ids resolve against.
   */
  private sliceBlockRange(blocks: Block[], start: DocPosition, end: DocPosition): Block[] {
    const startBlockIdx = blocks.findIndex((b) => b.id === start.blockId);
    const endBlockIdx = blocks.findIndex((b) => b.id === end.blockId);
    if (startBlockIdx === -1 || endBlockIdx === -1) return [];

    const result: Block[] = [];

    for (let bi = startBlockIdx; bi <= endBlockIdx; bi++) {
      const block = blocks[bi];
      const blockLen = getBlockTextLength(block);
      const sliceStart = bi === startBlockIdx ? start.offset : 0;
      const sliceEnd = bi === endBlockIdx ? end.offset : blockLen;

      const slicedInlines = this.sliceInlines(block.inlines, sliceStart, sliceEnd);
      const cloned: Block = {
        id: generateBlockId(),
        type: block.type,
        inlines: slicedInlines.length > 0 ? slicedInlines : [{ text: '', style: {} }],
        style: withoutSectionMark({ ...block.style }),
      };
      if (block.headingLevel !== undefined) cloned.headingLevel = block.headingLevel;
      if (block.listKind !== undefined) cloned.listKind = block.listKind;
      if (block.listLevel !== undefined) cloned.listLevel = block.listLevel;
      if (block.marker !== undefined) cloned.marker = { ...block.marker };
      if (block.tableData) {
        cloned.tableData = {
          columnWidths: [...block.tableData.columnWidths],
          ...(block.tableData.rowHeights ? { rowHeights: [...block.tableData.rowHeights] } : {}),
          ...(block.tableData.keepTogether ? { keepTogether: true } : {}),
          ...parseAnchorHeight(block.tableData.anchorHeight),
          ...(block.tableData.cellLayout ? { cellLayout: block.tableData.cellLayout } : {}),
          rows: block.tableData.rows.map(row => ({
            ...parseRowFlags({ ...row }, true),
            cells: row.cells.map(cell => ({
              style: { ...cell.style },
              ...(cell.colSpan != null ? { colSpan: cell.colSpan } : {}),
              ...(cell.rowSpan != null ? { rowSpan: cell.rowSpan } : {}),
              blocks: cell.blocks.map(b => ({
                ...b,
                id: generateBlockId(),
                inlines: b.inlines.map(il => ({ text: il.text, style: { ...il.style } })),
                style: { ...b.style },
              })),
            })),
          })),
        };
      }
      result.push(cloned);
    }

    return result;
  }

  /**
   * Slice inlines to extract text from [start, end) character offsets.
   */
  private sliceInlines(inlines: Inline[], start: number, end: number): Inline[] {
    const result: Inline[] = [];
    let pos = 0;

    for (const inline of inlines) {
      const inlineEnd = pos + inline.text.length;
      if (inlineEnd <= start || pos >= end) {
        pos = inlineEnd;
        continue;
      }
      const sliceStart = Math.max(0, start - pos);
      const sliceEnd = Math.min(inline.text.length, end - pos);
      const text = inline.text.slice(sliceStart, sliceEnd);
      if (text.length > 0) {
        result.push({ text, style: { ...inline.style } });
      }
      pos = inlineEnd;
    }

    return result;
  }

  /**
   * If the cursor is on a non-editable block (e.g. horizontal-rule),
   * split it to create a new paragraph and move the cursor there.
   */
  private ensureEditableBlock(): void {
    const block = this.doc.getBlock(this.cursor.position.blockId);
    if (block.type === 'horizontal-rule' || block.type === 'page-break') {
      this.invalidateLayout();
      const newId = this.docSplitBlock(this.cursor.position.blockId, 0);
      this.cursor.moveTo({ blockId: newId, offset: 0 });
    }
  }

  private insertPlainText(text: string): void {
    // If cursor is on a non-editable block, split to create a text block first
    this.ensureEditableBlock();
    // Pasting right after a hyperlink should not extend it into the
    // pasted text, same as typing Enter/Space there (see handleEnter /
    // handleInput's space branch).
    this.exitLinkIfAtTrailingEdge(this.cursor.position);
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) {
        this.invalidateLayout();
        const newBlockId = this.docSplitBlock(
          this.cursor.position.blockId,
          this.cursor.position.offset,
        );
        this.cursor.moveTo({ blockId: newBlockId, offset: 0 });
      }
      if (lines[i].length > 0) {
        this.docInsertText(this.cursor.position, lines[i]);
        const newPos = {
          blockId: this.cursor.position.blockId,
          offset: this.cursor.position.offset + lines[i].length,
        };
        this.markDirty(newPos.blockId);
        this.cursor.moveTo(newPos, this.getWrapAffinity(newPos));
      }
    }
  }

  /**
   * Insert deserialized blocks at the current cursor position, preserving
   * formatting. Handles single-block (inline merge) and multi-block
   * (split + insert) cases.
   */
  private insertBlocks(incoming: Block[]): void {
    if (incoming.length === 0) return;

    // If cursor is on a non-editable block, split to create a text block first
    this.ensureEditableBlock();
    const pos = this.cursor.position;

    // Paste is a producer of the same tree the DOCX importer and the CRDT
    // writers are, so it owes the same absolute nesting ceiling. The clipboard
    // sanitizer can only bound the fragment's *own* depth — it does not know
    // where the fragment lands — so the absolute cap is applied here, where
    // the target's depth is known. Tables past it are dropped; everything
    // around them still pastes.
    const blocks = capTableNesting(
      incoming,
      this.doc.tableNestingDepth(pos.blockId),
    );
    if (blocks.length === 0) return;
    if (blocks.length === 1 && blocks[0].type === 'table') {
      // Single table block: insert as a new block (cannot merge into current).
      this.invalidateLayout();
      // Fresh ids for the whole (possibly nested) table so the paste is
      // independent of its source — no shared cell ids.
      const newBlock = cloneBlockWithFreshIds(blocks[0]);
      // Beside the caret's block wherever that is: `insertBlockAt` is
      // body-index based and can't reach a cell, a header or a footnote.
      this.doc.insertBlockAfter(pos.blockId, newBlock);
      const entered = firstCellBlock(newBlock);
      if (entered) {
        this.cursor.moveTo({ blockId: entered.id, offset: 0 }, 'forward');
      }
    } else if (blocks.length === 1) {
      // Single block: merge pasted inlines into the current block at cursor
      const pastedInlines = blocks[0].inlines;
      const pastedTextLen = pastedInlines.reduce((sum, il) => sum + il.text.length, 0);

      // Insert each inline's text with its style
      // Strategy: split the block at cursor, splice pasted inlines in
      const block = this.doc.getBlock(pos.blockId);
      // Folding pasted text into a block is a merge: an empty bulleted
      // heading's remembered level does not survive it, or removing the list
      // would promote text that was never a heading (`mergeDropsHeadingMemory`).
      const dropsHeadingMemory = pastedTextLen > 0 && mergeDropsHeadingMemory(block);
      const newInlines = this.spliceInlinesAt(block.inlines, pos.offset, pastedInlines);
      block.inlines = newInlines;
      if (dropsHeadingMemory) delete block.headingLevel;
      this.doc.updateBlockDirect(pos.blockId, block);

      const newPos = { blockId: pos.blockId, offset: pos.offset + pastedTextLen };
      this.markDirty(pos.blockId);
      this.cursor.moveTo(newPos, this.getWrapAffinity(newPos));
    } else {
      // Multi-block: split the current block, then insert pasted blocks
      this.invalidateLayout();

      // Split at cursor. `Doc.splitBlock` short-circuits on an *empty* list
      // item — it exits the list and returns the same block instead of
      // splitting — which would leave the head and the tail as one block and
      // interleave the pasted content into itself. There is no text to divide
      // there, so create the empty tail the split would have produced.
      const destBlock = this.doc.getBlock(pos.blockId);
      const splitExitsList =
        destBlock.type === 'list-item' && getBlockTextLength(destBlock) === 0;
      let tailBlockId: string;
      if (splitExitsList) {
        const tail = createBlock('paragraph');
        tail.style = withoutSectionMark({ ...destBlock.style });
        this.doc.insertBlockAfter(pos.blockId, tail);
        // Same pending-style rebind `docSplitBlock` does for a real split.
        this.pending?.rebindAnchor(tail.id);
        tailBlockId = tail.id;
      } else {
        tailBlockId = this.docSplitBlock(pos.blockId, pos.offset);
      }

      // Append first pasted block's inlines to the head block, preserving block metadata
      const headBlock = this.doc.getBlock(pos.blockId);
      const firstPasted = blocks[0];
      const firstPastedInlines = firstPasted.inlines;
      const headOwnTextLen = getBlockTextLength(headBlock);
      const headLevel = foldedHeadingLevel(headBlock, firstPasted, headOwnTextLen);
      headBlock.inlines = this.spliceInlinesAt(headBlock.inlines, headOwnTextLen, firstPastedInlines);
      headBlock.type = firstPasted.type;
      headBlock.style = { ...withoutSectionMark(firstPasted.style), ...sectionMark(headBlock.style) };
      headBlock.headingLevel = headLevel;
      headBlock.listKind = firstPasted.listKind;
      headBlock.listLevel = firstPasted.listLevel;
      headBlock.marker = firstPasted.marker ? { ...firstPasted.marker } : undefined;
      this.doc.updateBlockDirect(pos.blockId, headBlock);

      // Insert middle blocks (blocks[1..n-2]) after the head block, threaded
      // before the split tail. `insertBlocksAfter` is cell-aware (it resolves
      // the sibling's containing array via the store), so this works whether
      // the caret is in the body or inside a table cell — unlike the body-index
      // `insertBlockAt`, which returns -1 in a cell and dropped the blocks into
      // the document body (and then crashed on the stale tail lookup).
      // `cloneBlockWithFreshIds` regenerates every id, recursively for nested
      // tables, so the paste shares no ids with its source.
      //
      // Batched deliberately: the per-block loop this replaced re-read the
      // whole document once per block, and on `YorkieDocStore` cost one CRDT
      // change and one undo unit per block — a 1000-block paste froze the tab
      // for ~3s and then needed 1000 Cmd+Z presses to undo. The surrounding
      // split/head/tail writes are still their own units, so a paste costs a
      // constant few rather than one.
      const middleBlocks: Block[] = [];
      for (let i = 1; i < blocks.length - 1; i++) {
        middleBlocks.push(cloneBlockWithFreshIds(blocks[i]));
      }
      this.doc.insertBlocksAfter(pos.blockId, middleBlocks);

      // Prepend last pasted block's inlines to the tail block, preserving block metadata
      const tailBlock = this.doc.getBlock(tailBlockId);
      const lastPasted = blocks[blocks.length - 1];
      const lastPastedInlines = lastPasted.inlines;
      const lastPastedTextLen = lastPastedInlines.reduce((sum, il) => sum + il.text.length, 0);
      const tailOwnTextLen = getBlockTextLength(tailBlock);
      const tailLevel = foldedHeadingLevel(tailBlock, lastPasted, tailOwnTextLen);
      tailBlock.inlines = this.spliceInlinesAt(tailBlock.inlines, 0, lastPastedInlines);
      tailBlock.type = lastPasted.type;
      tailBlock.style = { ...lastPasted.style };
      tailBlock.headingLevel = tailLevel;
      tailBlock.listKind = lastPasted.listKind;
      tailBlock.listLevel = lastPasted.listLevel;
      tailBlock.marker = lastPasted.marker ? { ...lastPasted.marker } : undefined;
      this.doc.updateBlockDirect(tailBlockId, tailBlock);

      const newPos = { blockId: tailBlockId, offset: lastPastedTextLen };
      this.cursor.moveTo(newPos, this.getWrapAffinity(newPos));
    }
  }

  /**
   * Paste table cells into the current table at the cursor position.
   * If cursor is not in a table, creates a new table block from the cells.
   *
   * The sibling of `insertBlocks` as a paste *producer*, and it owes the same
   * absolute nesting ceiling: a clipboard cell can carry a whole nested table
   * of its own, and this writes one verbatim into a cell that may already sit
   * near the cap. `capTableCellsNesting` is applied at the depth the cell
   * contents actually land at — one past the table that will hold them — so
   * the tables past the ceiling are dropped and everything around them still
   * pastes, exactly as on the block path.
   */
  private pasteTableCells(cells: TableCell[][]): void {
    if (cells.length === 0) return;

    // Table paste is only supported in the body context
    if (this.editContext !== 'body') return;

    const layout = this.getLayout();
    const pos = this.cursor.position;
    const cellInfo = layout.blockParentMap.get(pos.blockId);

    // Cursor inside a cell: the pasted contents replace that cell's blocks, so
    // they land at the caret's own depth. Otherwise a brand-new table is
    // created beside the caret, and its cells' blocks land one level deeper.
    const cellBaseDepth =
      this.doc.tableNestingDepth(pos.blockId) + (cellInfo ? 0 : 1);

    if (!cellInfo) {
      // Cursor not in a table — insert a new table block from the cells
      const rows = cells.length;
      const cols = Math.max(1, ...cells.map(r => r.length));
      const tableBlock = createTableBlock(rows, cols);
      const td = tableBlock.tableData!;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cells[r].length; c++) {
          const cloned = capTableCellsNesting(
            cloneTableCells([[cells[r][c]]]),
            cellBaseDepth,
          )[0][0];
          td.rows[r].cells[c] = cloned;
        }
      }
      // Copied cells carry merge spans verbatim; repair the grid invariant
      // before the table is inserted (see normalizeTableMerges).
      normalizeTableMerges(td);
      this.doc.insertBlockAfter(pos.blockId, tableBlock);
      this.invalidateLayout();
      // `cells` can be empty, and a table built from no rows has no cell to
      // put the caret in; leave it where it is rather than dereference one.
      const entered = td.rows[0]?.cells[0]?.blocks[0];
      if (entered) {
        this.cursor.moveTo({ blockId: entered.id, offset: 0 }, 'forward');
      }
      return;
    }

    // Cursor is in a table — paste cells starting from current cell position
    const tableBlockId = cellInfo.tableBlockId;
    const tableBlock = this.doc.getBlock(tableBlockId);
    const td = tableBlock.tableData;
    if (!td) return;

    const startRow = cellInfo.rowIndex;
    const startCol = cellInfo.colIndex;

    for (let r = 0; r < cells.length; r++) {
      const targetRow = startRow + r;
      if (targetRow >= td.rows.length) break; // clamp

      for (let c = 0; c < cells[r].length; c++) {
        const targetCol = startCol + c;
        if (targetCol >= td.rows[targetRow].cells.length) continue; // clamp

        const cloned = capTableCellsNesting(
          cloneTableCells([[cells[r][c]]]),
          cellBaseDepth,
        )[0][0];
        td.rows[targetRow].cells[targetCol] = cloned;
      }
    }
    // Pasting a range that touches a merge can overrun the grid or leave an
    // orphaned covered cell; repair the merge invariant before persisting.
    normalizeTableMerges(td);
    this.doc.updateBlockDirect(tableBlockId, tableBlock);

    this.invalidateLayout();
    // Move cursor to the last pasted cell's first block
    const lastRow = Math.min(startRow + cells.length - 1, td.rows.length - 1);
    const lastColIdx = Math.max(0, cells[cells.length - 1].length - 1);
    const lastRowCells = td.rows[lastRow]?.cells ?? [];
    const lastCol = Math.min(startCol + lastColIdx, lastRowCells.length - 1);
    const lastCell = lastRowCells[lastCol];
    if (lastCell?.blocks[0]) {
      this.cursor.moveTo({ blockId: lastCell.blocks[0].id, offset: 0 }, 'forward');
    }
  }

  /**
   * Splice pasted inlines into existing inlines at a character offset.
   * Returns the new inlines array with adjacent same-style inlines merged.
   */
  private spliceInlinesAt(
    existing: Inline[],
    offset: number,
    toInsert: Inline[],
  ): Inline[] {
    const before = this.sliceInlines(existing, 0, offset);
    const after = this.sliceInlines(existing, offset, existing.reduce((s, il) => s + il.text.length, 0));

    const combined = [...before, ...toInsert.map((il) => ({ text: il.text, style: { ...il.style } })), ...after];

    // Normalize: merge adjacent inlines with same style, remove empties
    return this.normalizeInlineList(combined);
  }

  /**
   * Merge adjacent inlines with identical styles, remove empty ones.
   */
  private normalizeInlineList(inlines: Inline[]): Inline[] {
    const merged: Inline[] = [];
    for (const inline of inlines) {
      if (inline.text.length === 0) continue;
      const last = merged[merged.length - 1];
      // Structural inlines never merge, however identical they look. An
      // image keeps its payload in the style while its text is a single
      // placeholder character, so one inline describes exactly one object
      // — concatenating two gives a two-character run under a single
      // `style.image`, which cannot describe two images (#726).
      if (last && !isStructuralInline(last) && !isStructuralInline(inline) &&
          this.inlineStylesMatch(last.style, inline.style)) {
        last.text += inline.text;
      } else {
        merged.push({ text: inline.text, style: { ...inline.style } });
      }
    }
    return merged.length > 0 ? merged : [{ text: '', style: {} }];
  }

  private inlineStylesMatch(a: InlineStyle, b: InlineStyle): boolean {
    return (
      a.bold === b.bold &&
      a.italic === b.italic &&
      a.underline === b.underline &&
      a.underlineStyle === b.underlineStyle &&
      a.underlineColor === b.underlineColor &&
      a.strikethrough === b.strikethrough &&
      a.strikeStyle === b.strikeStyle &&
      a.letterSpacing === b.letterSpacing &&
      a.wordSpacing === b.wordSpacing &&
      a.charScale === b.charScale &&
      a.hangulFaces === b.hangulFaces &&
      a.caps === b.caps &&
      a.fontSize === b.fontSize &&
      a.fontFamily === b.fontFamily &&
      a.color === b.color &&
      a.backgroundColor === b.backgroundColor &&
      a.superscript === b.superscript &&
      a.subscript === b.subscript &&
      a.href === b.href &&
      runExtrasEqual(a, b)
    );
  }

  private moveLeft(pos: DocPosition): DocPosition {
    const cellInfo = this.getCellInfo(pos.blockId);
    if (cellInfo) {
      if (pos.offset > 0) {
        return { blockId: pos.blockId, offset: pos.offset - 1 };
      }
      // At start of block: move to end of previous block in same cell
      const tableBlock = this.doc.getBlock(cellInfo.tableBlockId);
      const cell = tableBlock.tableData!.rows[cellInfo.rowIndex].cells[cellInfo.colIndex];
      const blockIdx = cell.blocks.findIndex(b => b.id === pos.blockId);
      if (blockIdx > 0) {
        const prevBlock = cell.blocks[blockIdx - 1];
        // If previous block is a nested table, enter its last cell. A table
        // with no cell to enter (see `lastCellBlock`) is treated as the plain
        // block it looks like from here.
        const entered =
          prevBlock.type === 'table'
            ? lastCellBlock(prevBlock, (prevBlock.tableData?.columnWidths.length ?? 0) - 1)
            : undefined;
        const target = entered ?? prevBlock;
        return { blockId: target.id, offset: getBlockTextLength(target) };
      }
      return pos; // Clamp at cell start
    }
    if (pos.offset > 0) {
      return { blockId: pos.blockId, offset: pos.offset - 1 };
    }
    // Move to end of previous block
    const idx = this.doc.getBlockIndex(pos.blockId);
    const blocks = this.doc.getContextBlocks();
    if (idx > 0) {
      const prevBlock = blocks[idx - 1];
      // If previous block is a table, enter its last cell — or land on it when
      // there is none (see `lastCellBlock`).
      const entered =
        prevBlock.type === 'table'
          ? lastCellBlock(prevBlock, (prevBlock.tableData?.columnWidths.length ?? 0) - 1)
          : undefined;
      const target = entered ?? prevBlock;
      return { blockId: target.id, offset: getBlockTextLength(target) };
    }
    return pos;
  }

  private moveRight(pos: DocPosition): DocPosition {
    const cellInfo = this.getCellInfo(pos.blockId);
    if (cellInfo) {
      const blockLen = getBlockTextLength(this.doc.getBlock(pos.blockId));
      if (pos.offset < blockLen) {
        return { blockId: pos.blockId, offset: pos.offset + 1 };
      }
      // Move to start of next block in same cell
      const tableBlock = this.doc.getBlock(cellInfo.tableBlockId);
      const tableCell = tableBlock.tableData!.rows[cellInfo.rowIndex].cells[cellInfo.colIndex];
      const blockIdx = tableCell.blocks.findIndex(b => b.id === pos.blockId);
      if (blockIdx + 1 < tableCell.blocks.length) {
        const nextBlock = tableCell.blocks[blockIdx + 1];
        // If next block is a nested table, enter its first cell — or land on
        // it when there is none (see `firstCellBlock`).
        const entered =
          nextBlock.type === 'table' ? firstCellBlock(nextBlock) : undefined;
        return { blockId: (entered ?? nextBlock).id, offset: 0 };
      }
      return pos; // Clamp at cell end
    }
    const block = this.doc.getBlock(pos.blockId);
    const len = getBlockTextLength(block);
    if (pos.offset < len) {
      return { blockId: pos.blockId, offset: pos.offset + 1 };
    }
    // Move to start of next block
    const idx = this.doc.getBlockIndex(pos.blockId);
    const blocks = this.doc.getContextBlocks();
    if (idx < blocks.length - 1) {
      const nextBlock = blocks[idx + 1];
      // If next block is a table, enter its first cell — or land on it when
      // there is none (see `firstCellBlock`).
      const entered =
        nextBlock.type === 'table' ? firstCellBlock(nextBlock) : undefined;
      return { blockId: (entered ?? nextBlock).id, offset: 0 };
    }
    return pos;
  }

  private moveWordLeft(pos: DocPosition): DocPosition {
    if (pos.offset > 0) {
      const text = getBlockText(this.doc.getBlock(pos.blockId));
      return { blockId: pos.blockId, offset: findPrevWordBoundary(text, pos.offset) };
    }
    // At start of block — move to end of previous block
    const blocks = this.doc.getContextBlocks();
    const idx = this.doc.getBlockIndex(pos.blockId);
    if (idx > 0) {
      const prevBlock = blocks[idx - 1];
      return { blockId: prevBlock.id, offset: getBlockTextLength(prevBlock) };
    }
    return pos;
  }

  private moveWordRight(pos: DocPosition): DocPosition {
    const block = this.doc.getBlock(pos.blockId);
    const len = getBlockTextLength(block);
    if (pos.offset < len) {
      const text = getBlockText(block);
      return { blockId: pos.blockId, offset: findNextWordBoundary(text, pos.offset) };
    }
    // At end of block — move to start of next block
    const blocks = this.doc.getContextBlocks();
    const idx = this.doc.getBlockIndex(pos.blockId);
    if (idx < blocks.length - 1) {
      return { blockId: blocks[idx + 1].id, offset: 0 };
    }
    return pos;
  }

  /**
   * Find the visual line containing the given position and return
   * the character offset range [start, end] within the block.
   */
  private editedNoteParts(): NotePart[] {
    return noteParts(this.getPaginatedLayout(), this.getCanvasWidth(), this.doc.editFootnoteId);
  }

  private getActiveLayout(): DocumentLayout {
    if (this.editContext === 'header') return this.getHeaderLayout() ?? this.getLayout();
    if (this.editContext === 'footer') return this.getFooterLayout() ?? this.getLayout();
    if (this.editContext === 'footnote') return this.editedNoteParts()[0]?.layout ?? this.getLayout();
    return this.getLayout();
  }

  /**
   * Character range [start, end] of the visual line `pos` falls on.
   *
   * At a soft-wrap boundary the offset belongs to two visual lines at
   * once, so `lineAffinity` picks the one the caret is drawn on:
   * `'backward'` (the cursor's default) means the line that *ends* there,
   * `'forward'` the line that *starts* there. Defaults to the cursor's
   * own affinity, since every caller resolves the cursor position.
   */
  private getVisualLineRange(
    pos: DocPosition,
    lineAffinity: 'forward' | 'backward' = this.cursor.lineAffinity,
  ): [number, number] {
    const layout = this.getActiveLayout();

    // Cell block: find lines from the table layout. `resolveNestedTableLayout`
    // is what makes this work at any nesting depth — an inner table is not a
    // member of `layout.blocks`, so looking `cellInfo.tableBlockId` up there
    // directly (as this used to) missed every block inside a nested cell,
    // leaving `getWrapAffinity` stuck on 'backward' there while the click
    // path already answered 'forward'.
    //
    // Every lookup below is optional and the loop never calls
    // `doc.getBlock`: `blockParentMap` can describe a shape the layout or
    // the document no longer has (a remote edit removing rows, a layout
    // computed before the local insertion being described), and
    // `getWrapAffinity` runs on every keystroke — it must degrade to the
    // block-wide range rather than throw.
    const cellInfo = this.getCellInfo(pos.blockId);
    if (cellInfo) {
      const resolved = resolveNestedTableLayout(cellInfo.tableBlockId, layout);
      const layoutCell = resolved?.layoutTable.cells[cellInfo.rowIndex]?.[cellInfo.colIndex];
      const cell = resolved?.dataBlock.tableData
        ?.rows[cellInfo.rowIndex]?.cells[cellInfo.colIndex];
      const cbi = cell?.blocks.findIndex(b => b.id === pos.blockId) ?? -1;
      if (layoutCell && !layoutCell.merged && cell && cbi >= 0) {
        const startLine = layoutCell.blockBoundaries[cbi] ?? 0;
        const endLine = layoutCell.blockBoundaries[cbi + 1] ?? layoutCell.lines.length;

        let charsBefore = 0;
        for (let li = startLine; li < endLine; li++) {
          let lineChars = 0;
          for (const run of layoutCell.lines[li]?.runs ?? []) {
            lineChars += run.charEnd - run.charStart;
          }
          const lineStart = charsBefore;
          const lineEnd = charsBefore + lineChars;
          // Same boundary rule as findVisualLine: the cell's last line
          // always keeps its end offset, earlier lines only under
          // 'backward' affinity.
          const ownsLineEnd = li === endLine - 1 || lineAffinity === 'backward';
          if (pos.offset >= lineStart && (pos.offset < lineEnd || (ownsLineEnd && pos.offset <= lineEnd))) {
            return [lineStart, lineEnd];
          }
          charsBefore = lineEnd;
        }
        return [0, getBlockTextLength(cell.blocks[cbi])];
      }
    }

    const lb = layout.blocks.find((b) => b.block.id === pos.blockId);
    if (!lb) return [0, 0];

    const info = findVisualLine(lb, pos, lineAffinity);
    if (info) return [info.lineStart, info.lineEnd];

    const total = getBlockTextLength(lb.block);
    return [0, total];
  }

  private getVisualLineStart(
    pos: DocPosition,
    lineAffinity: 'forward' | 'backward' = this.cursor.lineAffinity,
  ): DocPosition {
    const [start] = this.getVisualLineRange(pos, lineAffinity);
    return { blockId: pos.blockId, offset: start };
  }

  private getVisualLineEnd(
    pos: DocPosition,
    lineAffinity: 'forward' | 'backward' = this.cursor.lineAffinity,
  ): DocPosition {
    const [lineStart, lineEnd] = this.getVisualLineRange(pos, lineAffinity);
    const block = this.doc.getBlock(pos.blockId);
    const totalLen = getBlockTextLength(block);

    // For wrapped lines (not the last line), exclude trailing spaces
    if (lineEnd < totalLen) {
      const text = getBlockText(block);
      let end = lineEnd;
      while (end > lineStart && text[end - 1] === ' ') end--;
      return { blockId: pos.blockId, offset: end };
    }

    return { blockId: pos.blockId, offset: lineEnd };
  }

  /**
   * Determine cursor affinity for a position after text insertion.
   * Returns 'forward' when the offset coincides with the start of a
   * non-first visual line (i.e., a line-wrap boundary).
   *
   * Resolved through `getVisualLineRange`, which reads the *active*
   * layout and understands cell blocks at any nesting depth — walking
   * `getLayout().blocks` directly (as this used to) never matched a block
   * inside a table cell or a header/footer, so those regions could only
   * ever answer 'backward'. Asking for the 'forward' reading is what makes
   * the boundary resolve to the line that *starts* there.
   */
  private getWrapAffinity(pos: DocPosition): 'forward' | 'backward' {
    const [start] = this.getVisualLineRange(pos, 'forward');
    return start === pos.offset && start > 0 ? 'forward' : 'backward';
  }

  private moveVerticalInNote(pos: DocPosition, direction: -1 | 1): DocPosition {
    const parts = this.editedNoteParts();
    const lines = parts[0]?.layout.blocks.flatMap((lb) => lb.lines.map((line) => ({ lb, line, y: lb.y + line.y }))) ?? [];
    const here = this.regionCaretProvider?.();
    const nearest = here && nearestPart(parts, here.y + here.height / 2);
    if (!nearest) return pos;
    const at = lines.findIndex(({ line, y }) => nearest.localY >= y && nearest.localY < y + line.height);
    const next = lines[at + direction];
    if (at < 0 || !next) return pos;
    const moved = this.positionInRegion(nearest.part.layout, here.x - nearest.part.left, next.y + next.line.height / 2);
    if (!moved) return pos;
    this.cursor.lineAffinity = moved.lineAffinity;
    return moved;
  }

  private moveVertical(pos: DocPosition, direction: -1 | 1): DocPosition {
    if (this.editContext === 'footnote') return this.moveVerticalInNote(pos, direction);
    // Header/footer: up/down not supported (typically 1-2 lines, use Home/End)
    if (this.editContext !== 'body') return pos;

    const pixel = this.getPixelForPosition(pos, this.cursor.lineAffinity);
    if (!pixel) return pos;

    const paginatedLayout = this.getPaginatedLayout();
    const layout = this.getLayout();
    const canvasWidth = this.getCanvasWidth();

    // At the end of a column the next line is at the top of another one.
    if (layout.columns) {
      const lines = paginatedLayout.pages[0].lines;
      const here = findPageForPosition(paginatedLayout, pos.blockId, pos.offset, layout, this.cursor.lineAffinity)?.pageLine;
      const next = here && lines[lines.indexOf(here) + direction];
      if (here && next && next.line.column !== here.line.column) {
        const shift = layout.columns.lefts[next.line.column ?? 0] - layout.columns.lefts[here.line.column ?? 0];
        const y = getPageYOffset(paginatedLayout, 0) + next.y + next.line.height / 2;
        const moved = paginatedPixelToPosition(paginatedLayout, layout, pixel.x + shift, y, canvasWidth);
        if (moved) {
          this.cursor.lineAffinity = moved.lineAffinity;
          return moved;
        }
      }
    }

    const step = layout.reversed ? -direction : direction;
    const newY = pixel.y + pixel.height * step + pixel.height / 2;
    const result = paginatedPixelToPosition(
      paginatedLayout, layout, pixel.x, newY, canvasWidth,
    );

    // If cursor didn't move, we may be at a page boundary.
    // Jump to the adjacent page's first/last line.
    if (result && result.blockId === pos.blockId && result.offset === pos.offset) {
      const pageInfo = findPageForPosition(paginatedLayout, pos.blockId, pos.offset, layout, this.cursor.lineAffinity);
      if (pageInfo) {
        let nextPageIndex = pageInfo.pageIndex + direction;
        // Over a page with only the rest of a note.
        while (paginatedLayout.pages[nextPageIndex]?.lines.length === 0) nextPageIndex += direction;
        const nextPage = paginatedLayout.pages[nextPageIndex];
        if (nextPage && nextPage.lines.length > 0) {
          // Down → first line of next page, Up → last line of previous page
          const targetLine = direction === 1
            ? nextPage.lines[0]
            : nextPage.lines[nextPage.lines.length - 1];
          const pageTop = getPageYOffset(paginatedLayout, nextPageIndex);
          const targetY = pageTop + targetLine.y + targetLine.line.height / 2;
          const crossPageResult = paginatedPixelToPosition(
            paginatedLayout, layout, pixel.x, targetY, canvasWidth,
          );
          if (crossPageResult
              && !(crossPageResult.blockId === pos.blockId && crossPageResult.offset === pos.offset)) {
            this.cursor.lineAffinity = crossPageResult.lineAffinity;
            return crossPageResult;
          }
          // Cross-page pixel lookup returned the same position (e.g. the
          // adjacent page only contains a tall table block). Fall back to
          // the block on that page line and enter the table if applicable.
          const fallbackBlock = layout.blocks[targetLine.blockIndex]?.block;
          if (fallbackBlock?.type === 'table' && fallbackBlock.tableData) {
            const td = fallbackBlock.tableData;
            // `undefined` when the table has no cell to enter (see
            // `firstCellBlock`) — then there is nowhere on that page to go,
            // which is the same answer the non-table case gives.
            const entered =
              direction === -1
                ? lastCellBlock(fallbackBlock, td.columnWidths.length - 1)
                : firstCellBlock(fallbackBlock);
            if (entered) {
              return {
                blockId: entered.id,
                offset: Math.min(pos.offset, getBlockTextLength(entered)),
              };
            }
          }
          return pos;
        }
      }
    }

    // If the result is on the same visual line (first line up or last line down),
    // jump to line start (up) or line end (down).
    if (result) {
      const lb = layout.blocks.find((b) => b.block.id === pos.blockId);
      if (lb) {
        const info = findVisualLine(lb, pos, this.cursor.lineAffinity);
        if (info) {
          const sameBlock = result.blockId === pos.blockId;
          const isFirstLine = info.lineIndex === 0;
          const isLastLine = info.lineIndex === info.totalLines - 1;
          if (direction === -1 && sameBlock && isFirstLine && layout.blocks[0]?.block.id === pos.blockId) {
            this.cursor.lineAffinity = 'forward';
            return { blockId: pos.blockId, offset: info.lineStart };
          }
          if (direction === 1 && sameBlock && isLastLine && layout.blocks[layout.blocks.length - 1]?.block.id === pos.blockId) {
            this.cursor.lineAffinity = 'backward';
            return { blockId: pos.blockId, offset: info.lineEnd };
          }
        }
      }
      // If result lands on a table block, enter its first/last cell
      const targetBlock = this.doc.document.blocks.find((b) => b.id === result.blockId);
      if (targetBlock?.type === 'table' && targetBlock.tableData) {
        const td = targetBlock.tableData;
        // Down → first cell's first block; up → last cell's last block.
        // `undefined` when the table has neither (see `firstCellBlock`), in
        // which case the caret keeps the position the pixel lookup returned.
        const entered =
          direction === 1
            ? firstCellBlock(targetBlock)
            : lastCellBlock(targetBlock, td.columnWidths.length - 1);
        if (entered) {
          return {
            blockId: entered.id,
            offset: Math.min(pos.offset, getBlockTextLength(entered)),
          };
        }
      }

      this.cursor.lineAffinity = result.lineAffinity;
      return result;
    }
    return pos;
  }

  private getPositionBeforeTable(tableBlockId: string): DocPosition | undefined {
    // For nested tables, find the previous block in the parent cell. Use the
    // active layout so a nested table inside a header/footer cell resolves its
    // parent (the body layout map omits header/footer cells).
    const parentCellInfo = this.getActiveLayout().blockParentMap.get(tableBlockId);
    if (parentCellInfo) {
      const parentTable = this.doc.getBlock(parentCellInfo.tableBlockId);
      const parentCell = parentTable.tableData!.rows[parentCellInfo.rowIndex].cells[parentCellInfo.colIndex];
      const idx = parentCell.blocks.findIndex(b => b.id === tableBlockId);
      if (idx > 0) {
        const prev = parentCell.blocks[idx - 1];
        return { blockId: prev.id, offset: getBlockTextLength(prev) };
      }
      // No block before — use getPrevCellLastPosition on parent table
      return this.getPrevCellLastPosition(parentCellInfo);
    }
    const idx = this.doc.getBlockIndex(tableBlockId);
    if (idx > 0) {
      const prev = this.doc.getContextBlocks()[idx - 1];
      return { blockId: prev.id, offset: getBlockTextLength(prev) };
    }
    return undefined;
  }

  private getPositionAfterTable(tableBlockId: string): DocPosition | undefined {
    // For nested tables, find the next block in the parent cell. Active layout
    // so header/footer nested tables resolve their parent cell.
    const parentCellInfo = this.getActiveLayout().blockParentMap.get(tableBlockId);
    if (parentCellInfo) {
      const parentTable = this.doc.getBlock(parentCellInfo.tableBlockId);
      const parentCell = parentTable.tableData!.rows[parentCellInfo.rowIndex].cells[parentCellInfo.colIndex];
      const idx = parentCell.blocks.findIndex(b => b.id === tableBlockId);
      if (idx + 1 < parentCell.blocks.length) {
        return { blockId: parentCell.blocks[idx + 1].id, offset: 0 };
      }
      // No block after — use getNextCellFirstPosition on parent table
      return this.getNextCellFirstPosition(parentCellInfo);
    }
    const idx = this.doc.getBlockIndex(tableBlockId);
    const blocks = this.doc.getContextBlocks();
    if (idx < blocks.length - 1) {
      return { blockId: blocks[idx + 1].id, offset: 0 };
    }
    return undefined;
  }

  /**
   * Get position at the start of the next cell (row-major order).
   * Returns undefined if already at the last cell.
   */
  private getNextCellFirstPosition(cellInfo: BlockCellInfo): DocPosition | undefined {
    const tableBlock = this.doc.getBlock(cellInfo.tableBlockId);
    const td = tableBlock.tableData!;
    // Try next column in same row
    for (let c = cellInfo.colIndex + 1; c < td.columnWidths.length; c++) {
      const cell = td.rows[cellInfo.rowIndex]?.cells[c];
      if (cell && cell.colSpan !== 0) {
        return { blockId: cell.blocks[0].id, offset: 0 };
      }
    }
    // Try next rows
    for (let r = cellInfo.rowIndex + 1; r < td.rows.length; r++) {
      for (let c = 0; c < td.columnWidths.length; c++) {
        const cell = td.rows[r]?.cells[c];
        if (cell && cell.colSpan !== 0) {
          return { blockId: cell.blocks[0].id, offset: 0 };
        }
      }
    }
    return undefined;
  }

  /**
   * Get position at the end of the previous cell (row-major order).
   * Returns undefined if already at the first cell.
   */
  private getPrevCellLastPosition(cellInfo: BlockCellInfo): DocPosition | undefined {
    const tableBlock = this.doc.getBlock(cellInfo.tableBlockId);
    const td = tableBlock.tableData!;
    // Try previous column in same row
    for (let c = cellInfo.colIndex - 1; c >= 0; c--) {
      const cell = td.rows[cellInfo.rowIndex]?.cells[c];
      if (cell && cell.colSpan !== 0) {
        return this.lastPositionInCell(cell);
      }
    }
    // Try previous rows
    for (let r = cellInfo.rowIndex - 1; r >= 0; r--) {
      for (let c = td.columnWidths.length - 1; c >= 0; c--) {
        const cell = td.rows[r]?.cells[c];
        if (cell && cell.colSpan !== 0) {
          return this.lastPositionInCell(cell);
        }
      }
    }
    return undefined;
  }

  /** Refer to a new note at the caret and start editing it. */
  insertFootnote(): void {
    if (this.viewOnly || this.presentation || this.editContext !== 'body') return;
    this.imageSelectionClearer?.();
    this.saveSnapshot();
    let id = '';
    this.withUndoUnit(() => {
      this.deleteSelection();
      this.ensureEditableBlock();
      id = this.doc.insertFootnote(this.cursor.position);
    });
    this.enterFootnote(id);
  }

  /** Start editing a note, with the caret at its start. */
  private enterFootnote(id: string): void {
    this.doc.editFootnoteId = id;
    this.doc.ensureFootnote(id);
    this.setEditContext('footnote');
    const [first] = this.doc.getContextBlocks();
    if (first) this.cursor.moveTo({ blockId: first.id, offset: 0 });
    this.selection.setRange(null);
    this.invalidateLayout();
    this.requestRender();
  }

  /** Go to the note whose reference is at `pos`, if the pointer is on it and not only beside it. */
  private openFootnoteAt({ blockId, offset }: DocPosition, e: MouseEvent): boolean {
    if (this.viewOnly || this.editContext !== 'body') return false;
    const x = (this.containerPoint(e.clientX, e.clientY).x + this.container.scrollLeft) / this.getScaleFactor();
    let start = 0;
    for (const { text, style } of this.doc.getBlock(blockId).inlines) {
      const end = start + text.length;
      if (style.footnote && offset >= start && offset <= end) {
        const from = this.getPixelForPosition({ blockId, offset: start }, 'forward');
        const to = this.getPixelForPosition({ blockId, offset: end });
        if (from && to && x >= from.x && x <= to.x) {
          this.enterFootnote(style.footnote);
          return true;
        }
      }
      start = end;
    }
    return false;
  }

  /** Go back to the text, just behind what refers to the note. */
  leaveFootnote(): void {
    const { blocks } = this.doc.document;
    const at = this.doc.editFootnoteId && footnotePosition(blocks, this.doc.editFootnoteId);
    this.setEditContext('body');
    if (at) this.cursor.moveTo(at);
    else if (blocks.length > 0) this.cursor.moveTo({ blockId: blocks[0].id, offset: 0 });
    this.selection.setRange(null);
    this.invalidateLayout();
    this.requestRender();
  }

  /** Undo puts the caret where the change was, which can be in a note. */
  followCaretToFootnote(): void {
    const { blockId } = this.cursor.position;
    const note = shownFootnotes(this.doc.document).find(({ blocks }) => hasBlock(blocks, blockId));
    if (!note) {
      // One a peer took off the page is no place to type in.
      const [first] = this.doc.document.blocks;
      if (first && inHiddenFootnote(this.doc.document, blockId)) this.cursor.moveTo({ blockId: first.id, offset: 0 });
      return;
    }
    this.doc.editFootnoteId = note.id;
    this.setEditContext('footnote');
  }

  /** Start editing the header or footer the page at `pageIndex` shows. */
  private enterRegion(side: 'header' | 'footer', pageIndex: number): void {
    this.doc.editPageIndex = pageIndex;
    if (side === 'header') this.doc.ensureHeader();
    else this.doc.ensureFooter();
    this.setEditContext(side);
    const [first] = this.doc.editedRegion(side)?.blocks ?? [];
    if (first) this.cursor.moveTo({ blockId: first.id, offset: 0 });
    this.selection.setRange(null);
    this.invalidateLayout();
    this.requestRender();
  }

  private getPositionFromMouse(e: MouseEvent): (DocPosition & { lineAffinity: 'forward' | 'backward' }) | undefined {
    // Header/footer: resolve within the flat layout
    if (this.editContext !== 'body') {
      return this.getHFPositionFromMouse(e);
    }
    const at = this.containerPoint(e.clientX, e.clientY);
    const s = this.getScaleFactor();
    const x = (at.x + this.container.scrollLeft) / s;
    const y = (at.y - this.getCanvasOffsetTop()) / s;
    const scrollY = this.container.scrollTop / s;
    return paginatedPixelToPosition(
      this.getPaginatedLayout(), this.getLayout(), x, y + scrollY, this.getCanvasWidth(),
    );
  }

  /**
   * Resolve mouse position to a DocPosition within header/footer layout.
   */
  /**
   * Resolve a click in the header/footer to a caret position. A click on a
   * table block is resolved into the inner cell paragraph + offset (see
   * `resolveHFCellOffset`); header/footer tables are a single non-paginated
   * band, so the geometry is simpler than the body's paginated cell path.
   */
  private getHFPositionFromMouse(e: MouseEvent): (DocPosition & { lineAffinity: 'forward' | 'backward' }) | undefined {
    if (this.editContext === 'footnote') {
      const at = this.containerPoint(e.clientX, e.clientY);
      const s = this.getScaleFactor();
      const x = (at.x + this.container.scrollLeft) / s;
      const y = (at.y - this.getCanvasOffsetTop() + this.container.scrollTop) / s;
      const nearest = nearestPart(this.editedNoteParts(), y);
      return nearest && this.positionInRegion(nearest.part.layout, x - nearest.part.left, nearest.localY);
    }
    let hfLayout = this.editContext === 'header' ? this.getHeaderLayout() : this.getFooterLayout();
    if (!hfLayout) return undefined;
    const side = this.editContext === 'header' ? 'header' : 'footer';
    const hf = this.doc.editedRegion(side);
    if (!hf) return undefined;

    const at = this.containerPoint(e.clientX, e.clientY);
    const s = this.getScaleFactor();
    const canvasX = (at.x + this.container.scrollLeft) / s;
    const canvasY = (at.y - this.getCanvasOffsetTop()) / s + this.container.scrollTop / s;

    const paginatedLayout = this.getPaginatedLayout();

    // Find which page was clicked to get the base Y. One that shows another
    // header or footer (a drag can get there) stands for the page being edited.
    let pageIndex = paginatedLayout.pages.find((page) => {
      const pageY = getPageYOffset(paginatedLayout, page.pageIndex);
      return canvasY >= pageY && canvasY <= pageY + page.height;
    })?.pageIndex;
    let baseY = 0;
    if (pageIndex !== undefined) {
      const regionAt = (page: number) => regionKeyAt(this.doc.document, side, page);
      if (regionAt(pageIndex) !== regionAt(this.doc.editPageIndex)) pageIndex = this.doc.editPageIndex;
      baseY = side === 'header'
        ? getHeaderYStart(paginatedLayout, pageIndex, hf.marginFromEdge)
        : getFooterYStart(paginatedLayout, pageIndex, hfLayout, hf.marginFromEdge);
      hfLayout = layoutForPage(hfLayout, pageIndex + 1, this.getMeasurer());
    }

    // Convert to layout-local coordinates
    const localX = canvasX - getTextLeft(paginatedLayout, this.getCanvasWidth(), pageIndex ?? this.doc.editPageIndex);
    return this.positionInRegion(hfLayout, localX, canvasY - baseY);
  }

  /** The caret position at a point of a layout that is not paginated. */
  private positionInRegion(
    hfLayout: DocumentLayout, localX: number, pointY: number,
  ): (DocPosition & { lineAffinity: 'forward' | 'backward' }) | undefined {
    const measurer = this.getMeasurer();
    const localY = insideLine(hfLayout, pointY);

    // Find the closest block and line
    for (const lb of hfLayout.blocks) {
      // Table block: resolve the click into a cell's inner paragraph.
      if (lb.block.type === 'table' && lb.layoutTable) {
        const top = lb.y;
        const bottom = lb.y + lb.layoutTable.totalHeight;
        if (localY >= top && localY < bottom) {
          const resolved = this.resolveHFCellOffset(lb, localX, localY - lb.y);
          if (resolved) return resolved;
        }
        continue;
      }
      for (let li = 0; li < lb.lines.length; li++) {
        const line = lb.lines[li];
        const lineTop = lb.y + line.y;
        const lineBottom = lineTop + line.height;

        if (localY >= lineTop && localY < lineBottom) {
          // Find character offset within this line
          let charsBefore = 0;
          for (let k = 0; k < li; k++) {
            for (const r of lb.lines[k].runs) charsBefore += r.text.length;
          }
          // The clicked line's start offset: an offset landing on it reads
          // 'forward' so the caret stays on the line that was clicked.
          const lineStartOffset = charsBefore;
          const affinityForOffset = (o: number): 'forward' | 'backward' =>
            hitTestLineAffinity(o, lineStartOffset, li === 0);
          for (const run of line.runs) {
            const runEnd = run.x + run.width;
            if (localX <= runEnd) {
              // Binary search within run for exact character
              const font = resolveInlineFont(run.inline.style, run.vertical);
              let bestOffset = 0;
              for (let c = 0; c <= run.text.length; c++) {
                const w = measureDrawnText(measurer, run.text.slice(0, c), font);
                if (run.x + w > localX) break;
                bestOffset = c;
              }
              const offset = charsBefore + bestOffset;
              return { blockId: lb.block.id, offset, lineAffinity: affinityForOffset(offset) };
            }
            charsBefore += run.text.length;
          }
          // Past end of line
          return { blockId: lb.block.id, offset: charsBefore, lineAffinity: affinityForOffset(charsBefore) };
        }
      }
    }

    // Fallback: clamp to start or end based on localY
    const firstBlock = hfLayout.blocks[0];
    if (firstBlock) {
      if (localY < firstBlock.y) {
        return { blockId: firstBlock.block.id, offset: 0, lineAffinity: 'forward' as const };
      }
      const lastBlock = hfLayout.blocks[hfLayout.blocks.length - 1];
      let totalChars = 0;
      for (const line of lastBlock.lines) {
        for (const run of line.runs) totalChars += run.text.length;
      }
      return { blockId: lastBlock.block.id, offset: totalChars, lineAffinity: 'backward' as const };
    }
    return undefined;
  }

  /**
   * Resolve a click inside a header/footer table to a cell's inner block +
   * offset. Coordinates are table-logical (relative to the table's top-left).
   * Header/footer tables are a single non-paginated band, so line Y is just
   * the table-logical `runLineY` from `computeCellLineLayouts` — no
   * page/split mapping is needed (unlike the body's `resolveOffsetInCellAtXY`).
   */
  private resolveHFCellOffset(
    lb: LayoutBlock,
    tableLocalX: number,
    tableLocalY: number,
  ): (DocPosition & { lineAffinity: 'forward' | 'backward' }) | undefined {
    const tl = lb.layoutTable;
    const tableData = lb.block.tableData;
    if (!tl || !tableData) return undefined;
    const numRows = tl.rowHeights.length;
    const numCols = tl.columnPixelWidths.length;
    if (numRows === 0 || numCols === 0) return undefined;

    // Column / row: last grid line whose top-left edge is <= the point.
    let col = 0;
    for (let c = 0; c < numCols; c++) {
      if (tableLocalX >= tl.columnXOffsets[c]) col = c; else break;
    }
    let row = 0;
    for (let r = 0; r < numRows; r++) {
      if (tableLocalY >= tl.rowYOffsets[r]) row = r; else break;
    }
    // Resolve a covered (merged) cell to its owning top-left cell.
    if (tableData.rows[row]?.cells[col]?.colSpan === 0) {
      outer: for (let r = row; r >= 0; r--) {
        for (let c = col; c >= 0; c--) {
          const cand = tableData.rows[r]?.cells[c];
          if (cand && cand.colSpan !== 0) {
            const cs = cand.colSpan ?? 1;
            const rs = cand.rowSpan ?? 1;
            if (r + rs > row && c + cs > col) { row = r; col = c; break outer; }
          }
        }
      }
    }

    const cell = tl.cells[row]?.[col];
    const dataCell = tableData.rows[row]?.cells[col];
    if (!cell || cell.merged || !dataCell || dataCell.blocks.length === 0) {
      return undefined;
    }
    const padding = dataCell.style.padding ?? 4;

    // Map Y → line index using the same per-line placement the renderer uses.
    let targetLineIdx = Math.max(0, cell.lines.length - 1);
    if (cell.lines.length > 0) {
      const lineLayouts = computeCellLineLayouts(
        cell.lines, dataCell, row, tl.rowYOffsets, tl.rowHeights,
      );
      for (let li = 0; li < cell.lines.length; li++) {
        if (tableLocalY < lineLayouts[li].runLineY + cell.lines[li].height) {
          targetLineIdx = li;
          break;
        }
      }
    }

    // Which inner block owns the target line, plus the char offset up to it.
    const blockIdx = getBlockIndexForLine(cell.blockBoundaries, targetLineIdx);
    const targetBlock = dataCell.blocks[blockIdx] ?? dataCell.blocks[dataCell.blocks.length - 1];
    let offset = 0;
    const blockStartLine = cell.blockBoundaries[blockIdx] ?? 0;
    for (let li = blockStartLine; li < targetLineIdx; li++) {
      for (const run of cell.lines[li].runs) offset += run.text.length;
    }
    const lineStartOffset = offset;
    const affinityForOffset = (o: number): 'forward' | 'backward' =>
      hitTestLineAffinity(o, lineStartOffset, targetLineIdx === blockStartLine);

    // Resolve X within the target line. `run.x` is relative to the cell's
    // content origin (column left + padding).
    const cellLocalX = tableLocalX - (tl.columnXOffsets[col] + padding);
    const targetLine = cell.lines[targetLineIdx];
    if (targetLine) {
      const measurer = this.getMeasurer();
      for (const run of targetLine.runs) {
        const font = resolveInlineFont(run.inline.style, run.vertical);
        for (let i = 0; i <= run.text.length; i++) {
          // A page number is one character here, as wide as the number drawn.
          const w = i > 0 && run.inline.style.pageNumber
            ? run.width : measureDrawnText(measurer, run.text.slice(0, i), font);
          if (w + run.x >= cellLocalX) {
            return { blockId: targetBlock.id, offset: offset + i, lineAffinity: affinityForOffset(offset + i) };
          }
        }
        offset += run.text.length;
      }
    }
    return { blockId: targetBlock.id, offset, lineAffinity: affinityForOffset(offset) };
  }

  /**
   * Resolve which table cell was clicked given coordinates local to the
   * table block's top-left corner.
   */
  /**
   * Resolve a mouse position (canvas-logical, scroll-adjusted coordinates)
   * to the table cell under the cursor.
   *
   * Row resolution iterates the paginated layout's `PageLine`s instead of
   * reading `tl.rowYOffsets` directly. Each row of a paginated table is
   * recorded as a `PageLine` whose `lineIndex` is the row index and whose
   * absolute Y we can reconstruct from `getPageYOffset` + `pl.y`. This is
   * the only correct mapping when the table spans multiple pages — the
   * table's own `rowYOffsets` are contiguous in table-logical space and
   * do not account for the gap between pages.
   */
  private resolveTableCellClick(
    blockId: string,
    mouseX: number,
    mouseY: number,
  ): CellAddress | undefined {
    const block = this.doc.document.blocks.find((b) => b.id === blockId);
    if (!block || block.type !== 'table' || !block.tableData) return undefined;
    if (block.tableData.rows.length === 0) return undefined;
    const layout = this.getLayout();
    const paginatedLayout = this.getPaginatedLayout();
    const lb = layout.blocks.find((b) => b.block.id === blockId);
    if (!lb?.layoutTable) return undefined;
    const tl = lb.layoutTable;
    const blockIndex = layout.blocks.indexOf(lb);
    // A row shown again on a later page stands for the row itself.
    mouseY = repeatedRowTarget(paginatedLayout, mouseY);

    // Find the row by walking the paginated layout's lines for this table.
    let rowIndex = -1;
    let firstRowTop = Number.POSITIVE_INFINITY;
    let lastRowBottom = Number.NEGATIVE_INFINITY;
    let lastRowIndex = -1;
    outer: for (const page of paginatedLayout.pages) {
      const pageY = getPageYOffset(paginatedLayout, page.pageIndex);
      for (const pl of page.lines) {
        if (pl.blockIndex !== blockIndex) continue;
        const top = pageY + pl.y;
        const visibleHeight = pl.rowSplitHeight ?? pl.line.height;
        const bottom = top + visibleHeight;
        if (top < firstRowTop) firstRowTop = top;
        if (bottom > lastRowBottom) {
          lastRowBottom = bottom;
          lastRowIndex = pl.lineIndex;
        }
        if (mouseY >= top && mouseY < bottom) {
          rowIndex = pl.lineIndex;
          break outer;
        }
      }
    }

    // Click above/below the table: clamp to the nearest row so drags that
    // leave the table vertically still land on a valid cell.
    if (rowIndex < 0) {
      if (mouseY < firstRowTop) {
        rowIndex = 0;
      } else if (lastRowIndex >= 0) {
        rowIndex = lastRowIndex;
      } else {
        return undefined;
      }
    }

    // Find the column using table-logical X.
    const localX = mouseX - blockTextLeft(paginatedLayout, this.getCanvasWidth(), blockIndex);
    let colIndex = tl.columnPixelWidths.length - 1;
    for (let c = 0; c < tl.columnXOffsets.length; c++) {
      if (localX < tl.columnXOffsets[c] + tl.columnPixelWidths[c]) {
        colIndex = c;
        break;
      }
    }

    // Resolve a covered cell to its merge top-left.
    const cell = block.tableData.rows[rowIndex]?.cells[colIndex];
    if (cell?.colSpan === 0) {
      for (let r = rowIndex; r >= 0; r--) {
        for (let c = colIndex; c >= 0; c--) {
          const cand = block.tableData.rows[r]?.cells[c];
          if (cand && cand.colSpan !== 0) {
            const cs = cand.colSpan ?? 1;
            const rs = cand.rowSpan ?? 1;
            if (r + rs > rowIndex && c + cs > colIndex) {
              return { rowIndex: r, colIndex: c };
            }
          }
        }
      }
    }
    return { rowIndex, colIndex };
  }

  /**
   * Resolve a mouse event to a cell block ID and character offset within a table cell.
   */
  private resolveOffsetInCell(blockId: string, cellAddr: CellAddress, e: MouseEvent): CellHitTest {
    const at = this.containerPoint(e.clientX, e.clientY);
    const s = this.getScaleFactor();
    const logicalX = (at.x + this.container.scrollLeft) / s;
    const logicalY = (at.y - this.getCanvasOffsetTop() + this.container.scrollTop) / s;
    return this.resolveOffsetInCellAtXY(blockId, cellAddr, logicalX, logicalY);
  }

  /**
   * Resolve logical X/Y coordinates to a cell block ID and character offset within a table cell.
   */
  private resolveOffsetInCellAtXY(
    blockId: string,
    cellAddr: CellAddress,
    logicalX: number,
    logicalY: number | undefined,
  ): CellHitTest {
    const layout = this.getLayout();
    const lb = layout.blocks.find((b) => b.block.id === blockId);
    const dataBlock = this.doc.getBlock(blockId);
    const defaultBlockId = dataBlock.tableData?.rows[cellAddr.rowIndex]?.cells[cellAddr.colIndex]?.blocks[0]?.id ?? blockId;
    if (!lb?.layoutTable) return { blockId: defaultBlockId, offset: 0, lineAffinity: 'backward' };

    const tl = lb.layoutTable;
    const cell = tl.cells[cellAddr.rowIndex]?.[cellAddr.colIndex];
    if (!cell || cell.merged) return { blockId: defaultBlockId, offset: 0, lineAffinity: 'backward' };

    const paginatedLayout = this.getPaginatedLayout();
    if (logicalY !== undefined) logicalY = repeatedRowTarget(paginatedLayout, logicalY);

    const dataCell = lb.block.tableData?.rows[cellAddr.rowIndex]?.cells[cellAddr.colIndex];
    const cellPadding = dataCell?.style.padding ?? 4;
    const cellOriginX = blockTextLeft(paginatedLayout, this.getCanvasWidth(), layout.blocks.indexOf(lb)) + tl.columnXOffsets[cellAddr.colIndex] + cellPadding;
    const localX = logicalX - cellOriginX;

    // Determine which line was clicked using Y coordinate. For merged
    // cells each line lives on a different row (and possibly a
    // different page), so we compute each line's absolute rendered Y
    // via the same helper the renderer uses instead of relying on a
    // single continuous cell Y axis.
    let targetLineIdx = cell.lines.length - 1; // default: last line
    if (logicalY !== undefined && cell.lines.length > 0) {
      const lineLayouts = computeCellLineLayouts(
        cell.lines, dataCell, cellAddr.rowIndex, tl.rowYOffsets, tl.rowHeights,
      );
      const blockIndex = layout.blocks.indexOf(lb);

      // Cache ownerRow → page Y + pl.y so we avoid an O(pages*lines)
      // lookup per click. For split rows, prefer the fragment whose
      // visible range contains the click Y (multiple PageLines share
      // the same lineIndex).
      const rowPageInfo = new Map<number, { pageY: number; plY: number; splitOffset: number; splitHeight: number | undefined }>();
      for (const page of paginatedLayout.pages) {
        const pageY = getPageYOffset(paginatedLayout, page.pageIndex);
        for (const pl of page.lines) {
          if (pl.blockIndex !== blockIndex) continue;
          const existing = rowPageInfo.get(pl.lineIndex);
          if (!existing) {
            rowPageInfo.set(pl.lineIndex, { pageY, plY: pl.y, splitOffset: pl.rowSplitOffset ?? 0, splitHeight: pl.rowSplitHeight });
          } else if (logicalY !== undefined && pl.rowSplitOffset !== undefined) {
            // Split fragment: use the one whose page contains the click
            const fragTop = pageY + pl.y;
            const fragBottom = fragTop + (pl.rowSplitHeight ?? pl.line.height);
            if (logicalY >= fragTop && logicalY < fragBottom) {
              rowPageInfo.set(pl.lineIndex, { pageY, plY: pl.y, splitOffset: pl.rowSplitOffset, splitHeight: pl.rowSplitHeight });
            }
          }
        }
      }

      targetLineIdx = cell.lines.length - 1;
      for (let li = 0; li < cell.lines.length; li++) {
        const ll = lineLayouts[li];
        const info = rowPageInfo.get(ll.ownerRow);
        if (!info) continue;
        const lineAbsY =
          info.pageY + info.plY + (ll.runLineY - tl.rowYOffsets[ll.ownerRow]) - info.splitOffset;
        if (logicalY < lineAbsY + cell.lines[li].height) {
          targetLineIdx = li;
          break;
        }
      }

      // Clamp to visible lines in the clicked fragment. When the loop
      // falls through (click below all visible lines in a split fragment),
      // targetLineIdx defaults to the last cell line which may be on a
      // different page. Restrict it to lines within the fragment bounds.
      const clickedRowInfo = rowPageInfo.get(lineLayouts[targetLineIdx]?.ownerRow ?? cellAddr.rowIndex);
      if (clickedRowInfo?.splitHeight !== undefined) {
        const splitEnd = clickedRowInfo.splitOffset + clickedRowInfo.splitHeight;
        const lineInRow = lineLayouts[targetLineIdx]
          ? lineLayouts[targetLineIdx].runLineY - tl.rowYOffsets[lineLayouts[targetLineIdx].ownerRow]
          : 0;
        if (lineInRow >= splitEnd || lineInRow + cell.lines[targetLineIdx]?.height <= clickedRowInfo.splitOffset) {
          // Target line is outside the visible fragment — find the last visible line
          let lastVisible = 0;
          for (let li = 0; li < cell.lines.length; li++) {
            const ll = lineLayouts[li];
            const inRow = ll.runLineY - tl.rowYOffsets[ll.ownerRow];
            if (inRow >= clickedRowInfo.splitOffset && inRow < splitEnd) {
              lastVisible = li;
            }
          }
          targetLineIdx = lastVisible;
        }
      }
    }

    // Determine which block the target line belongs to
    let currentBlockIndex = 0;
    for (let bi = 0; bi < cell.blockBoundaries.length; bi++) {
      const nextBoundary = cell.blockBoundaries[bi + 1] ?? cell.lines.length;
      if (targetLineIdx < nextBoundary) {
        currentBlockIndex = bi;
        break;
      }
    }

    // Compute character offset within the target block up to the target line
    let offset = 0;
    const blockStartLine = cell.blockBoundaries[currentBlockIndex] ?? 0;
    for (let li = blockStartLine; li < targetLineIdx; li++) {
      for (const run of cell.lines[li].runs) {
        offset += run.text.length;
      }
    }

    // The offset the target line starts at, used to decide affinity: a
    // click that lands on it belongs to the clicked line, not to the one
    // that ends there.
    const lineStartOffset = offset;
    const affinityForOffset = (o: number): 'forward' | 'backward' =>
      hitTestLineAffinity(o, lineStartOffset, targetLineIdx === blockStartLine);

    // Resolve X within the target line
    const measurer = this.getMeasurer();
    const targetLine = cell.lines[targetLineIdx];

    // Handle nested table: resolve click into the inner table. Delegates to
    // resolveOffsetInNestedTable, which recurses through arbitrarily many
    // further nesting levels (a table nested inside a table nested inside a
    // table, ...) instead of only handling one level deep.
    if (targetLine?.nestedTable) {
      const innerBlock = dataBlock.tableData!.rows[cellAddr.rowIndex].cells[cellAddr.colIndex].blocks[currentBlockIndex];
      if (innerBlock?.tableData) {
        // Compute the inner table's absolute Y origin, accounting for split
        // rows by picking the fragment that contains the click Y. This page
        // lookup only needs to happen once: only the OUTER (top-level)
        // table's rows have entries in the paginated layout, so every level
        // below this one resolves with plain relative math inside
        // resolveOffsetInNestedTable.
        let innerTableAbsY = 0;
        if (logicalY !== undefined) {
          const lineLayouts = computeCellLineLayouts(
            cell.lines, dataCell, cellAddr.rowIndex, tl.rowYOffsets, tl.rowHeights,
          );
          const ll = lineLayouts[targetLineIdx];
          const blockIndex = layout.blocks.indexOf(lb);
          findInnerTableY: for (const page of paginatedLayout.pages) {
            const pageY = getPageYOffset(paginatedLayout, page.pageIndex);
            for (const pl of page.lines) {
              if (pl.blockIndex === blockIndex && pl.lineIndex === ll.ownerRow) {
                const splitOff = pl.rowSplitOffset ?? 0;
                innerTableAbsY = pageY + pl.y + (ll.runLineY - tl.rowYOffsets[ll.ownerRow]) - splitOff;
                // For split rows, check if the click falls within this fragment
                if (pl.rowSplitHeight !== undefined) {
                  const fragTop = pageY + pl.y;
                  const fragBottom = fragTop + pl.rowSplitHeight;
                  if (logicalY >= fragTop && logicalY < fragBottom) break findInnerTableY;
                  continue; // try next fragment
                }
                break findInnerTableY;
              }
            }
          }
        }

        return this.resolveOffsetInNestedTable(innerBlock, targetLine.nestedTable, innerTableAbsY, localX, logicalY);
      }
    }

    if (targetLine) {
      for (const run of targetLine.runs) {
        const font = resolveInlineFont(run.inline.style, run.vertical);
        for (let i = 0; i <= run.text.length; i++) {
          const w = measureDrawnText(measurer, run.text.slice(0, i), font) + run.x;
          if (w >= localX) {
            const cellBlockId = dataBlock.tableData!.rows[cellAddr.rowIndex].cells[cellAddr.colIndex].blocks[currentBlockIndex].id;
            return { blockId: cellBlockId, offset: offset + i, lineAffinity: affinityForOffset(offset + i) };
          }
        }
        offset += run.text.length;
      }
    }
    const cellBlockId = dataBlock.tableData!.rows[cellAddr.rowIndex].cells[cellAddr.colIndex].blocks[currentBlockIndex].id;
    return { blockId: cellBlockId, offset, lineAffinity: affinityForOffset(offset) };
  }

  /**
   * Resolve a click into a table that is itself nested inside a cell (any
   * depth: a table nested inside a table nested inside a table, ...).
   *
   * Only the outermost (top-level) table's rows are page/split-aware — they
   * are the only ones with entries in the paginated layout, since a nested
   * table renders as a single synthetic line inside its parent cell (see
   * `layoutCellBlocks` in table-layout.ts). So `tableAbsY` — the already-
   * resolved, page-aware Y origin of this table — is computed once by the
   * caller for the first nesting level, and this method carries it forward
   * with plain relative arithmetic for every level below that. The X
   * coordinate is re-based onto the containing cell's content box at each
   * level: descending into a cell, the recursive call passes `cellLocalX`
   * (the click X relative to that cell's content origin), so the child level
   * measures against its own columns rather than the ancestor table's.
   *
   * Recurses via `line.nestedTable` when the resolved cell's target line is
   * itself a nested table, instead of stopping after one level — the #333
   * bug was exactly this: a table nested three (or more) levels deep bailed
   * out at the second level and returned a position on the table block
   * itself (which has no text), rejecting the caret outright.
   */
  private resolveOffsetInNestedTable(
    tableBlock: Block,
    layoutTable: import('./table-layout.js').LayoutTable,
    tableAbsY: number,
    localX: number,
    logicalY: number | undefined,
  ): CellHitTest {
    const fallbackBlockId = tableBlock.tableData?.rows[0]?.cells[0]?.blocks[0]?.id ?? tableBlock.id;

    // Resolve row from Y, column from X.
    let row = layoutTable.rowHeights.length - 1;
    if (logicalY !== undefined) {
      const relY = logicalY - tableAbsY;
      for (let r = 0; r < layoutTable.rowYOffsets.length; r++) {
        if (relY < layoutTable.rowYOffsets[r] + layoutTable.rowHeights[r]) {
          row = r;
          break;
        }
      }
    }
    let col = layoutTable.columnPixelWidths.length - 1;
    for (let c = 0; c < layoutTable.columnXOffsets.length; c++) {
      if (localX < layoutTable.columnXOffsets[c] + layoutTable.columnPixelWidths[c]) {
        col = c;
        break;
      }
    }

    // Resolve a covered (merged) cell to its merge top-left.
    const dataCell0 = tableBlock.tableData!.rows[row]?.cells[col];
    if (dataCell0?.colSpan === 0) {
      outer: for (let r = row; r >= 0; r--) {
        for (let c = col; c >= 0; c--) {
          const cand = tableBlock.tableData!.rows[r]?.cells[c];
          if (cand && cand.colSpan !== 0) {
            const cs = cand.colSpan ?? 1;
            const rs = cand.rowSpan ?? 1;
            if (r + rs > row && c + cs > col) {
              row = r;
              col = c;
              break outer;
            }
          }
        }
      }
    }

    const cellLayout = layoutTable.cells[row]?.[col];
    const cellData = tableBlock.tableData!.rows[row]?.cells[col];
    if (!cellLayout || !cellData || cellLayout.merged) {
      return { blockId: fallbackBlockId, offset: 0, lineAffinity: 'backward' };
    }

    const cellPadding = cellData.style.padding ?? 4;
    const cellOriginX = layoutTable.columnXOffsets[col] + cellPadding;
    const cellLocalX = localX - cellOriginX;
    // Line placement shared with the painter (vertical alignment and
    // merged-row flow), in table-logical Y.
    const lineLayouts = computeCellLineLayouts(
      cellLayout.lines, cellData, row, layoutTable.rowYOffsets, layoutTable.rowHeights,
    );

    // Find the target line within the cell by Y.
    let lineIdx = cellLayout.lines.length - 1;
    if (logicalY !== undefined) {
      const relY = logicalY - tableAbsY;
      for (let li = 0; li < cellLayout.lines.length; li++) {
        if (relY < lineLayouts[li].runLineY + cellLayout.lines[li].height) {
          lineIdx = li;
          break;
        }
      }
    }
    const targetLine = cellLayout.lines[lineIdx];

    // Which block (within the cell's own block list) owns this line.
    let blockIdx = 0;
    for (let bi = 0; bi < cellLayout.blockBoundaries.length; bi++) {
      const nextBoundary = cellLayout.blockBoundaries[bi + 1] ?? cellLayout.lines.length;
      if (lineIdx < nextBoundary) {
        blockIdx = bi;
        break;
      }
    }
    const cellBlockId = cellData.blocks[blockIdx]?.id ?? fallbackBlockId;

    // Further nesting — recurse into it instead of stopping here.
    if (targetLine?.nestedTable) {
      const nestedBlock = cellData.blocks[blockIdx];
      if (nestedBlock?.tableData) {
        return this.resolveOffsetInNestedTable(
          nestedBlock,
          targetLine.nestedTable,
          tableAbsY + lineLayouts[lineIdx].runLineY,
          cellLocalX,
          logicalY,
        );
      }
      return { blockId: cellBlockId, offset: 0, lineAffinity: 'backward' };
    }

    // Character offset within the target line's runs.
    let offset = 0;
    const blockStartLine = cellLayout.blockBoundaries[blockIdx] ?? 0;
    for (let li = blockStartLine; li < lineIdx; li++) {
      for (const run of cellLayout.lines[li].runs) {
        offset += run.text.length;
      }
    }
    const lineStartOffset = offset;
    const affinityForOffset = (o: number): 'forward' | 'backward' =>
      hitTestLineAffinity(o, lineStartOffset, lineIdx === blockStartLine);
    if (targetLine) {
      const measurer = this.getMeasurer();
      for (const run of targetLine.runs) {
        const font = resolveInlineFont(run.inline.style, run.vertical);
        for (let i = 0; i <= run.text.length; i++) {
          const w = measureDrawnText(measurer, run.text.slice(0, i), font) + run.x;
          if (w >= cellLocalX) {
            return { blockId: cellBlockId, offset: offset + i, lineAffinity: affinityForOffset(offset + i) };
          }
        }
        offset += run.text.length;
      }
    }
    return { blockId: cellBlockId, offset, lineAffinity: affinityForOffset(offset) };
  }

  /**
   * Move to the next table cell (left-to-right, top-to-bottom).
   * Returns true if movement happened.
   * When addRowAtEnd is true (Tab key), inserts a new row at the last cell.
   * When false (ArrowRight), exits the table instead.
   *
   * `seen` carries the tables this walk has already stepped out of, and is the
   * same cycle guard the other `blockParentMap` walks carry: block ids arrive
   * verbatim from peer-written CRDT attributes, so two tables sharing an id
   * make the parent chain loop (A → B → A), and each step out of a nested
   * table recurses here. A cycle stops the walk — the caller reads it as "no
   * movement" — instead of recursing until the stack blows on a Tab press.
   */
  private moveToNextCell(addRowAtEnd = false, seen?: Set<string>): boolean {
    const pos = this.cursor.position;
    const cellInfo = this.getCellInfo(pos.blockId);
    if (!cellInfo) return false;
    const tableBlockId = cellInfo.tableBlockId;
    const block = this.doc.getBlock(tableBlockId);
    if (!block.tableData) return false;
    const td = block.tableData;
    const { rowIndex, colIndex } = cellInfo;

    // Try next column, skipping merged cells
    for (let c = colIndex + 1; c < td.columnWidths.length; c++) {
      const cell = td.rows[rowIndex]?.cells[c];
      if (cell && cell.colSpan !== 0) {
        this.cursor.moveTo({ blockId: cell.blocks[0].id, offset: 0 });
        return true;
      }
    }
    // Try next rows
    for (let r = rowIndex + 1; r < td.rows.length; r++) {
      for (let c = 0; c < td.columnWidths.length; c++) {
        const cell = td.rows[r]?.cells[c];
        if (cell && cell.colSpan !== 0) {
          this.cursor.moveTo({ blockId: cell.blocks[0].id, offset: 0 });
          return true;
        }
      }
    }
    // At last cell
    if (addRowAtEnd) {
      // Tab at the last cell inserts a new row. The table store ops are keyed
      // by block id (region-aware via findBlock), so this works in the body,
      // header, and footer alike.
      // Tab: insert a new row and move to it
      this.saveSnapshot();
      const newRowIndex = td.rows.length;
      this.doc.insertRow(tableBlockId, newRowIndex);
      this.invalidateLayout();
      // After insertRow, re-fetch the block to get the new row's cell blocks
      const updatedBlock = this.doc.getBlock(tableBlockId);
      // The row is not guaranteed: `Doc.insertRow` declines on a table nested
      // at or past `MAX_TABLE_NESTING_DEPTH` (and the CRDT store declines the
      // write under it), so the re-fetched table may still have the rows it
      // had. Read it back rather than assuming, or Tab in the last cell of
      // such a table is a `TypeError` instead of a no-op.
      const newCell = updatedBlock.tableData?.rows[newRowIndex]?.cells[0];
      const newCellBlock = newCell?.blocks[0];
      if (!newCellBlock) return false;
      this.cursor.moveTo({ blockId: newCellBlock.id, offset: 0 });
      return true;
    }
    // Exit table — move to the block after the table.
    // If this is a nested table, move to the next block in the parent cell
    // or to the next cell in the outer table.
    const parentCellInfo = this.getActiveLayout().blockParentMap.get(tableBlockId);
    if (parentCellInfo) {
      // Nested table — find the next block in the parent cell
      const parentTable = this.doc.getBlock(parentCellInfo.tableBlockId);
      const parentCell = parentTable.tableData!.rows[parentCellInfo.rowIndex].cells[parentCellInfo.colIndex];
      const idx = parentCell.blocks.findIndex(b => b.id === tableBlockId);
      if (idx + 1 < parentCell.blocks.length) {
        const nextBlock = parentCell.blocks[idx + 1];
        this.cursor.moveTo({ blockId: nextBlock.id, offset: 0 });
        return true;
      }
      // No more blocks in parent cell — navigate to the next cell in the
      // outer table. Temporarily place the cursor on the first block of
      // the parent cell so getCellInfo resolves to the outer table context.
      const visited = seen ?? new Set<string>();
      if (visited.has(tableBlockId)) return false;
      visited.add(tableBlockId);
      this.cursor.moveTo({ blockId: parentCell.blocks[0].id, offset: 0 });
      return this.moveToNextCell(addRowAtEnd, visited);
    }
    // Top-level table — move to the block after the table (region-aware:
    // ensureBlockAfter / getBlockIndex resolve against the active context).
    const blockIndex = this.doc.getBlockIndex(tableBlockId);
    const nextId = this.doc.ensureBlockAfter(blockIndex);
    this.cursor.moveTo({ blockId: nextId, offset: 0 });
    return true;
  }

  /**
   * Move to the previous table cell (right-to-left, bottom-to-top).
   * Returns true if movement happened.
   *
   * `seen` is the same cycle guard `moveToNextCell` carries, for the same
   * peer-written `blockParentMap` loop — see there.
   */
  private moveToPrevCell(seen?: Set<string>): boolean {
    const pos = this.cursor.position;
    const cellInfo = this.getCellInfo(pos.blockId);
    if (!cellInfo) return false;
    const tableBlockId = cellInfo.tableBlockId;
    const block = this.doc.getBlock(tableBlockId);
    if (!block.tableData) return false;
    const td = block.tableData;
    const { rowIndex, colIndex } = cellInfo;

    // Try previous column, skipping merged cells
    for (let c = colIndex - 1; c >= 0; c--) {
      const cell = td.rows[rowIndex]?.cells[c];
      if (cell && cell.colSpan !== 0) {
        this.cursor.moveTo(this.lastPositionInCell(cell));
        return true;
      }
    }
    // Try previous rows (from last column)
    for (let r = rowIndex - 1; r >= 0; r--) {
      for (let c = td.columnWidths.length - 1; c >= 0; c--) {
        const cell = td.rows[r]?.cells[c];
        if (cell && cell.colSpan !== 0) {
          this.cursor.moveTo(this.lastPositionInCell(cell));
          return true;
        }
      }
    }
    // At first cell — exit table.
    // If nested, move to the previous block in the parent cell or
    // to the previous cell in the outer table.
    const parentCellInfo = this.getActiveLayout().blockParentMap.get(tableBlockId);
    if (parentCellInfo) {
      const parentTable = this.doc.getBlock(parentCellInfo.tableBlockId);
      const parentCell = parentTable.tableData!.rows[parentCellInfo.rowIndex].cells[parentCellInfo.colIndex];
      const idx = parentCell.blocks.findIndex(b => b.id === tableBlockId);
      if (idx > 0) {
        const prevBlock = parentCell.blocks[idx - 1];
        this.cursor.moveTo({ blockId: prevBlock.id, offset: getBlockTextLength(prevBlock) });
        return true;
      }
      // No blocks before this table in parent cell — navigate to previous
      // cell in the outer table.
      const visited = seen ?? new Set<string>();
      if (visited.has(tableBlockId)) return false;
      visited.add(tableBlockId);
      this.cursor.moveTo({ blockId: parentCell.blocks[0].id, offset: 0 });
      return this.moveToPrevCell(visited);
    }
    // Top-level table — move to the block before the table (region-aware).
    const blockIndex = this.doc.getBlockIndex(tableBlockId);
    if (blockIndex > 0) {
      const prevBlock = this.doc.getContextBlocks()[blockIndex - 1];
      this.cursor.moveTo({ blockId: prevBlock.id, offset: getBlockTextLength(prevBlock) });
      return true;
    }
    return false;
  }

  private getPixelForPosition(pos: DocPosition, lineAffinity: 'forward' | 'backward' = 'backward') {
    const paginatedLayout = this.getPaginatedLayout();
    const layout = this.getLayout();
    const canvasWidth = this.getCanvasWidth();
    const found = findPageForPosition(paginatedLayout, pos.blockId, pos.offset, layout, lineAffinity);
    if (!found) return undefined;

    const { pageIndex, pageLine } = found;
    const pageX = getPageXOffset(paginatedLayout, canvasWidth, pageIndex);
    const pageY = getPageYOffset(paginatedLayout, pageIndex);
    const lb = layout.blocks[pageLine.blockIndex];

    let charsBeforeLine = 0;
    for (let li = 0; li < pageLine.lineIndex; li++) {
      for (const r of lb.lines[li].runs) {
        charsBeforeLine += r.charEnd - r.charStart;
      }
    }
    const lineOffset = pos.offset - charsBeforeLine;

    let charCount = 0;
    for (const [ri, run] of pageLine.line.runs.entries()) {
      const runLength = run.charEnd - run.charStart;
      if (ownsCaret(pageLine.line, ri, lineOffset - charCount, lineAffinity)) {
        const localOff = lineOffset - charCount;
        const fromStart = localOff > 0 ? run.charOffsets[localOff - 1] : 0;
        const charX = run.rtl ? run.width - fromStart : fromStart;
        const x = pageX + pageLine.x + run.x + charX;
        return { x, y: pageY + pageLine.y, height: pageLine.line.height };
      }
      charCount += runLength;
    }

    const lastRun = pageLine.line.runs[pageLine.line.runs.length - 1];
    if (lastRun) {
      return { x: pageX + pageLine.x + lastRun.x + lastRun.width, y: pageY + pageLine.y, height: pageLine.line.height };
    }
    return { x: pageX + pageLine.x, y: pageY + pageLine.y, height: 24 };
  }

  // --- Software Hangul assembly helpers ---

  private applyHangulResult(result: HangulResult): void {
    if (result.commit) {
      // Commit the finished syllable to the model in a single insert → one
      // undo unit. The interim `composing` preview was view-local (only
      // injected into the layout), so there is nothing to delete first.
      if (this.hangulComposingText !== '') {
        this.docInsertText(this.hangulStartPos, result.commit);
        this.hangulStartPos = {
          blockId: this.hangulStartPos.blockId,
          offset: this.hangulStartPos.offset + result.commit.length,
        };
      } else {
        // Replacing a selection with the syllable is one action, so the
        // delete and the insert share one undo unit (see `withUndoUnit`).
        this.withUndoUnit(() => {
          this.deleteSelection();
          this.docInsertText(this.cursor.position, result.commit!);
        });
        this.hangulStartPos = {
          blockId: this.cursor.position.blockId,
          offset: this.cursor.position.offset + result.commit.length,
        };
      }
      this.hangulComposingText = '';
    }

    if (result.composing) {
      if (this.hangulComposingText === '' && !result.commit) {
        this.saveSnapshot();
        this.deleteSelection();
        this.hangulStartPos = { ...this.cursor.position };
      }
      // View-local preview: rendered via layout injection, never written
      // to the model (so it produces no undo unit until commit).
      this.hangulComposingText = result.composing;
    } else {
      this.hangulComposingText = '';
    }

    const hangulPos = this.composingEndPos(this.hangulStartPos, this.hangulComposingText);
    this.markDirty(this.hangulStartPos.blockId);
    this.emitComposingContext();
    this.cursor.moveTo(hangulPos, this.getWrapAffinity(hangulPos));
    this.requestRender();
  }

  private flushHangul(): void {
    if (!this.hangulAssembler.isComposing) return;
    const result = this.hangulAssembler.flush();
    if (result) {
      this.applyHangulResult(result);
    }
  }

  /**
   * Move the hidden textarea to the cursor's screen position so the
   * browser doesn't scroll the container to bring the textarea into view.
   * The textarea uses position:fixed, so coordinates are viewport-relative.
   */
  updateTextareaPosition(screenX: number, screenY: number): void {
    this.textarea.style.top = `${screenY}px`;
    this.textarea.style.left = `${screenX}px`;
  }

  /**
   * Returns the href of the link at the mouse event position, or undefined.
   * Used for Ctrl+Click to open links.
   */
  private getLinkHrefAtMouse(e: MouseEvent): string | undefined {
    const at = this.containerPoint(e.clientX, e.clientY);
    const s = this.getScaleFactor();
    const x = (at.x + this.container.scrollLeft) / s;
    const y = (at.y - this.getCanvasOffsetTop()) / s;
    const scrollY = this.container.scrollTop / s;
    const result = paginatedPixelToPosition(
      this.getPaginatedLayout(), this.getLayout(), x, y + scrollY, this.getCanvasWidth(),
    );
    if (!result) return undefined;

    let block: import('../model/types.js').Block;
    try { block = this.doc.getBlock(result.blockId); } catch { return undefined; }
    let pos = 0;
    for (const inline of block.inlines) {
      const inlineEnd = pos + inline.text.length;
      if (result.offset >= pos && result.offset < inlineEnd && inline.style.href) {
        return inline.style.href;
      }
      if (result.offset === inlineEnd && result.offset > pos && inline.style.href) {
        return inline.style.href;
      }
      pos = inlineEnd;
    }
    return undefined;
  }

  /**
   * Returns link info (href + bounding rect) at the current cursor position,
   * or undefined if the cursor is not inside a link.
   */
  getLinkAtCursorPosition(): { href: string; rect: { x: number; y: number; width: number; height: number } } | undefined {
    const cursorPos = this.cursor.position;
    let block: import('../model/types.js').Block;
    try { block = this.doc.getBlock(cursorPos.blockId); } catch { return undefined; }

    let pos = 0;
    let linkInline: { href: string; inlineStart: number; inlineEnd: number } | undefined;
    for (const inline of block.inlines) {
      const inlineEnd = pos + inline.text.length;
      if (cursorPos.offset >= pos && cursorPos.offset < inlineEnd && inline.style.href) {
        linkInline = { href: inline.style.href, inlineStart: pos, inlineEnd };
        break;
      }
      // Also check if cursor is exactly at end and this inline has href
      if (cursorPos.offset === inlineEnd && cursorPos.offset > pos && inline.style.href) {
        linkInline = { href: inline.style.href, inlineStart: pos, inlineEnd };
        break;
      }
      pos = inlineEnd;
    }
    if (!linkInline) return undefined;

    // Compute bounding rect of the full link text.
    // Coordinates are in document-space (not viewport-relative) so the
    // absolutely-positioned popover aligns correctly inside the scrollable container.
    const startPixel = this.getPixelForPosition({ blockId: cursorPos.blockId, offset: linkInline.inlineStart });
    const endPixel = this.getPixelForPosition({ blockId: cursorPos.blockId, offset: linkInline.inlineEnd });
    if (!startPixel || !endPixel) return undefined;

    const cursorPixel = this.getPixelForPosition(cursorPos);
    if (!cursorPixel) return undefined;

    // Use the full line if same line, otherwise just the cursor's line segment
    const sameY = Math.abs(startPixel.y - endPixel.y) < 2;
    const rectX = sameY ? startPixel.x : cursorPixel.x;
    const rectWidth = sameY ? (endPixel.x - startPixel.x) : 50;
    const rectY = cursorPixel.y;
    const rectHeight = cursorPixel.height;

    return {
      href: linkInline.href,
      rect: { x: rectX, y: rectY, width: Math.max(rectWidth, 1), height: rectHeight },
    };
  }

  /**
   * If the caret sits at the trailing edge of a hyperlink, arm the
   * pending style with `href: undefined` so the next typed character
   * (first char of a new paragraph on Enter, or a typed space) exits
   * the link instead of inheriting it from the adjacent run. Other
   * styles active at the caret (bold, italic, ...) are preserved.
   *
   * No-op when `pending` isn't wired (see the field doc above) — e.g.
   * standalone Slides text boxes, which don't call `setPendingStyle`.
   */
  private exitLinkIfAtTrailingEdge(pos: DocPosition): void {
    if (!isAtLinkTrailingEdge(this.doc, pos)) return;
    const base = this.getStyleAtCursor();
    const visual = this.pending?.has() ? { ...base, ...this.pending.get()! } : base;
    this.pending?.set({ ...visual, ...NO_LINK }, pos);
  }

  dispose(): void {
    this.disposed = true;
    // Release in-process subscribers as well as DOM ones. Nothing fires these
    // after `disposed` is set, so this is not about behaviour — it is about a
    // disposed editor not being what keeps a subscriber's closure alive. The
    // composition pair matters more than the format-painter one:
    // `onCopiedFormatChange` returns an unsubscriber that the toolbar does
    // call, while `onCompositionStart`/`onCompositionEnd` return nothing at
    // all, so their subscribers have no way to let go on their own (#991).
    this.copiedFormatListeners = [];
    this.compositionStartListeners = [];
    this.compositionEndListeners = [];
    this.textarea.removeEventListener('input', this.handleInput);
    this.textarea.removeEventListener('keydown', this.handleKeyDown);
    this.textarea.removeEventListener('compositionstart', this.handleCompositionStart);
    this.textarea.removeEventListener('compositionend', this.handleCompositionEnd);
    this.textarea.removeEventListener('copy', this.handleCopy);
    this.textarea.removeEventListener('cut', this.handleCut);
    this.textarea.removeEventListener('paste', this.handlePaste);
    if (this.handleFocus) this.textarea.removeEventListener('focus', this.handleFocus);
    if (this.handleBlur) this.textarea.removeEventListener('blur', this.handleBlur);
    this.container.removeEventListener('mousedown', this.handleMouseDown);
    this.container.removeEventListener('mousemove', this.handleMouseMove);
    this.container.removeEventListener('mouseup', this.handleMouseUp);
    this.cancelTouchHold();
    this.container.removeEventListener('pointerdown', this.notePointerType, true);
    this.container.removeEventListener('touchstart', this.handleTouchStart);
    this.container.removeEventListener('touchmove', this.handleTouchMove);
    this.container.removeEventListener('touchend', this.handleTouchEnd);
    this.container.removeEventListener('touchcancel', this.cancelTouchHold);
    this.container.removeEventListener('contextmenu', this.handleTouchContextMenu, true);
    this.container.removeEventListener('mousedown', this.endLateMenuWindow, true);
    this.container.removeEventListener('keydown', this.endLateMenuWindow, true);
    this.stopDragScroll();
    this.textarea.remove();
  }
}
