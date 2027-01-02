// Model
export type {
  Document,
  Block,
  BlockType,
  HeadingLevel,
  Inline,
  BlockStyle,
  BlockMarker,
  InlineStyle,
  ImageData,
  ImageFloat,
  DocPosition,
  DocRange,
  PageSetup,
  PageMargins,
  PaperSize,
  TableData,
  TableRow,
  TableCell,
  CellStyle,
  BorderStyle,
  CellAddress,
  CellRange,
  BlockCellInfo,
  TableCellRange,
  HeaderFooter,
  Footnote,
  Footnotes,
  FootnoteFormat,
} from './model/types.js';
export {
  DEFAULT_BLOCK_STYLE,
  DEFAULT_INLINE_STYLE,
  CLEAR_INLINE_STYLE,
  DEFAULT_PAGE_SETUP,
  PAPER_SIZES,
  MIN_CONTENT_PX,
  LIST_INDENT_PX,
  UNORDERED_MARKERS,
  ORDERED_FORMATS,
  createBlock,
  createEmptyBlock,
  generateBlockId,
  getBlockText,
  getBlockTextLength,
  inlineStylesEqual,
  isStructuralInline,
  besideStyle,
  normalizeStyleClears,
  normalizeCellStyleClears,
  resolvePageSetup,
  getEffectiveDimensions,
  normalizeBlockStyle,
  DEFAULT_CELL_STYLE,
  DEFAULT_BORDER_STYLE,
  createTableBlock,
  createTableCell,
  getCellText,
  DEFAULT_HEADER_MARGIN_FROM_EDGE,
} from './model/types.js';

// Yorkie Tree attribute codec for block style. Shared by the editor store
// (`YorkieDocStore`) and the backend's `docs-tree.ts` so both writers encode
// the same attributes and either reader can invert the other's output.
export {
  BLOCK_ALIGNMENTS,
  BLOCK_STYLE_NUMERIC_FIELDS,
  BLOCK_STYLE_FLAGS,
  isPageOrientation,
  TABLE_ROW_FLAGS,
  serializeRowFlags,
  parseRowFlags,
  parseAnchorHeight,
  parseCellLayout,
  AUTHORED_SPACING_ATTRS,
  AUTHORED_SPACING_FIELDS,
  isBlockAlignment,
  serializeBlockStyleAttrs,
  parseBlockStyleAttrs,
  MARKER_ATTRS,
  serializeMarkerAttrs,
  parseMarkerAttrs,
  serializeMarginFromEdgeAttrs,
  parseMarginFromEdgeAttr,
} from './model/crdt-attrs.js';
export {
  docsTreeToDocument,
  parseBorderStyle,
  treeNodeToBlock,
} from './model/crdt-tree.js';
export type { DocsTreeNode } from './model/crdt-tree.js';
export type { StyleId, NamedStyleDef, DocStyles, BlockSpacing, BlockSpacingContext, StyleSurface } from './model/named-styles.js';
export {
  BUILTIN_STYLES,
  STYLE_IDS,
  blockStyleId,
  resolveStyleInline,
  resolveStyleBlock,
  sanitizeDocStyles,
  omitBuiltinStyleDefaults,
  effectiveBlockSpacing,
  STYLE_OWNED_SPACING_DEFAULTS,
  STYLE_OWNED_SPACING_MARKERS,
  markAuthoredSpacing,
  clearAuthoredSpacing,
  materializeBlockSpacing,
  rematerializeDocSpacing,
} from './model/named-styles.js';
export { MAX_LIST_LEVEL, normalizeListLevel } from './model/list-level.js';
export { MAX_ROW_HEIGHT, normalizeRowHeight } from './model/row-height.js';
export { MAX_TABLE_NESTING_DEPTH } from './model/table-nesting.js';
export {
  MAX_FONT_SIZE,
  MAX_LINE_HEIGHT,
  MAX_CELL_PADDING,
  MAX_IMAGE_SIZE,
  MAX_TABLE_SPAN,
  MAX_TABLE_COLUMNS,
  MAX_COLUMN_RATIO,
  normalizeCaps,
  normalizeHangulFaces,
  normalizeCharScale,
  normalizeFontSize,
  normalizeLineHeight,
  normalizeLineHeightPt,
  laidOutLineHeight,
  MIN_TIGHT_LINE_HEIGHT,
  normalizeCellPadding,
  isPaintableImageSize,
  normalizeTableSpan,
  parseColumnWidthsAttr,
  normalizeColumnRatio,
  bandBlockNumerics,
  parseSpacingAttrs,
} from './model/numeric-attrs.js';
export { Doc } from './model/document.js';
export type { EditContext } from './model/document.js';
export type { StoredColor, ColorResolver } from './model/color.js';
export {
  automaticColor,
  colorOpacity,
  defaultColorResolver,
  storedColorsEqual,
  toRgbHexColor,
  wrapLegacyColor,
} from './model/color.js';

