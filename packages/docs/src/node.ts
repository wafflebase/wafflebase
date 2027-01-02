// DOM-free public surface for `@wafflebase/docs`.
//
// Exports the data-model layer (types + normalize helpers + defaults)
// AND the DOM-free slices of `view/`, `serialize/`, `export/`, and
// `import/` — pagination, layout, JSON/Markdown/text serialization,
// PDF/DOCX export, and DOCX import. Node consumers (NestJS backend,
// CLI, future SSR) reach all of this without pulling in Canvas,
// `OffscreenCanvas`, or any other DOM dependency. Modules that *do*
// touch the DOM (canvas-measurer, doc-canvas, peer-cursor, etc.)
// stay behind the browser entry at `src/index.ts`.
//
// Wired in two places:
//   - `packages/backend/tsconfig.json` paths map `@wafflebase/docs`
//     directly to this file. Backend tsc therefore type-checks the
//     transitive imports of every symbol re-exported below
//     (currently spans `view/{measurer,layout,pagination}`,
//     `serialize/{json,markdown,text}`,
//     `export/{pdf-exporter,pdf-fonts,docx-exporter,pdf-image-painter}`,
//     `import/docx-importer`, and their model dependencies) — but it
//     still does NOT see the DOM-only modules in `src/index.ts`.
//   - `packages/docs/package.json` exposes this file as a `./node`
//     subpath (`@wafflebase/docs/node`) for downstream consumers that
//     want the same DOM-free surface via Node module resolution
//     (requires `moduleResolution: node16/nodenext/bundler`).
//
// **If a backend caller needs a new symbol, add it here ONLY AFTER
// confirming the symbol's source module — and its transitive
// imports — have no DOM/Canvas dependency.** A regression here will
// only surface when a backend test imports something DOM-shaped at
// runtime, not at build time.

