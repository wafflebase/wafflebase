import { Doc, type EditContext } from '../model/document.js';
import { readOnlyDocStore, revocableDocStore } from '../store/read-only.js';
import type { Block, InlineStyle, BlockStyle, BlockType, HeadingLevel, SearchMatch, CellAddress, CellRange, CellStyle, ImageData, PageSetup } from '../model/types.js';
import { NO_LINK } from '../model/run-extras.js';
import { createTableBlock, resolvePageSetup, getEffectiveDimensions, getBlockTextLength, getBlockText, findImageAtOffset, clampImageToWidth, CLEAR_INLINE_STYLE, DEFAULT_INLINE_STYLE, MIN_CONTENT_PX } from '../model/types.js';
import { setBlocksType, toggleBlocksList } from '../model/block-commands.js';
import { MemDocStore } from '../store/memory.js';
import type { DocStore } from '../store/store.js';
import { effectiveBlockSpacing, omitBuiltinStyleDefaults } from '../model/named-styles.js';
import { MAX_TABLE_NESTING_DEPTH } from '../model/table-nesting.js';
import type { DocStyles, NamedStyleDef, StyleId } from '../model/named-styles.js';
import { DocCanvas } from './doc-canvas.js';
import { Cursor } from './cursor.js';
import { Selection, computeSelectionRects, type LineRect } from './selection.js';
import { TextEditor } from './text-editor.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS, caretOffsetX, clearMeasureCache, disposeMeasureCache, type ComposingContext, type DocumentLayout, type LayoutCache, type LayoutOptions, type LayoutRun } from './layout.js';
import { REGION_KEYS } from '../model/page-regions.js';
import { contentWidths, ownMarginChange, textWidth } from './section-setup.js';
import { footnoteIds, footnoteLabels, inHiddenFootnote } from '../model/footnotes.js';
import { isFromHangul } from '../model/hangul-origin.js';
import { noteParts, placeAllInNote, placeInNote } from './footnote-edit.js';
import { layoutForPage, layoutRegions, pushPageMargins, regionOnPage, type RegionLayouts } from './header-footer-layout.js';
import { isOverText } from './floats.js';
import { capIndents, reflowPageSetup, type DocViewMode } from './reflow.js';
import { TouchSelectionHandles, type SelectionEdge } from './touch-selection-handles.js';
import { paginateLayout, getTotalHeight, findPageForPosition, getPageXOffset, getPageYOffset, getTextLeft, pageAtY, pageMargins, widestPage, getHeaderYStart, getFooterYStart, paginatedPixelToPosition, getBlockIndex, getBlockYExtent, type PaginatedLayout } from './pagination.js';
import { CanvasTextMeasurer } from './canvas-measurer.js';
import type { TextMeasurer } from './measurer.js';
import type { DocPosition, DocRange, HeaderFooter } from '../model/types.js';
import type { TextRange } from '../fields/person-fill.js';
import { findMarkerAt, type CommentMarker, type HighlightRect } from './comment-markers.js';
import { Ruler, RULER_SIZE } from './ruler/index.js';
import {
  anchoredZoomScroll,
  computeCanvasWidths,
  computeScaleFactor,
  docRectToScreen,
  resolveRenderScale,
  rulersVisible,
  type DocZoom,
} from './scale.js';
import { Theme, setThemeMode, getThemeMode, lineContentBottom, withWhitePaper, type ThemeMode } from './theme.js';
import { defaultColorResolver, resolveColorAtPosition } from '../model/color.js';
import { type PeerCursor, resolvePositionPixel } from './peer-cursor.js';
import { computeTableMergeContext, type TableMergeContext } from './table-merge-context.js';
import { createPendingStyle } from './pending-style.js';
import { findLinkRunAt, linkRunCoveringRange, rewriteLinkHrefInPlace } from './link-run.js';
import { visitStyledRunsInRange } from '../model/range-runs.js';
import { dirtyBlockIdsForRange } from '../model/range-slices.js';
import { caretInlineStyle, isAtLinkTrailingEdge } from '../model/caret-style.js';
import { SpellSession, type SpellError } from '../spell/session.js';
import { SpellRouter } from '../spell/router.js';
import { LocalSpellProvider } from '../spell/local-provider.js';
import { resolveNestedTableLayout } from './table-layout.js';
import { cellPaddingY, computeCellLineLayouts, cellOriginPx } from './table-geometry.js';
import type { BlockCellInfo } from '../model/types.js';
import { planListLevelChanges } from '../model/list-level.js';
import {
  collectImageRects,
  findImageAtPoint,
  moveRect,
  hitTestImageHandle,
  cursorForHandle,
  computeResizeDelta,
  computePreviewRect,
  formatResizeHud,
  type ImageHandle,
  type ImageRect,
} from './image-selection-overlay.js';

/** In px. A blank with nothing to box, or next to nothing, is marked this wide. */
const EMPTY_FIELD_MARK_WIDTH = 24;
const MIN_FIELD_MARK_WIDTH = 3;

/**
 * Public API returned by initialize().
 */
export interface EditorAPI {
  /** Force a re-render */
  render(): void;
  /** Get the underlying Doc model */
  getDoc(): Doc;
  /** Get the store */
  getStore(): DocStore;
  /** Get the inline style at the current cursor/selection anchor */
  getSelectionStyle(): Partial<InlineStyle>;
  /**
   * Summary of inline styles across the current selection. For each
   * key, returns the resolved value when uniform, the literal 'mixed'
   * when at least two distinct values exist within the range, or
   * undefined when the property is unset throughout. When there is no
   * selection, returns the style of the inline at the cursor (same
   * shape as getSelectionStyle).
   */
  getRangeStyleSummary(): {
    bold?: boolean | 'mixed';
    italic?: boolean | 'mixed';
    underline?: boolean | 'mixed';
    strikethrough?: boolean | 'mixed';
    fontFamily?: string | 'mixed';
    fontSize?: number | 'mixed';
    color?: InlineStyle['color'] | 'mixed';
    backgroundColor?: InlineStyle['backgroundColor'] | 'mixed';
    superscript?: boolean | 'mixed';
    subscript?: boolean | 'mixed';
  };
  /** Apply inline style to current selection */
  applyStyle(style: Partial<InlineStyle>): void;
  /**
   * Step the font size of every inline run intersecting the current
   * selection by `delta`, relative to each run's OWN effective size —
   * not a single absolute value (contrast `applyStyle({ fontSize })`,
   * which writes one value to the whole selection). `clamp` is
   * caller-supplied: this package has no opinion on legal size bounds,
   * the frontend passes FONT_SIZE_MIN/MAX. A collapsed caret has only
   * one "current" value, so it steps that value directly via the same
   * path as `applyStyle`. See docs-font-controls.md, issue #343.
   */
  stepSelectionFontSize(delta: number, clamp: (n: number) => number): void;
  /**
   * Strip all character-level inline styles (bold, italic, underline,
   * strikethrough, super/subscript, font size, font family, color,
   * background color) from the current selection. Block-level
   * formatting and structural inlines (page-number, image) are
   * preserved, and so is a run's `href` — a hyperlink is content, not
   * character formatting, and `removeLink` is the separate command that
   * drops one (issue #1051). No-op when nothing is selected.
   */
  clearInlineFormatting(): void;
  /** Apply block style to the block containing the cursor */
  applyBlockStyle(style: Partial<BlockStyle>): void;
  /**
   * Format painter — pick up the inline format at the caret. Same entry
   * point as the `Mod+Alt+C` shortcut; replaces any format already held.
   */
  copyFormat(): void;
  /**
   * Format painter — apply the held format to the current selection as one
   * undo step, and report whether anything was written. Same entry point as
   * the `Mod+Alt+V` shortcut. Nothing held, or nothing selected, is a no-op.
   * The held format survives the write; call `clearCopiedFormat()` for
   * single-shot semantics.
   */
  pasteFormat(): boolean;
  /** Format painter — discard the held format. */
  clearCopiedFormat(): void;
  /** Format painter — is a format currently held? */
  hasCopiedFormat(): boolean;
  /**
   * Register a listener fired whenever the held format is picked up or
   * discarded — including from the keyboard shortcuts, so a toolbar toggle
   * cannot drift out of sync. Returns an unsubscribe function.
   */
  onCopiedFormatChange(cb: () => void): () => void;
  /**
   * The document's page setup (paper size, orientation, margins), resolved
   * against the defaults so callers never see `undefined`. Returns a copy —
   * mutating it does not touch the document.
   */
  getPageSetup(): PageSetup;
  /**
   * Replace the page setup, repaginate and repaint, as one undo step. Shares
   * the write path with the ruler's margin drag.
   */
  setPageSetup(setup: PageSetup): void;
  /** Undo */
  undo(): void;
  /** Redo */
  redo(): void;
  /** Switch the editor theme and re-render */
  setTheme(mode: ThemeMode): void;
  /** Update peer cursor data and re-render */
  setPeerCursors(cursors: PeerCursor[]): void;
  /**
   * Smooth-scroll the viewport so the given document position sits
   * roughly one-third from the top of the visible area. Silent no-op
   * when the position cannot be resolved (e.g. stale blockId) or
   * before the first paint() has run.
   */
  scrollToPosition(pos: DocPosition): void;
  /**
   * Register a callback for cursor position changes. Multiple callbacks
   * may be registered; they fire in registration order. The returned
   * function unsubscribes the callback. Old call sites that ignore the
   * return value remain valid — the callback simply stays registered
   * until `dispose()` is called.
   *
   * Callbacks ALSO fire after an inline / block style mutation
   * (`applyStyle`, `clearInlineFormatting`, `applyBlockStyle`) so toolbar
   * pickers can refresh their selection-derived summaries even though
   * the cursor itself has not moved.
   */
  onCursorMove(cb: (pos: DocPosition, selection?: DocRange | null) => void): () => void;
  /** Restore local cursor and selection after collaborative anchor resolution. */
  restoreLocalCursor(cursorPos: DocPosition | null, range?: DocRange | null): void;
  /** Register a callback fired when an IME composition session starts. */
  onCompositionStart(cb: (startPos: DocPosition) => void): void;
  /** Register a callback fired when an IME composition session ends. */
  onCompositionEnd(cb: () => void): void;
  /**
   * Update the cached IME composition start position. Called by the
   * collaboration layer after a remote change has been resolved against
   * the composition anchor so the next composing-text replacement targets
   * the correct offset instead of a stale absolute one.
   */
  updateCompositionStartPosition(pos: DocPosition): void;
  /** Whether an IME composition session is currently active. */
  isComposing(): boolean;
  /** Get last-computed peer cursor pixel positions (for hover hit-testing) */
  getPeerCursorPixels(): Array<{ clientID: string; x: number; y: number; height: number }>;
  /**
   * Set the view zoom: an absolute factor (`1` = 100%, above 1 allowed) or
   * `'fit'` (fit the page to the container width, capped at 100% — the
   * default). With `anchor` (client px) the document point under it stays
   * put; otherwise the viewport centre does. A zoom that is not a positive
   * number is ignored. View-local: never written to the store.
   */
  setZoom(zoom: DocZoom, anchor?: { clientX: number; clientY: number }): void;
  /** The zoom last set (`'fit'` until a host sets one). */
  getZoom(): DocZoom;
  /** The effective render scale: screen px per document px. */
  getScaleFactor(): number;
  /** The fit-width factor (capped at 1) for the current container width. */
  getFitScale(): number;
  /** Called when the fit-width factor changes; returns an unsubscribe. */
  onFitScaleChange(cb: (scale: number) => void): () => void;
  /**
   * Whether a Fit that shrinks the page also hides the rulers (default
   * true). A phone sets it; a desktop host clears it so rulers always show.
   */
  setFitHidesRulers(hide: boolean): void;
  /**
   * Lay the document out on its pages, or reflowed into one column as wide
   * as the viewport, where the zoom is the text's scale and re-wraps it.
   * What was on screen stays there. View-local: never written to the store.
   */
  setViewMode(mode: DocViewMode): void;
  getViewMode(): DocViewMode;
  /**
   * Scroll room past the end of the document, in screen px, so its last lines
   * can move out from under something covering the bottom. 0 removes it.
   */
  setBottomRoom(px: number): void;
  /**
   * Reading mode, for a phone: a tap never raises the software keyboard and
   * follows a link, and edits from the page are refused until
   * {@link startEditing}. Turning it on also dismisses the keyboard.
   */
  setReading(reading: boolean): void;
  isReading(): boolean;
  /** Called when reading mode turns on or off; returns an unsubscribe. */
  onReadingChange(cb: () => void): () => void;
  /**
   * Leave reading mode and focus the text, at the caret when it is on screen
   * and at the top of what is on screen otherwise. Call it from the user's
   * own gesture: iOS raises the keyboard for nothing else.
   */
  startEditing(): void;
  /** Get the block type at the cursor position */
  getBlockType(): { type: BlockType; headingLevel?: HeadingLevel; listKind?: 'ordered' | 'unordered'; listLevel?: number };
  /**
   * Read the block style at the cursor position. Used by the shared
   * toolbar pickers (e.g. LineSpacingPicker) so they can reflect the
   * current block's `lineHeight`, `textAlign`, etc.
   */
  getBlockStyle(): Partial<BlockStyle>;
  /** Set the block type for every block in the selection (or at the caret). */
  setBlockType(type: BlockType, opts?: { headingLevel?: HeadingLevel; listKind?: 'ordered' | 'unordered'; listLevel?: number }): void;
  /** Read the document's named-style overrides registry (built-ins omitted). */
  getDocStyles(): DocStyles;
  /** Replace the whole named-style registry (e.g. "Use my default styles"). */
  setDocStyles(styles: DocStyles): void;
  /**
   * Redefine a named style from the caret block's current formatting
   * ("Update '<style>' to match"). One undo unit; reflows every block of
   * that style.
   */
  updateStyleToMatch(styleId: StyleId): void;
  /** Reset a single named style to its built-in definition. */
  resetNamedStyle(styleId: StyleId): void;
  /** Reset every named style to its built-in definition. */
  resetAllNamedStyles(): void;
  /** Toggle list type on the block at cursor */
  toggleList(kind: 'ordered' | 'unordered'): void;
  /** Increase indent of the block at cursor */
  indent(): void;
  /** Decrease indent of the block at cursor */
  outdent(): void;
  /** Insert a hyperlink on the current selection (or insert URL text if no selection) */
  insertLink(url: string): void;
  /** Remove the hyperlink at the current cursor position */
  removeLink(): void;
  /** Get the href of the link at the current cursor position, if any */
  getLinkAtCursor(): string | undefined;
  /** Programmatically trigger the link request (same as Ctrl+K) */
  requestLink(): void;
  /** Register a callback for Cmd/Ctrl+K link requests */
  onLinkRequest(cb: () => void): void;
  /** Register a callback for cursor-position-based link detection (fires when cursor enters/leaves a link) */
  onCursorLinkChange(cb: (info: { href: string; rect: { x: number; y: number; width: number; height: number } } | undefined) => void): void;
  /** Get the cursor's screen (viewport) coordinates for popover positioning */
  getCursorScreenRect(): { x: number; y: number; height: number } | undefined;
  /** The box around the selection in client px, for a menu to stay clear of. */
  getSelectionScreenRect(): { x: number; y: number; width: number; height: number } | undefined;
  /**
   * Read the active selection range. Returns null when the user has only
   * a caret (no actual range). Used by callers that need a `DocRange` —
   * e.g. opening a composer over the current selection.
   */
  getActiveSelection(): { anchor: DocPosition; focus: DocPosition } | null;
  /** Programmatically trigger the find request (same as Cmd/Ctrl+F) */
  requestFind(): void;
  /** Register a callback for Cmd/Ctrl+F find requests */
  onFindRequest(cb: () => void): void;
  /** Register a callback for find & replace requests (⌘⇧H on a Mac, Ctrl+H elsewhere) */
  onFindReplaceRequest(cb: () => void): void;
  /** Register a callback for Mod+G / Mod+Shift+G find next (1) / previous (-1). */
  onFindStepRequest(cb: (direction: 1 | -1) => void): void;
  /**
   * Register a callback for Mod+Shift+. / Mod+Shift+, font-size steps;
   * `delta` is +1 or -1. Typically `stepSelectionFontSize(delta, clamp)`.
   */
  onFontSizeStepRequest(cb: (delta: number) => void): void;
  /** Set search match highlights and active match index */
  setSearchMatches(matches: SearchMatch[], activeIndex: number): void;
  /** Clear all search match highlights and optionally move cursor to active match */
  clearSearchMatches(moveCursorToActive?: boolean): void;
  /**
   * Set the comment markers. The editor turns each marker's range into
   * highlight rects via the same selection layout used by search match
   * and peer cursors, so markers track resize / zoom / line wrap
   * automatically. Comment-naive: the editor does not interpret ids.
   * Pass an empty array to clear. Replaces any previous set.
   */
  setCommentMarkers(markers: CommentMarker[]): void;
  /**
   * Return the marker id under a viewport-relative (clientX, clientY)
   * point, or null when no marker is hit. The editor converts to
   * canvas-internal document coordinates (accounting for ruler offset,
   * scroll, and zoom) before hit-testing. When rects overlap, the
   * marker drawn last wins.
   */
  getCommentMarkerAt(clientX: number, clientY: number): string | null;
  /**
   * Box these ranges, which are the blanks of the form field being filled in.
   * An empty one shows too. Pass an empty array to clear.
   */
  setFieldMarks(ranges: TextRange[]): void;
  /**
   * Attach a live SpellSession whose errors are drawn as red wavy
   * underlines on the next render. Pass `null` to detach.
   */
  setSpellSession(session: SpellSession | null): void;
  /**
   * Return the cached spell-error rects from the last render pass.
   * Used for hit-testing the spell-suggestions context menu.
   */
  getSpellErrorRects(): ReadonlyArray<{ x: number; y: number; width: number; height: number }>;
  /**
   * Enable or disable the built-in spell checker. On by default. When
   * disabled, existing squiggles are cleared and no rechecks run until
   * re-enabled.
   */
  setSpellCheckEnabled(enabled: boolean): void;
  /**
   * The block and offset under a client point, or `undefined` off the text.
   *
   * Read-only: it names a position without moving the caret.
   */
  positionAtClientPoint(
    clientX: number,
    clientY: number,
  ): { blockId: string; offset: number } | undefined;
  /**
   * Return the spell error under viewport coordinates (clientX, clientY),
   * or undefined when there is no misspelling at that point or no active
   * spell session.
   */
  getSpellErrorAt(clientX: number, clientY: number): SpellError | undefined;
  /**
   * Fetch spelling suggestions for `word` from the active session.
   * Returns `[]` when no session is active or the router fails.
   */
  getSpellSuggestions(word: string): Promise<string[]>;
  /**
   * Apply a spelling suggestion: replace the error text in the document,
   * drop the error synchronously from the session's error list, repaint,
   * and schedule a background recheck. No-op in read-only mode or when no
   * session is active.
   */
  applySpellSuggestion(err: SpellError, replacement: string): void;
  /** Copy the current selection to the system clipboard. */
  copy(): void;
  /** Cut the current selection to the system clipboard. */
  cut(): void;
  /**
   * Paste from the system clipboard at the current caret position.
   * Prefers rich HTML content (via `navigator.clipboard.read()`) and
   * falls back to plain text. Never throws — clipboard permission errors
   * are silently swallowed.
   */
  paste(): Promise<void>;
  /** Insert a table at the current cursor position */
  insertTable(rows: number, cols: number): void;
  /** Insert a row above or below current cell */
  insertTableRow(above: boolean): void;
  /** Delete the current row */
  deleteTableRow(): void;
  /** Insert a column left or right of current cell */
  insertTableColumn(left: boolean): void;
  /** Delete the current column */
  deleteTableColumn(): void;
  /** Merge selected cells */
  mergeTableCells(range: CellRange): void;
  /** Split the current cell */
  splitTableCell(): void;
  /** Compute the merge/unmerge state for the menu (current cursor + selection) */
  getTableMergeContext(): TableMergeContext;
  /** Apply style to current cell */
  applyTableCellStyle(style: Partial<CellStyle>): void;
  /** Delete the table the cursor is currently in */
  deleteTable(): void;
  /** Check if cursor is inside a table */
  isInTable(): boolean;
  /** Get the current cell address (if in table) */
  getCellAddress(): CellAddress | undefined;
  /**
   * Insert an inline image at the current cursor position. The caller is
   * responsible for producing a URL the browser can load (upload, data URL,
   * or absolute http[s]). The dimensions passed here become the image's
   * initial displayed size — callers that need to clamp to page width
   * should do so before calling.
   */
  insertImage(src: string, width: number, height: number, opts?: {
    alt?: string;
    originalWidth?: number;
    originalHeight?: number;
    position?: { blockId: string; offset: number };
  }): void;
  /**
   * Programmatically mark the image at `(blockId, offset)` as the selected
   * image. This hides the text caret (once the overlay renderer lands) and
   * is the entry point for resize/rotate/crop interactions. No-op if the
   * offset does not point at an image inline.
   */
  selectImageAt(blockId: string, offset: number): void;
  /** Clear the image selection, returning to text mode. */
  clearImageSelection(): void;
  /** Return the currently selected image's data and position, or null. */
  getSelectedImage(): { data: ImageData; blockId: string; offset: number } | null;
  /**
   * Replace the selected image's `ImageData` with a merged patch. The patch
   * is a shallow field-level merge onto the current data — pass `undefined`
   * for any field to explicitly clear it. No-op if no image is selected or
   * the stored position no longer references an image inline.
   */
  updateSelectedImage(patch: Partial<ImageData>): void;
  /**
   * Register a handler for image files the user drops into the editor
   * or pastes from the clipboard. The editor intercepts `drop` and
   * `paste` events that carry an image MIME file and invokes this
   * callback with the underlying `File`. The caller is responsible
   * for uploading the bytes somewhere and calling `insertImage` with
   * the resulting URL — the docs package stays agnostic about auth,
   * CORS, and upload endpoints. Only the most recent callback is
   * active; calling this again replaces it.
   */
  onImageFileDrop(cb: ((file: File, position: { blockId: string; offset: number }) => void) | null): void;
  /**
   * Register a busy indicator for pastes large enough to block the tab for a
   * perceptible time. Called before the payload is parsed or written; return
   * a function that takes the indicator down. The editor waits for a painted
   * frame in between so the indicator can actually appear — parsing and the
   * write are both synchronous, and together they are the freeze. Indeterminate
   * by design: the write is one atomic transaction, so there is no fraction to
   * report. Unset (the default) leaves the paste path fully synchronous.
   */
  onLargePaste(cb: (() => () => void) | null): void;
  /** Insert a page number token at cursor in header/footer */
  insertPageNumber(): void;
  /** Refer to a new footnote at the caret, in the body, and move the caret into it. */
  insertFootnote(): void;
  /** Get the current edit context */
  getEditContext(): EditContext;
  /** Register a callback for edit context changes (body/header/footer) */
  onEditContextChange(cb: (context: EditContext) => void): void;
  /** Focus the editor */
  focus(): void;
  /**
   * Ensure the cursor points to a block that still exists after a remote
   * change may have deleted the block it was on.
   */
  validateCursorPosition(): void;
  /**
   * Reset editor state after the underlying document was replaced externally
   * (e.g. via `store.setDocument()`). Refreshes the cached document, resets
   * the cursor to the first block, invalidates layout caches, and repaints.
   */
  resetAfterDocumentReplace(): void;
  /** Clean up */
  dispose(): void;
  /**
   * Whether {@link dispose} has run. A disposed editor is inert — every
   * mutating method has been neutered, and the handles `getStore()` and
   * `getDoc()` hand out have gone read-only, copies already taken
   * included — but a long-running
   * async caller that captured it before disposal (an image upload, a
   * clipboard read) cannot tell a neutered no-op from a successful write.
   * Ask this after any `await` before reporting success to the user.
   */
  isDisposed(): boolean;
  /**
   * Test-only: set the selection range directly. Production code drives
   * selection through pointer / keyboard events on the TextEditor; tests
   * use this to skip the input layer and exercise selection-derived APIs
   * (e.g. getRangeStyleSummary) without simulating drag. Accepts a full
   * `DocRange`, so `tableCellRange` (the cell-rectangle selection a drag
   * across cells produces) is reachable from tests too.
   */
  _setSelectionForTest(range: DocRange | null): void;
  /**
   * Test-only: force the edit context (body/header/footer), and optionally
   * which page's header/footer is being edited. Production sets the page
   * index from the double-click that entered the region
   * (`TextEditor.onPointerDown`), which needs a real pointer against a real
   * page rectangle; `pageIndex` lets a test reach page 2 without that.
   */
  _setEditContextForTest(
    ctx: EditContext,
    pageIndex?: number,
  ): void;
  /** Test-only: read the current caret position. */
  _getCursorForTest(): DocPosition;
}

type EditedRegion = Exclude<EditContext, 'body'>;

/** Document px a region's layout starts at. A note's stays in px of its layout: which page shows it depends on the line (`footnote-edit.ts`). */
function regionOrigin(
  region: EditedRegion, pages: PaginatedLayout, canvasWidth: number, pageIndex: number,
  layout: DocumentLayout, { marginFromEdge }: Pick<HeaderFooter, 'marginFromEdge'>,
): { left: number; top: number } {
  if (region === 'footnote') return { left: 0, top: 0 };
  return {
    left: getTextLeft(pages, canvasWidth, pageIndex),
    top: region === 'header'
      ? getHeaderYStart(pages, pageIndex, marginFromEdge)
      : getFooterYStart(pages, pageIndex, layout, marginFromEdge),
  };
}

/**
 * Compute cursor pixel position within a header/footer layout for a visible page.
 */
/**
 * Caret pixel for a cursor inside a header/footer table cell. The cursor's
 * blockId is a cell inner block (not a top-level hfLayout block), so it is
 * located via `hfLayout.blockParentMap`. Header/footer tables are a single
 * non-paginated band; the line Y is the table-logical `runLineY` plus the
 * table's own `lb.y` and the region base Y.
 */