// Store
export type { DocStore } from './store/store.js';
export { MemDocStore } from './store/memory.js';
export {
  resolveOffset,
  resolveDeleteRange,
  resolveStyleRange,
  normalizeInlines,
  applyInsertText,
  applyDeleteText,
  applyInlineStyle as applyInlineStyleHelper,
  resolveScriptExclusion,
  applyInsertInline,
  applySplitBlock,
  applyMergeBlocks,
  mergeDropsHeadingMemory,
  splitMovesHeadingMemory,
  resolveOffsetForSplit,
} from './store/block-helpers.js';
export type { InlinePosition, InlineSegment } from './store/block-helpers.js';

// View
export { initialize, type EditorAPI, type EditorViewOptions } from './view/editor.js';
export type { DocViewMode } from './view/reflow.js';
export { TextEditor } from './view/text-editor.js';
export {
  initializeTextBox,
  type TextBoxEditorAPI,
  type TextBoxEditorOptions,
} from './view/text-box-editor.js';
export { paintLayout, runInk, type PaintLayoutOpts, type SilhouettePainter, type TextPaintResolver } from './view/paint-layout.js';
export { findPositionAtPixel, type PixelPosition } from './view/find-position-at-pixel.js';
export type { TableMergeContext } from './view/table-merge-context.js';
export { SYMBOL_FONT, SYMBOL_FONTS } from './model/symbol-font.js';
export { mapSymbolChars } from './import/hwp/symbol-chars.js';
export { boxedNumber, drawnPieces, uprightPlacement } from './view/drawn-text.js';
export { bandRunExtras, readReflectionCopy, readRunExtras } from './model/run-extras.js';
export type { ReflectionCopy, RunExtras, TextEffects, TextField } from './model/run-extras.js';
export {
  coarseUnderline,
  exactUnderline,
  isUnderlineKind,
  scriptShift,
  underlineSpans,
  underlineStrokes,
  wavePoints,
} from './model/underline.js';
export type { UnderlineKind, UnderlineStroke } from './model/underline.js';
export type { DrawnPiece, VerticalGlyphs } from './view/drawn-text.js';
export { computeLayout, computeListCounters, clearMeasureCache, disposeMeasureCache, DOCS_LAYOUT_OPTIONS, SLIDES_LAYOUT_OPTIONS } from './view/layout.js';
export type {
  DocumentLayout,
  LayoutBlock,
  LayoutLine,
  LayoutOptions,
  LayoutRun,
} from './view/layout.js';
export { REGION_KEYS, isRegionKey, regionSide, regionKeyAt, regionTreeIndex, regionsOf, type RegionKey } from './model/page-regions.js';
export { docsLayoutOptions, SEPARATOR_WIDTH, type PageNote, type PageNotes } from './view/footnote-area.js';
export { FOOTNOTE_TEXT, blockListsOf, emptyFootnote, footnoteFormat, footnoteIds, footnoteLabels, footnoteReference, parseFootnoteFormat, serializeFootnoteFormat, shownFootnotes } from './model/footnotes.js';
export { contentWidths, nextSetup, ownMargins, sectionAfterRemoval, sectionSetup, textWidth } from './view/section-setup.js';
export { SECTION_MARK_FIELDS, sectionMark, withoutSectionMark } from './model/section-mark.js';
export { bodyPageSetup, layoutRegions, pushPageMargins, regionOnPage, type RegionLayouts } from './view/header-footer-layout.js';
export {
  paginateLayout,
  getPageYOffset,
  getTotalHeight,
  getPageXOffset,
  pageMargins,
  findPageForPosition,
  paginatedPixelToPosition,
} from './view/pagination.js';
export type {
  PageLine,
  LayoutPage,
  PaginatedLayout,
} from './view/pagination.js';
// `getThemeMode` is exported here but deliberately NOT from `node.ts`: the
// CLI/export surface must have no way to reach the editor's theme mode at all
// (see `resolveStyleInline`).
export { Theme, buildFont, ptToPx, setThemeMode, getTheme, getThemeMode } from './view/theme.js';
export type { ThemeMode, DocTheme } from './view/theme.js';
export type { TextMeasurer, ResolvedFont } from './view/measurer.js';
export { advanceWidth, spacingWidth } from './view/measurer.js';
export { CanvasTextMeasurer } from './view/canvas-measurer.js';
export { DocCanvas } from './view/doc-canvas.js';
export { Cursor } from './view/cursor.js';
export {
  type PeerCursor,
  type PositionPixel,
  resolvePositionPixel,
  drawPeerCaret,
  drawPeerLabel,
} from './view/peer-cursor.js';
export { Selection } from './view/selection.js';
export {
  Ruler,
  RULER_SIZE,
  detectUnit,
  getGridConfig,
  snapToGrid,
  drawTicks,
} from './view/ruler/index.js';
export type {
  RulerUnit,
  GridConfig,
  TickDensity,
  DrawTicksOpts,
} from './view/ruler/index.js';
export { FindReplaceState } from './view/find-replace.js';
export type { SearchMatch, SearchOptions } from './model/types.js';
export type { CommentMarker, HighlightRect } from './view/comment-markers.js';
export {
  SHORTCUTS,
  docsShortcuts,
  formatCombo,
  shortcutCategoryLabel,
  type ShortcutEntry,
  type ShortcutCategory,
} from './view/shortcuts-catalog.js';
export {
  DOCS_HOST_SHORTCUTS,
  docsKeyCombos,
  docsShortcut,
  type DocsKeyCommand,
} from './view/keymap.js';
export { findMarkerAt } from './view/comment-markers.js';