export type {
  Document,
  Block,
  // `@wafflebase/slides`'s PPTX import/export reads it from this entry (it is
  // the Node-safe one), so omitting it here made those three modules fail to
  // typecheck against `node.ts` while compiling fine against `index.ts`.
  BlockMarker,
  BlockType,
  HeadingLevel,
  Inline,
  BlockStyle,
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
  // The floor `resolvePageSetup` clamps to. It belongs on this entry for the
  // same reason it is on the browser one: a caller that wants to *check* the
  // floor rather than be clamped to it should assert against the constant, not
  // a hardcoded copy of the number. The CLI and the backend reach the model
  // through here (`package.json`'s `node` condition and the backend tsconfig
  // path both resolve `@wafflebase/docs` to this file), so leaving it out left
  // them the hardcoding it exists to prevent (#991).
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

// Yorkie Tree attribute codec for block style. `model/crdt-attrs.js` is pure
// data-model code (it imports only `model/types.js`), so it is safe under the
// Node entry — the backend's `docs-tree.ts` reads and writes the docs CRDT
// through it, which is what keeps its encoding identical to the editor's.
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
// The tree→`Document` read path, for the same reason and with the same
// safety: `model/crdt-tree.js` imports only `model/types.js` and
// `model/crdt-attrs.js`, and is deliberately CRDT-library-agnostic. The
// backend's `readDocsRoot` delegates its whole walk to it.
export {
  docsTreeToDocument,
  parseBorderStyle,
  treeNodeToBlock,
} from './model/crdt-tree.js';
export type { DocsTreeNode } from './model/crdt-tree.js';
// The `listLevel` band and its normalizer. `model/list-level.js` imports
// nothing but the `Block` type, so it is DOM-free. It belongs here for both
// reasons the file header gives: `YorkieDocStore` calls `normalizeListLevel`
// on every attribute read and runs under Node in the docs `.integration.ts`
// suites, which resolve to this entry; and the Node-side readers that would
// otherwise hardcode the ceiling (the markdown serializer's `repeat`, the
// layout counters) need to be able to name it.
export { MAX_LIST_LEVEL, normalizeListLevel } from './model/list-level.js';
// The table row-height band, here for the same reason: `YorkieDocStore`'s
// own table reader calls `normalizeRowHeight` on every attribute read, and
// `model/row-height.js` imports nothing at all, so it is DOM-free.
export { MAX_ROW_HEIGHT, normalizeRowHeight } from './model/row-height.js';
// The table-nesting ceiling, here for the same reason once more:
// `YorkieDocStore`'s table reader checks it on every descent into a nested
// table, and `model/table-nesting.js` imports nothing at all, so it is
// DOM-free. Leaving it off this entry is not a type error — the frontend
// typechecks against `src/index.ts` — but the docs `.integration.ts` suites
// run that store under Node, which resolves `@wafflebase/docs` to this file,
// so the import failed to link at runtime with "does not provide an export
// named 'MAX_TABLE_NESTING_DEPTH'". `docsTreeToDocument`, the Node-side twin
// of that reader, bounds itself with the same constant.
export { MAX_TABLE_NESTING_DEPTH } from './model/table-nesting.js';
// The bands for the numeric attributes that feed a line's height, here for
// the same reason again: `YorkieDocStore` reads `fontSize`, cell `padding`
// and the inline image size on every attribute read, and
// `model/numeric-attrs.js` imports nothing at all, so it is DOM-free.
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
export type {
  StyleId,
  NamedStyleDef,
  DocStyles,
  BlockSpacing,
  BlockSpacingContext,
} from './model/named-styles.js';
export {
  BUILTIN_STYLES,
  STYLE_IDS,
  blockStyleId,
  resolveStyleInline,
  resolveStyleBlock,
  sanitizeDocStyles,
  effectiveBlockSpacing,
  STYLE_OWNED_SPACING_DEFAULTS,
  STYLE_OWNED_SPACING_MARKERS,
  markAuthoredSpacing,
  clearAuthoredSpacing,
  materializeBlockSpacing,
  rematerializeDocSpacing,
} from './model/named-styles.js';

// Color model. `toRgbHexColor` is the shared OOXML color normalizer — the
// slides PPTX exporter (a Node consumer via `@wafflebase/slides/node`)
// writes docs `StoredColor` values into `<a:srgbClr val>` and needs it, so
// it must be reachable from this entry, not just the browser one.
// `model/color.js` is pure data-model code with no DOM dependency.
export type { StoredColor, ColorResolver } from './model/color.js';
export { automaticColor, colorOpacity, defaultColorResolver, toRgbHexColor } from './model/color.js';

// Block-level edit helpers. These are pure data-model transforms — the
// source module only imports from `model/types.js`, so it carries no
// DOM/Canvas dependency and is safe under the Node entry. `YorkieDocStore`
// (frontend) imports these from `@wafflebase/docs`; the docs comments
// `.integration.ts` suite runs that store under Node, which resolves to
// this entry, so the helpers must be re-exported here as well. Kept in
// sync with the browser entry (`src/index.ts`).
export {
  resolveOffset,
  resolveDeleteRange,
  resolveStyleRange,
  normalizeInlines,
  applyInsertText,
  applyDeleteText,
  applyInlineStyle as applyInlineStyleHelper,
  applyInsertInline,
  applySplitBlock,
  applyMergeBlocks,
  mergeDropsHeadingMemory,
  splitMovesHeadingMemory,
  resolveOffsetForSplit,
  resolveScriptExclusion,
} from './store/block-helpers.js';
export type { InlinePosition, InlineSegment } from './store/block-helpers.js';

// Pagination + serialization surface used by `@wafflebase/cli` to render
// fetched documents into JSON / Markdown / plaintext and to slice them
// by page range. None of these modules touch the DOM — they take a
// `TextMeasurer` instead of reaching for Canvas — so they're safe under
// the Node entry. Adding a new symbol here requires the same DOM-free
// audit as anything else in this file.
export type { TextMeasurer, ResolvedFont } from './view/measurer.js';
export { advanceWidth, spacingWidth } from './view/measurer.js';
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
export {
  computeLayout,
  computeListCounters,
  DOCS_LAYOUT_OPTIONS,
  SLIDES_LAYOUT_OPTIONS,
} from './view/layout.js';
export type {
  DocumentLayout,
  LayoutBlock,
  LayoutLine,
  LayoutOptions,
  LayoutRun,
} from './view/layout.js';
export { computeCellLineLayouts } from './view/table-geometry.js';
export { pageMargins, paginateLayout } from './view/pagination.js';
export { docsLayoutOptions, SEPARATOR_WIDTH, type PageNote, type PageNotes } from './view/footnote-area.js';
export { FOOTNOTE_TEXT, blockListsOf, footnoteFormat, footnoteIds, footnoteLabels, parseFootnoteFormat, serializeFootnoteFormat, shownFootnotes } from './model/footnotes.js';
export { contentWidths, sectionAfterRemoval } from './view/section-setup.js';
export { SECTION_MARK_FIELDS, withoutSectionMark } from './model/section-mark.js';
export { REGION_KEYS, isRegionKey, regionSide, regionKeyAt, regionTreeIndex, regionsOf, type RegionKey } from './model/page-regions.js';
export { bodyPageSetup } from './view/header-footer-layout.js';
export type {
  PageLine,
  LayoutPage,
  PaginatedLayout,
} from './view/pagination.js';
export { serializeJson } from './serialize/json.js';
export type { BlockPageMeta, SerializedJson } from './serialize/json.js';
export { serializeMarkdown } from './serialize/markdown.js';
export type { MarkdownOptions } from './serialize/markdown.js';
export { serializeText } from './serialize/text.js';
export type { TextOptions } from './serialize/text.js';

export type * from './model/fields.js';
export { FieldListError, checkFieldList, parseFieldList } from './fields/field-list.js';
export { missingOneOf, readFieldStates } from './fields/field-states.js';
export { planFill } from './fields/plan-fill.js';
export type { FillMeasure } from './fields/fill-measure.js';
export { applyFillEdits } from './fields/fill-edits.js';
export { prepareForm } from './fields/prepare-form.js';
export type { PreparedForm } from './fields/prepare-form.js';

// PDF/DOCX export — used by the Docs CLI for `wafflebase docs export`.
// PdfExporter and DocxExporter take a TextMeasurer / ImageFetcher rather
// than reaching for Canvas/`Image` directly, so they're DOM-free for
// PNG/JPEG content. Image formats requiring Canvas re-encode (BMP, TIFF
// in DOCX exports) still throw at paint time — the CLI does not yet
// support those.
export { PdfExporter } from './export/pdf-exporter.js';
export type { PdfExportOptions } from './export/pdf-exporter.js';
export { exportPdf, prepareMeasurer, measureDocument, missingGlyphs } from './export/node-pdf.js';
export type { NodePdfOptions } from './export/node-pdf.js';
export { FontkitMeasurer } from './export/fontkit-measurer.js';
export type { FontkitMeasurerOptions } from './export/fontkit-measurer.js';
export { disposeMeasureCache } from './view/layout.js';
export { PdfFonts, scanFontsUsed } from './export/pdf-fonts.js';
export type {
  PdfFontKey,
  FontUsage,
  PdfFontsOptions,
} from './export/pdf-fonts.js';
export { DocxExporter } from './export/docx-exporter.js';
export type { ImageFetcher as DocxImageFetcher } from './export/docx-exporter.js';
export type { ImageFetcher as PdfImageFetcher } from './export/pdf-image-painter.js';
// Supplying this is what opts a caller into dropping an image the fetcher
// could not deliver; exported so a consumer can name the type it passes.
export type { ImageErrorReporter } from './export/pdf-image-painter.js';

// DOCX import — used by `wafflebase docs import`. The importer reaches
// for `DOMParser` at runtime, so Node consumers (the CLI) must install
// a polyfill (e.g., `@xmldom/xmldom`) before calling
// `DocxImporter.import`. The CLI's `dom-polyfill.ts` does this as a
// side-effect import.
export { DocxImporter } from './import/docx-importer.js';
export type { ImageUploader } from './import/docx-importer.js';

// HWP / HWPX import — same DOMParser requirement as DOCX (the HWPX reader
// parses XML); image re-encoding is injected, so this stays Canvas-free.
export {
  HwpImporter,
  HwpImportError,
  HwpImportReport,
  sniffHwpFormat,
} from './import/hwp/index.js';
export type {
  HwpFormat,
  HwpImportOptions,
  HwpImportResult,
  HwpImportErrorCode,
  HwpNotice,
  HwpNoticeKind,
  ImageConverter as HwpImageConverter,
} from './import/hwp/index.js';
// Simple metafiles (lines, arrows, plain shapes) as SVG, for a host whose
// `convertImage` has an SVG rasterizer but no canvas.
export { drawingSvg, type DrawingSvg } from './import/hwp/metafile/svg.js';
// The importers use this themselves for a BMP their `convertImage` leaves out.
export { bmpToPng } from './import/hwp/bmp-png.js';

// HWPX export — used by `wafflebase docs export`. No DOM and no Canvas.
export { HwpxExporter, HwpxExportReport } from './export/hwpx/index.js';
export type { HwpxExportResult, HwpxNotice, HwpxNoticeKind } from './export/hwpx/index.js';

// Markdown import — DOM-free, used by the REST/MCP "insert markdown" route.
// Exported from this entry only: the browser bundle (`index.ts`) does not
// need it, and leaving it out keeps `markdown-it` out of the editor chunk.
export {
  parseMarkdownToBlocks,
  collectMarkdownImageSources,
  MARKDOWN_CODE_FONT,
} from './import/markdown-importer.js';
export type {
  MarkdownImportOptions,
  MarkdownImageOptions,
} from './import/markdown-importer.js';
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

export { floatsOnPage, type PlacedFloat } from './view/floats.js';