function computeHFTableCellCaretPixel(
  position: DocPosition,
  lineAffinity: 'forward' | 'backward',
  hfLayout: DocumentLayout,
  hf: Pick<HeaderFooter, 'marginFromEdge'>,
  region: EditedRegion,
  paginatedLayout: PaginatedLayout,
  measurer: TextMeasurer,
  canvasWidth: number,
  activePageIndex: number,
  cursorVisible: boolean,
): { x: number; y: number; height: number; visible: boolean } | undefined {
  const cellInfo = hfLayout.blockParentMap.get(position.blockId);
  if (!cellInfo) return undefined;
  const tableLb = hfLayout.blocks.find((b) => b.block.id === cellInfo.tableBlockId);
  const tl = tableLb?.layoutTable;
  const tableData = tableLb?.block.tableData;
  if (!tableLb || !tl || !tableData) return undefined;
  const { rowIndex: row, colIndex: col } = cellInfo;
  const cell = tl.cells[row]?.[col];
  const dataCell = tableData.rows[row]?.cells[col];
  if (!cell || !dataCell) return undefined;
  const blockIdx = dataCell.blocks.findIndex((b) => b.id === position.blockId);
  if (blockIdx === -1) return undefined;

  const padding = dataCell.style.padding ?? 4;
  const blockStartLine = cell.blockBoundaries[blockIdx] ?? 0;
  const blockEndLine = cell.blockBoundaries[blockIdx + 1] ?? cell.lines.length;

  // Find the line within this block that holds `offset`, and the x within it.
  let lineIdx = blockStartLine;
  let cursorXInCell = 0;
  let lineHeight = cell.lines[blockStartLine] ? lineContentBottom(cell.lines[blockStartLine]) : 14;
  let remaining = position.offset;
  for (let li = blockStartLine; li < blockEndLine; li++) {
    const line = cell.lines[li];
    let lineChars = 0;
    for (const run of line.runs) lineChars += run.text.length;
    // At a wrap boundary, forward affinity belongs to the start of the
    // next visual line rather than the end of this one. Mirrors the body
    // caret resolver (`resolvePositionPixel`).
    if (
      lineAffinity === 'forward' &&
      remaining === lineChars &&
      li < blockEndLine - 1
    ) {
      remaining = 0;
      continue;
    }
    if (remaining <= lineChars || li === blockEndLine - 1) {
      lineIdx = li;
      lineHeight = lineContentBottom(line);
      let chars = 0;
      cursorXInCell = 0;
      for (const run of line.runs) {
        if (remaining <= chars + run.text.length) {
          const localOff = remaining - chars;
          cursorXInCell = run.x + (run.imageHeight !== undefined
            ? (localOff > 0 ? run.width : 0)
            : caretOffsetX(run, localOff, measurer));
          break;
        }
        chars += run.text.length;
        cursorXInCell = run.x + run.width;
      }
      break;
    }
    remaining -= lineChars;
  }

  const lineLayouts = computeCellLineLayouts(
    cell.lines, dataCell, row, tl.rowYOffsets, tl.rowHeights,
  );
  const runLineY = lineLayouts[lineIdx]?.runLineY ?? (tl.rowYOffsets[row] + cellPaddingY(dataCell));

  const targetPage = paginatedLayout.pages[activePageIndex];
  if (!targetPage) return undefined;
  const { left, top: baseY } = regionOrigin(region, paginatedLayout, canvasWidth, activePageIndex, hfLayout, hf);

  return {
    x: left + tl.columnXOffsets[col] + padding + cursorXInCell,
    y: baseY + tableLb.y + runLineY,
    height: lineHeight,
    visible: cursorVisible,
  };
}

// Exported for unit tests only — not re-exported from the package index, so
// this does not widen the published API surface.
export function computeHFCursorPixel(
  position: DocPosition,
  lineAffinity: 'forward' | 'backward',
  hfLayout: DocumentLayout,
  hf: Pick<HeaderFooter, 'marginFromEdge'>,
  region: EditedRegion,
  paginatedLayout: PaginatedLayout,
  measurer: TextMeasurer,
  canvasWidth: number,
  activePageIndex: number,
  cursorVisible: boolean,
): { x: number; y: number; height: number; visible: boolean } | undefined {
  const lb = hfLayout.blocks.find((b) => b.block.id === position.blockId);
  if (!lb) {
    // The caret may be inside a header/footer table cell, whose inner block
    // is not a top-level hfLayout block. Resolve it via the cell map.
    return computeHFTableCellCaretPixel(
      position, lineAffinity, hfLayout, hf, region, paginatedLayout, measurer,
      canvasWidth, activePageIndex, cursorVisible,
    );
  }

  const { left, top: baseY } = regionOrigin(region, paginatedLayout, canvasWidth, activePageIndex, hfLayout, hf);

  // Find cursor x and line y within header/footer layout
  let cursorX = 0;
  let cursorLineY = 0;
  let lineHeight = lb.lines[0] ? lineContentBottom(lb.lines[0]) : 14;
  let offsetRemaining = position.offset;

  for (let li = 0; li < lb.lines.length; li++) {
    const line = lb.lines[li];
    let lineChars = 0;
    for (const run of line.runs) lineChars += run.text.length;
    // At a wrap boundary, forward affinity belongs to the start of the
    // next visual line. Mirrors the body caret resolver.
    if (
      lineAffinity === 'forward' &&
      offsetRemaining === lineChars &&
      li < lb.lines.length - 1
    ) {
      offsetRemaining = 0;
      continue;
    }
    if (offsetRemaining <= lineChars) {
      lineHeight = lineContentBottom(line);
      cursorLineY = line.y;
      let chars = 0;
      for (const run of line.runs) {
        if (offsetRemaining <= chars + run.text.length) {
          const localOff = offsetRemaining - chars;
          if (run.imageHeight !== undefined) {
            cursorX = run.x + (localOff > 0 ? run.width : 0);
          } else {
            cursorX = run.x + caretOffsetX(run, localOff, measurer);
          }
          break;
        }
        chars += run.text.length;
      }
      break;
    }
    offsetRemaining -= lineChars;
  }

  // Render cursor on the active page
  const targetPage = paginatedLayout.pages[activePageIndex];
  if (targetPage) {
    return {
      x: left + cursorX,
      y: baseY + lb.y + cursorLineY,
      height: lineHeight,
      visible: cursorVisible,
    };
  }
  return undefined;
}

/**
 * Selection rects when a header/footer selection touches a table cell.
 * Two cases are drawn precisely; the rest degrade to whole-cell highlights:
 *  - same inner block (drag within one cell): per-line text rects.
 *  - both endpoints in the same table (drag across cells) or any other
 *    in-table combination: whole-cell rects over the bounding row/col box.
 * Header/footer tables are a single non-paginated band, so each cell maps
 * to exactly one rect (no page/split fragments).
 */
function computeHFTableCellSelectionRects(
  selectionRange: { anchor: DocPosition; focus: DocPosition },
  anchorCell: BlockCellInfo | undefined,
  focusCell: BlockCellInfo | undefined,
  hfLayout: DocumentLayout,
  hf: Pick<HeaderFooter, 'marginFromEdge'>,
  region: EditedRegion,
  paginatedLayout: PaginatedLayout,
  measurer: TextMeasurer,
  canvasWidth: number,
  activePageIndex: number,
): Array<{ x: number; y: number; width: number; height: number }> {
  const rects: Array<{ x: number; y: number; width: number; height: number }> = [];
  const targetPage = paginatedLayout.pages[activePageIndex];
  if (!targetPage) return rects;
  const { left, top: baseY } = regionOrigin(region, paginatedLayout, canvasWidth, activePageIndex, hfLayout, hf);

  const cellInfo = anchorCell ?? focusCell;
  if (!cellInfo) return rects;
  const tableLb = hfLayout.blocks.find((b) => b.block.id === cellInfo.tableBlockId);
  const tl = tableLb?.layoutTable;
  const tableData = tableLb?.block.tableData;
  if (!tableLb || !tl || !tableData) return rects;
  const contentLeft = left;
  const tableTop = baseY + tableLb.y;

  // Precise within-cell text selection: same inner block on both ends.
  if (
    anchorCell && focusCell &&
    selectionRange.anchor.blockId === selectionRange.focus.blockId
  ) {
    const { rowIndex: row, colIndex: col } = anchorCell;
    const cell = tl.cells[row]?.[col];
    const dataCell = tableData.rows[row]?.cells[col];
    if (!cell || !dataCell) return rects;
    const blockIdx = dataCell.blocks.findIndex((b) => b.id === selectionRange.anchor.blockId);
    if (blockIdx === -1) return rects;
    const padding = dataCell.style.padding ?? 4;
    const selStart = Math.min(selectionRange.anchor.offset, selectionRange.focus.offset);
    const selEnd = Math.max(selectionRange.anchor.offset, selectionRange.focus.offset);
    const lineLayouts = computeCellLineLayouts(
      cell.lines, dataCell, row, tl.rowYOffsets, tl.rowHeights,
    );
    const blockStartLine = cell.blockBoundaries[blockIdx] ?? 0;
    const blockEndLine = cell.blockBoundaries[blockIdx + 1] ?? cell.lines.length;
    const cellLeft = contentLeft + tl.columnXOffsets[col] + padding;

    let charsSoFar = 0;
    for (let li = blockStartLine; li < blockEndLine; li++) {
      const line = cell.lines[li];
      let lineChars = 0;
      for (const run of line.runs) lineChars += run.text.length;
      const lineStart = charsSoFar;
      const lineEnd = charsSoFar + lineChars;
      if (selEnd > lineStart && selStart < lineEnd) {
        const lineSelStart = Math.max(0, selStart - lineStart);
        const lineSelEnd = Math.min(lineChars, selEnd - lineStart);
        let x0 = 0, x1 = 0, chars = 0;
        for (const run of line.runs) {
          const runOffsetX = (n: number): number =>
            run.x + (run.imageHeight !== undefined
              ? (n > 0 ? run.width : 0)
              : caretOffsetX(run, n, measurer));
          if (chars <= lineSelStart && lineSelStart <= chars + run.text.length) {
            x0 = runOffsetX(lineSelStart - chars);
          }
          if (chars <= lineSelEnd && lineSelEnd <= chars + run.text.length) {
            x1 = runOffsetX(lineSelEnd - chars);
          }
          chars += run.text.length;
        }
        rects.push({
          x: cellLeft + x0,
          y: tableTop + lineLayouts[li].runLineY,
          width: Math.max(0, x1 - x0),
          height: line.height,
        });
      }
      charsSoFar += lineChars;
    }
    return rects;
  }

  // Otherwise: whole-cell highlight over the bounding row/col box.
  let r0: number, r1: number, c0: number, c1: number;
  if (anchorCell && focusCell) {
    r0 = Math.min(anchorCell.rowIndex, focusCell.rowIndex);
    r1 = Math.max(anchorCell.rowIndex, focusCell.rowIndex);
    c0 = Math.min(anchorCell.colIndex, focusCell.colIndex);
    c1 = Math.max(anchorCell.colIndex, focusCell.colIndex);
  } else {
    // Mixed selection: one endpoint is an outside header/footer paragraph.
    // Clamp the table coverage to the edge nearest that endpoint by document
    // order so the whole run of cells between the edge and the in-table cell
    // highlights. The outside paragraph portion itself is rendered separately
    // by computeHFSelectionRects. (The bounding-box approximation matches the
    // both-endpoints case above.)
    const inCell = (anchorCell ?? focusCell)!;
    const outsideBlockId = anchorCell
      ? selectionRange.focus.blockId
      : selectionRange.anchor.blockId;
    const tableIdx = hfLayout.blocks.findIndex(
      (bl) => bl.block.id === cellInfo.tableBlockId,
    );
    const outsideIdx = hfLayout.blocks.findIndex(
      (bl) => bl.block.id === outsideBlockId,
    );
    const lastRow = tl.cells.length - 1;
    const lastCol = tl.columnPixelWidths.length - 1;
    if (outsideIdx !== -1 && outsideIdx < tableIdx) {
      // Outside endpoint precedes the table: cover from the first cell.
      r0 = 0; c0 = 0; r1 = inCell.rowIndex; c1 = inCell.colIndex;
    } else {
      // Outside endpoint follows the table (or unknown): cover to the last cell.
      r0 = inCell.rowIndex; c0 = inCell.colIndex; r1 = lastRow; c1 = lastCol;
    }
  }
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      if (tl.cells[r]?.[c]?.merged) continue;
      const rect = cellOriginPx(tl, tableData, r, c);
      rects.push({
        x: contentLeft + rect.x,
        y: tableTop + rect.y,
        width: rect.w,
        height: rect.h,
      });
    }
  }
  return rects;
}

/**
 * Build layout-relative selection rects across a contiguous run of flat
 * (non-table) header/footer blocks. `startBlockIdx`/`endBlockIdx` index into
 * `hfLayout.blocks` and must already be ordered (`start <= end`). Returns
 * rects in header/footer layout coordinates (caller maps them to the page).
 */
function hfFlatLayoutRects(
  hfLayout: DocumentLayout,
  startBlockIdx: number,
  startOffset: number,
  endBlockIdx: number,
  endOffset: number,
  measurer: TextMeasurer,
): Array<{ x: number; y: number; width: number; height: number }> {
  const layoutRects: Array<{ x: number; y: number; width: number; height: number }> = [];
  for (let bi = startBlockIdx; bi <= endBlockIdx; bi++) {
    const lb = hfLayout.blocks[bi];
    if (!lb) continue;
    let blockCharsSoFar = 0;
    for (const line of lb.lines) {
      let lineChars = 0;
      for (const run of line.runs) lineChars += run.text.length;
      const lineStart = blockCharsSoFar;
      const lineEnd = blockCharsSoFar + lineChars;

      const selStart = bi === startBlockIdx ? startOffset : 0;
      const selEnd = bi === endBlockIdx ? endOffset : getBlockTextLength(lb.block);

      if (selEnd > lineStart && selStart < lineEnd) {
        // This line is in the selection
        let x0 = 0, x1 = line.width;
        // Compute x0 from selStart within this line
        const lineSelStart = Math.max(0, selStart - lineStart);
        const lineSelEnd = Math.min(lineChars, selEnd - lineStart);
        let chars = 0;
        for (const run of line.runs) {
          const runLen = run.text.length;
          if (chars + runLen > lineSelStart && x0 === 0 && lineSelStart > 0) {
            const localOff = lineSelStart - chars;
            if (run.imageHeight !== undefined) {
              x0 = run.x + (localOff > 0 ? run.width : 0);
            } else {
              x0 = run.x + caretOffsetX(run, localOff, measurer);
            }
          }
          if (chars + runLen >= lineSelEnd) {
            const localOff = lineSelEnd - chars;
            if (run.imageHeight !== undefined) {
              x1 = run.x + (localOff > 0 ? run.width : 0);
            } else {
              x1 = run.x + caretOffsetX(run, localOff, measurer);
            }
            break;
          }
          chars += runLen;
        }
        layoutRects.push({ x: x0, y: lb.y + line.y, width: x1 - x0, height: line.height });
      }
      blockCharsSoFar += lineChars;
    }
  }
  return layoutRects;
}

/**
 * Map header/footer layout-relative rects to absolute page coordinates on the
 * active page.
 */
function mapHFLayoutRects(
  layoutRects: Array<{ x: number; y: number; width: number; height: number }>,
  hfLayout: DocumentLayout,
  hf: Pick<HeaderFooter, 'marginFromEdge'>,
  region: EditedRegion,
  paginatedLayout: PaginatedLayout,
  canvasWidth: number,
  activePageIndex: number,
): Array<{ x: number; y: number; width: number; height: number }> {
  const { left, top: baseY } = regionOrigin(region, paginatedLayout, canvasWidth, activePageIndex, hfLayout, hf);
  return layoutRects.map((r) => ({
    x: left + r.x,
    y: baseY + r.y,
    width: r.width,
    height: r.height,
  }));
}

/**
 * Compute selection rects within a header/footer layout for all visible pages.
 *
 * Exported for unit tests only — not re-exported from the package index.
 */
export function computeHFSelectionRects(
  selectionRange: { anchor: DocPosition; focus: DocPosition },
  hfLayout: DocumentLayout,
  hf: Pick<HeaderFooter, 'marginFromEdge'>,
  region: EditedRegion,
  paginatedLayout: PaginatedLayout,
  measurer: TextMeasurer,
  canvasWidth: number,
  activePageIndex: number,
): Array<{ x: number; y: number; width: number; height: number }> {
  const anchorCell = hfLayout.blockParentMap.get(selectionRange.anchor.blockId);
  const focusCell = hfLayout.blockParentMap.get(selectionRange.focus.blockId);

  // Both endpoints inside table cells: pure table-aware path.
  if (anchorCell && focusCell) {
    return computeHFTableCellSelectionRects(
      selectionRange, anchorCell, focusCell, hfLayout, hf, region,
      paginatedLayout, measurer, canvasWidth, activePageIndex,
    );
  }

  // Mixed selection: one endpoint is a table cell and the other is an outside
  // header/footer paragraph. Render both portions — the table cells clamped to
  // the edge nearest the outside endpoint, plus the flat paragraph run between
  // that endpoint and the table boundary.
  if (anchorCell || focusCell) {
    const tableRects = computeHFTableCellSelectionRects(
      selectionRange, anchorCell, focusCell, hfLayout, hf, region,
      paginatedLayout, measurer, canvasWidth, activePageIndex,
    );
    const cellInfo = (anchorCell ?? focusCell)!;
    const outside = anchorCell ? selectionRange.focus : selectionRange.anchor;
    const tableIdx = hfLayout.blocks.findIndex(
      (bl) => bl.block.id === cellInfo.tableBlockId,
    );
    const outsideIdx = hfLayout.blocks.findIndex(
      (bl) => bl.block.id === outside.blockId,
    );
    if (tableIdx === -1 || outsideIdx === -1) return tableRects;

    let flatLayoutRects: Array<{ x: number; y: number; width: number; height: number }>;
    if (outsideIdx < tableIdx) {
      // Outside endpoint precedes the table: from it through the block just
      // before the table.
      const prev = hfLayout.blocks[tableIdx - 1];
      flatLayoutRects = hfFlatLayoutRects(
        hfLayout, outsideIdx, outside.offset,
        tableIdx - 1, prev ? getBlockTextLength(prev.block) : 0, measurer,
      );
    } else {
      // Outside endpoint follows the table: from the block just after the
      // table through it.
      flatLayoutRects = hfFlatLayoutRects(
        hfLayout, tableIdx + 1, 0, outsideIdx, outside.offset, measurer,
      );
    }
    const flatRects = mapHFLayoutRects(
      flatLayoutRects, hfLayout, hf, region, paginatedLayout,
      canvasWidth, activePageIndex,
    );
    return [...tableRects, ...flatRects];
  }

  // Neither endpoint in a table: flat scan across non-table blocks.
  let startBlockIdx = -1, endBlockIdx = -1;
  let startOffset = 0, endOffset = 0;
  for (let i = 0; i < hfLayout.blocks.length; i++) {
    if (hfLayout.blocks[i].block.id === selectionRange.anchor.blockId) {
      startBlockIdx = i;
      startOffset = selectionRange.anchor.offset;
    }
    if (hfLayout.blocks[i].block.id === selectionRange.focus.blockId) {
      endBlockIdx = i;
      endOffset = selectionRange.focus.offset;
    }
  }
  if (startBlockIdx === -1 || endBlockIdx === -1) return [];

  // Normalize direction
  if (startBlockIdx > endBlockIdx || (startBlockIdx === endBlockIdx && startOffset > endOffset)) {
    [startBlockIdx, endBlockIdx] = [endBlockIdx, startBlockIdx];
    [startOffset, endOffset] = [endOffset, startOffset];
  }

  const layoutRects = hfFlatLayoutRects(
    hfLayout, startBlockIdx, startOffset, endBlockIdx, endOffset, measurer,
  );
  return mapHFLayoutRects(
    layoutRects, hfLayout, hf, region, paginatedLayout, canvasWidth, activePageIndex,
  );
}

/** Half a fingertip target, in screen px, around an image's resize handle. */
const TOUCH_HANDLE_REACH = 22;

/**
 * Refuse a page setup no layout pass can consume.
 *
 * `paginateLayout` derives its content box as `page − margins` and every
 * consumer downstream — the renderer, the ruler, the PDF exporter — assumes
 * that box is positive; a closed or negative one is not a smaller document
 * but a broken one, and it is written into the CRDT for every collaborator.
 *
 * The two callers that exist today already respect the invariant (the ruler
 * refuses a drag that leaves less than 20 px, and the Page Setup dialog
 * disables Apply), which is exactly why the check belongs here instead: they
 * are two copies of a rule the write path never stated, and
 * `EditorAPI.setPageSetup` is public — a CLI, a test or a future panel reaches
 * it with whatever geometry it likes.
 *
 * Throws rather than clamping: silently substituting a different page size
 * than the caller asked for is the kind of repair that gets noticed months
 * later, and no legitimate caller has anything to clamp.
 *
 * That rationale only holds if the two agree on where the floor is. This
 * check and `resolvePageSetup`'s clamp share `MIN_CONTENT_PX`, because
 * `writePageSetup` stores `resolvePageSetup(setup)` — so any geometry the
 * assert let through but the resolver would rescale is exactly the silent
 * substitution the paragraph above promises never happens. Everything this
 * accepts, the resolver returns untouched.
 *
 * Every failure is a `RangeError`, including a missing `paperSize` or
 * `margins`. Those are as reachable as any other bad geometry — the argument
 * is `PageSetup`-typed, but it arrives from a CLI, a test or a future panel,
 * and TypeScript is not there at runtime — and reading straight through to
 * `setup.paperSize.width` reports them as a `TypeError`, which a caller
 * cannot distinguish from a bug inside the editor.
 */
function assertUsablePageSetup(setup: PageSetup): void {
  if (!setup || !setup.paperSize || !setup.margins) {
    throw new RangeError(
      'Invalid page setup: paperSize and margins are both required',
    );
  }

  const { width, height } = getEffectiveDimensions(setup);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new RangeError(
      `Invalid page setup: paper size must be finite and positive (got ` +
        `${setup.paperSize.width}×${setup.paperSize.height})`,
    );
  }

  const { margins } = setup;
  for (const side of ['top', 'bottom', 'left', 'right'] as const) {
    const value = margins[side];
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(
        `Invalid page setup: ${side} margin must be finite and >= 0 (got ${value})`,
      );
    }
  }

  // Measured against the *effective* box, so the check follows the
  // orientation rather than the stored paper dimensions.
  if (margins.left + margins.right > width - MIN_CONTENT_PX) {
    throw new RangeError(
      'Invalid page setup: left and right margins leave no room for content',
    );
  }
  if (margins.top + margins.bottom > height - MIN_CONTENT_PX) {
    throw new RangeError(
      'Invalid page setup: top and bottom margins leave no room for content',
    );
  }
}

/**
 * Every `EditorAPI` member that writes to the document. Kept in one place
 * because two different conditions have to neutralize the same set: a
 * read-only mount (never allow a write) and {@link EditorAPI.dispose} (the
 * editor is gone, so a write from a stale holder must not land).
 *
 * Keep in sync when adding a mutating method.
 */
const MUTATING_METHODS = [
  'applyStyle', 'stepSelectionFontSize', 'clearInlineFormatting', 'applyBlockStyle',
  'undo', 'redo', 'setBlockType', 'setDocStyles',
  'updateStyleToMatch', 'resetNamedStyle', 'resetAllNamedStyles',
  'toggleList', 'indent', 'outdent', 'insertLink', 'removeLink',
  'applySpellSuggestion', 'cut', 'paste', 'insertTable', 'deleteTable',
  'insertTableRow', 'deleteTableRow', 'insertTableColumn',
  'deleteTableColumn', 'mergeTableCells', 'splitTableCell',
  'applyTableCellStyle', 'insertImage', 'updateSelectedImage',
  'insertPageNumber', 'insertFootnote', 'setPageSetup',
] as const;

/**
 * Replace every mutating member of `api` with a no-op, in place.
 *
 * In place rather than by wrapping, because the holders that matter already
 * captured the object: an async continuation that awaited an upload or a
 * clipboard read resumes on the *same* reference it started with.
 */
function neuterMutations(api: EditorAPI): void {
  const noop = () => {};
  for (const name of MUTATING_METHODS) {
    // `paste`/`insertImage` are async (Promise<void>); the rest are sync
    // void. A bare no-op satisfies both — callers only await or ignore.
    (api as unknown as Record<string, () => void>)[name] = noop;
  }
  // `pasteFormat` is mutating too, but it reports whether it wrote. A bare
  // no-op returns `undefined`, which a caller reads as "nothing applied"
  // only by accident — be explicit so the neutered version cannot lie.
  api.pasteFormat = () => false;
}

/** How the editor opens; each has a setter on {@link EditorAPI}. */
export interface EditorViewOptions {
  viewMode?: DocViewMode;
  reading?: boolean;
}

/**
 * Initialize the document editor.
 *
 * @param container - The DOM element to mount the editor in
 * @param store - Optional DocStore (defaults to MemDocStore)
 */