// Spell check (view-local; never serialized to the CRDT)
export { SpellSession } from './spell/session.js';
export type { SpellError, DocLike } from './spell/session.js';
export { SpellRouter } from './spell/router.js';
export { LocalSpellProvider } from './spell/local-provider.js';
export type { SpellChecker, Lang, Script } from './spell/spell-checker.js';
export { isSafeUrl, normalizeLinkUrl } from './view/url-detect.js';
export { computeScaleFactor, MOBILE_PADDING, type DocZoom } from './view/scale.js';
export type { LayoutTable, LayoutTableCell } from './view/table-layout.js';
export { resolveFontFamily, isKoreanCapableFamily, setSymbolFontLoader, setUsedFontLoader, metricTwin, derivedFace, type DerivedFace, SUBSTITUTE_FONTS, FontRegistry } from './view/fonts.js';
// Lets a shared-link mount append its `?token=` to workspace image URLs at
// render time (see `setImageUrlResolver`'s comment in `view/image-cache.ts`).
export { getOrLoadImage, setImageUrlResolver } from './view/image-cache.js';

// Serialize (Markdown / text / JSON)
export { serializeMarkdown } from './serialize/markdown.js';
export type { MarkdownOptions } from './serialize/markdown.js';
export { serializeText } from './serialize/text.js';
export type { TextOptions } from './serialize/text.js';
export { serializeJson } from './serialize/json.js';
export type { BlockPageMeta, SerializedJson } from './serialize/json.js';

// Import / Export (DOCX)
export { DocxImporter } from './import/docx-importer.js';
export type { ImageUploader } from './import/docx-importer.js';

// HWP / HWPX import lives in its own entry, `@wafflebase/docs/hwp`
// (src/hwp.ts), so it stays out of the shared editor chunk.
export { DocxExporter } from './export/docx-exporter.js';
// `ImageFetcher` is the historical name; `DocxImageFetcher` is the
// disambiguated alias that survives both the browser entry and the
// `node` exports condition. CLI / backend code should prefer the latter
// to avoid colliding with `pdf-image-painter`'s `ImageFetcher`.
export type {
  ImageFetcher,
  ImageFetcher as DocxImageFetcher,
} from './export/docx-exporter.js';

// Supplying this is what opts a caller into dropping an image the fetcher
// could not deliver; exported so a consumer can name the type it passes.
export type { ImageErrorReporter } from './export/pdf-image-painter.js';

// Export (PDF)
import type { PdfExporter as Exporter } from './export/pdf-exporter.js';
// Loaded by the first export: pdf-lib and fontkit are larger than the editor,
// and a static re-export puts them in every chunk that has it.
export const PdfExporter = {
  export: async (...args: Parameters<typeof Exporter.export>): Promise<Blob> =>
    (await import('./export/pdf-exporter.js')).PdfExporter.export(...args),
};
export type { PdfExportOptions } from './export/pdf-exporter.js';
export { PdfFonts, scanFontsUsed } from './export/pdf-fonts.js';
export type { PdfFontKey, PdfFontsOptions, FontUsage } from './export/pdf-fonts.js';

// Filling in a form by hand; loaded when its panel opens.
export const loadPersonFill = (): Promise<typeof import('./fields/person-fill.js')> => import('./fields/person-fill.js');
export type { PersonField, PersonFillMerge, PersonFillOutcome, TextRange } from './fields/person-fill.js';
export type { FieldList, FieldProblemCode, FieldValue, FillErrorCode } from './model/fields.js';
export { WAFFLEDOCS_MIME, deserializeClipboard } from './view/clipboard.js';
export { withFontFace } from './model/font-face.js';
export { authoredMarginLeft, blockTextIndents, isEmptyListItem, isMarkerCollapsed, listMarkerText, listMarkerX, markerFontSize, withListIndentSteps } from './model/list-geometry.js';
export { listMarkerFont } from './view/list-marker.js';
export { isListNumbering, normalizeListStart, MAX_LIST_START } from './model/list-numbering.js';
export { DEFAULT_TAB_PX, readDefaultTab, readTabStops, scaleTabStops } from './model/tab-stops.js';
export type { TabAlign, TabLeader, TabStop } from './model/tab-stops.js';
export { MAX_TAB_STOPS, isTabStops } from './model/tab-stops.js';
export { tabLeaderText } from './view/tab-leader.js';
export { MAX_TEXT_COLUMNS } from './view/flow-lines.js';
export type { TextColumns } from './view/flow-lines.js';
export { lineTextX } from './view/bidi-line.js';
export { bulletPictureBox } from './view/bullet-picture.js';

export { IMAGE_CROP_ATTRS, normalizeCrop, normalizeRotation, parseCropAttrs, serializeCropAttrs, turnedSize } from './model/image-crop.js';
export { IMAGE_FLOAT_ATTRS, normalizeFloat, parseFloatAttrs, serializeFloatAttrs } from './model/image-float.js';