export function initialize(
  container: HTMLElement,
  store?: DocStore,
  theme?: ThemeMode,
  readOnly?: boolean,
  options: EditorViewOptions = {},
): EditorAPI {
  if (theme) {
    setThemeMode(theme);
  }

  const docStore = store ?? new MemDocStore();

  // Ensure the store has at least one block — but never from a read-only
  // mount. This seeding predates the read-only work and runs before the guard
  // below exists, so a viewer opening a document with no body blocks wrote to
  // the shared store, and `setDocument` is not an append: it replaces the
  // whole tree with `Doc.create()`'s single paragraph, which carries no header,
  // no footer and no named-style registry. A viewer could therefore destroy
  // all three for every collaborator, in one pushed change they could not undo
  // (`setDocument` re-arms the undo floor).
  //
  // A zero-block document is not reachable by typing — deleting everything
  // inserts a fresh paragraph first — but it is reachable by the non-
  // interactive writers: a DOCX whose body holds no paragraph, and
  // `PUT /api/v1/.../content`, which accepts `blocks: []`.
  //
  // Skipping it leaves a viewer looking at a genuinely empty document, which
  // is the truthful rendering. The layout, pagination and caret paths all
  // tolerate zero blocks already; the caret id below is the one place that
  // assumed otherwise.
  if (!readOnly && docStore.getDocument().blocks.length === 0) {
    const tempDoc = Doc.create();
    docStore.setDocument(tempDoc.document);
  }

  // Under `readOnly` the editor works over a neutered store, which is what
  // closes `getDoc()` as well as `getStore()`: `Doc` owns no persistence of
  // its own — all ~30 of its mutators delegate to the store it holds, and
  // `Doc.store` is `private` only to TypeScript. One `Doc` for both the
  // editor and the accessor, deliberately: handing out a second one over the
  // read-only store would leave a caller's `getDoc().refresh()` updating a
  // throwaway while the editor's own cache went stale, and remote edits
  // would stop repainting for exactly the viewers this protects.
  /** Set by `dispose()`; read back through `isDisposed()`. */
  let disposed = false;

  // The write handle every store-backed object in this editor is built over.
  // Transparent while the editor lives; a `readOnlyDocStore` from `dispose()`
  // onwards. Wrapping at construction rather than swapping what `getStore()`
  // and `getDoc()` *return* at disposal is the whole point: the holders that
  // matter captured the handle long ago (`docs-find-bar` takes both once, for
  // the editor's lifetime), so only the handle itself going dead revokes
  // anything for them.
  //
  // `readOnly` needs no revocation — its writes were dead at construction —
  // so it keeps the plain read-only view rather than paying for two proxies.
  const revocableStore = readOnly ? docStore : revocableDocStore(docStore, () => disposed);
  const readStore = readOnly ? readOnlyDocStore(docStore) : revocableStore;
  const doc = new Doc(readStore);
  const pending = createPendingStyle(doc);

  // Create canvas (viewport-sized) and a spacer div for scroll height
  const canvas = document.createElement('canvas');
  canvas.dataset.role = 'doc-canvas';
  canvas.style.display = 'block';
  canvas.style.position = 'sticky';
  canvas.style.top = '0';
  canvas.style.cursor = readOnly ? 'default' : 'text';
  container.style.position = 'relative';
  container.appendChild(canvas);

  const spacer = document.createElement('div');
  spacer.style.width = '1px';
  spacer.style.pointerEvents = 'none';
  container.appendChild(spacer);

  // The measurer is shared across recomputeLayout, header/footer layout, hit
  // testing, and cursor/selection rendering. It owns a private OffscreenCanvas
  // ctx so its `lastFont` cache stays valid across calls regardless of what
  // paint code does to the visible canvas's ctx.font in between.
  const measurer = new CanvasTextMeasurer();
  const docCanvas = new DocCanvas(canvas, readOnly || options.reading, measurer);
  const ruler = new Ruler(container, canvas, readOnly);
  // `?? ''` because the seeding above no longer runs for a read-only mount, so
  // a zero-block document now reaches here. `Cursor` resolves an unknown id to
  // no pixel position, and the caret is not painted in a read-only mount
  // anyway; without the guard this would be a `TypeError` on mount.
  const cursor = new Cursor(doc.document.blocks[0]?.id ?? '');
  const selection = new Selection();
  let layout: DocumentLayout = { blocks: [], totalHeight: 0, blockParentMap: new Map() };
  let paginatedLayout: PaginatedLayout = { pages: [], pageSetup: resolvePageSetup(undefined) };
  let regionLayouts: RegionLayouts = {};
  let layoutCache: LayoutCache | undefined;
  let dirtyBlockIds: Set<string> | undefined;
  // View-local IME composing text injected into the layout of the caret's
  // block during composition (never written to the model). Pushed here by
  // the TextEditor; consumed by recomputeLayout. See
  // docs/design/docs/docs-ime-undo-history.md.
  let composingContext: ComposingContext | null = null;
  let needsScrollIntoView = false;
  let viewMode: DocViewMode = options.viewMode ?? 'pages';
  let reading = options.reading ?? false;
  const readingListeners = new Set<() => void>();
  /** Whether edits from the page are refused, for good or for now. */
  const isViewOnly = (): boolean => !!readOnly || reading;
  let focused = !isViewOnly();

  /**
   * Ensure the cursor points to a block that still exists in the document.
   * After a remote change deletes the block the cursor is on, relocate it
   * to the first block so subsequent reads don't throw.
   */
  const validateCursorPosition = (): void => {
    // A note goes from the page with what refers to it, which a peer can delete.
    if (textEditor?.getEditContext() === 'footnote' && !footnoteIds(doc.document.blocks).includes(doc.editFootnoteId ?? '')) {
      textEditor.leaveFootnote();
      return;
    }
    if (doc.findBlock(cursor.position.blockId) && !inHiddenFootnote(doc.document, cursor.position.blockId)) return;
    pending.clear();
    const firstBlock = doc.getContextBlocks()[0] ?? doc.document.blocks[0];
    if (firstBlock) {
      cursor.moveTo({ blockId: firstBlock.id, offset: 0 });
      selection.setRange(null);
    }
  };

  /**
   * Apply an inline-style patch to the current selection. Shared by
   * `applyStyle` (set keys) and `clearInlineFormatting` (which passes
   * `CLEAR_INLINE_STYLE` so the Yorkie store strips the attributes
   * from the Tree node). Handles cell-range mode, regular ranges, and
   * the dirty-block bookkeeping needed for incremental layout. Fires
   * `notifyStyleApplied()` at the end so toolbar pickers re-derive
   * their selection-derived state. No-op when there is no real
   * selection.
   */
  /**
   * Read the inline style at the current caret without pending merging.
   * Used by both the public getSelectionStyle (which layers pending on
   * top) and applyStyleImpl (which seeds the pending merge base).
   */
  /**
   * Read the inline style at the caret through the one shared caret walk
   * (`model/caret-style.ts`), which the text editor and the slides text-box
   * editor drive too. With `withStyleDefaults`, the block's named-style inline
   * defaults are layered underneath the explicit run style so the toolbar
   * reflects the rendered (computed) style. Without it — the default — the raw
   * explicit style is returned, so pending-style capture and style application
   * never bake a style default into a stored run (which would break the lazy
   * cascade when the style is later redefined).
   */
  function getSelectionStyleImpl(withStyleDefaults = false): Partial<InlineStyle> {
    return caretInlineStyle(doc, cursor.position, withStyleDefaults);
  }

  /**
   * The pending style a *collapsed caret* records for `style`.
   *
   * Seeded from the caret's own run style so a single-key write (Bold, a
   * colour, a font-size step) keeps the rest of the formatting the caret
   * carries. That seed is also the trap: at a hyperlink's trailing edge the
   * caret run *is* the link, so the seed carries its `href` and the next
   * typed character silently extends the hyperlink — and because
   * `pending.set` replaces rather than merges, the seed also discards an
   * `href: undefined` that `exitLinkIfAtTrailingEdge` already armed there.
   *
   * Keeping a hyperlink through Clear formatting is the point of issue
   * #1051; *growing* one is not. The rule therefore lives here, on the one
   * seed every collapsed-caret write shares, rather than on the Clear
   * formatting entry point alone — Bold and the font-size steppers reach
   * this same branch and would otherwise re-arm the link the guard just
   * dropped. Off the shared `isAtLinkTrailingEdge` test, so the toolbar and
   * the Cmd+\ half (`TextEditor.clearFormatting`) agree on where a link
   * ends.
   *
   * `style` wins when it names `href` itself: a write that sets a link
   * (`insertLink`) means it.
   */
  function pendingStyleFor(style: Partial<InlineStyle>): Partial<InlineStyle> {
    const seed = { ...getSelectionStyleImpl(), ...style };
    if ('href' in style) return seed;
    const prev = pending.get();
    const exitsLink =
      isAtLinkTrailingEdge(doc, cursor.position) ||
      !!(prev && 'href' in prev && prev.href === undefined);
    return exitsLink ? { ...seed, ...NO_LINK } : seed;
  }

  function applyStyleImpl(style: Partial<InlineStyle>): void {
    if (!(selection.hasSelection() && selection.range)) {
      // Collapsed caret — record the style for the next typed run.
      pending.set(pendingStyleFor(style), cursor.position);
      render();
      notifyStyleApplied();
      return;
    }
    docStore.snapshot();
    // Record the caret + selection so undo restores them. This direct
    // toolbar/⌘B style path bypasses the text-editor's saveSnapshot hook, so
    // it must set history state itself — otherwise the style op records no
    // reversible presence and undo collapses the selection.
    if ('setCursorForHistory' in docStore) {
      (docStore as {
        setCursorForHistory(
          pos: DocPosition,
          selection?: DocRange | null,
        ): void;
      }).setCursorForHistory(cursor.position, selection.range ?? null);
    }
    const range = selection.range;

    // One undo unit however many blocks the selection spans. Both writes
    // below call `store.applyStyle` once per *slice*, so the toolbar's Bold
    // over a select-all otherwise cost one Cmd+Z per block and, past Yorkie's
    // 50-entry cap, dropped the oldest of them for good (issue #1045). Same
    // rule as `withNamedStyleChange` below: only the store writes go inside
    // the batch; layout and paint read the document afterwards.
    if (range.tableCellRange) {
      const cellRange = range.tableCellRange;
      doc.batch(() => applyStyleToCellRange(cellRange, style));
      markDirty(cellRange.blockId);
      render();
      notifyStyleApplied();
      return;
    }

    doc.batch(() => doc.applyInlineStyle(range, style));
    // Repaint exactly what was written — same traversal, so the two cannot
    // drift apart (see `dirtyBlockIdsForRange`).
    for (const id of dirtyBlockIdsForRange(doc, range)) markDirty(id);
    render();
    notifyStyleApplied();
  }

  /**
   * Run a named-style redefinition (`setDocStyles`, `updateStyleToMatch`,
   * `resetNamedStyle`, `resetAllNamedStyles`) as one undo unit, then repaint.
   *
   * `write` makes the registry write. Redefining a style moves the layer
   * *underneath* runs the user never touched, so an `italic: false` that
   * `styleOffAsClear` legitimately kept because the block's named style
   * supplied italic becomes a dead flag the moment that style no longer does
   * — the same #749 hazard a block-type change creates, and
   * `Doc.dropStaleStyleOffAll` clears it the same way. The cleanup batches
   * its own writes into a single `applyStyles`, so it costs one write however
   * many runs it strands.
   *
   * That is still a *second* store write, and `YorkieDocStore.snapshot()` is
   * a no-op because Yorkie takes its undo units from `doc.update()` — so
   * this used to cost two Cmd+Z, the first of which looked like it did
   * nothing. `DocStore.batch()` folds the two into one undo unit on both
   * stores (see `store.ts` and `slides-native-undo.md`).
   *
   * Only the store writes go inside the batch. Layout and paint read the
   * document and must run after the batch commits.
   *
   * Routed through `doc.batch` rather than `docStore.batch` so a throw
   * inside the transaction refreshes the model: the sweep re-reads the store
   * mid-batch, and `YorkieDocStore` rolls the whole batch back, so the model
   * would otherwise be the last holder of writes that never landed. The
   * repaint is in a `finally` for the same reason — after a failed pass the
   * screen must show whatever the store really holds, which under
   * `MemDocStore` (no rollback) is not the pre-batch document.
   * `notifyStyleApplied` stays on the success path: nothing was applied.
   */
  function withNamedStyleChange(write: () => void): void {
    try {
      doc.batch(() => {
        docStore.snapshot();
        write();
        // `dropStaleStyleOffAll` re-reads the store before deciding (so it
        // sees the new style table) and again after any write, which is the
        // refresh these paths used to do by hand.
        doc.dropStaleStyleOffAll();
      });
    } finally {
      invalidateLayout();
      render();
    }
    notifyStyleApplied();
  }

  /**
   * Step the font size of every inline run intersecting the current
   * selection by `delta`, relative to each run's own effective size.
   * See the `EditorAPI.stepSelectionFontSize` doc comment and
   * docs-font-controls.md (issue #343).
   *
   * Two passes: first a read-only walk collects `{blockId, from, to,
   * size}` for every run — literally `visitStyledRunsInRange`, the same
   * shared walk `getRangeStyleSummary` and the keyboard toggles use, so
   * the runs stepped are the runs the summary reports (cell-range
   * rectangle, cross-block with table + header/footer-cell resolution,
   * same-cell multi-block, same-block). Then each collected run is
   * styled individually. Styling never inserts/deletes text, so a
   * block's character offsets stay valid across the whole apply pass —
   * collecting everything up front avoids re-deriving run boundaries
   * from a live inline array that a `store.applyStyle` call may have
   * just split.
   */
  function stepSelectionFontSizeImpl(delta: number, clamp: (n: number) => number): void {
    if (!(selection.hasSelection() && selection.range)) {
      // Collapsed caret — only one "current" value exists, so step it
      // directly through the existing single-value path (this also
      // picks up any pending style from a prior click, matching
      // getSelectionStyle's pending-merge behavior).
      const merged = pending.has() && !selection.hasSelection()
        ? { ...getSelectionStyleImpl(true), ...pending.get()! }
        : getSelectionStyleImpl(true);
      const current = merged.fontSize ?? DEFAULT_INLINE_STYLE.fontSize ?? 11;
      applyStyleImpl({ fontSize: clamp(current + delta) });
      return;
    }

    const range = selection.range;
    const runs: Array<{ blockId: string; from: number; to: number; size: number }> = [];

    visitStyledRunsInRange(doc, range, (effective, _inline, block, from, to) => {
      const size = effective.fontSize ?? DEFAULT_INLINE_STYLE.fontSize ?? 11;
      runs.push({ blockId: block.id, from, to, size });
    });

    const changed = runs
      .map((run) => ({ run, next: clamp(run.size + delta) }))
      .filter(({ run, next }) => next !== run.size && Number.isFinite(next));
    if (changed.length === 0) return;

    docStore.snapshot();
    if ('setCursorForHistory' in docStore) {
      (docStore as {
        setCursorForHistory(
          pos: DocPosition,
          selection?: DocRange | null,
        ): void;
      }).setCursorForHistory(cursor.position, range ?? null);
    }

    const dirtyTop = new Set<string>();
    docStore.applyStyles(
      changed.map(({ run, next }) => ({
        blockId: run.blockId,
        fromOffset: run.from,
        toOffset: run.to,
        style: { fontSize: next },
      })),
    );
    for (const { run } of changed) {
      const ci = layout.blockParentMap.get(run.blockId);
      dirtyTop.add(ci ? ci.tableBlockId : run.blockId);
    }
    for (const id of dirtyTop) markDirty(id);

    doc.refresh();
    render();
    notifyStyleApplied();
  }

  /**
   * Fire the cursor-move callbacks after an inline / block style
   * mutation. The cursor itself did not move, but the style data under
   * it changed — toolbar pickers driven by `getRangeStyleSummary` /
   * `getBlockStyle` need to refresh. We pass the current selection
   * range when one exists so callbacks see the same shape they would
   * after a real cursor move.
   */
  function notifyStyleApplied(): void {
    const selRange = selection.hasSelection() && selection.range
      ? {
          anchor: selection.range.anchor,
          focus: selection.range.focus,
          tableCellRange: selection.range.tableCellRange,
        }
      : undefined;
    fireCursorMoveCallbacks(cursor.position, selRange);
  }

  /**
   * Apply inline style to all blocks in all cells within a cell range.
   *
   * Delegates to `Doc`, which walks the rectangle with the same
   * `visitCellRectangleSlices` the style summary reads through — so the
   * toolbar's verdict for a cell rectangle describes the cells this writes.
   */
  function applyStyleToCellRange(
    cellRange: { blockId: string; start: CellAddress; end: CellAddress },
    style: Partial<InlineStyle>,
  ): void {
    doc.applyInlineStyleToCells(cellRange, style);
  }

  let dragGuideline: { x?: number; y?: number } | null = null;
  let peerCursors: PeerCursor[] = [];
  // `pos` is the caret including its `lineAffinity`, and the endpoints keep
  // theirs: presence publishes what this hands out, so a narrower parameter
  // type here is what let the affinity fall off the wire unnoticed.
  type CursorMoveCallback = (pos: DocPosition, selection?: DocRange | null) => void;
  // Multi-listener fan-out. Previously a single slot, which silently
  // overwrote earlier subscribers (e.g. the toolbar refresh effect
  // stomping on the presence broadcaster from docs-view.tsx). The Set
  // preserves insertion order so callbacks fire in registration order.
  const cursorMoveCallbacks = new Set<CursorMoveCallback>();
  function fireCursorMoveCallbacks(
    pos: DocPosition,
    selection?: Parameters<CursorMoveCallback>[1],
  ): void {
    for (const cb of cursorMoveCallbacks) cb(pos, selection);
    // Edits and cursor moves both flow through here, so this is the
    // single place to debounce spell re-checks. `scheduleSpellRecheck`
    // is a hoisted declaration and no-ops while the session is unset.
    scheduleSpellRecheck();
  }
  let lastPeerPixels: Array<{ clientID: string; x: number; y: number; height: number }> = [];
  let searchMatches: SearchMatch[] = [];
  let activeMatchIndex = -1;
  let commentMarkers: CommentMarker[] = [];
  // Cache of rects from the last render(). Read by getCommentMarkerAt.
  let commentMarkerRects: HighlightRect[] = [];
  let fieldMarks: TextRange[] = [];
  // View-local spell state. Never serialized to the CRDT.
  let spellSession: SpellSession | null = null;
  // Cache of spell-error rects from the last render(). Read by the
  // spell context-menu hit-test path.
  let lastSpellErrorRects: LineRect[] = [];
  // Whether the built-in spell checker is active. On by default.
  let spellEnabled = true;
  // Debounce handle for re-checking after edits / cursor moves.
  let spellTimer: ReturnType<typeof setTimeout> | null = null;
  // Effective render scale (screen px per document px), recomputed by every
  // paint from the user's zoom and the fit-width factor. View-local: zoom is
  // how one viewer looks at the document, never part of it.
  let scaleFactor = 1;
  let userZoom: DocZoom = 'fit';
  let fitScale = 1;
  let fitHidesRulers = true;
  const fitScaleListeners = new Set<(scale: number) => void>();
  let lastCanvasHeight = 0;
  let lastLogicalCanvasWidth = 0;
  let lastRulerSize = RULER_SIZE;
  let lastViewportHeight = 0;
  let bottomRoom = 0;
  /** Whether the last paint had the caret inside the visible band. */
  let caretInView = false;

  // Position of the currently selected image. When set, the text caret
  // is suppressed and the image selection overlay (Milestone 2) renders
  // handles here. Kept as `null` when the user is in text editing mode.
  let selectedImage: { blockId: string; offset: number } | null = null;

  /**
   * Make `offset`'s image in `blockId` the current image selection. The caller
   * has already established that an image is there, and renders afterwards.
   *
   * The focus call is the load-bearing part. The image mousedown handler
   * `preventDefault()`s and stops propagation before
   * `TextEditor.handleMouseDown` runs, so nothing else gives the hidden
   * textarea keyboard focus — and a read-only editor never focuses on mount
   * either (see `if (!readOnly) textEditor.focus()`). Without it a clicked
   * image receives neither the Cmd/Ctrl+C keydown nor the browser's `copy`
   * event, and the issue #870 fix never runs — on a read-only document that
   * shortcut is the *only* way to copy the image, since the context menu's
   * Copy entry is gated on `getActiveSelection()`, which is null for an
   * image selection. Focus mutates nothing; every write still goes through a
   * `readOnly`-gated path.
   */
  const selectImageInline = (blockId: string, offset: number): void => {
    selection.setRange(null);
    selectedImage = { blockId, offset };
    // As for a tap on text: focus would raise the software keyboard.
    if (!(isViewOnly() && textEditorRef?.isTouchPress())) textEditorRef?.focus();
  };

  /**
   * Drop the image selection because the text under it is about to move.
   *
   * `selectedImage` is a `(blockId, offset)` coordinate, not a handle on the
   * inline itself, so any edit that shifts offsets leaves it naming whichever
   * inline slid into that slot — a different image, or an ordinary character.
   * Every entry point that mutates text while an image selection can still be
   * live routes through here first: cut's text path (via
   * `TextEditor.imageSelectionClearer`), every paste (via
   * `TextEditor.applyPastePlan`), and the programmatic
   * `applySpellSuggestion` / `insertTable` / `insertImage` /
   * `insertPageNumber` / `insertLink` APIs and the table structure APIs
   * (`deleteTable`, the row/column inserts and deletes, `mergeTableCells`,
   * `splitTableCell`), none of which go through a keydown that would have
   * cleared it. Renders only when something was actually selected.
   *
   * Three entry points drop `selectedImage` directly instead of calling this,
   * because they already render once at the end and an early render there
   * would paint a document that has moved on: `undoFn`, `redoFn` and
   * `resetAfterDocumentReplace`.
   *
   * Two mutation sources live outside this module and so cannot be funnelled
   * here. Both call the exported `clearImageSelection` (which is this
   * function) themselves:
   *
   * - `FindReplaceState.replaceActive` / `replaceAll` run straight against
   *   the `Doc` the find bar holds — see
   *   `packages/frontend/src/app/docs/docs-find-bar.tsx`.
   * - A remote peer's edit, which arrives through the store rather than
   *   through any editor entry point — see `store.onRemoteChange` in
   *   `packages/frontend/src/app/docs/docs-view.tsx`.
   */
  const clearImageSelectionForMutation = (): void => {
    if (!selectedImage) return;
    selectedImage = null;
    render();
  };

  /**
   * In-progress resize drag, driven by a handle-drag on the selected
   * image's overlay. While this is non-null, `render()` draws the
   * overlay at the preview rect rather than the committed image rect,
   * and the actual `ImageData.width/height` stay unchanged until
   * `mouseup` commits a single `updateSelectedImage` call (so the
   * drag produces exactly one undo step).
   */
  let imageResizeDrag:
    | {
        /** `move` drags a picture that floats to another place. */
        handle: ImageHandle | 'move';
        startRect: ImageRect;
        startClientX: number;
        startClientY: number;
        previewRect: ImageRect;
        blockId: string;
        offset: number;
        /**
         * Whether the aspect ratio is currently being held. Corner
         * drags default to `true`; Shift releases the lock. Side
         * handles ignore this field (they only change one axis).
         * Tracked here so the HUD pill can reflect the state during
         * the drag even when the user hasn't yet moved the mouse.
         */
        aspectLocked: boolean;
        /** Stored size over drawn size: a reflowed column shrinks images. */
        ratio: number;
      }
    | null = null;

  /**
   * Callback the host (frontend) installs via `onImageFileDrop` to
   * receive image files from drag-and-drop + clipboard paste. The
   * editor owns the event wiring; the host owns upload + insert.
   */
  let imageFileDropCallback: ((file: File, position: { blockId: string; offset: number }) => void) | null = null;

  /**
   * Callback the host installs via `onLargePaste` to raise a busy indicator
   * around a paste big enough to be felt. Held here as well as on the
   * `TextEditor` so it survives a `TextEditor` re-creation, the same way
   * `imageFileDropCallback` does.
   */
  let largePasteCallback: (() => () => void) | null = null;

  /**
   * The visible box. Width comes from the parent element, whose size is
   * determined by CSS flex layout, not by the editor's own content: the
   * container has overflow:auto, so its own width can be stale when the
   * viewport shrinks (e.g. sidebar opening). The container is the scroll
   * viewport, so its height is the available space.
   */
  const viewportSize = (): { width: number; height: number } => ({
    width: (container.parentElement ?? container).getBoundingClientRect().width,
    height: container.getBoundingClientRect().height,
  });

  /**
   * A document from Hangul keeps its white page in dark mode: its text, fills
   * and pictures carry colors made for one (black text is stored as black).
   */
  let whitePaper = false;

  /**
   * Compute layout helper.
   *
   * `keepDirty` asks for a measuring pass that leaves the incremental state
   * as it found it, for a caller that needs `getLayout()` refreshed *without*
   * consuming the dirty set — an open undo unit reading `blockParentMap` and
   * wrap affinity between writes, whose own deferred paint still has to
   * repaint incrementally (`TextEditor.requestLayoutRefresh`). The knowledge
   * of when the layout cache may be consulted stays here, next to the
   * `dirtyBlockIds = undefined` it is the exception to, rather than in the
   * host seam that wants it.
   *
   * A set that was `undefined` (a structural edit asking for a full
   * recompute) is restored as EMPTY, not `undefined`: the pass just run
   * rebuilt every cache entry, so a following paint has nothing left to
   * re-measure. A later `invalidateLayout()` still clears it back to
   * `undefined` and forces its own full pass.
   */
  const recomputeLayout = (opts?: { keepDirty?: boolean }) => {
    whitePaper = isFromHangul(doc.document);
    const priorDirty = dirtyBlockIds;
    const reflow = viewMode === 'reflow';
    const pageSetup = reflow
      ? reflowPageSetup(viewportSize(), resolveRenderScale(userZoom, 1))
      : resolvePageSetup(doc.document.pageSetup);
    const contentWidth = textWidth(pageSetup);
    // The ONE read of the global theme mode in the whole named-style colour
    // feature. It is turned into an explicit `surface` here, at the top of the
    // screen's layout pass, and threaded down from there — so the exporters
    // (which run in this same module instance, with dark mode possibly active)
    // resolve the light Google-Docs greys by simply not passing it. See
    // `resolveStyleInline`'s comment for why this must never move into the
    // resolver itself.
    const layoutOpts: LayoutOptions = { ...DOCS_LAYOUT_OPTIONS, surface: whitePaper ? 'light' : getThemeMode() };
    const bodyOpts: LayoutOptions = { ...layoutOpts, noteLabels: footnoteLabels(doc.document) };
    const result = computeLayout(
      reflow ? capIndents(doc.document.blocks, contentWidth) : doc.document.blocks,
      measurer,
      reflow ? contentWidth : contentWidths(doc.document.blocks, pageSetup),
      dirtyBlockIds,
      layoutCache,
      composingContext ?? undefined,
      doc.document.styles,
      bodyOpts,
    );
    layout = result.layout;
    layoutCache = result.cache;
    dirtyBlockIds = opts?.keepDirty ? (priorDirty ?? new Set()) : undefined;

    // Header/footer layouts
    regionLayouts = layoutRegions(reflow ? { blocks: doc.document.blocks, footnotes: doc.document.footnotes } : doc.document, pageSetup, (blocks, width) => computeLayout(
      blocks,
      measurer,
      width,
      undefined,
      undefined,
      composingContext ?? undefined,
      doc.document.styles,
      layoutOpts,
    ).layout, measurer);
    // After the header and footer: one taller than its margin pushes the body.
    paginatedLayout = reflow
      ? paginateLayout(layout, { ...pageSetup, notes: regionLayouts.notes }, { continuous: true })
      : paginateLayout(layout, pushPageMargins(doc.document, pageSetup, regionLayouts));

    // Register cell→table parentage for all regions, not just the body, so
    // `doc.findBlock` can resolve a caret that sits inside a header/footer
    // table cell. Without the header/footer entries the keydown guard treats
    // such a caret as a deleted block and resets it to the table (arrow keys
    // appeared to "jump" out of the cell).
    const mergedParentMap = new Map(layout.blockParentMap);
    for (const key of REGION_KEYS) {
      for (const [k, v] of regionLayouts[key]?.blockParentMap ?? []) mergedParentMap.set(k, v);
    }
    for (const { notes } of paginatedLayout.pages) {
      for (const { layout: noteLayout } of notes?.notes ?? []) {
        for (const [k, v] of noteLayout.blockParentMap) mergedParentMap.set(k, v);
      }
    }
    doc.setBlockParentMap(mergedParentMap);
  };

  const markDirty = (blockId: string) => {
    if (dirtyBlockIds === undefined) {
      dirtyBlockIds = new Set();
    }
    dirtyBlockIds.add(blockId);
  };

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
  const applyListLevelChanges = (delta: 1 | -1): void => {
    const changes = planListLevelChanges(
      (fn) => forEachBlockInSelection(fn),
      delta,
    );
    for (const change of changes) {
      doc.setBlockType(change.block.id, 'list-item', {
        listKind: change.block.listKind,
        listLevel: change.listLevel,
      });
      // A child outside the selection was never visited by the walker, so
      // nothing marked it dirty — and `indent` / `outdent` only `render()`.
      // Without this its cached lines survive the level change and it
      // repaints at its old depth.
      //
      // Only the top-level branch of this can matter, and that is the branch
      // with no map lookup in it: `computeLayout` recomputes every `table`
      // block's layout before it reaches the cache, so a cell child is
      // repainted whether or not `blockParentMap` resolves it (asserted in
      // `editor-tab-bullet.test.ts` with the entry deleted). The lookup names
      // the enclosing table rather than the child because that is the id the
      // cache is keyed by if tables ever join it.
      const cellInfo = doc.blockParentMap.get(change.block.id);
      markDirty(cellInfo?.tableBlockId ?? change.block.id);
    }
  };

  /**
   * The array that holds `block` next to its neighbours — the cell it
   * lives in, or its region's top-level blocks.
   *
   * `Doc.siblingBlocksOf` rather than a `layout.blockParentMap` lookup
   * here: that map is the *body* layout's, so a caret inside a
   * header/footer table cell resolves to `undefined` in it and the walk
   * would run over the region's top-level blocks instead of the cell's —
   * finding no siblings and silently turning the gesture into a no-op. The
   * model's lookup checks each region and keeps the same full-walk
   * fallback `findBlock` does, so a cell block created since the last
   * layout (missing from every parent map) resolves too, and a table a
   * peer removed since then degrades instead of throwing out of the middle
   * of the gesture. `[block]` only when the block is not in the document.
   */
  const siblingsOf = (block: Block): ReadonlyArray<Block> =>
    doc.siblingBlocksOf(block.id) ?? [block];

  /**
   * Invoke `fn` for every leaf block in the current selection, with the
   * sibling array that contains it — list nesting is implied by adjacency
   * within one container, so callers that walk a subtree need both.
   * Handles cell-range selection, same-cell cross-block, top-level
   * multi-block (including table-internal cells), and cursor-only.
   * Calls markDirty for each affected top-level block.
   */
  const forEachBlockInSelection = (
    fn: (block: Block, siblings: ReadonlyArray<Block>) => void,
  ): void => {
    if (selection.hasSelection() && selection.range) {
      const range = selection.range;
      // Cell-range selection
      if (range.tableCellRange) {
        const cr = range.tableCellRange;
        const tableBlock = doc.getBlock(cr.blockId);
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
          markDirty(cr.blockId);
          return;
        }
      }
      // Same-cell cross-block selection
      const anchorCI = layout.blockParentMap.get(range.anchor.blockId);
      const focusCI = layout.blockParentMap.get(range.focus.blockId);
      if (anchorCI && focusCI &&
          anchorCI.tableBlockId === focusCI.tableBlockId &&
          anchorCI.rowIndex === focusCI.rowIndex &&
          anchorCI.colIndex === focusCI.colIndex) {
        const tableBlock = doc.getBlock(anchorCI.tableBlockId);
        const cell = tableBlock.tableData!.rows[anchorCI.rowIndex].cells[anchorCI.colIndex];
        const aIdx = cell.blocks.findIndex(b => b.id === range.anchor.blockId);
        const fIdx = cell.blocks.findIndex(b => b.id === range.focus.blockId);
        const lo = Math.min(aIdx, fIdx);
        const hi = Math.max(aIdx, fIdx);
        for (let i = lo; i <= hi; i++) {
          fn(cell.blocks[i], cell.blocks);
        }
        markDirty(anchorCI.tableBlockId);
        return;
      }
      // Top-level multi-block (with table traversal)
      const startIdx = doc.getBlockIndex(range.anchor.blockId);
      const endIdx = doc.getBlockIndex(range.focus.blockId);
      if (startIdx >= 0 && endIdx >= 0) {
        const lo = Math.min(startIdx, endIdx);
        const hi = Math.max(startIdx, endIdx);
        const contextBlocks = doc.getContextBlocks();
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
          markDirty(b.id);
        }
        return;
      }
    }
    // No selection or fallback: cursor block only
    const block = doc.getBlock(cursor.position.blockId);
    // `doc.blockParentMap`, not `layout.blockParentMap`: the caret can sit
    // in a header/footer table cell, whose parentage only the merged map
    // holds — see `siblingsOf`.
    const cellInfo = doc.blockParentMap.get(block.id);
    fn(block, siblingsOf(block));
    markDirty(cellInfo?.tableBlockId ?? block.id);
  };

  // Force full layout recompute on next render (for structural operations)
  const invalidateLayout = () => {
    layoutCache = undefined;
    dirtyBlockIds = undefined;
  };

  /** The color text typed at the caret will have, so the caret shows wherever that does. */
  const caretColor = (): string => {
    const { blockId, offset } = cursor.position;
    const fills: Array<string | undefined> = [];
    let cell = doc.blockParentMap.get(blockId);
    // Bounded: a malformed map can hold a cycle.
    for (let depth = 0; cell && depth < MAX_TABLE_NESTING_DEPTH; depth++) {
      const { tableBlockId, rowIndex, colIndex } = cell;
      const rows = doc.findBlock(tableBlockId)?.tableData?.rows;
      fills.push(rows?.[rowIndex]?.cells[colIndex]?.style?.backgroundColor);
      cell = doc.blockParentMap.get(tableBlockId);
    }
    return resolveColorAtPosition(
      doc.findBlock(blockId), offset, defaultColorResolver, Theme.cursorColor, fills,
    );
  };

  /** The header or footer of a page, laid out as wide as its text. */
  const regionAt = (side: 'header' | 'footer', pageIndex: number) => {
    const page = paginatedLayout.pages[pageIndex];
    const { left, right } = pageMargins(paginatedLayout, pageIndex);
    return regionOnPage(doc.document, regionLayouts, side, pageIndex, page && page.width - left - right);
  };

  /** The header or footer of the page being edited. */
  const editedRegion = (side: 'header' | 'footer') =>
    regionAt(side, doc.editPageIndex);

  /** A header/footer layout with the page number of the page being edited. */
  const onActiveHFPage = (hfLayout: DocumentLayout): DocumentLayout =>
    layoutForPage(hfLayout, (textEditor?.getHFActivePageIndex() ?? 0) + 1, measurer);

  /**
   * Resolve the caret's pixel position in the *active* edit context.
   *
   * `cursor.getPixelPosition` resolves against the body layout only and
   * returns undefined for a header/footer block, so every consumer of the
   * caret pixel has to branch to `computeHFCursorPixel` first. Both produce
   * the same page-space document coordinates (see the paint path, which
   * feeds either through one `(y - scrollY) * scaleFactor` transform), so
   * callers can treat the result as one coordinate space.
   *
   * Shared by `paint()` and `getCursorScreenRect()`; the latter used to
   * call the body resolver directly, which is why the link popover (⌘K and
   * the context menu's "Add link") was dead in a header or footer.
   */
  const editedNoteParts = (logicalWidth: number) => noteParts(paginatedLayout, logicalWidth, doc.editFootnoteId);

  const noteCaretPixel = (logicalWidth: number) => placeInNote(editedNoteParts(logicalWidth), (noteLayout) => computeHFCursorPixel(
    cursor.position, cursor.lineAffinity, noteLayout, { marginFromEdge: 0 }, 'footnote',
    paginatedLayout, measurer, logicalWidth, 0, cursor.isVisible(),
  ));

  const noteSelectionRects = (range: DocRange, logicalWidth: number) => placeAllInNote(editedNoteParts(logicalWidth), (noteLayout) => computeHFSelectionRects(
    range, noteLayout, { marginFromEdge: 0 }, 'footnote', paginatedLayout, measurer, logicalWidth, 0,
  ));

  const resolveActiveCursorPixel = (
    logicalWidth: number,
  ): { x: number; y: number; height: number; visible: boolean } | undefined => {
    const editCtx = textEditor?.getEditContext() ?? 'body';
    if (editCtx === 'footnote') return noteCaretPixel(logicalWidth);
    const hfActivePageIndex = textEditor?.getHFActivePageIndex() ?? 0;
    const region = editCtx === 'body' ? undefined : editedRegion(editCtx);
    if (region && editCtx !== 'body') {
      return computeHFCursorPixel(
        cursor.position, cursor.lineAffinity, onActiveHFPage(region.layout), region, editCtx,
        paginatedLayout, measurer, logicalWidth, hfActivePageIndex, cursor.isVisible(),
      );
    }
    return cursor.getPixelPosition(paginatedLayout, layout, measurer, logicalWidth);
  };

  /** The canvas widths at the current scale, read the way paint() reads them. */
  const measureCanvasWidths = () => {
    return canvasWidthsFor(viewportSize().width);
  };

  /** A reflowed column is the viewport's width, so it never widens the canvas. */
  const canvasWidthsFor = (viewportWidth: number) => computeCanvasWidths(
    viewportWidth,
    paginatedLayout.continuous ? 0 : widestPage(paginatedLayout),
    scaleFactor,
  );

  /** Put the touch selection handles at the ends of `rects` (document px). */
  const updateTouchHandles = (
    rects: LineRect[], width: number, height: number, canvasTop: number,
  ): void => {
    const range = selection.range;
    const shown = rects.length > 0 && textEditor?.isTouchPress() && !selectedImage &&
      textEditor.getEditContext() === 'body' && (!range?.tableCellRange || handleDragging);
    if (!shown || !range) {
      touchHandles.update(null, { width: 0, height: 0 }, 'end');
      return;
    }
    const first = rects[0];
    const last = rects[rects.length - 1];
    const at = (x: number, r: LineRect) => ({
      x: x * scaleFactor,
      y: canvasTop + r.y * scaleFactor,
      height: (r.textHeight ?? r.height) * scaleFactor,
    });
    const start = selection.getNormalizedRange(layout, 0)?.start;
    const focusAtStart = !!start && start.blockId === range.focus.blockId &&
      start.offset === range.focus.offset;
    touchHandles.update(
      { start: at(first.x, first), end: at(last.x + last.width, last) },
      { width, height },
      focusAtStart ? 'start' : 'end',
    );
  };

  let handleDragging = false;
  const touchHandles = new TouchSelectionHandles(container, {
    begin: (edge: SelectionEdge) => {
      const rects = selection.getSelectionRects(
        paginatedLayout, layout, measurer, lastLogicalCanvasWidth,
      );
      const r = edge === 'start' ? rects[0] : rects[rects.length - 1];
      if (!r || !textEditor.beginHandleDrag(edge)) return null;
      handleDragging = true;
      const { x, y, height } = docRectToScreen(
        { x: edge === 'start' ? r.x : r.x + r.width, y: r.y, width: 0, height: r.height },
        canvas.getBoundingClientRect(), container.scrollTop, scaleFactor,
      );
      return { x, y: y + height / 2 };
    },
    move: (x, y) => textEditor.moveHandleDrag(x, y),
    end: (x, y) => {
      handleDragging = false;
      textEditor.endHandleDrag();
      renderPaintOnly();
      // The menu the hold opened, for the selection as it is now.
      if (selection.hasSelection()) textEditor.openTouchMenu(x, y);
    },
  });

  /**
   * Run `change` — a new view mode or text scale — and lay the document out
   * again, keeping what is at `clientY` (a third of the way down by default)
   * there. A block is followed by how far through it the point is, which
   * holds across a re-wrap, where no pixel or line number does.
   */
  const relayoutInPlace = (change: () => void, clientY?: number): void => {
    const canvasTop = canvas.getBoundingClientRect().top;
    const y = clientY === undefined ? lastCanvasHeight / 3 : clientY - canvasTop;
    const docY = (container.scrollTop + y) / scaleFactor;
    const atTop = clientY === undefined && container.scrollTop === 0;
    let block = 0;
    let share = 0;
    for (const [index, { top, bottom }] of getBlockYExtent(paginatedLayout)) {
      if (top > docY) continue;
      block = index;
      share = Math.min(1, (docY - top) / Math.max(1, bottom - top));
    }
    change();
    // The rulers' height moves the canvas, so read its scale and top after.
    render();
    const extent = getBlockYExtent(paginatedLayout).get(block);
    if (extent && !atTop) {
      container.scrollTop = Math.max(
        0,
        (extent.top + share * (extent.bottom - extent.top)) * scaleFactor - y,
      );
    }
    // The link popover is anchored in screen px that just moved.
    cursorLinkChangeCallback?.(undefined);
    paint();
  };

  /** Back to the body: neither reading nor a reflow shows headers or footers. */
  const leaveHeaderFooter = (): void => {
    if (textEditor.getEditContext() === 'body') return;
    textEditor.setEditContext('body');
    const first = doc.document.blocks[0];
    if (first) cursor.moveTo({ blockId: first.id, offset: 0 });
    selection.setRange(null);
  };

  // Paint helper — repaints using cached layout (no recomputation)
  const paint = (): void => (whitePaper ? withWhitePaper(paintFrame) : paintFrame());

  const paintFrame = (): void => {
    const { width: viewportWidth, height } = viewportSize();
    const reflow = !!paginatedLayout.continuous;
    // The software keyboard (or anything else) took height from an editor
    // whose caret was on screen: keep it there.
    if (height < lastViewportHeight && caretInView && focused && !isViewOnly()) {
      needsScrollIntoView = true;
    }
    lastViewportHeight = height;
    const pageWidth = widestPage(paginatedLayout);
    const totalHeight = getTotalHeight(paginatedLayout);

    // Render scale: the user's absolute zoom, or at Fit the fit-width
    // factor (capped at 1). The fit factor is reported to the host at every
    // zoom so a Fit menu entry can show what it would be. A reflowed column
    // always fits; there the zoom is the text's scale.
    const nextFitScale = reflow ? fitScale : computeScaleFactor(viewportWidth, pageWidth);
    if (nextFitScale !== fitScale) {
      fitScale = nextFitScale;
      for (const cb of [...fitScaleListeners]) cb(fitScale);
    }
    scaleFactor = resolveRenderScale(userZoom, reflow ? 1 : fitScale);

    // The canvas fills the viewport and grows past it when the scaled page
    // is wider (the container then scrolls horizontally). The page itself
    // is centred in the logical width, so it stays centred whenever it fits.
    const { physical: canvasWidth, logical: logicalCanvasWidth } =
      canvasWidthsFor(viewportWidth);
    lastLogicalCanvasWidth = logicalCanvasWidth;

    // Rulers scale with the page; only a host-requested Fit that shrinks the
    // page (a phone) hides them and gives the canvas the full height.
    const showRulers = !reflow && rulersVisible(userZoom, scaleFactor, fitHidesRulers);
    const rulerSize = showRulers ? RULER_SIZE : 0;
    lastRulerSize = rulerSize;
    if (showRulers) {
      ruler.show();
      canvas.style.top = `${RULER_SIZE}px`;
    } else {
      ruler.hide();
      canvas.style.top = '0';
    }

    const canvasHeight = height - rulerSize;
    lastCanvasHeight = canvasHeight;
    docCanvas.resize(canvasWidth, canvasHeight);
    spacer.style.height = `${totalHeight * scaleFactor + bottomRoom}px`;
    spacer.style.marginTop = `${-height - rulerSize}px`;

    // Hide cursor when in cell-range selection mode. In header/footer edit
    // context the caret lives in the header/footer layout (including table
    // cells), so use that pixel — `cursor.getPixelPosition` resolves against
    // the body layout and returns undefined for header/footer blocks, which
    // would leave the hidden textarea stale and make the browser auto-scroll
    // (the caret appears to jump to the table's edge on arrow keys).
    const editCtx = textEditor?.getEditContext() ?? 'body';
    const cursorPixelRaw = selection.range?.tableCellRange
      ? undefined
      : resolveActiveCursorPixel(logicalCanvasWidth);
    // Caret color tracks the resolved text color at the cursor position
    // so it stays readable when the user picks a non-default color.
    // findBlock walks body / header / footer / cell blocks so this works
    // regardless of editCtx.
    const cursorPixel = cursorPixelRaw
      ? {
          ...cursorPixelRaw,
          color: caretColor(),
        }
      : undefined;

    // Auto-scroll to keep cursor visible (only on keyboard/input-driven renders)
    if (needsScrollIntoView && cursorPixel) {
      needsScrollIntoView = false;
      const viewportTop = container.scrollTop;
      const viewportHeight = canvasHeight;
      const cursorTop = cursorPixel.y * scaleFactor;
      const cursorBottom = (cursorPixel.y + cursorPixel.height) * scaleFactor;
      const scrollMargin = 20;

      if (cursorBottom > viewportTop + viewportHeight - scrollMargin) {
        container.scrollTop = cursorBottom - viewportHeight + scrollMargin;
      } else if (cursorTop < viewportTop + scrollMargin) {
        container.scrollTop = Math.max(0, cursorTop - scrollMargin);
      }

      // A page zoomed wider than the viewport scrolls sideways too: keep
      // the caret in view as typing carries it past either edge.
      if (canvasWidth > viewportWidth) {
        const viewportLeft = container.scrollLeft;
        const cursorX = cursorPixel.x * scaleFactor;
        if (cursorX > viewportLeft + viewportWidth - scrollMargin) {
          container.scrollLeft = cursorX - viewportWidth + scrollMargin;
        } else if (cursorX < viewportLeft + scrollMargin) {
          container.scrollLeft = Math.max(0, cursorX - scrollMargin);
        }
      }
    }

    const scrollY = container.scrollTop / scaleFactor;
    caretInView = !!cursorPixel &&
      cursorPixel.y + cursorPixel.height > scrollY &&
      cursorPixel.y < scrollY + canvasHeight / scaleFactor;

    // Viewport culling for decorations. Peer selections, search matches,
    // comment markers and spell errors are laid out for the whole document,
    // but only those intersecting the visible band can be painted or hit-
    // tested. Skip the rest so typing in a long document does not recompute
    // rects for hundreds of off-screen decorations every keystroke. Keep one
    // screenful of margin above/below to avoid edge popping during scroll.
    // `scrollY` and `blockYExtent` are in logical (unscaled) document
    // coordinates, so the band must be too: on mobile zoom-to-fit
    // (scaleFactor < 1) the visible region spans canvasHeight/scaleFactor
    // logical pixels, not canvasHeight.
    const viewportLogicalHeight = canvasHeight / scaleFactor;
    const cullTop = scrollY - viewportLogicalHeight;
    const cullBottom = scrollY + viewportLogicalHeight * 2;
    const blockYExtent = getBlockYExtent(paginatedLayout);
    const isRangeVisible = (startBlockId: string, endBlockId: string): boolean => {
      const a = getBlockIndex(layout, startBlockId);
      const b = getBlockIndex(layout, endBlockId);
      if (a < 0 || b < 0) return true; // unknown block: keep (defensive)
      const top = blockYExtent.get(Math.min(a, b));
      const bottom = blockYExtent.get(Math.max(a, b));
      if (!top || !bottom) return true;
      return bottom.bottom >= cullTop && top.top <= cullBottom;
    };
    const isBlockVisible = (blockId: string): boolean => isRangeVisible(blockId, blockId);

    // Keep the hidden textarea at the cursor's screen position so the
    // browser doesn't scroll the container to bring it into view (and so
    // the IME candidate window opens at the caret). The canvas scrolls
    // horizontally with the content, hence the `scrollLeft`.
    if (cursorPixel) {
      const containerRect = container.getBoundingClientRect();
      const screenX =
        containerRect.left + cursorPixel.x * scaleFactor - container.scrollLeft;
      const screenY = containerRect.top + (cursorPixel.y - scrollY) * scaleFactor;
      // Kept inside the visible area, or the browser scrolls the page to
      // reveal it. After a touch that is its upper third, clear of a software
      // keyboard about to open; no candidate window follows the caret there.
      const lowest = textEditor?.isTouchPress()
        ? containerRect.top + containerRect.height / 3
        : containerRect.bottom - 1;
      textEditor?.updateTextareaPosition(
        Math.max(containerRect.left, Math.min(screenX, containerRect.right - 1)),
        Math.max(containerRect.top, Math.min(screenY, lowest)),
      );
    }

    const selectionRects = selection.getSelectionRects(
      paginatedLayout,
      layout,
      measurer,
      logicalCanvasWidth,
    );

    updateTouchHandles(selectionRects, canvasWidth, totalHeight * scaleFactor, rulerSize);
    // A tap in a view-only document takes no focus, yet its selection is live
    // and there is no caret to type at.
    const touchViewing = isViewOnly() && !!textEditor?.isTouchPress();

    // Compute peer cursor pixel positions with stacking
    const peerPixels: Array<{
      clientID: string;
      pixel: { x: number; y: number; height: number };
      color: string;
      username: string;
      labelVisible: boolean;
      clientKey: string;
    }> = [];
    for (const peer of peerCursors) {
      // Read the peer's own affinity, not a hardcoded 'backward': their
      // highlight endpoints honour theirs, so hardcoding here drew a peer
      // whose caret sits on a wrap boundary with forward affinity one
      // visual line above the end of their own highlight.
      const pixel = resolvePositionPixel(
        peer.position,
        peer.position.lineAffinity,
        paginatedLayout,
        layout,
        measurer,
        logicalCanvasWidth,
      );
      if (pixel) {
        peerPixels.push({
          clientID: peer.clientID,
          pixel,
          color: peer.color,
          username: peer.username,
          labelVisible: peer.labelVisible,
          clientKey: `${Math.round(pixel.x)},${Math.round(pixel.y)}`,
        });
      }
    }

    // Store resolved pixels for hover hit-testing
    lastPeerPixels = peerPixels.map((p) => ({
      clientID: p.clientID,
      x: p.pixel.x,
      y: p.pixel.y,
      height: p.pixel.height,
    }));

    // Compute stacking indices for peers at the same position.
    // Sort by clientKey + clientID for deterministic label ordering.
    const stackCounts = new Map<string, number>();
    const resolvedPeers = [...peerPixels]
      .sort(
        (a, b) =>
          a.clientKey.localeCompare(b.clientKey) ||
          a.clientID.localeCompare(b.clientID),
      )
      .map((p) => {
        const count = stackCounts.get(p.clientKey) ?? 0;
        stackCounts.set(p.clientKey, count + 1);
        return {
          pixel: p.pixel,
          color: p.color,
          username: p.username,
          labelVisible: p.labelVisible,
          stackIndex: count,
        };
      });

    // Compute peer selection highlight rectangles
    const peerSelections: Array<{
      color: string;
      rects: Array<{ x: number; y: number; width: number; height: number }>;
    }> = [];
    for (const peer of peerCursors) {
      if (peer.selection) {
        if (!isRangeVisible(peer.selection.anchor.blockId, peer.selection.focus.blockId)) {
          continue;
        }
        const rects = computeSelectionRects(
          peer.selection,
          paginatedLayout,
          layout,
          measurer,
          logicalCanvasWidth,
        );
        if (rects.length > 0) {
          peerSelections.push({ color: peer.color, rects });
        }
      }
    }

    // Compute search highlight rectangles
    let searchHighlightRects: Array<{ x: number; y: number; width: number; height: number }>[] | undefined;
    if (searchMatches.length > 0) {
      // Return [] for off-screen matches rather than filtering the array so
      // `activeMatchIndex` keeps indexing into it.
      searchHighlightRects = searchMatches.map((match) =>
        isBlockVisible(match.blockId)
          ? computeSelectionRects(
              {
                anchor: { blockId: match.blockId, offset: match.startOffset },
                focus: { blockId: match.blockId, offset: match.endOffset },
              },
              paginatedLayout,
              layout,
              measurer,
              logicalCanvasWidth,
            )
          : [],
      );
    }

    // Compute comment marker rectangles. Cached on the closure so
    // getCommentMarkerAt can hit-test the rects the user actually sees.
    commentMarkerRects = [];
    for (const marker of commentMarkers) {
      if (!isRangeVisible(marker.anchor.blockId, marker.focus.blockId)) continue;
      const rects = computeSelectionRects(
        { anchor: marker.anchor, focus: marker.focus },
        paginatedLayout,
        layout,
        measurer,
        logicalCanvasWidth,
      );
      for (const r of rects) {
        commentMarkerRects.push({ id: marker.id, ...r });
      }
    }

    const fieldMarkRects = fieldMarks.filter(({ blockId }) => isBlockVisible(blockId)).flatMap(({ blockId, start, end }) => {
      const anchor = { blockId, offset: start };
      const rects = computeSelectionRects({ anchor, focus: { blockId, offset: end } }, paginatedLayout, layout, measurer, logicalCanvasWidth)
        .filter(({ width }) => width >= MIN_FIELD_MARK_WIDTH);
      if (rects.length > 0) return rects;
      const at = resolvePositionPixel(anchor, 'forward', paginatedLayout, layout, measurer, logicalCanvasWidth);
      return at ? [{ x: at.x, y: at.y, width: EMPTY_FIELD_MARK_WIDTH, height: at.height }] : [];
    });

    // Compute spell-error rectangles (view-local; never persisted).
    let spellErrorRects: LineRect[] = [];
    if (spellSession) {
      for (const err of spellSession.errors) {
        if (!isBlockVisible(err.blockId)) continue;
        const rects = computeSelectionRects(
          {
            anchor: { blockId: err.blockId, offset: err.start },
            focus: { blockId: err.blockId, offset: err.end },
          },
          paginatedLayout,
          layout,
          measurer,
          logicalCanvasWidth,
        );
        spellErrorRects.push(...rects);
      }
    }
    lastSpellErrorRects = spellErrorRects; // cache for hit-testing (Task 8)

    // Compute header/footer cursor and selection (editCtx is hoisted above
    // for the textarea-tracking cursor pixel).
    let hfCursorHeader: { x: number; y: number; height: number; visible: boolean; color?: string } | undefined;
    let hfCursorFooter: { x: number; y: number; height: number; visible: boolean; color?: string } | undefined;
    let hfSelectionRects: Array<{ x: number; y: number; width: number; height: number }> | undefined;

    if (editCtx === 'footnote') {
      const pixel = noteCaretPixel(logicalCanvasWidth);
      if (pixel) hfCursorFooter = { ...pixel, color: caretColor() };
      if (selection.hasSelection() && selection.range) hfSelectionRects = noteSelectionRects(selection.range, logicalCanvasWidth);
    }
    const region = editCtx === 'body' || editCtx === 'footnote' ? undefined : editedRegion(editCtx);
    if (region && editCtx !== 'body' && editCtx !== 'footnote') {
      const hfPage = textEditor?.getHFActivePageIndex() ?? 0;
      const hfPixel = computeHFCursorPixel(
        cursor.position, cursor.lineAffinity, onActiveHFPage(region.layout), region, editCtx,
        paginatedLayout, measurer, logicalCanvasWidth,
        hfPage, cursor.isVisible(),
      );
      if (hfPixel) {
        const hfCursor = { ...hfPixel, color: caretColor() };
        if (editCtx === 'header') hfCursorHeader = hfCursor;
        else hfCursorFooter = hfCursor;
      }
      if (selection.hasSelection() && selection.range) {
        hfSelectionRects = computeHFSelectionRects(
          selection.range, onActiveHFPage(region.layout), region, editCtx,
          paginatedLayout, measurer, logicalCanvasWidth, hfPage,
        );
      }
    }

    // If an image is currently selected, walk the layout once and
    // resolve its screen-space rect so the overlay draws in the right
    // place. While a resize drag is active, the overlay tracks the
    // preview rect instead so the user sees the handles following
    // their cursor in real time — the committed `ImageData` stays
    // unchanged until mouseup so the drag produces exactly one undo
    // step.
    let selectedImageRect: ImageRect | undefined;
    let imageResizeHudText: string | undefined;
    let dragImageRun: LayoutRun | undefined;
    // A click on a floating picture arms a move; until it moves it is only selected.
    if (imageResizeDrag && !(imageResizeDrag.handle === 'move' && imageResizeDrag.previewRect === imageResizeDrag.startRect)) {
      selectedImageRect = imageResizeDrag.previewRect;
      if (imageResizeDrag.handle !== 'move') {
        imageResizeHudText = formatResizeHud(
          imageResizeDrag.handle,
          committedImageSize(imageResizeDrag),
          imageResizeDrag.aspectLocked,
        );
      }
      // Locate the specific LayoutRun that corresponds to the image
      // being dragged so DocCanvas can (a) skip drawing it at its
      // committed size during the normal content pass and (b) draw
      // it with a drop shadow at the preview rect instead. Handles
      // both body blocks and cell blocks — the cell path goes via
      // `blockParentMap` so the table's `LayoutTableCell.lines` can
      // be walked directly.
      const dragBlockId = imageResizeDrag.blockId;
      const dragOffset = imageResizeDrag.offset;
      const cellInfo = layout.blockParentMap.get(dragBlockId);
      if (cellInfo) {
        // Use resolveNestedTableLayout to find the correct LayoutTable
        // for both top-level and nested table cells.
        const resolved = resolveNestedTableLayout(cellInfo.tableBlockId, layout);
        const layoutCell =
          resolved?.layoutTable.cells[cellInfo.rowIndex]?.[cellInfo.colIndex];
        const cellData = resolved?.dataBlock.tableData?.rows[cellInfo.rowIndex]
          ?.cells[cellInfo.colIndex];
        if (layoutCell && cellData) {
          const boundaries = layoutCell.blockBoundaries;
          // Find the block index of `dragBlockId` within this cell.
          const innerIdx = cellData.blocks.findIndex(
            (bl) => bl.id === dragBlockId,
          );
          if (innerIdx >= 0) {
            const firstLine = boundaries[innerIdx] ?? 0;
            const lastLine = boundaries[innerIdx + 1] ?? layoutCell.lines.length;
            let offsetCursor = 0;
            outer: for (let li = firstLine; li < lastLine; li++) {
              for (const run of layoutCell.lines[li].runs) {
                if (offsetCursor === dragOffset && run.inline.style.image) {
                  dragImageRun = run;
                  break outer;
                }
                offsetCursor += run.charEnd - run.charStart;
              }
            }
          }
        }
      } else {
        const lb = layout.blocks.find((b) => b.block.id === dragBlockId);
        if (lb) {
          let offsetCursor = 0;
          outer: for (const line of lb.lines) {
            for (const run of line.runs) {
              if (offsetCursor === dragOffset && run.inline.style.image) {
                dragImageRun = run;
                break outer;
              }
              offsetCursor += run.charEnd - run.charStart;
            }
          }
        }
      }
    } else if (selectedImage) {
      selectedImageRect = collectImageRects(layout, paginatedLayout, logicalCanvasWidth)
        .get(`${selectedImage.blockId}:${selectedImage.offset}`);
    }

    docCanvas.render(
      paginatedLayout, scrollY, logicalCanvasWidth, canvasHeight,
      editCtx === 'body' && !touchViewing ? cursorPixel : undefined,
      editCtx === 'body' ? selectionRects : undefined,
      focused || touchViewing, resolvedPeers, peerSelections, layout,
      searchHighlightRects, activeMatchIndex, scaleFactor,
      regionAt,
      editCtx,
      hfCursorHeader,
      hfCursorFooter,
      hfSelectionRects,
      selectedImageRect,
      imageResizeHudText,
      dragImageRun,
      commentMarkerRects,
      spellErrorRects,
      fieldMarkRects,
    );

    // Draw drag guideline if active. Guideline coords are in unscaled
    // document space (logical canvas x, document y) — both the table
    // border drag and the ruler report them so — but this draws after
    // `docCanvas.render()` has already restored the canvas context to
    // identity. Convert to canvas pixels manually so the line stays under
    // the cursor regardless of scroll or zoom; otherwise vertical scroll on
    // page 2+ pushes the horizontal (row) guideline off-screen. Only y
    // takes the scroll: the canvas is sticky vertically but scrolls
    // horizontally with the content, so canvas x is document x × scale.
    if (dragGuideline) {
      const ctx = docCanvas.getContext();
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = Theme.objectSelectionColor;
      ctx.lineWidth = 1;
      if (dragGuideline.x != null) {
        const x = dragGuideline.x * scaleFactor;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvasHeight);
        ctx.stroke();
      }
      if (dragGuideline.y != null) {
        const y = (dragGuideline.y - scrollY) * scaleFactor;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvasWidth, y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Render rulers — target the page where the cursor is. For cells
    // inside a table, the cursor's blockId is not a top-level block so
    // findPageForPosition can't resolve it; fall back to the pixel
    // position (which already knows which row and page the cursor lives
    // on via resolvePositionPixel's per-row lookup).
    const cursorCellInfo = layout.blockParentMap.get(cursor.position.blockId);
    const cursorBlockId = cursorCellInfo
      ? cursorCellInfo.tableBlockId
      : cursor.position.blockId;
    const cursorBlock = doc.document.blocks.find((b) => b.id === cursorBlockId);

    let cursorPageIndex = 0;
    if (cursorPixel) {
      for (const page of paginatedLayout.pages) {
        const pageY = getPageYOffset(paginatedLayout, page.pageIndex);
        if (cursorPixel.y >= pageY && cursorPixel.y < pageY + page.height) {
          cursorPageIndex = page.pageIndex;
          break;
        }
      }
    } else {
      const pageInfo = findPageForPosition(
        paginatedLayout, cursor.position.blockId, cursor.position.offset, layout,
      );
      if (pageInfo) cursorPageIndex = pageInfo.pageIndex;
    }

    rulerPageIndex = cursorPageIndex;
    if (showRulers) {
      ruler.render(
        paginatedLayout,
        scrollY,
        logicalCanvasWidth,
        canvasHeight,
        cursorBlock?.style ?? null,
        cursorPageIndex,
        scaleFactor,
        container.scrollLeft,
      );
    }
  };

  // Render helper — full layout recomputation + paint
  const render = () => {
    recomputeLayout();
    paint();
  };

  // Paint-only render — skips layout recomputation
  const renderPaintOnly = () => {
    paint();
  };

  // Allow the canvas to request a paint-only re-render once async resources
  // (inline images) finish loading. Layout already reserved space using the
  // known image dimensions, so no relayout is needed.
  docCanvas.setRequestRender(() => renderPaintOnly());

  /**
   * The one page-setup write path: snapshot for undo, store, re-read the
   * document, drop the cached layout so `paginateLayout` runs against the new
   * paper size / margins, repaint. Driven by both the ruler's margin drag and
   * `EditorAPI.setPageSetup` (the Page Setup dialog).
   */
  const writePageSetup = (setup: PageSetup) => {
    // Before anything is snapshotted or stored: a setup that closes the
    // content box is not a smaller document, it is one no layout pass can
    // consume, and it would be persisted into the CRDT for every collaborator.
    assertUsablePageSetup(setup);
    docStore.snapshot();
    // Copy on the way in — the store keeps what it is handed, and a caller's
    // object must not stay aliased to document state.
    docStore.setPageSetup(resolvePageSetup(setup));
    doc.refresh();
    invalidateLayout();
    render();
  };

  /** The page whose margins the ruler shows. */
  let rulerPageIndex = 0;

  // Wire ruler callbacks
  ruler.onMarginChange((margins, side, shown) => {
    const setup = resolvePageSetup(doc.document.pageSetup);
    // The ruler shows the margins in effect, which a tall header or footer
    // pushes. Take only the side that was dragged, or that push is stored.
    // The side itself is stored where it was dropped, so the page looks as the
    // guide showed; dropped inside the header, it would change nothing now and
    // surprise later, so it is left alone.
    // A page with only the rest of a note is still in the section before it.
    const first = paginatedLayout.pages.slice(0, rulerPageIndex + 1).filter(({ lines }) => lines.length > 0).pop()?.lines[0].blockIndex ?? -1;
    const own = ownMarginChange(doc.document.blocks, setup, first, side, margins[side]);
    if (own === 'none') return;
    if (own) {
      const { id } = doc.document.blocks[own.index];
      docStore.snapshot();
      doc.applyBlockStyle(id, own.style);
      invalidateLayout();
      render();
      return;
    }
    if (shown > setup.margins[side] && margins[side] <= shown) return;
    setup.margins[side] = margins[side];
    writePageSetup(setup);
  });

  ruler.onIndentChange((style) => {
    docStore.snapshot();
    if ('setCursorForHistory' in docStore) {
      (docStore as {
        setCursorForHistory(
          pos: DocPosition,
          selection?: DocRange | null,
        ): void;
      }).setCursorForHistory(
        cursor.position,
        selection.hasSelection() && selection.range ? selection.range : null,
      );
    }
    doc.applyBlockStyle(cursor.position.blockId, style);
    markDirty(cursor.position.blockId);
    render();
  });

  ruler.onDragGuideline((pos) => {
    dragGuideline = pos;
    renderPaintOnly();
  });

  // Restore the selection range that undo/redo put back into Yorkie presence
  // (mirrors the caret restore below). Guards against blocks that no longer
  // exist and clamps offsets, matching the caret restore; a collapsed /
  // missing / stale-block range clears the highlight.
  const restoreSelectionFromPresence = () => {
    const restoredSel = 'getPresenceSelection' in docStore
      ? (docStore as { getPresenceSelection(): DocRange | undefined }).getPresenceSelection()
      : undefined;
    const clampPos = (pos: DocPosition): DocPosition => {
      const b = doc.getBlock(pos.blockId);
      const maxOffset = b.inlines.reduce((sum, i) => sum + i.text.length, 0);
      // Carry the endpoint's affinity: rebuilding without it would drop the
      // wrap-boundary reading on every undo/redo, which is the one thing
      // endpoints are supposed to keep.
      return {
        blockId: pos.blockId,
        offset: Math.min(pos.offset, maxOffset),
        ...(pos.lineAffinity ? { lineAffinity: pos.lineAffinity } : {}),
      };
    };
    const blocksExist = restoredSel
      ? !!doc.findBlock(restoredSel.anchor.blockId) &&
        !!doc.findBlock(restoredSel.focus.blockId) &&
        (!restoredSel.tableCellRange || !!doc.findBlock(restoredSel.tableCellRange.blockId))
      : false;
    if (restoredSel && blocksExist) {
      // Clamp anchor + focus for every selection (table or not); carry the
      // tableCellRange verbatim (its row/col indices are structural, and its
      // blockId existence was validated above).
      const range: DocRange = {
        anchor: clampPos(restoredSel.anchor),
        focus: clampPos(restoredSel.focus),
        ...(restoredSel.tableCellRange
          ? { tableCellRange: restoredSel.tableCellRange }
          : {}),
      };
      selection.setRange(range);
    } else {
      selection.setRange(null);
    }
  };

  // Wire up text editor
  const undoFn = () => {
    if (docStore.canUndo()) {
      // Reverting a change moves the offsets the image selection is measured
      // in. The keyboard path clears it via `imageKeyHandler`'s catch-all, but
      // the toolbar's Undo button calls this directly, so the clear has to live
      // here too. Assigned rather than routed through
      // `clearImageSelectionForMutation()` because this function renders once
      // at the end and an early render would paint the pre-undo document.
      selectedImage = null;
      // An in-flight resize drag names the same moving offsets, so it has to
      // go with the selection: left armed, its `mouseup` would commit a size
      // onto whatever the undo put at that coordinate.
      abortImageResizeDrag();
      pending.clear();
      docStore.undo();
      doc.refresh();
      textEditor?.setEditContext('body');
      layoutCache = undefined;

      // Restore cursor from Yorkie presence (automatically restored by undo)
      const restoredPos = 'getPresenceCursorPos' in docStore
        ? (docStore as { getPresenceCursorPos(): DocPosition | undefined })
            .getPresenceCursorPos()
        : undefined;
      if (restoredPos && doc.findBlock(restoredPos.blockId)) {
        const block = doc.getBlock(restoredPos.blockId);
        const maxOffset = block.inlines.reduce((sum, i) => sum + i.text.length, 0);
        // Carry the affinity presence restored: the mutation recorded the
        // caret's reading, so rebuilding the position without it would
        // re-collapse a wrap-boundary caret onto the previous visual line.
        cursor.moveTo({
          ...restoredPos,
          offset: Math.min(restoredPos.offset, maxOffset),
        });
        textEditor?.followCaretToFootnote();
      } else if (doc.document.blocks.length > 0) {
        cursor.moveTo({ blockId: doc.document.blocks[0].id, offset: 0 });
      }
      restoreSelectionFromPresence();

      needsScrollIntoView = true;
      render();
    }
  };
  const redoFn = () => {
    if (docStore.canRedo()) {
      // Same reasoning as `undoFn`: the toolbar's Redo button never passes
      // through the keydown that would have cleared the image selection.
      selectedImage = null;
      abortImageResizeDrag();
      pending.clear();
      docStore.redo();
      doc.refresh();
      textEditor?.setEditContext('body');
      layoutCache = undefined;

      // Restore cursor from Yorkie presence (automatically restored by redo)
      const restoredPos = 'getPresenceCursorPos' in docStore
        ? (docStore as { getPresenceCursorPos(): DocPosition | undefined })
            .getPresenceCursorPos()
        : undefined;
      if (restoredPos && doc.findBlock(restoredPos.blockId)) {
        const block = doc.getBlock(restoredPos.blockId);
        const maxOffset = block.inlines.reduce((sum, i) => sum + i.text.length, 0);
        // Carry the affinity presence restored: the mutation recorded the
        // caret's reading, so rebuilding the position without it would
        // re-collapse a wrap-boundary caret onto the previous visual line.
        cursor.moveTo({
          ...restoredPos,
          offset: Math.min(restoredPos.offset, maxOffset),
        });
        textEditor?.followCaretToFootnote();
      } else if (doc.document.blocks.length > 0) {
        cursor.moveTo({ blockId: doc.document.blocks[0].id, offset: 0 });
      }
      restoreSelectionFromPresence();

      needsScrollIntoView = true;
      render();
    }
  };

  let cursorLinkChangeCallback: ((info: { href: string; rect: { x: number; y: number; width: number; height: number } } | undefined) => void) | null = null;
  let textEditorRef: TextEditor | null = null;

  // Post-render side effects that must fire after any caret-moving render,
  // whether it recomputed layout or only repainted: toolbar/presence cursor
  // sync and link-under-cursor detection.
  const afterCursorRender = () => {
    const selRange = selection.hasSelection() && selection.range
      ? {
          anchor: selection.range.anchor,
          focus: selection.range.focus,
          tableCellRange: selection.range.tableCellRange,
        }
      : null;
    fireCursorMoveCallbacks(cursor.position, selRange);
    // Notify cursor-based link detection.
    // Convert document-space coordinates to screen (viewport) coordinates
    // so the popover can use position:fixed reliably regardless of scroll.
    if (cursorLinkChangeCallback && textEditorRef) {
      const linkInfo = textEditorRef.getLinkAtCursorPosition();
      if (linkInfo) {
        // The rect is in document coordinates; the popover needs client px
        // at the current zoom.
        cursorLinkChangeCallback({
          href: linkInfo.href,
          rect: docRectToScreen(
            linkInfo.rect,
            canvas.getBoundingClientRect(),
            container.scrollTop,
            scaleFactor,
          ),
        });
      } else {
        cursorLinkChangeCallback(undefined);
      }
    }
  };

  const renderWithScroll = () => {
    needsScrollIntoView = true;
    render();
    afterCursorRender();
  };

  // Caret-only render: the caret/selection moved but no document content
  // changed, so the cached layout is still valid. Repaint (which recomputes
  // the caret pixel and selection rects from the cached layout and honors
  // needsScrollIntoView) instead of re-measuring every block. This is what
  // keeps arrow-key navigation O(1) instead of O(document) as the body grows.
  const renderCursorMove = () => {
    needsScrollIntoView = true;
    renderPaintOnly();
    afterCursorRender();
  };

  /**
   * Flush the pre-edit caret + selection into the store so undo reverses to
   * them rather than to whatever the throttled live cursor publish last
   * sent (#523). Duck-typed: only `YorkieDocStore` keeps undo-history
   * presence.
   *
   * Named rather than inlined into `saveSnapshot` because the batched
   * gestures need it on its own — see `TextEditor.recordCursorForHistory`.
   */
  const recordCursorForHistory = (): void => {
    if (!('setCursorForHistory' in docStore)) return;
    (docStore as {
      setCursorForHistory(pos: DocPosition, selection?: DocRange | null): void;
    }).setCursorForHistory(
      cursor.position,
      selection.hasSelection() && selection.range ? selection.range : null,
    );
  };

  // The TextEditor is constructed in read-only mode too: it owns the
  // pointer/clipboard/link machinery (drag selection, copy serialization,
  // hyperlink opening) that viewers need. Its `readOnly` flag gates every
  // mutating path so no edit can reach the store. See issue #482.
  const textEditor = new TextEditor(
    container,
    doc,
    cursor,
    selection,
    () => layout,
    () => paginatedLayout,
    () => measurer,
    // Same logical width paint() lays the page out in, for consistent page
    // centering in hit tests.
    () => measureCanvasWidths().logical,
    // The effective render scale. The slides text-box editor passes its own
    // host scale here; both mean "screen px per document px".
    () => scaleFactor,
    () => canvas.getBoundingClientRect().top - container.getBoundingClientRect().top,
    renderWithScroll,
    () => {
      docStore.snapshot();
      recordCursorForHistory();
    },
    undoFn,
    redoFn,
    markDirty,
    invalidateLayout,
    () => editedRegion('header')?.layout ?? null,
    () => editedRegion('footer')?.layout ?? null,
    readOnly,
  );
  textEditorRef = textEditor;

  if (textEditor) {
    // Direct the per-instance cursor-style writes at the canvas we
    // just created. Equivalent to the previous `[data-role="doc-canvas"]`
    // querySelector lookup, but explicit — multiple TextEditor instances
    // on the same page (e.g., slides text-boxes) no longer collide.
    textEditor.setCursorTarget(canvas);
    textEditor.setPendingStyle(pending);
    // Re-apply a host callback installed before this TextEditor existed.
    textEditor.largePasteHandler = largePasteCallback;
    // A held finger opens the context menu at the press (see
    // `enableTouchHold`). The slides text box host owns its own hold.
    textEditor.enableTouchHold();

    // Receive view-local IME composing text so recomputeLayout injects it
    // into the caret block's layout (never written to the model). The
    // TextEditor marks the block dirty and requests a render on each change.
    textEditor.onComposingContextChange = (ctx) => {
      composingContext = ctx;
    };

    textEditor.onDragGuideline = (pos) => {
      dragGuideline = pos;
      renderPaintOnly();
    };
    // Layout-only re-render that does NOT scroll the cursor into view.
    // Used by table border resize so resizing on page 2 with the caret
    // on page 1 doesn't snap the viewport back to page 1.
    textEditor.requestRenderNoCursorScroll = render;
    // Caret-only navigation repaints from the cached layout instead of
    // re-measuring the whole document (arrow keys, Home/End).
    textEditor.requestCursorRender = renderCursorMove;
    // Measure without painting. An open undo unit holds the paint until its
    // batch commits, but the rest of the unit still reads `getLayout()` —
    // `blockParentMap` (the paste path branches on it) and wrap affinity —
    // and `layout` is only reassigned by `recomputeLayout`. See
    // `TextEditor.requestLayoutRefresh`.
    //
    // `keepDirty` is what makes that extra pass affordable: `recomputeLayout`
    // normally ends by clearing `dirtyBlockIds`, and `computeLayout` only
    // consults its cache while that set is non-null (`canUseCache`), so a
    // plain call here would make the unit's own deferred paint re-measure the
    // WHOLE document on every batched edit down to a single keystroke. Blocks
    // dirtied later in the unit are added to the preserved set as usual. The
    // rule itself lives on the layout owner — see `recomputeLayout`.
    textEditor.requestLayoutRefresh = () => recomputeLayout({ keepDirty: true });

    // Remove the selected image inline as one undo unit and return to text
    // mode. Shared by the Delete/Backspace keys and by cut, which needs the
    // same removal but writes the clipboard first.
    const deleteSelectedImageInline = (): void => {
      if (isViewOnly() || !selectedImage) return;
      const { blockId, offset } = selectedImage;
      // The selection is coordinates, not a handle, so re-validate it the way
      // `imageSelectionProvider` does before deleting a character by position.
      // A remote peer that deleted the block makes `deleteText` throw; one that
      // only shifted the text leaves the offset naming an ordinary character,
      // and deleting one character there silently eats the wrong one.
      const block = doc.findBlock(blockId);
      if (!block || !findImageAtOffset(block, offset)) {
        selectedImage = null;
        render();
        return;
      }
      docStore.snapshot();
      doc.deleteText({ blockId, offset }, 1);
      selectedImage = null;
      cursor.moveTo({ blockId, offset });
      markDirty(blockId);
      invalidateLayout();
      render();
    };

    // The copy/cut handlers own no image state of their own — they read it
    // from here, and hand the removal back (issue #870).
    textEditor.imageSelectionProvider = () => {
      if (!selectedImage) return null;
      // `findBlock`, not `getBlock`: the latter throws. This runs inside the
      // browser's `copy` listener *before* `preventDefault()`, so a block a
      // remote peer just deleted would throw out of the listener and let the
      // default copy wipe the user's system clipboard.
      const block = doc.findBlock(selectedImage.blockId);
      if (!block) return null;
      const image = findImageAtOffset(block, selectedImage.offset);
      if (!image) return null;
      return { blockId: selectedImage.blockId, offset: selectedImage.offset, image };
    };
    textEditor.imageDeleteHandler = deleteSelectedImageInline;
    // Cut's text path and every paste call this before they mutate; see the
    // field's doc comment. The editor owns `selectedImage`, so the clear has
    // to come back here rather than being done inside TextEditor.
    textEditor.imageSelectionClearer = clearImageSelectionForMutation;
    // The touch hold's "inside the selection?" test; the same rects the
    // render path paints for a header/footer selection.
    textEditor.regionCaretProvider = () => resolveActiveCursorPixel(measureCanvasWidths().logical);
    textEditor.hfSelectionRectsProvider = () => {
      const ctx = textEditor.getEditContext();
      if (ctx === 'body' || !selection.hasSelection() || !selection.range) return [];
      if (ctx === 'footnote') return noteSelectionRects(selection.range, measureCanvasWidths().logical);
      const region = editedRegion(ctx);
      if (!region) return [];
      return computeHFSelectionRects(
        selection.range, onActiveHFPage(region.layout), region, ctx, paginatedLayout, measurer,
        measureCanvasWidths().logical, textEditor.getHFActivePageIndex(),
      );
    };

    // Image selection key routing. Copy/cut are absorbed here so the image
    // selection survives into the browser's own clipboard event;
    // Delete/Backspace delete the selected image inline and return to text
    // mode; Escape clears the image selection without mutating the doc;
    // anything else (arrows, typing, modifier combos) returns false so
    // TextEditor handles the key normally — we just clear the image
    // selection first so typing while an image is selected naturally
    // replaces the image's slot with a plain caret, matching Google Docs.
    // `textEditor.imageHoverHandler` is assigned below, after
    // `handleImageHover` is declared — it can't be wired here because
    // `const` declarations in the TDZ would throw on reference.
    textEditor.imageKeyHandler = (e: KeyboardEvent): boolean => {
      if (!selectedImage) return false;
      // Normalized the same way `TextEditor.handleKeyDown` does: the browser
      // reports the *modified* character, so Caps Lock turns Cmd+C into
      // `'C'` and a raw comparison would miss it — dropping straight into
      // the catch-all below, which clears the selection and reintroduces
      // issue #870.
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      // A modifier's *own* keydown arrives before the character it modifies:
      // pressing Cmd+C fires `key === 'Meta'` first, then `key === 'c'`. Left
      // to reach the catch-all below, that first event would clear the image
      // selection a beat before the copy branch could ever read it, so the
      // issue #870 fix would never fire on a real keyboard even though a test
      // synthesizing only the combined keydown passes. Consume them and
      // change nothing — a bare modifier means the user has not chosen yet.
      if (
        key === 'Meta' || key === 'Control' || key === 'Shift' ||
        key === 'Alt' || key === 'AltGraph' || key === 'CapsLock' ||
        key === 'OS' || key === 'Hyper' || key === 'Super'
      ) {
        return true;
      }
      // Copy / cut must NOT fall through to the "clear and let the text path
      // see it" branch below: clearing here is what left the browser's
      // `copy` event with nothing to write (issue #870). Consume the key
      // *without* preventDefault so the native clipboard event still fires;
      // `TextEditor.handleCopy` / `handleCut` then read the image back
      // through `imageSelectionProvider`.
      // Either modifier, deliberately: `navigator.platform` is an empty string
      // in some browsers, so a platform-keyed choice between Meta and Ctrl
      // picks the wrong one there and the shortcut drops into the catch-all
      // that clears the image selection — issue #870 again. Cmd+C and Ctrl+C
      // both mean copy, and absorbing the other platform's combination costs
      // nothing: the branch only declines to clear the selection.
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.shiftKey && !e.altKey && (key === 'c' || key === 'x')) {
        return true;
      }
      if (key === 'Escape') {
        e.preventDefault();
        const restore = selectedImage;
        selectedImage = null;
        cursor.moveTo({ blockId: restore.blockId, offset: restore.offset });
        render();
        return true;
      }
      if (key === 'Delete' || key === 'Backspace') {
        e.preventDefault();
        deleteSelectedImageInline();
        return true;
      }
      // Arrow keys deselect the image and move the cursor, matching
      // Google Docs behavior. Left places the caret before the image,
      // Right places it after. Shift+Arrow clears the image selection
      // and falls through to TextEditor so it can extend the text
      // selection normally.
      if (
        key === 'ArrowLeft' || key === 'ArrowRight' ||
        key === 'ArrowUp'   || key === 'ArrowDown'
      ) {
        const { blockId, offset } = selectedImage;
        selectedImage = null;
        if (e.shiftKey || key === 'ArrowUp' || key === 'ArrowDown') {
          // Fall through to TextEditor for Shift+Arrow selection
          // and Up/Down vertical navigation
          render();
          return false;
        }
        e.preventDefault();
        if (key === 'ArrowRight') {
          cursor.moveTo({ blockId, offset: offset + 1 });
        } else if (key === 'ArrowLeft') {
          cursor.moveTo({ blockId, offset });
        }
        render();
        return true;
      }
      // Other keys clear image selection and fall through so the text
      // path sees them on the now-active caret. Render here rather than
      // relying on the text path to do it: a key TextEditor ignores (F5, a
      // dead key, a shortcut it does not implement) would otherwise leave
      // the selection overlay painted around an image that is no longer
      // selected.
      selectedImage = null;
      render();
      return false;
    };
  }

  // Convert a MouseEvent clientXY into document-layout coordinates
  // (the same space `collectImageRects` returns). Used by every image
  // pointer handler below, so keep the math in one place.
  const clientToDocCoords = (clientX: number, clientY: number) => {
    const containerRect = container.getBoundingClientRect();
    const canvasOffsetTop = canvas.getBoundingClientRect().top - containerRect.top;
    const s = scaleFactor;
    return {
      x: (clientX - containerRect.left + container.scrollLeft) / s,
      y: (clientY - containerRect.top - canvasOffsetTop) / s + container.scrollTop / s,
    };
  };

  // Return the committed rect of the currently selected image, or
  // undefined if no image is selected / its position is stale.
  const getSelectedImageRectCommitted = (): ImageRect | undefined => {
    if (!selectedImage || !layout) return undefined;
    const s = scaleFactor;
    const canvasWidth = canvas.getBoundingClientRect().width / s;
    const rects = collectImageRects(layout, paginatedLayout, canvasWidth);
    return rects.get(`${selectedImage.blockId}:${selectedImage.offset}`);
  };

  // Maximum width/height an image may be resized to. Width is capped
  // at the current page's content width so the user can't drag the
  // image past the right margin. Height uses the same value doubled —
  // images taller than ~2x content width are extremely rare and this
  // keeps the max free of page-layout assumptions.
  const getResizeMax = ({ page, y, width, height }: ImageRect) => {
    // One that floats may reach over the margins, and may already do.
    if (page) return { maxWidth: Math.max(page.width, width), maxHeight: Math.max(page.height, height) };
    const on = paginatedLayout.pages[pageAtY(paginatedLayout, y)];
    const { left, right } = pageMargins(paginatedLayout, on?.pageIndex ?? 0);
    const contentWidth = (on?.width ?? 0) - left - right;
    return {
      maxWidth: contentWidth,
      maxHeight: contentWidth * 2,
    };
  };

  /** The size a resize drag stands for in the document. */
  const committedImageSize = (
    { previewRect, ratio }: { previewRect: ImageRect; ratio: number },
  ): ImageRect => ratio === 1 ? previewRect : {
    ...previewRect,
    width: Math.round(previewRect.width * ratio),
    height: Math.round(previewRect.height * ratio),
  };

  const handleImageResizeMouseMove = (
    e: { clientX: number; clientY: number; shiftKey: boolean },
  ) => {
    // Read-only carries its own gate rather than inheriting the one on the
    // branch that starts the drag: a viewer can now select an image, so this
    // handler is one branch condition away from a document a viewer must not
    // be able to resize.
    if (isViewOnly() || !imageResizeDrag) return;
    const s = scaleFactor;
    const dx = (e.clientX - imageResizeDrag.startClientX) / s;
    const dy = (e.clientY - imageResizeDrag.startClientY) / s;
    if (imageResizeDrag.handle === 'move') {
      imageResizeDrag.previewRect = moveRect(imageResizeDrag.startRect, dx, dy);
      renderPaintOnly();
      return;
    }
    const aspectLocked = !e.shiftKey;
    const { maxWidth, maxHeight } = getResizeMax(imageResizeDrag.startRect);
    const { width, height } = computeResizeDelta(
      imageResizeDrag.handle,
      imageResizeDrag.startRect.width,
      imageResizeDrag.startRect.height,
      dx,
      dy,
      { aspectLock: aspectLocked, maxWidth, maxHeight },
    );
    imageResizeDrag.previewRect = computePreviewRect(
      imageResizeDrag.startRect,
      imageResizeDrag.handle,
      width,
      height,
    );
    imageResizeDrag.aspectLocked = aspectLocked;
    renderPaintOnly();
  };

  const handleImageResizeMouseUp = () => {
    if (!imageResizeDrag) return;
    const commit = committedImageSize(imageResizeDrag);
    const { blockId, offset, startRect } = imageResizeDrag;
    // Tear down drag state before mutating so any synchronous render
    // during the mutation sees the committed selection rather than
    // the preview rect. Shared with the abort paths so a commit and an
    // abort can never tear down different amounts of state.
    abortImageResizeDrag();

    // The write below is the actual mutation, so it is gated here rather than
    // trusting that only the `!readOnly` branch in `handleImageMouseDown`
    // could have armed the drag. The teardown above still runs so no listener
    // or preview rect is left behind.
    if (isViewOnly()) {
      render();
      return;
    }

    // Only commit if the drag actually changed the size. Avoids a
    // no-op undo step for a mousedown-up on a handle without movement.
    //
    // `findBlock`, not `getBlock`: `blockId` was captured at mousedown and is a
    // coordinate that can outlive its block — a remote collaborator (or a
    // toolbar mutation racing the drag) can delete it mid-drag, and `getBlock`
    // throws on a missing id, which would escape this document-level `mouseup`
    // listener with nothing to catch it.
    const block = doc.findBlock(blockId);
    const current = block ? findImageAtOffset(block, offset) : null;
    if (!current) {
      render();
      return;
    }
    // A floating picture has a place, which its left and top handles move too.
    const dx = startRect.layer ? commit.x - startRect.x : 0;
    const dy = startRect.layer ? commit.y - startRect.y : 0;
    if (current.width === commit.width && current.height === commit.height && dx === 0 && dy === 0) {
      render();
      return;
    }
    docStore.snapshot();
    const { float } = current;
    const merged: ImageData = {
      ...current,
      width: commit.width,
      height: commit.height,
      ...(float && { float: { ...float, x: Math.round(float.x + dx), y: Math.round(float.y + dy) } }),
    };
    doc.applyInlineStyle(
      {
        anchor: { blockId, offset },
        focus: { blockId, offset: offset + 1 },
      },
      { image: merged },
    );
    markDirty(blockId);
    invalidateLayout();
    render();
  };

  /**
   * Drops an in-flight resize drag without committing it.
   *
   * `imageResizeDrag` holds the same kind of stale-able coordinate as
   * `selectedImage` — a `(blockId, offset)` captured at mousedown — so every
   * path that clears the image selection because the offsets moved under it
   * has to drop the drag too, or the next `mouseup` commits the drag's size
   * onto whatever inline now sits at that coordinate.
   *
   * Nulling the drag alone is not enough: the move/up listeners live on
   * `document` and the cursor override lives on the canvas, both installed
   * when the drag started. This tears down all three. It renders nothing —
   * every caller already renders once at the end.
   */
  const abortImageResizeDrag = (): void => {
    if (!imageResizeDrag) return;
    document.removeEventListener('mousemove', handleImageResizeMouseMove);
    document.removeEventListener('mouseup', handleImageResizeMouseUp);
    imageResizeDrag = null;
    canvas.style.cursor = '';
  };

  /** Start resizing the selected image, drawn at `rect`, by `handle`. */
  const beginImageResize = (
    handle: ImageHandle | 'move',
    rect: ImageRect,
    e: { clientX: number; clientY: number; shiftKey: boolean },
  ): void => {
    if (!selectedImage) return;
    const { blockId, offset } = selectedImage;
    const block = doc.findBlock(blockId);
    const image = block ? findImageAtOffset(block, offset) : null;
    imageResizeDrag = {
      handle,
      startRect: rect,
      startClientX: e.clientX,
      startClientY: e.clientY,
      previewRect: rect,
      blockId,
      offset,
      aspectLocked: !e.shiftKey,
      ratio: paginatedLayout.continuous && image && rect.width > 0
        ? image.width / rect.width
        : 1,
    };
  };

  /**
   * Resize by touch: a finger's drag sends no mouse events until it lifts,
   * and would scroll the page. Claims only a one-finger touch on a handle.
   */
  const handleImageTouchStart = (e: TouchEvent): void => {
    const touch = e.touches[0];
    if (isViewOnly() || !selectedImage || e.touches.length !== 1 || !touch) return;
    if (e.target !== canvas) return;
    const rect = getSelectedImageRectCommitted();
    if (!rect) return;
    const { x, y } = clientToDocCoords(touch.clientX, touch.clientY);
    const handle = hitTestImageHandle(rect, x, y, TOUCH_HANDLE_REACH / scaleFactor);
    if (!handle) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    beginImageResize(handle, rect, { ...pointOf(touch), shiftKey: false });
  };
  const handleImageTouchMove = (e: TouchEvent): void => {
    const touch = e.touches[0];
    if (!imageResizeDrag || !touch) return;
    // A second finger means a pinch, not a size to keep.
    if (e.touches.length > 1) {
      handleImageTouchCancel();
      return;
    }
    e.preventDefault();
    handleImageResizeMouseMove({ ...pointOf(touch), shiftKey: false });
  };
  const handleImageTouchCancel = (): void => {
    if (!imageResizeDrag) return;
    abortImageResizeDrag();
    render();
  };
  const pointOf = (t: Touch) => ({ clientX: t.clientX, clientY: t.clientY });
  container.addEventListener('touchstart', handleImageTouchStart, { capture: true, passive: false });
  container.addEventListener('touchmove', handleImageTouchMove, { passive: false });
  container.addEventListener('touchend', handleImageResizeMouseUp);
  container.addEventListener('touchcancel', handleImageTouchCancel);

  // Image hit test, installed in the capture phase so it runs before
  // TextEditor's bubble-phase container listener. A click on a handle
  // starts a resize drag; a click on an image's body selects it; a
  // click elsewhere clears the image selection and lets TextEditor
  // handle the click normally.
  //
  // Read-only runs this too, minus the resize-drag branch: selecting an
  // image mutates nothing, and it is the only way a viewer can reach the
  // image copy `Cmd/Ctrl+C` now offers (issue #870). Not the context menu —
  // its Copy entry needs `getActiveSelection()`, which is null for an image
  // selection, so the shortcut is the whole of it.
  // The overlay drops its resize handles in read-only (`new DocCanvas`
  // below), so the selection reads as a selection rather than an offer to
  // resize something the viewer cannot resize.
  const handleImageMouseDown = (e: MouseEvent) => {
    if (!layout) return;
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (
      target.tagName === 'BUTTON' ||
      target.tagName === 'INPUT' ||
      target.closest('button, [role="menu"], [role="menuitem"]')
    ) {
      return;
    }

    const { x: docX, y: docY } = clientToDocCoords(e.clientX, e.clientY);
    const s = scaleFactor;
    const canvasWidth = canvas.getBoundingClientRect().width / s;
    const rects = collectImageRects(layout, paginatedLayout, canvasWidth);

    // 1) If an image is already selected, check for a handle hit first
    //    so the user can start a resize drag without having to click
    //    the image body twice. A resize writes to the document, so this
    //    branch stays editable-only.
    if (!isViewOnly() && selectedImage) {
      const selRect = rects.get(`${selectedImage.blockId}:${selectedImage.offset}`);
      if (selRect) {
        const handle = hitTestImageHandle(selRect, docX, docY);
        if (handle) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          beginImageResize(handle, selRect, e);
          canvas.style.cursor = cursorForHandle(handle);
          document.addEventListener('mousemove', handleImageResizeMouseMove);
          document.addEventListener('mouseup', handleImageResizeMouseUp);
          return;
        }
      }
    }

    // 2) Image body hit — select it.
    const isTextAt = (x: number, y: number) => {
      return paginatedLayout.pages.some((page) => {
        const pageX = getPageXOffset(paginatedLayout, canvasWidth, page.pageIndex);
        const pageY = getPageYOffset(paginatedLayout, page.pageIndex);
        return y >= pageY && y < pageY + page.height && isOverText(page, layout!.blocks, x - pageX, y - pageY);
      });
    };
    const hit = findImageAtPoint(rects, docX, docY, isTextAt);
    if (hit) {
      e.preventDefault();
      // Claiming the event here means `TextEditor.handleMouseDown` never runs,
      // and with it the read-only bookkeeping that lets a plain click follow a
      // hyperlinked image's link on mouseup. Arm it directly — otherwise
      // opening the image click to viewers (below) would have silently taken
      // link-following on images away from them. No-op when editable.
      textEditorRef?.recordReadOnlyLinkAtMouse(e);
      e.stopPropagation();
      e.stopImmediatePropagation();
      pending.clear();
      selectImageInline(hit.blockId, hit.offset);
      cursor.moveTo({ blockId: hit.blockId, offset: hit.offset });
      if (hit.rect.layer && !isViewOnly()) {
        beginImageResize('move', hit.rect, e);
        document.addEventListener('mousemove', handleImageResizeMouseMove);
        document.addEventListener('mouseup', handleImageResizeMouseUp);
      }
      render();
      return;
    }

    // 3) Click elsewhere — clear any prior image selection and let
    //    TextEditor handle the click normally. No stopPropagation so
    //    the subsequent bubble listener still places the caret.
    if (selectedImage) {
      selectedImage = null;
      render();
    }
  };
  container.addEventListener('mousedown', handleImageMouseDown, { capture: true });

  /**
   * Drag-and-drop of image files into the editor. `dragover` must
   * `preventDefault` for the drop to fire; `drop` then inspects the
   * files on the transfer and routes the first image file to the
   * registered callback. Non-image drops fall through to the
   * browser's default (no-op on a canvas).
   */
  /**
   * Check `dataTransfer.items` for an image file entry. Usable in
   * both `dragover` and `drop` — unlike `dt.files`, which the browser
   * leaves **empty during `dragover`** for security, `dt.items`
   * exposes each entry's MIME type at drag time so we can accept or
   * reject the drop before the user releases the mouse. Without this
   * the `dragover` handler never calls `preventDefault()` and the
   * browser navigates to the dropped image URL (its default behavior).
   */
  const hasImageItem = (dt: DataTransfer | null): boolean => {
    if (!dt?.items) return false;
    for (const item of dt.items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) return true;
    }
    return false;
  };

  /** Extract the first image `File` from the drop. Only works on `drop`. */
  const getImageFile = (dt: DataTransfer | null): File | null => {
    if (!dt?.files) return null;
    for (const file of dt.files) {
      if (file.type.startsWith('image/')) return file;
    }
    return null;
  };

  const handleImageDragOver = (e: DragEvent) => {
    if (isViewOnly()) return;
    if (!imageFileDropCallback) return;
    if (!hasImageItem(e.dataTransfer)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };

  const handleImageDrop = (e: DragEvent) => {
    if (isViewOnly()) return;
    if (!imageFileDropCallback) return;
    const file = getImageFile(e.dataTransfer);
    if (!file) return;
    e.preventDefault();
    e.stopPropagation();
    // Move the caret to the drop location first so the subsequent
    // `insertImage` call lands where the user dropped the file.
    // Reuse the existing `paginatedPixelToPosition` via a synthetic
    // pointer position. If the drop happens outside any block the
    // caret stays where it was.
    const { x: docX, y: docY } = clientToDocCoords(e.clientX, e.clientY);
    let dropPosition: { blockId: string; offset: number } = { blockId: cursor.position.blockId, offset: cursor.position.offset };
    if (layout) {
      const s = scaleFactor;
      const canvasWidth = canvas.getBoundingClientRect().width / s;
      const hit = paginatedPixelToPosition(paginatedLayout, layout, docX, docY, canvasWidth);
      if (hit) {
        cursor.moveTo({ blockId: hit.blockId, offset: hit.offset });
        dropPosition = { blockId: hit.blockId, offset: hit.offset };
      }
    }
    imageFileDropCallback(file, dropPosition);
  };
  container.addEventListener('dragover', handleImageDragOver);
  container.addEventListener('drop', handleImageDrop);

  // ---- Spell check: debounced recheck + suggestions context menu -------
  //
  // View-local only: errors live on `spellSession`, rects are recomputed
  // per render (Task 7). Nothing here is ever written to the CRDT — the
  // replace path goes through plain `deleteText`/`insertText` so it is a
  // normal, undoable edit.

  // Debounce a recheck. Hoisted so `fireCursorMoveCallbacks` (declared
  // earlier) can call it. No-ops while the session is unset or disabled.
  function scheduleSpellRecheck(): void {
    if (!spellSession || !spellEnabled) return;
    if (spellTimer) clearTimeout(spellTimer);
    spellTimer = setTimeout(() => {
      spellTimer = null;
      void runSpellRecheck();
    }, 300);
  }

  async function runSpellRecheck(): Promise<void> {
    if (!spellSession || !spellEnabled) return;
    // Body blocks only — the spell-rect computation in render() resolves
    // each error through the body `layout`/`paginatedLayout`, so the ids
    // we feed must come from the same set. Tables expose empty
    // `getBlockText`, so they contribute no words.
    const blocks = doc.document.blocks.map((b) => ({
      id: b.id,
      text: getBlockText(b),
    }));
    await spellSession.recheckBlocks(blocks, {
      composing: textEditor?.isComposing() ?? false,
    });
    // Repaint-only: errors changed but layout did not.
    renderPaintOnly();
  }

  const handleEditorContextMenu = (e: MouseEvent): void => {
    // The editor surface is a Canvas; the browser's native context menu is
    // never meaningful over it. Suppress it unconditionally so a right-click
    // on plain text doesn't fall through to the system menu. The frontend's
    // unified context menu opens its own UI on top — preventDefault only
    // kills the native menu, not those JS-driven listeners.
    e.preventDefault();
  };

  container.addEventListener('contextmenu', handleEditorContextMenu);

  // Construct the view-local spell session (default ON). The session never
  // touches the CRDT; `snapshot` routes its replace through the doc store's
  // undo stack so corrections are normal undoable edits.
  spellSession = new SpellSession(
    new SpellRouter([new LocalSpellProvider()]),
    { snapshot: () => docStore.snapshot() },
  );
  scheduleSpellRecheck();

  // Resize cursor hint for image handles. Installed as a pre-handler
  // on TextEditor.handleMouseMove rather than as a separate listener
  // so that TextEditor's own `setCanvasCursor('text')` reset doesn't
  // immediately overwrite ours. Returning `true` tells TextEditor to
  // skip its default cursor reset for this pointer position.
  const handleImageHover = (e: MouseEvent): boolean => {
    // A viewer can select an image now, but cannot resize one: the overlay
    // draws no handles and both the drag start and its commit are
    // `readOnly`-gated. Advertising a resize cursor over handles that are
    // neither painted nor actionable would promise an edit that never lands.
    if (isViewOnly()) return false;
    // While dragging, the drag state owns the cursor — skip the
    // hover override so the corner cursor doesn't flip to ns/ew
    // mid-drag.
    if (imageResizeDrag) return true;
    if (!selectedImage || !layout) return false;
    const selRect = getSelectedImageRectCommitted();
    if (!selRect) return false;
    const { x, y } = clientToDocCoords(e.clientX, e.clientY);
    const handle = hitTestImageHandle(selRect, x, y);
    if (!handle) return false;
    canvas.style.cursor = cursorForHandle(handle);
    return true;
  };
  if (textEditor) {
    textEditor.imageHoverHandler = handleImageHover;
  }

  // Start cursor blink (skip in read-only — no cursor visible)
  if (!isViewOnly()) {
    cursor.startBlink(renderPaintOnly);
  }

  // Enable scroll BEFORE the initial render so the container stays
  // flex-constrained instead of growing to match content height.
  container.style.overflow = 'auto';

  // Initial render
  render();

  // Scroll and resize listeners
  const handleScroll = () => {
    // Dismiss link popover on scroll (Google Docs behavior)
    cursorLinkChangeCallback?.(undefined);
    renderPaintOnly();
  };
  container.addEventListener('scroll', handleScroll);

  const resizeObserver = new ResizeObserver(() => render());
  resizeObserver.observe(container);

  // Re-render after any CSS transition completes on an ancestor (e.g.
  // sidebar open/close).  ResizeObserver may fire mid-transition but not
  // at the final size, leaving the canvas at a stale width.
  const handleTransitionEnd = (e: TransitionEvent) => {
    if (e.propertyName === 'width' || e.propertyName === 'transform') {
      render();
    }
  };
  // Attach to the document so we catch transitions anywhere in the tree.
  document.addEventListener('transitionend', handleTransitionEnd);

  // Re-layout when a web font finishes loading. The measure cache keys widths
  // and char offsets by (font, text) with no load-state key, so the initial
  // layout against a not-yet-loaded face pins run positions and caret offsets
  // to the fallback metrics. Once the real face arrives, drop the cache and
  // recompute so layout and caret match the painted glyphs (mirrors slides).
  const fontsTarget: EventTarget | undefined =
    typeof document !== 'undefined' ? document.fonts : undefined;
  let fontsDisposed = false;
  const handleFontsLoaded = () => {
    clearMeasureCache();
    invalidateLayout();
    render();
  };
  fontsTarget?.addEventListener('loadingdone', handleFontsLoaded);
  // `loadingdone` is unreliable on WebKit/Safari, so also settle via the
  // Promise-based `fonts.ready` (broadly supported). Armed only when fonts
  // are still loading at mount, so an already-loaded document pays no extra
  // relayout. Covers the common case of opening a document whose web fonts
  // are still arriving; mid-session picks rely on the `loadingdone` listener.
  if (
    typeof document !== 'undefined' &&
    document.fonts &&
    document.fonts.status === 'loading'
  ) {
    document.fonts.ready
      .then(() => {
        if (!fontsDisposed) handleFontsLoaded();
      })
      .catch(() => {});
  }

  // Focus/blur handling
  const handleFocus = () => {
    focused = true;
    cursor.startBlink(renderPaintOnly);
    render();
  };
  const handleBlur = () => {
    focused = false;
    // Finalize any in-progress IME composition so no view-local composing
    // text is left injected in the layout (ghost text) when focus leaves
    // mid-composition without a compositionend.
    textEditor?.cancelComposition();
    pending.clear();
    cursor.stopBlink();
    render();
  };
  if (textEditor) {
    textEditor.onFocusChange(handleFocus, handleBlur);
    // In read-only mode don't steal focus on mount — a viewer opening the
    // document shouldn't get a blinking caret at the start. Focus is
    // acquired on first click (so Ctrl/Cmd+C works) via handleMouseDown.
    textEditor.setReading(reading);
    if (!isViewOnly()) textEditor.focus();
  }


  /**
   * The point → position computation both public readers share.
   *
   * `strict` is the difference between NAMING a point and placing a caret at
   * it. Naming must refuse a point that is not on text — a report resolved from
   * a margin to the nearest paragraph claims text nobody pointed at. Caret
   * placement must not refuse, because a click past the end of a line still has
   * to go somewhere.
   */
  const positionAt = (
    clientX: number,
    clientY: number,
    strict: boolean,
  ): { blockId: string; offset: number } | undefined => {
    if (!layout) return undefined;
    const { x: docX, y: docY } = clientToDocCoords(clientX, clientY);
    const canvasWidth = canvas.getBoundingClientRect().width / scaleFactor;
    const hit = paginatedPixelToPosition(paginatedLayout, layout, docX, docY, canvasWidth, {
      strict,
    });
    return hit ? { blockId: hit.blockId, offset: hit.offset } : undefined;
  };
  /**
   * The store `EditorAPI.getStore()` hands out: the real `DocStore` with
   * `setPageSetup` — and only `setPageSetup` — replaced.
   *
   * It exists for one reason. `EditorAPI.setPageSetup` refuses geometry no
   * layout pass can consume (`assertUsablePageSetup`); `DocStore.setPageSetup`
   * does not; and `getStore()` is public — the export button, the find bar and
   * the hunt bridge already hold what it returns. Reaching `setPageSetup`
   * through the store therefore walked around an invariant this editor owns
   * and persisted a closed content box into the CRDT for every collaborator.
   * Both doors to that one write now behave the same way.
   *
   * It is NOT an access-control boundary, and nothing here should be read as
   * one. Every other member of `DocStore` — some thirty mutators — forwards
   * untouched. Read-only is a separate concern handled separately: under
   * `readOnly` this wrapper is not what `getStore()` returns at all, and
   * `readOnlyDocStore` is (issue #989). The two compose rather than overlap
   * — this one enforces geometry an editing session must not persist, that
   * one enforces who may write at all — which is why the `readOnly` check
   * below survives even though a read-only session never reaches this proxy:
   * it keeps the guard true on its own terms rather than by depending on the
   * caller having been handed the other object.
   *
   * Naming the one guarded method is also what removes any obligation to keep
   * this in step with `DocStore` as the interface grows: a method added
   * tomorrow is forwarded, never silently half-guarded. So the proxy earns its
   * keep on the *forwarding* side, not the guarding side — a hand-written
   * delegate would need a new line per interface method just to stay a working
   * store, and a missed one is `undefined` at the call site. Members resolve
   * off the real store and are bound to it, so no implementation ever observes
   * the proxy as `this` — and they are memoized per underlying function so
   * `store.canUndo === store.canUndo` still holds while a method replaced on
   * the store (a test spy) is still picked up.
   */
  const boundStoreMembers = new Map<
    string | symbol,
    { raw: unknown; bound: unknown }
  >();
  const guardedSetPageSetup = (setup: PageSetup): void => {
    // Read-only first, so this behaves exactly like `EditorAPI.setPageSetup`
    // for the one write both reach. Defence in depth over a single method, not
    // a boundary: it does not make the handle read-only — see #989 above.
    if (readOnly) return;
    // The reason the wrapper exists: geometry a layout pass can consume.
    // `resolvePageSetup` copies on the way in for the same reason
    // `writePageSetup` does — the store keeps what it is handed. This is still
    // a store-level write, so it deliberately does not snapshot or repaint;
    // `getStore()`'s other writes do not either.
    assertUsablePageSetup(setup);
    // Through `revocableStore`, not `docStore`: this is the one member the
    // proxy below never forwards, so writing to the raw store here would be
    // the single page-setup-shaped hole left in a disposed handle.
    revocableStore.setPageSetup(resolvePageSetup(setup));
  };
  const pageSetupGuardedStore: DocStore = new Proxy(revocableStore, {
    get(target, prop) {
      if (prop === 'setPageSetup') return guardedSetPageSetup;
      const raw = Reflect.get(target, prop) as unknown;
      if (typeof raw !== 'function') return raw;
      const cached = boundStoreMembers.get(prop);
      if (cached && cached.raw === raw) return cached.bound;
      const bound = (raw as (...args: unknown[]) => unknown).bind(target);
      boundStoreMembers.set(prop, { raw, bound });
      return bound;
    },
    // No `set` trap. One used to refuse `setPageSetup` on the theory that
    // assigning over the guard would restore the unvalidated write, but the
    // `get` trap above returns `guardedSetPageSetup` unconditionally — it
    // never consults the target for that key — so nothing assigned is ever
    // read back through here. Its only observable effect was a `TypeError`
    // on assignment, and it did not even close the door it was aimed at:
    // `vi.spyOn` installs via `Object.defineProperty`, which was untrapped,
    // so a spy landed on the underlying store and silently recorded a
    // post-validation value while `get` kept returning the guard (#991).
  });

  const api: EditorAPI = {
    render,
    // Both handles are built over `revocableStore` (see its declaration), so
    // they stop writing at `dispose()` — including the copies a caller took
    // while the editor was alive. Neither accessor needs a `disposed` check
    // of its own, and a check here would not have helped the stale holders
    // that are the actual hazard.
    getDoc: () => doc,
    getStore: () => (readOnly ? readStore : pageSetupGuardedStore),
    getSelectionStyle: (): Partial<InlineStyle> => {
      const base = getSelectionStyleImpl(true);
      if (pending.has() && !selection.hasSelection()) {
        return { ...base, ...pending.get()! };
      }
      return base;
    },
    getRangeStyleSummary: () => {
      type Summary = ReturnType<EditorAPI['getRangeStyleSummary']>;

      const KEYS = [
        'bold', 'italic', 'underline', 'strikethrough',
        'fontFamily', 'fontSize', 'color', 'backgroundColor',
        'superscript', 'subscript',
      ] as const;

      // The shared caret walk resolves body + header + footer + table cells,
      // so the same read works in every editing context (a body-only lookup
      // left header/footer carets showing an empty picker), and layers the
      // block's named-style inline defaults underneath the run style so the
      // pickers show the computed (rendered) value.
      const styleAtCaret = (): Partial<InlineStyle> =>
        getSelectionStyleImpl(true);

      // No range — return the caret style, layered with any pending
      // inline style. The font family / size pickers in the docs
      // toolbar read from here, so without the pending merge the
      // picker freezes after one click on a collapsed caret (the next
      // read returns the same pre-pending value and the +/- computes
      // the same `next`). Mirrors `getSelectionStyle` above.
      if (!selection.hasSelection() || !selection.range) {
        const base = styleAtCaret();
        if (pending.has()) {
          return { ...base, ...pending.get()! } as Summary;
        }
        return { ...base } as Summary;
      }

      const range = selection.range;

      // Token-based "seen" sets so structurally-equal StoredColor
      // objects (theme refs like { role: 'accent1' }) compare equal.
      // Without this, two inlines carrying the same theme color
      // compare by reference and the picker incorrectly shows 'mixed'.
      const seen: Record<string, Set<string>> = Object.fromEntries(
        KEYS.map((k) => [k, new Set<string>()]),
      );
      const rawByToken: Record<string, Map<string, unknown>> = Object.fromEntries(
        KEYS.map((k) => [k, new Map<string, unknown>()]),
      );
      const tokenize = (value: unknown): string => {
        if (value === undefined) return '__undefined__';
        if (value !== null && typeof value === 'object') {
          return `obj:${JSON.stringify(value)}`;
        }
        return `prim:${String(value)}`;
      };

      // One shared walk with the keyboard path (`TextEditor`'s
      // `isStyleOnInSelection`) and with `Doc.applyInlineStyle`'s write, so
      // the summary describes exactly the runs a toggle would restyle —
      // including blocks inside a *header/footer* table cell, which the old
      // body-only `layout.blockParentMap` lookup here could not resolve
      // (their parentage lives in headerLayout/footerLayout and is merged
      // into `doc.blockParentMap`). Each run is reported with its
      // named-style inline defaults layered underneath, so the summary
      // reflects the computed (rendered) formatting and a selection spanning
      // blocks of different styles correctly reads as 'mixed'.
      visitStyledRunsInRange(doc, range, (effective) => {
        for (const key of KEYS) {
          const raw = (effective as Record<string, unknown>)[key];
          const token = tokenize(raw);
          if (!seen[key].has(token)) {
            seen[key].add(token);
            rawByToken[key].set(token, raw);
          }
        }
      });

      const result: Record<string, unknown> = {};
      for (const key of KEYS) {
        const set = seen[key];
        if (set.size === 0) continue;
        if (set.size === 1) {
          const [onlyToken] = [...set];
          const only = rawByToken[key].get(onlyToken);
          if (only !== undefined) result[key] = only;
        } else {
          // Two or more distinct values — including "some inlines set,
          // others unset". Both count as 'mixed'.
          result[key] = 'mixed';
        }
      }

      return result as Summary;
    },
    applyStyle: applyStyleImpl,
    stepSelectionFontSize: stepSelectionFontSizeImpl,
    clearInlineFormatting: () => {
      // Reuse the applyStyle path so cell-range selections, snapshots,
      // and dirty-marking all flow through the same logic as ordinary
      // inline-style writes. CLEAR_INLINE_STYLE is the single source of
      // truth for which keys count as "character formatting".
      //
      // A collapsed caret at a hyperlink's trailing edge needs an `href:
      // undefined` on the pending style, or the next typed character
      // extends the link this change deliberately preserves. That is not
      // special-cased here: it belongs to the collapsed-caret seed itself
      // (`pendingStyleFor`), which Bold, the colour pickers and the
      // font-size steppers share — patching it at this one entry point
      // left every sibling button re-arming the link.
      applyStyleImpl(CLEAR_INLINE_STYLE);
    },
    applyBlockStyle: (style: Partial<BlockStyle>) => {
      docStore.snapshot();
      // One undo unit however many blocks the selection spans — the rule
      // `applyStyleImpl` above and `TextEditor.withUndoUnit` document. Each
      // `doc.applyBlockStyle` is one store write, so the alignment and
      // line-spacing controls over a select-all otherwise cost one Cmd+Z per
      // block and, past Yorkie's 50-entry cap, dropped the oldest of them for
      // good (issue #1045). Only the store writes go inside the batch;
      // layout and paint read the document after it commits.
      doc.batch(() => {
        forEachBlockInSelection((block) => {
          doc.applyBlockStyle(block.id, style);
        });
      });
      render();
      notifyStyleApplied();
    },
    copyFormat: () => textEditor?.copyFormat(),
    pasteFormat: () => {
      const applied = textEditor?.pasteFormat() ?? false;
      // Same follow-up the toolbar's other style writes get: the pickers
      // re-read their summaries off `onCursorMove` even though the caret
      // has not moved.
      if (applied) notifyStyleApplied();
      return applied;
    },
    clearCopiedFormat: () => textEditor?.clearCopiedFormat(),
    hasCopiedFormat: () => textEditor?.hasCopiedFormat() ?? false,
    onCopiedFormatChange: (cb: () => void) =>
      textEditor?.onCopiedFormatChange(cb) ?? (() => {}),
    getPageSetup: () => resolvePageSetup(doc.document.pageSetup),
    setPageSetup: writePageSetup,
    undo: undoFn,
    redo: redoFn,
    setTheme: (mode: ThemeMode) => {
      setThemeMode(mode);
      layoutCache = undefined;
      render();
    },
    setPeerCursors: (cursors: PeerCursor[]) => {
      peerCursors = cursors;
      renderPaintOnly();
    },
    scrollToPosition: (pos: DocPosition) => {
      if (lastLogicalCanvasWidth === 0 || lastCanvasHeight === 0) return;
      // Same reading the caret is drawn with: a peer jumped to from the
      // avatar list should land on the line their caret is on.
      const pixel = resolvePositionPixel(
        pos,
        pos.lineAffinity,
        paginatedLayout,
        layout,
        measurer,
        lastLogicalCanvasWidth,
      );
      if (!pixel) return;

      const targetTop = pixel.y * scaleFactor - lastCanvasHeight / 3;
      // Jump rather than glide for a reader who asked the system for
      // reduced motion (WCAG 2.3.3); the destination is the same. Mirrors
      // the frontend's `lib/scroll-behavior.ts`, which this package cannot
      // import.
      const reduceMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      // Sideways only when it is out of sight: a page wider than the window.
      const targetLeft = pixel.x * scaleFactor;
      const width = (container.parentElement ?? container).getBoundingClientRect().width;
      const inSight = targetLeft >= container.scrollLeft
        && targetLeft + EMPTY_FIELD_MARK_WIDTH <= container.scrollLeft + width;
      container.scrollTo({
        top: Math.max(0, targetTop),
        ...(inSight ? {} : { left: Math.max(0, targetLeft - width / 3) }),
        behavior: reduceMotion ? 'auto' : 'smooth',
      });
    },
    onCursorMove: (cb) => {
      cursorMoveCallbacks.add(cb);
      return () => {
        cursorMoveCallbacks.delete(cb);
      };
    },
    getPeerCursorPixels: () => lastPeerPixels,
    setZoom: (zoom: DocZoom, anchor?: { clientX: number; clientY: number }) => {
      if (zoom !== 'fit' && !(Number.isFinite(zoom) && zoom > 0)) return;
      if (zoom === userZoom) return;
      if (viewMode === 'reflow') {
        relayoutInPlace(() => { userZoom = zoom; }, anchor?.clientY);
        return;
      }
      // The anchor in container px: the given client point, or the centre
      // of what is on screen (menu and keyboard zooms).
      const containerRect = container.getBoundingClientRect();
      const viewportWidth = (container.parentElement ?? container)
        .getBoundingClientRect().width;
      const point = anchor
        ? { x: anchor.clientX - containerRect.left, y: anchor.clientY - containerRect.top }
        : { x: viewportWidth / 2, y: lastRulerSize + lastCanvasHeight / 2 };
      // The page at that point: pages can differ in width.
      const zoomPage = pageAtY(paginatedLayout, (point.y - lastRulerSize + container.scrollTop) / scaleFactor);
      const before = {
        scale: scaleFactor,
        scrollLeft: container.scrollLeft,
        scrollTop: container.scrollTop,
        pageX: getPageXOffset(paginatedLayout, lastLogicalCanvasWidth, zoomPage),
        canvasTop: lastRulerSize,
      };
      userZoom = zoom;
      // Paint once at the new scale so the spacer and canvas give the
      // container its new scroll range, then scroll and paint again.
      paint();
      const next = anchoredZoomScroll(before, {
        scale: scaleFactor,
        pageX: getPageXOffset(paginatedLayout, lastLogicalCanvasWidth, zoomPage),
        canvasTop: lastRulerSize,
      }, point);
      // At the start of the document there is nothing to keep in place, and
      // centring would open a page wider than the window past its first line.
      const atStart = !anchor && before.scrollLeft === 0 && before.scrollTop === 0;
      container.scrollLeft = atStart ? 0 : next.scrollLeft;
      container.scrollTop = atStart ? 0 : next.scrollTop;
      // The link popover is anchored in screen px that just moved.
      cursorLinkChangeCallback?.(undefined);
      paint();
    },
    getZoom: () => userZoom,
    getScaleFactor: () => scaleFactor,
    getFitScale: () => fitScale,
    onFitScaleChange: (cb: (scale: number) => void) => {
      fitScaleListeners.add(cb);
      return () => {
        fitScaleListeners.delete(cb);
      };
    },
    setFitHidesRulers: (hide: boolean) => {
      if (hide === fitHidesRulers) return;
      fitHidesRulers = hide;
      paint();
    },
    setViewMode: (mode: DocViewMode) => {
      if (mode === viewMode) return;
      relayoutInPlace(() => {
        viewMode = mode;
        leaveHeaderFooter();
        invalidateLayout();
      });
    },
    getViewMode: () => viewMode,
    setBottomRoom: (px: number) => {
      if (px === bottomRoom) return;
      bottomRoom = px;
      paint();
    },
    setReading: (next: boolean) => {
      if (next === reading) return;
      reading = next;
      docCanvas.setReadOnly(isViewOnly());
      if (next) {
        leaveHeaderFooter();
        selection.setRange(null);
        selectedImage = null;
        abortImageResizeDrag();
        // Blur first: it commits a composition in progress, which reading
        // mode would refuse.
        textEditor.blur();
      }
      textEditor.setReading(isViewOnly());
      render();
      for (const cb of [...readingListeners]) cb();
    },
    isReading: () => reading,
    onReadingChange: (cb: () => void) => {
      readingListeners.add(cb);
      return () => {
        readingListeners.delete(cb);
      };
    },
    startEditing: () => {
      if (readOnly) return;
      api.setReading(false);
      if (!caretInView) {
        const { left, top } = canvas.getBoundingClientRect();
        textEditor.placeCaretAt(
          left + (getTextLeft(
            paginatedLayout, lastLogicalCanvasWidth,
            pageAtY(paginatedLayout, (container.scrollTop + lastCanvasHeight / 4) / scaleFactor),
          ) + 1) * scaleFactor,
          top + lastCanvasHeight / 4,
        );
      }
      textEditor.focus();
    },
    getBlockType() {
      const block = doc.findBlock(cursor.position.blockId);
      if (!block) {
        return { type: 'paragraph' as BlockType };
      }
      return {
        type: block.type,
        headingLevel: block.headingLevel,
        listKind: block.listKind,
        listLevel: block.listLevel,
      };
    },
    getBlockStyle: () => {
      const block = doc.findBlock(cursor.position.blockId);
      if (!block) return {};
      // Report the *effective* style, not the raw one, for the same reason
      // `updateStyleToMatch` captures the resolved value: every block ever
      // written carries `DEFAULT_BLOCK_STYLE`'s spacing, so the toolbar's line
      // spacing control would read 1.5 on a paragraph the page actually paints
      // at Google's 1.15. A control that disagrees with the page is worse than
      // one that is merely limited.
      //
      // The contextual list zeroes are deliberately NOT folded in: a middle
      // bullet's resolved space-after is 0 only *because of its neighbours*,
      // and showing 0 in a picker would invite the user to write 0 as direct
      // formatting, which then survives the bullet being moved out of the run.
      // Same context the layout uses, or the line-spacing picker would report
      // `normal`'s 1.5 while the page paints 1.15 — and "Update to match"
      // would freeze the number nobody is looking at.
      return {
        ...block.style,
        ...effectiveBlockSpacing(block, docStore.getDocStyles(), DOCS_LAYOUT_OPTIONS),
      };
    },
    setBlockType(type: BlockType, opts?: { headingLevel?: HeadingLevel; listKind?: 'ordered' | 'unordered'; listLevel?: number }) {
      docStore.snapshot();
      // Every selected block, in one undo unit — see `applyBlockStyle` above.
      doc.batch(() => setBlocksType(doc, forEachBlockInSelection, type, opts));
      invalidateLayout();
      render();
      // The caret did not move but the block under it is a different type
      // now, so the Text style control would keep its old label until some
      // unrelated action fired the cursor-move callbacks. Same reason every
      // sibling mutation below notifies. See issue #792.
      notifyStyleApplied();
    },
    getDocStyles: () => docStore.getDocStyles(),
    setDocStyles(styles: DocStyles) {
      withNamedStyleChange(() => docStore.setDocStyles(styles));
    },
    updateStyleToMatch(styleId: StyleId) {
      const block = doc.findBlock(cursor.position.blockId);
      if (!block) return;
      // Capture the *computed* style at the caret (run style layered over the
      // current named-style defaults) so a redefine preserves values the run
      // inherited rather than reverting them to the built-in — e.g. updating a
      // Heading 1 already redefined to 30pt, after changing only its color,
      // must keep 30pt, not fall back to 20pt. Only character props are copied
      // below, so structural inline kinds (href / pageNumber / image) never
      // leak into a paragraph style.
      const s = getSelectionStyleImpl(true);
      // ...then keep only what this document actually redefined. Every property
      // the run did not set comes back out of the capture carrying the
      // *built-in's* value, and storing those turns nine inherited defaults into
      // authored overrides on behalf of a user who changed one thing. That is
      // not tidiness: `resolveStyleInline` spreads a document override last and
      // unconditionally on both surfaces, so freezing the captured `#434343`
      // repainted every Heading 3 at 1.43:1 on the dark page after a Bold
      // toggle — the exact inverted hierarchy `inlineDark` exists to remove.
      // Pruning is against the built-in only, so the 30 pt above survives; see
      // `omitBuiltinStyleDefaults`.
      const def: NamedStyleDef = omitBuiltinStyleDefaults(styleId, {
        inline: {
          bold: s.bold,
          italic: s.italic,
          underline: s.underline,
          strikethrough: s.strikethrough,
          fontSize: s.fontSize,
          fontFamily: s.fontFamily,
          color: s.color,
          backgroundColor: s.backgroundColor,
          superscript: s.superscript,
          subscript: s.subscript,
          // The four go together: an HWP import sizes the spacings for the scale and the faces.
          charScale: s.charScale,
          hangulFaces: s.hangulFaces,
          caps: s.caps,
          letterSpacing: s.letterSpacing,
          wordSpacing: s.wordSpacing,
        },
        // Spacing must be the *resolved* value, not the raw one, for the same
        // reason the inline half above is computed rather than read: a block
        // that never went through the store's materialize seam still carries
        // `DEFAULT_BLOCK_STYLE`'s 0 / 8 / 1.5. Reading that raw would redefine
        // Heading 1's space-before to 0 and its leading back to 1.5 across the
        // whole document — a CRDT write the lazy resolution can no longer
        // undo, so "Update to match" would be an undo button for this very fix.
        block: effectiveBlockSpacing(block, docStore.getDocStyles(), DOCS_LAYOUT_OPTIONS),
      });
      withNamedStyleChange(() => docStore.updateStyleDefinition(styleId, def));
    },
    resetNamedStyle(styleId: StyleId) {
      withNamedStyleChange(() => docStore.resetStyle(styleId));
    },
    resetAllNamedStyles() {
      withNamedStyleChange(() => docStore.resetAllStyles());
    },
    toggleList(kind: 'ordered' | 'unordered') {
      docStore.snapshot();
      // One undo unit — see `applyBlockStyle` above (issue #1045).
      doc.batch(() => toggleBlocksList(doc, forEachBlockInSelection, kind));
      invalidateLayout();
      render();
      // Toggling a bullet rewrites the block's type — a Heading 2 becomes a
      // `list-item`, so the Text style control's label is stale for exactly
      // the reason `setBlockType` above notifies. See issue #792.
      notifyStyleApplied();
    },
    indent() {
      const INDENT_STEP = 36;
      // Both stay *outside* the batch. The checkpoint because that is the
      // rule `withUndoUnit` establishes (issue #1045), and the caret flush
      // because `YorkieDocStore` drops non-history presence published from
      // within a batch — an in-batch flush would leave undo reversing to
      // whatever the throttled live publish last sent (#523).
      docStore.snapshot();
      recordCursorForHistory();
      // One gesture moves a whole subtree, so it is N `setBlockType` writes —
      // one Yorkie change and one `doc.history` entry each without this, and a
      // single Cmd+Z would leave the subtree half-moved, with a peer observing
      // the parent-at-child-level state #1050 exists to remove. The keyboard
      // twin `TextEditor.handleIndent` wraps the identical call.
      doc.batch(() => {
        applyListLevelChanges(1);
        forEachBlockInSelection((block) => {
          if (block.type === 'list-item') return;
          doc.applyBlockStyle(block.id, {
            marginLeft: (block.style.marginLeft ?? 0) + INDENT_STEP,
          });
        });
      });
      render();
      // `listLevel` / `marginLeft` are read back through `getBlockType()` /
      // `getBlockStyle()`, so notify for the same reason `toggleList` does
      // (and as the text-box editor's `indent` already does).
      notifyStyleApplied();
    },
    outdent() {
      const INDENT_STEP = 36;
      // Checkpoint and caret flush both outside the batch — see `indent`.
      docStore.snapshot();
      recordCursorForHistory();
      // One undo unit for the whole subtree — see `indent`. The keyboard twin
      // `TextEditor.handleOutdent` wraps the identical call.
      doc.batch(() => {
        applyListLevelChanges(-1);
        forEachBlockInSelection((block) => {
          if (block.type === 'list-item') return;
          const current = block.style.marginLeft ?? 0;
          if (current <= 0) return;
          doc.applyBlockStyle(block.id, {
            marginLeft: Math.max(0, current - INDENT_STEP),
          });
        });
      });
      render();
      notifyStyleApplied();
    },
    insertLink: (url: string) => {
      // The caret branch below inserts the URL as text, shifting every offset
      // after it. Toolbar/⌘K-driven, so no keydown cleared the image
      // selection; the style-only branches are harmless but clearing there
      // too keeps the rule "this API mutates → it clears first" unconditional.
      clearImageSelectionForMutation();
      if (selection.hasSelection() && selection.range) {
        // Record the caret + selection so undo restores them. Mirrors
        // applyStyleImpl: this direct toolbar/⌘K path bypasses the
        // text-editor's saveSnapshot hook, so without this undo would
        // collapse the selection (see #523).
        if ('setCursorForHistory' in docStore) {
          (docStore as {
            setCursorForHistory(
              pos: DocPosition,
              selection?: DocRange | null,
            ): void;
          }).setCursorForHistory(cursor.position, selection.range ?? null);
        }
        const range = selection.range;

        // Cell-range mode: apply to all cells in range (mirrors applyStyleImpl)
        if (range.tableCellRange) {
          const cellRange = range.tableCellRange;
          docStore.snapshot();
          // One store write per slice, so one undo unit for the whole
          // rectangle — exactly as `applyStyleImpl`'s cell-range arm does
          // (issue #1045).
          doc.batch(() => applyStyleToCellRange(cellRange, { href: url }));
          markDirty(range.tableCellRange.blockId);
          render();
          notifyStyleApplied();
          return;
        }

        // A selection covering exactly one link is what dragging over a
        // link now produces (`expandRangeForLinks` snaps a partial drag out
        // to the run's own bounds), so it must behave like the caret branch
        // below — a URL-derived display text follows the new URL instead of
        // going stale (#1038). Anything wider is a fresh span being linked.
        const covered = linkRunCoveringRange(doc, range);
        if (covered) {
          const caretOffset = rewriteLinkHrefInPlace(
            doc, covered.block, covered.run, url, () => docStore.snapshot(),
          );
          if (caretOffset !== undefined) {
            // The replacement resized the run, so the stored selection
            // would otherwise still describe the old text's extent.
            const rewritten = {
              anchor: { blockId: covered.block.id, offset: covered.run.start },
              focus: { blockId: covered.block.id, offset: caretOffset },
            };
            selection.setRange(rewritten);
            cursor.moveTo(rewritten.focus);
          }
          for (const id of dirtyBlockIdsForRange(doc, range)) markDirty(id);
          render();
          notifyStyleApplied();
          return;
        }

        docStore.snapshot();
        // One store write per block, so one undo unit for the whole span —
        // the same rule the cell-range arm above and `applyStyleImpl` follow
        // (issue #1045). A ⌘K over a select-all is the reachable case:
        // `linkRunCoveringRange` never matches a cross-block range, so this
        // is the arm it lands in. The snapshot stays outside the batch to
        // keep `TextEditor.withUndoUnit`'s ordering everywhere; here it costs
        // one unit either way, because `YorkieDocStore.snapshot()` is a no-op
        // and `MemDocStore.batch()` adopts a checkpoint a preceding
        // `snapshot()` left pending (see `memory.ts`). The caret branch below
        // keeps a *presence* write outside a batch for a load-bearing reason,
        // which is a different one.
        doc.batch(() => doc.applyInlineStyle(range, { href: url }));
        // Mark affected blocks as dirty (mirrors applyStyleImpl)
        for (const id of dirtyBlockIdsForRange(doc, range)) markDirty(id);
        render();
        notifyStyleApplied();
      } else {
        const pos = cursor.position;

        // Caret inside an existing link: update its href in place instead
        // of inserting the URL as a new link at the caret (#494).
        const block = doc.getBlock(pos.blockId);
        const link = block ? findLinkRunAt(block, pos.offset) : undefined;
        if (block && link) {
          // Same reason as the selection branch above: this path bypasses
          // the text-editor's saveSnapshot hook, so without it undo would
          // not restore the caret (a pre-existing gap here). It stays
          // *outside* the batch, unlike the snapshot: `YorkieDocStore`
          // holds a non-history presence write back while a batch is open,
          // so the pre-edit caret would never reach presence at all.
          if ('setCursorForHistory' in docStore) {
            (docStore as {
              setCursorForHistory(
                pos: DocPosition,
                selection?: DocRange | null,
              ): void;
            }).setCursorForHistory(cursor.position, null);
          }
          // A display text that is the old URL was never customised, so it
          // follows the new one; a custom label survives (#494/#580).
          const caretOffset = rewriteLinkHrefInPlace(doc, block, link, url, () =>
            docStore.snapshot(),
          );
          // Not optional: the caret can otherwise sit past the end of a
          // run the replacement shortened.
          if (caretOffset !== undefined) {
            cursor.moveTo({ blockId: block.id, offset: caretOffset });
          }
          // Cell block: mark the parent table block dirty (mirrors removeLink)
          const cellInfo = layout.blockParentMap.get(block.id);
          markDirty(cellInfo ? cellInfo.tableBlockId : block.id);
          render();
          notifyStyleApplied();
          return;
        }

        docStore.snapshot();
        doc.insertText(pos, url);
        const range = {
          anchor: { blockId: pos.blockId, offset: pos.offset },
          focus: { blockId: pos.blockId, offset: pos.offset + url.length },
        };
        doc.applyInlineStyle(range, { href: url });
        cursor.moveTo({ blockId: pos.blockId, offset: pos.offset + url.length });
        // Cell block: mark the parent table block dirty (mirrors removeLink)
        const cellInfo = layout.blockParentMap.get(pos.blockId);
        markDirty(cellInfo ? cellInfo.tableBlockId : pos.blockId);
        needsScrollIntoView = true;
        render();
      }
    },
    removeLink: () => {
      // Resolve the block — either a cell block (via blockParentMap) or a top-level block
      const block = doc.getBlock(cursor.position.blockId);
      if (!block) return;

      const link = findLinkRunAt(block, cursor.position.offset);
      if (!link) return;

      docStore.snapshot();
      const range = {
        anchor: { blockId: block.id, offset: link.start },
        focus: { blockId: block.id, offset: link.end },
      };
      doc.applyInlineStyle(range, NO_LINK);
      // Mark the containing block (or table block for cell blocks) as dirty
      const cellInfo = layout.blockParentMap.get(block.id);
      markDirty(cellInfo ? cellInfo.tableBlockId : block.id);
      render();
    },
    getLinkAtCursor: (): string | undefined => {
      const block = doc.getBlock(cursor.position.blockId);
      if (!block) return undefined;

      const inlines = block.inlines;

      let pos = 0;
      for (const inline of inlines) {
        const inlineEnd = pos + inline.text.length;
        if (cursor.position.offset >= pos && cursor.position.offset < inlineEnd) {
          return inline.style.href;
        }
        // Skip an empty-text href residue at the boundary — it must not
        // shadow an adjacent real link, matching findLinkRunAt's tie-break.
        if (
          cursor.position.offset === inlineEnd &&
          inline.text.length > 0 &&
          inline.style.href
        ) {
          return inline.style.href;
        }
        pos = inlineEnd;
      }
      return undefined;
    },
    getActiveSelection: () => {
      if (!selection.hasSelection() || !selection.range) return null;
      const r = selection.range;
      if (
        r.anchor.blockId === r.focus.blockId &&
        r.anchor.offset === r.focus.offset
      ) {
        return null;
      }
      // Return defensive copies — the editor mutates selection.range
      // in place as the user moves the caret, and callers (controllers
      // building a PendingDocsAnchor) need a stable snapshot.
      return {
        anchor: { blockId: r.anchor.blockId, offset: r.anchor.offset },
        focus: { blockId: r.focus.blockId, offset: r.focus.offset },
      };
    },
    getCursorScreenRect: () => {
      // Header/footer aware: the caret can live in either region, and the
      // body resolver answers undefined there. Callers (the link popover)
      // treat undefined as "no anchor" and give up silently, which is how
      // "Add link" / ⌘K came to be dead in a header or footer.
      const cursorPixel = resolveActiveCursorPixel(measureCanvasWidths().logical);
      if (!cursorPixel) return undefined;
      const { x, y, height } = docRectToScreen(
        { ...cursorPixel, width: 0 },
        canvas.getBoundingClientRect(),
        container.scrollTop,
        scaleFactor,
      );
      return { x, y, height };
    },
    getSelectionScreenRect: () => {
      const rects = selection.getSelectionRects(
        paginatedLayout, layout, measurer, measureCanvasWidths().logical,
      );
      if (rects.length === 0) return undefined;
      const x = Math.min(...rects.map((r) => r.x));
      const y = Math.min(...rects.map((r) => r.y));
      return docRectToScreen(
        {
          x,
          y,
          width: Math.max(...rects.map((r) => r.x + r.width)) - x,
          height: Math.max(...rects.map((r) => r.y + r.height)) - y,
        },
        canvas.getBoundingClientRect(),
        container.scrollTop,
        scaleFactor,
      );
    },
    requestLink: () => {
      textEditor?.onLinkRequest?.();
    },
    onLinkRequest: (cb: () => void) => {
      if (textEditor) textEditor.onLinkRequest = cb;
    },
    onCursorLinkChange: (cb: (info: { href: string; rect: { x: number; y: number; width: number; height: number } } | undefined) => void) => {
      cursorLinkChangeCallback = cb;
    },
    requestFind: () => {
      textEditor?.onFindRequest?.();
    },
    onFindRequest: (cb: () => void) => {
      if (textEditor) textEditor.onFindRequest = cb;
    },
    onFindReplaceRequest: (cb: () => void) => {
      if (textEditor) textEditor.onFindReplaceRequest = cb;
    },
    onFindStepRequest: (cb: (direction: 1 | -1) => void) => {
      if (textEditor) textEditor.onFindStepRequest = cb;
    },
    onFontSizeStepRequest: (cb: (delta: number) => void) => {
      if (textEditor) textEditor.onFontSizeStepRequest = cb;
    },
    setSearchMatches: (matches: SearchMatch[], activeIndex: number) => {
      searchMatches = matches;
      activeMatchIndex = activeIndex;
      render();

      // Scroll active match into view
      if (activeIndex >= 0 && activeIndex < matches.length) {
        const match = matches[activeIndex];
        const logicalCw = measureCanvasWidths().logical;
        const rects = computeSelectionRects(
          { anchor: { blockId: match.blockId, offset: match.startOffset }, focus: { blockId: match.blockId, offset: match.endOffset } },
          paginatedLayout,
          layout,
          measurer,
          logicalCw,
        );
        if (rects.length > 0) {
          const matchTop = rects[0].y * scaleFactor;
          const matchBottom = (rects[rects.length - 1].y + rects[rects.length - 1].height) * scaleFactor;
          const viewportTop = container.scrollTop;
          // The canvas height paint() just measured, rulers excluded.
          const viewportHeight = lastCanvasHeight;
          const scrollMargin = 60;

          if (matchBottom > viewportTop + viewportHeight - scrollMargin) {
            container.scrollTop = matchTop - viewportHeight / 3;
          } else if (matchTop < viewportTop + scrollMargin) {
            container.scrollTop = Math.max(0, matchTop - viewportHeight / 3);
          }

          // Zoomed wider than the viewport: bring the match in sideways too.
          const viewportWidth = (container.parentElement ?? container)
            .getBoundingClientRect().width;
          const matchLeft = rects[0].x * scaleFactor;
          const matchRight = matchLeft + rects[0].width * scaleFactor;
          const viewportLeft = container.scrollLeft;
          if (
            matchRight > viewportLeft + viewportWidth ||
            matchLeft < viewportLeft
          ) {
            container.scrollLeft = Math.max(0, matchLeft - viewportWidth / 3);
          }
        }
      }
    },
    setSpellSession: (session: SpellSession | null) => {
      spellSession = session;
      // Clear stale hit-test rects so callers that read
      // getSpellErrorRects() before the next render don't see rects
      // from the previous session.
      lastSpellErrorRects = [];
      render();
    },
    getSpellErrorRects: () => lastSpellErrorRects,
    setSpellCheckEnabled: (enabled: boolean) => {
      spellEnabled = enabled;
      if (enabled) {
        scheduleSpellRecheck();
      } else {
        if (spellTimer) {
          clearTimeout(spellTimer);
          spellTimer = null;
        }
        if (spellSession) spellSession.errors = [];
        renderPaintOnly();
      }
    },
    positionAtClientPoint: (
      clientX: number,
      clientY: number,
    ): { blockId: string; offset: number } | undefined => positionAt(clientX, clientY, true),
    getSpellErrorAt: (clientX: number, clientY: number): SpellError | undefined => {
      if (!spellSession) return undefined;
      // CARET semantics here, deliberately not the strict naming ones: a
      // right-click a pixel off a word must still find that word's error, and
      // the strict test would refuse it. `positionAtClientPoint` is the naming
      // API and refuses; this one asks the same question the click handlers do.
      const hit = positionAt(clientX, clientY, false);
      if (!hit) return undefined;
      return spellSession.errorAt(hit.blockId, hit.offset);
    },
    getSpellSuggestions: async (word: string): Promise<string[]> => {
      if (!spellSession) return [];
      try {
        return await spellSession.router.suggest(word);
      } catch {
        return [];
      }
    },
    applySpellSuggestion: (err: SpellError, replacement: string): void => {
      if (!spellSession || isViewOnly()) return;
      // The correction can be a different length than the word it replaces,
      // so it shifts every offset after it — including a click-selected
      // image's. No keydown precedes this call to have cleared it.
      clearImageSelectionForMutation();
      // replace() snapshots (undo) then deletes+inserts the correction.
      spellSession.replace(doc, err, replacement);
      // Drop the replaced error synchronously before render() so that
      // computeSelectionRects is not called with its now-stale `end`
      // offset (which can be out-of-range when the correction is
      // shorter than the original word).
      spellSession.errors = spellSession.errors.filter((e) => e !== err);
      cursor.moveTo({ blockId: err.blockId, offset: err.start + replacement.length });
      markDirty(err.blockId);
      invalidateLayout();
      render();
      void runSpellRecheck();
    },
    copy: (): void => {
      // Focus the hidden textarea so the browser routes the execCommand
      // to it; the existing textarea 'copy' listener (handleCopy) then
      // writes the rich + plain clipboard data via ClipboardEvent.clipboardData.
      textEditor?.copySelection();
    },
    cut: (): void => {
      textEditor?.focus();
      document.execCommand('cut');
    },
    paste: async (): Promise<void> => {
      if (!textEditor) return;
      // Try navigator.clipboard.read() for rich HTML content first.
      try {
        if (navigator.clipboard && 'read' in navigator.clipboard) {
          const items = await navigator.clipboard.read();
          let html: string | undefined;
          let text: string | undefined;
          for (const item of items) {
            if (item.types.includes('text/html') && html === undefined) {
              try {
                const blob = await item.getType('text/html');
                html = await blob.text();
              } catch { /* type unavailable */ }
            }
            if (item.types.includes('text/plain') && text === undefined) {
              try {
                const blob = await item.getType('text/plain');
                text = await blob.text();
              } catch { /* type unavailable */ }
            }
          }
          if (html !== undefined || text !== undefined) {
            textEditor.pasteContent({ html, text });
            return;
          }
        }
      } catch { /* Clipboard API blocked or unavailable */ }
      // Fallback: navigator.clipboard.readText()
      try {
        const text = await navigator.clipboard.readText();
        if (text) textEditor.pasteContent({ text });
      } catch { /* Clipboard blocked — no-op */ }
    },
    setCommentMarkers: (markers: CommentMarker[]) => {
      // Clone so callers can keep their own list (e.g. memoize the
      // marker array between renders) without our cached rect pass
      // observing later mutations.
      commentMarkers = markers.map((m) => ({
        id: m.id,
        anchor: { blockId: m.anchor.blockId, offset: m.anchor.offset },
        focus: { blockId: m.focus.blockId, offset: m.focus.offset },
      }));
      render();
    },
    setFieldMarks: (ranges: TextRange[]) => {
      fieldMarks = ranges;
      render();
    },
    getCommentMarkerAt: (clientX: number, clientY: number) => {
      const { x, y } = clientToDocCoords(clientX, clientY);
      return findMarkerAt(commentMarkerRects, x, y);
    },
    clearSearchMatches: (moveCursorToActive?: boolean) => {
      // Move cursor to the active match position before clearing (Google Docs behavior)
      if (moveCursorToActive && activeMatchIndex >= 0 && activeMatchIndex < searchMatches.length) {
        const match = searchMatches[activeMatchIndex];
        cursor.moveTo({ blockId: match.blockId, offset: match.startOffset });
        selection.setRange({
          anchor: { blockId: match.blockId, offset: match.startOffset },
          focus: { blockId: match.blockId, offset: match.endOffset },
        });
      }
      searchMatches = [];
      activeMatchIndex = -1;
      render();
    },
    insertTable: (rows: number, cols: number) => {
      // Splits the caret's block and inserts blocks around it; an image
      // selection measured against the old offsets would survive as a lie.
      clearImageSelectionForMutation();
      docStore.snapshot();
      const pos = cursor.position;
      const cellInfo = layout.blockParentMap.get(pos.blockId);

      if (cellInfo) {
        // Nesting has a ceiling — the depth the CRDT readers stop descending
        // at. Checked *before* the split so a refused insert leaves the
        // document exactly as it was rather than a stray empty paragraph.
        if (doc.tableNestingDepth(pos.blockId) >= MAX_TABLE_NESTING_DEPTH) {
          return;
        }

        // Split the current block at the cursor so trailing text moves
        // below the new table (matches the top-level insertion flow).
        const cellBlock = doc.getBlock(pos.blockId);
        const cellBlockLen = getBlockTextLength(cellBlock);
        if (pos.offset > 0 && pos.offset < cellBlockLen) {
          doc.splitBlock(pos.blockId, pos.offset);
        }

        // Cursor is inside a table cell — insert nested table
        const innerBlock = doc.insertTableInCell(pos.blockId, rows, cols);
        const firstCellBlock = innerBlock.tableData!.rows[0].cells[0].blocks[0];
        cursor.moveTo({ blockId: firstCellBlock.id, offset: 0 });
        invalidateLayout();
        render();
        return;
      }

      // Top-level table insertion (existing logic)
      const block = doc.getBlock(pos.blockId);
      const blockLen = getBlockTextLength(block);

      // Split the current block at the cursor so text after the cursor
      // becomes a separate paragraph below the table.
      if (pos.offset > 0 && pos.offset < blockLen) {
        doc.splitBlock(pos.blockId, pos.offset);
      }

      const table = createTableBlock(rows, cols);
      const tableId = table.id;
      doc.insertBlockAfter(pos.blockId, table);

      // Ensure a paragraph exists after the table so the cursor can escape.
      const tableIndex = doc.getBlockIndex(tableId);
      doc.ensureBlockAfter(tableIndex);

      const tableBlock = doc.getBlock(tableId);
      const firstCellBlock = tableBlock.tableData!.rows[0].cells[0].blocks[0];
      cursor.moveTo({ blockId: firstCellBlock.id, offset: 0 });
      invalidateLayout();
      render();
    },
    deleteTable: () => {
      const cellInfo = doc.blockParentMap.get(cursor.position.blockId);
      if (!cellInfo) return;
      // Removes whole blocks, so an image selection naming one of them (or
      // measured against offsets the removal shifts) becomes a lie. Cleared
      // after the guard so a no-op call leaves the selection alone.
      clearImageSelectionForMutation();
      const tableBlockId = cellInfo.tableBlockId;
      docStore.snapshot();

      // Check if this table is itself nested inside a cell
      const parentCellInfo = doc.blockParentMap.get(tableBlockId);
      if (parentCellInfo) {
        // Nested table — remove from parent cell's blocks
        const cursorBlockId = doc.deleteTableInCell(tableBlockId);
        cursor.moveTo({ blockId: cursorBlockId, offset: 0 });
      } else {
        // Top-level table (existing logic). Re-home within the active context
        // (body / header / footer) so deleting a header/footer table keeps the
        // caret in that region.
        const blockIndex = doc.getBlockIndex(tableBlockId);
        doc.deleteBlock(tableBlockId);
        // Move cursor to nearest block
        const blocks = doc.getContextBlocks();
        if (blocks.length > 0) {
          const newIndex = Math.min(blockIndex, blocks.length - 1);
          cursor.moveTo({ blockId: blocks[newIndex].id, offset: 0 });
        }
      }
      invalidateLayout();
      render();
    },
    isInTable: () => doc.blockParentMap.has(cursor.position.blockId),
    getCellAddress: (): CellAddress | undefined => {
      const cellInfo = doc.blockParentMap.get(cursor.position.blockId);
      if (!cellInfo) return undefined;
      return { rowIndex: cellInfo.rowIndex, colIndex: cellInfo.colIndex };
    },
    insertTableRow: (above: boolean) => {
      const cellInfo = doc.blockParentMap.get(cursor.position.blockId);
      if (!cellInfo) return;
      clearImageSelectionForMutation();
      docStore.snapshot();
      const idx = above ? cellInfo.rowIndex : cellInfo.rowIndex + 1;
      doc.insertRow(cellInfo.tableBlockId, idx);
      invalidateLayout();
      render();
    },
    deleteTableRow: () => {
      const cellInfo = doc.blockParentMap.get(cursor.position.blockId);
      if (!cellInfo) return;
      clearImageSelectionForMutation();
      docStore.snapshot();
      const tableBlockId = cellInfo.tableBlockId;
      doc.deleteRow(tableBlockId, cellInfo.rowIndex);
      // Re-home cursor if the deleted row was the last one
      const td = doc.getBlock(tableBlockId).tableData;
      if (td) {
        const newRow = Math.min(cellInfo.rowIndex, td.rows.length - 1);
        const newCellBlock = td.rows[newRow].cells[cellInfo.colIndex].blocks[0];
        cursor.moveTo({ blockId: newCellBlock.id, offset: 0 });
      }
      invalidateLayout();
      render();
    },
    insertTableColumn: (left: boolean) => {
      const cellInfo = doc.blockParentMap.get(cursor.position.blockId);
      if (!cellInfo) return;
      clearImageSelectionForMutation();
      docStore.snapshot();
      const idx = left ? cellInfo.colIndex : cellInfo.colIndex + 1;
      doc.insertColumn(cellInfo.tableBlockId, idx);
      invalidateLayout();
      render();
    },
    deleteTableColumn: () => {
      const cellInfo = doc.blockParentMap.get(cursor.position.blockId);
      if (!cellInfo) return;
      clearImageSelectionForMutation();
      docStore.snapshot();
      const tableBlockId = cellInfo.tableBlockId;
      doc.deleteColumn(tableBlockId, cellInfo.colIndex);
      // Re-home cursor if the deleted column was the last one
      const td = doc.getBlock(tableBlockId).tableData;
      if (td) {
        const newCol = Math.min(cellInfo.colIndex, td.columnWidths.length - 1);
        const newCellBlock = td.rows[cellInfo.rowIndex].cells[newCol].blocks[0];
        cursor.moveTo({ blockId: newCellBlock.id, offset: 0 });
      }
      invalidateLayout();
      render();
    },
    mergeTableCells: (range: CellRange) => {
      const cellInfo = doc.blockParentMap.get(cursor.position.blockId);
      if (!cellInfo) return;
      clearImageSelectionForMutation();
      docStore.snapshot();
      const tableBlockId = cellInfo.tableBlockId;
      doc.mergeCells(tableBlockId, range);
      // Move cursor to top-left cell of merged range
      const td = doc.getBlock(tableBlockId).tableData!;
      const topLeftBlock = td.rows[range.start.rowIndex].cells[range.start.colIndex].blocks[0];
      cursor.moveTo({ blockId: topLeftBlock.id, offset: 0 });
      invalidateLayout();
      render();
    },
    splitTableCell: () => {
      const cellInfo = doc.blockParentMap.get(cursor.position.blockId);
      if (!cellInfo) return;
      clearImageSelectionForMutation();
      docStore.snapshot();
      doc.splitCell(cellInfo.tableBlockId, { rowIndex: cellInfo.rowIndex, colIndex: cellInfo.colIndex });
      invalidateLayout();
      render();
    },
    getTableMergeContext: () =>
      computeTableMergeContext(doc, doc.blockParentMap, cursor.position, selection.range),
    applyTableCellStyle: (style: Partial<CellStyle>) => {
      // Snapshot moved inside each branch so the single-cell path takes it
      // *after* its `!cellInfo` guard — a call with the caret outside a table
      // wrote nothing but still burned an undo step (see `deleteTable`, which
      // states the convention every other table method here follows).
      //
      // The cell-range branch below is not in that shape and is not made so
      // here: it has no guard to snapshot after, and `doc.applyCellStyle`
      // throws `Block not found` on a stale `cr.blockId` once the snapshot is
      // already pushed. That hazard predates this change and is shared with
      // `applyStyleToCellRange`, which the inline-style path reaches with the
      // same range; fixing it in one place only would leave the pair
      // inconsistent, so it is left for a change that covers both.
      if (selection.range?.tableCellRange) {
        const cr = selection.range.tableCellRange;
        docStore.snapshot();
        const minR = Math.min(cr.start.rowIndex, cr.end.rowIndex);
        const maxR = Math.max(cr.start.rowIndex, cr.end.rowIndex);
        const minC = Math.min(cr.start.colIndex, cr.end.colIndex);
        const maxC = Math.max(cr.start.colIndex, cr.end.colIndex);
        // One write per cell, so one undo unit for the rectangle: a cell
        // border or background applied to a table bigger than Yorkie's
        // 50-entry undo cap otherwise stranded the earliest cells for good
        // (issue #1045).
        doc.batch(() => {
          for (let r = minR; r <= maxR; r++) {
            for (let c = minC; c <= maxC; c++) {
              doc.applyCellStyle(cr.blockId, { rowIndex: r, colIndex: c }, style);
            }
          }
        });
        markDirty(cr.blockId);
        render();
        return;
      }
      // Single cell
      const cellInfo = doc.blockParentMap.get(cursor.position.blockId);
      if (!cellInfo) return;
      docStore.snapshot();
      doc.applyCellStyle(cellInfo.tableBlockId, { rowIndex: cellInfo.rowIndex, colIndex: cellInfo.colIndex }, style);
      markDirty(cellInfo.tableBlockId);
      render();
    },
    insertImage: (
      src: string,
      width: number,
      height: number,
      opts?: { alt?: string; originalWidth?: number; originalHeight?: number; position?: { blockId: string; offset: number } },
    ) => {
      // Not `isViewOnly()`: a picture chosen while editing may finish uploading
      // after Done, and dropping it then would lose it without a word.
      if (readOnly) return;
      // If an explicit position was captured at drop/paste time, move
      // the cursor there before inserting so an async upload that
      // finishes after the user moved the caret still lands at the
      // original location.
      if (opts?.position) {
        cursor.moveTo(opts.position);
      }
      // Clamp the displayed width to the page's content width so a
      // 4000px screenshot pasted into an 8.5" page doesn't punch past
      // the right margin. Aspect ratio is preserved by
      // `clampImageToWidth`. Most insert paths (toolbar / DnD / paste
      // / URL insert) want this clamp by default; callers with a
      // pre-sized image can pass width <= maxWidth and it's a no-op.
      const pageSetup = resolvePageSetup(doc.document.pageSetup);
      const widths = contentWidths(doc.document.blocks, pageSetup);
      let top = cursor.position.blockId;
      // Bounded: a malformed map can hold a cycle.
      for (let depth = 0; depth < MAX_TABLE_NESTING_DEPTH; depth++) top = doc.blockParentMap.get(top)?.tableBlockId ?? top;
      const maxWidth = typeof widths === 'number'
        ? widths : widths[doc.document.blocks.findIndex(({ id }) => id === top)] ?? textWidth(pageSetup);
      const clamped = clampImageToWidth(width, height, maxWidth);
      const displayWidth = clamped.width;
      const displayHeight = clamped.height;

      const pos = cursor.position;
      const imageData: ImageData = {
        src,
        width: displayWidth,
        height: displayHeight,
        ...(opts?.alt !== undefined ? { alt: opts.alt } : {}),
        ...(opts?.originalWidth !== undefined ? { originalWidth: opts.originalWidth } : {}),
        ...(opts?.originalHeight !== undefined ? { originalHeight: opts.originalHeight } : {}),
      };
      pending.clear();
      // Inserting an inline shifts every offset after it, so a prior image
      // selection would name the wrong slot — and the newly inserted image
      // is not selected either (matching the toolbar/DnD insert today).
      clearImageSelectionForMutation();
      docStore.snapshot();
      // `insertImageInline` routes through the block-helpers path for both
      // top-level blocks and cells, so it works inside tables without
      // special-casing. Non-collapsed selection replacement is deferred
      // until the drag/paste wiring lands in Milestone 4.
      doc.insertImageInline(pos.blockId, pos.offset, {
        text: '\uFFFC',
        style: { image: imageData },
      });
      // Advance the caret past the image so the user can keep typing
      // after the insert, mirroring `insertPageNumber`'s cursor handling.
      cursor.moveTo({ blockId: pos.blockId, offset: pos.offset + 1 });
      markDirty(pos.blockId);
      invalidateLayout();
      needsScrollIntoView = true;
      render();
    },
    selectImageAt: (blockId: string, offset: number) => {
      // Callers pass a coordinate they read earlier (a context-menu hit test),
      // so the block may already be gone; `getBlock` would throw here.
      const block = doc.findBlock(blockId);
      if (!block) return;
      if (!findImageAtOffset(block, offset)) return;
      selectImageInline(blockId, offset);
      render();
    },
    clearImageSelection: clearImageSelectionForMutation,
    getSelectedImage: () => {
      if (!selectedImage) return null;
      // `findBlock`, not `getBlock`: the selection is a coordinate that can
      // outlive its block (a remote edit, or a mutation entry point that did
      // not clear it), and `getBlock` throws on a missing id — the same
      // hardening `imageSelectionProvider` got.
      const block = doc.findBlock(selectedImage.blockId);
      if (!block) return null;
      const data = findImageAtOffset(block, selectedImage.offset);
      if (!data) return null;
      return {
        data,
        blockId: selectedImage.blockId,
        offset: selectedImage.offset,
      };
    },
    updateSelectedImage: (patch: Partial<ImageData>) => {
      if (isViewOnly()) return;
      if (!selectedImage) return;
      // See `getSelectedImage` — a stale selection must return, not throw.
      const block = doc.findBlock(selectedImage.blockId);
      if (!block) return;
      const current = findImageAtOffset(block, selectedImage.offset);
      if (!current) return;
      // Field-level merge: preserve any ImageData fields the caller did
      // not touch. Shallow merge is correct because ImageData is flat.
      const merged: ImageData = { ...current, ...patch };
      docStore.snapshot();
      doc.applyInlineStyle(
        {
          anchor: { blockId: selectedImage.blockId, offset: selectedImage.offset },
          focus: { blockId: selectedImage.blockId, offset: selectedImage.offset + 1 },
        },
        { image: merged },
      );
      markDirty(selectedImage.blockId);
      invalidateLayout();
      render();
    },
    onImageFileDrop: (cb: ((file: File, position: { blockId: string; offset: number }) => void) | null) => {
      imageFileDropCallback = cb;
      if (textEditor) {
        // Wire the clipboard path through TextEditor's paste handler.
        // `setImageFilePasteHandler` is installed below alongside
        // `imageKeyHandler`; it checks for image files on the clipboard
        // first and only falls through to the existing text-paste flow
        // when none are present.
        textEditor.imageFilePasteHandler = cb;
      }
    },
    onLargePaste: (cb: (() => () => void) | null) => {
      largePasteCallback = cb;
      if (textEditor) textEditor.largePasteHandler = cb;
    },
    insertFootnote: () => {
      if (isViewOnly()) return;
      textEditor?.insertFootnote();
    },
    insertPageNumber: () => {
      if (!textEditor) return;
      const ctx = textEditor.getEditContext();
      if (ctx !== 'header' && ctx !== 'footer') return;
      // Inserts a character, shifting the offsets a body image selection is
      // measured in. Toolbar-driven, so no keydown cleared it.
      clearImageSelectionForMutation();
      docStore.snapshot();
      doc.insertText(cursor.position, '#');
      doc.applyInlineStyle(
        {
          anchor: { blockId: cursor.position.blockId, offset: cursor.position.offset },
          focus: { blockId: cursor.position.blockId, offset: cursor.position.offset + 1 },
        },
        { pageNumber: true },
      );
      cursor.moveTo({ blockId: cursor.position.blockId, offset: cursor.position.offset + 1 });
      needsScrollIntoView = true;
      render();
    },
    getEditContext: () => textEditor?.getEditContext() ?? 'body',
    onEditContextChange: (cb: (context: EditContext) => void) => {
      textEditor?.onEditContextChange(cb);
    },
    // Menus and dialogs hand focus back here; reading has no use for it.
    focus: () => {
      if (!reading) textEditor?.focus();
    },
    validateCursorPosition,
    restoreLocalCursor: (cursorPos, range) => {
      if (cursorPos && doc.findBlock(cursorPos.blockId)) {
        const block = doc.getBlock(cursorPos.blockId);
        // Carry the affinity: this runs on every remote change with a
        // freshly resolved position, so dropping it here would undo the
        // anchor round-trip and re-collapse the caret onto the previous
        // visual line at a wrap boundary. `moveTo` reads it off the
        // position and defaults it when absent.
        cursor.moveTo({
          ...cursorPos,
          offset: Math.min(cursorPos.offset, getBlockTextLength(block)),
        });
      }
      selection.setRange(range ?? null);
    },
    onCompositionStart: (cb) => textEditor?.onCompositionStart(cb),
    onCompositionEnd: (cb) => textEditor?.onCompositionEnd(cb),
    updateCompositionStartPosition: (pos) => {
      textEditor?.setCompositionStartPosition(pos);
    },
    isComposing: () => textEditor?.isComposing() ?? false,
    resetAfterDocumentReplace: () => {
      // The whole document was swapped out (import / replace content), so the
      // block the image selection names is very likely gone. Assigned rather
      // than routed through `clearImageSelectionForMutation()`: this runs
      // before `doc.refresh()` and the layout invalidation, so rendering here
      // would paint the new document through the old layout.
      selectedImage = null;
      // Not a bare `imageResizeDrag = null`: that would leave the drag's
      // document-level move/up listeners installed and the canvas stuck on the
      // resize cursor, so the next `mouseup` anywhere would run the commit path
      // against the replaced document.
      abortImageResizeDrag();
      pending.clear();
      doc.refresh();
      textEditor?.setEditContext('body');
      layoutCache = undefined;
      const firstBlock = doc.document.blocks[0];
      if (firstBlock) {
        cursor.moveTo({ blockId: firstBlock.id, offset: 0 });
      }
      selection.setRange(null);
      needsScrollIntoView = true;
      render();
    },
    isDisposed: () => disposed,
    dispose: () => {
      // Neuter first, and unconditionally: `readOnly` is baked into this
      // editor at construction, so an editor built while the session could
      // still write stays writable for as long as anyone holds it. The host
      // rebuilds the editor when the role drops to viewer and disposes this
      // one, but an async continuation captured before the downgrade (an
      // image upload in flight, a clipboard read) resumes on this object and
      // would otherwise write through a permission the session no longer
      // has. Disposal is the only moment the host can revoke it.
      //
      // Three things have to be revoked, not one, because a stale holder can
      // reach the document by three different routes: the api's own mutating
      // members (`neuterMutations`), the live handles `getStore()`/`getDoc()`
      // hand out (setting `disposed` is what kills those — `revocableStore`
      // reads it, so even a handle captured before now goes dead), and —
      // inside `TextEditor` — `pasteContent`, which `EditorAPI.paste()`
      // reaches on the captured text editor after its clipboard `await` and
      // so never passes back through `api` at all (that one is
      // `this.disposed` in `text-editor.ts`, set by `textEditor.dispose()`
      // below).
      disposed = true;
      neuterMutations(api);
      peerCursors = [];
      cursorMoveCallbacks.clear();
      lastPeerPixels = [];
      selectedImage = null;
      imageResizeDrag = null;
      imageFileDropCallback = null;
      largePasteCallback = null;
      ruler.dispose();
      cursor.dispose();
      textEditor?.dispose();
      container.removeEventListener('mousedown', handleImageMouseDown, { capture: true });
      container.removeEventListener('touchstart', handleImageTouchStart, { capture: true });
      container.removeEventListener('touchmove', handleImageTouchMove);
      container.removeEventListener('touchend', handleImageResizeMouseUp);
      container.removeEventListener('touchcancel', handleImageTouchCancel);
      touchHandles.dispose();
      readingListeners.clear();
      container.removeEventListener('dragover', handleImageDragOver);
      container.removeEventListener('drop', handleImageDrop);
      document.removeEventListener('mousemove', handleImageResizeMouseMove);
      document.removeEventListener('mouseup', handleImageResizeMouseUp);
      container.removeEventListener('scroll', handleScroll);
      container.removeEventListener('contextmenu', handleEditorContextMenu);
      document.removeEventListener('transitionend', handleTransitionEnd);
      fontsDisposed = true;
      fontsTarget?.removeEventListener('loadingdone', handleFontsLoaded);
      // Release this editor's measurer caches so the module-level knownCaches
      // registry doesn't retain them for the process lifetime.
      disposeMeasureCache(measurer);
      if (spellTimer) {
        clearTimeout(spellTimer);
        spellTimer = null;
      }
      spellSession = null;
      resizeObserver.disconnect();
      canvas.remove();
    },
    _setSelectionForTest: (range) => {
      selection.setRange(range);
      // Keep the focus's own affinity — the caret and the selection focus
      // are the same point, so a test that sets a wrap-boundary focus gets
      // a caret that reads it the same way production would.
      if (range) cursor.moveTo(range.focus);
    },
    _setEditContextForTest: (ctx, pageIndex) => {
      textEditor?.setEditContext(ctx);
      if (pageIndex !== undefined) {
        textEditor?.setHFActivePageIndex(pageIndex);
      }
    },
    _getCursorForTest: () => ({ ...cursor.position }),
  };

  // View-only mode: neutralize every mutating command at the public API
  // boundary. TextEditor's per-handler guards already block pointer /
  // keyboard / clipboard events, but the programmatic EditorAPI (e.g.
  // paste, applyStyle, table ops) is reachable by any holder of `api`, so
  // gate it here too. Keep this allowlist in sync when adding mutating
  // methods. Read-only is not merely a convenience in front of a server
  // check: the Yorkie auth webhook that would be that check ships in
  // shadow mode unless `YORKIE_AUTH_WEBHOOK_ENFORCE=true`, so in a stock
  // deployment this is the write boundary for a viewer share token. See
  // `store/read-only.ts` and `docs/design/sharing.md`.
  //
  // The allowlist neuters members of `api` itself. The two accessors that
  // hand out live handles are covered upstream of it rather than in it:
  // `getStore()` and `getDoc()` are both backed by `readOnlyDocStore` under
  // `readOnly`, so their mutators are already dead by the time this runs
  // (#989). That split is deliberate — a list of names cannot guard an
  // object it merely returns, and adding them here would have looked like
  // it did. Disposal covers the same two the same way — `revocableDocStore`
  // turns into a `readOnlyDocStore` the moment `disposed` flips — rather
  // than by adding names here.
  if (readOnly) {
    neuterMutations(api);
  }

  return api;
}
