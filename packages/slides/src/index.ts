// PPTX import — best-effort. Browser usage relies on the host's
// `DOMParser`; Node consumers should import from `@wafflebase/slides/node`
// instead so the dual-entry build can keep the polyfill story explicit.
export { importPptx } from './import/pptx';
export {
  parseXlsxDrawingObject,
  type XlsxDrawingObjectInput,
} from './import/xlsx-drawing';
export type {
  ImportPptxOptions,
  ImportPptxResult,
  UploadFont,
  RasterizeSvg,
  RasterizeSvgRequest,
  UploadImage,
  UploadMedia,
} from './import/pptx';
export { ImportReport } from './import/pptx/report';
export type { ImportNotice, ImportNoticeKind } from './import/pptx/report';

// Model
export type {
  Background,
  BackgroundImage,
  Guide,
  GuideAxis,
  Layout,
  Meta,
  PlaceholderSpec,
  Slide,
  SlideAnimation,
  SlideTransition,
  SlidesDocument,
} from './model/presentation';
export {
  migrateSections,
  planAddSection,
  planMoveSection,
  planRemoveSection,
  planSlideStep,
  sectionAt,
  sectionIdForMove,
  sectionSpans,
  sectionTagFixes,
} from './model/sections';
export {
  elementFrames,
  importedAuthor,
  readImportedComments,
  readSlideAnchor,
  resolveSlideAnchor,
  slideAnchorAt,
  withoutMentions,
} from './model/comments';
export type {
  ResolvedSlideAnchor,
  SlideTextRange,
  SlideComment,
  SlideCommentAnchor,
  SlideCommentThread,
} from './model/comments';
export { clampFraction, frameFractionToWorld, worldToFrameFraction } from './model/frame-fraction';
export type { Section, SectionEdit, SectionSpan, SlideStep } from './model/sections';
export { scaleElementHeight, scaleEndpointY } from './model/slide-size';
export {
  deckSlideHeight,
  DEFAULT_BACKGROUND,
  MAX_DECK_FONT_SCALE,
  MAX_DECK_SLIDE_HEIGHT,
  MAX_RECENT_COLORS,
  pushRecent,
  isInheritableFill,
  resolveBackgroundFill,
  resolveBackgroundImage,
  slideStaticElements,
  slideMaster,
  slideTheme,
  masterIdForLayout,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
} from './model/presentation';

export type {
  Theme,
  ColorScheme,
  FontScheme,
  ColorRole,
  FontRole,
  ThemeColor,
  ThemeFont,
  Fill,
  GradientFill,
  GradientStop,
  Paint,
  PaintedColor,
  PatternFill,
} from './model/theme';
export { applyShade, resolveColor, resolveFont, representativeColor } from './model/theme';
export {
  focusInsets,
  gradientAxis,
  followedGradient,
  gradientFocus,
  PATTERN_PIXEL,
  patternBitmap,
  readPaint,
  blendedStops,
  shadeFill,
  outlineLevels,
  type GradientPath,
} from './model/paint';
export {
  colorChangeRgb,
  duotoneRgb,
  LUMA,
  picturesOf,
  readBiLevel,
  readColorChange,
  readDuotone,
  readPicture,
  readTile,
  tileOrigin,
} from './model/picture';
export type { BiLevel, ColorChange, Duotone, Picture, PictureFill, PictureTile } from './model/picture';
export {
  arrowheadGeometry,
  freeformEnds,
  lineBounds,
  OPEN_KIND_ENDS,
  pointBounds,
  type ArrowheadEndpoint,
  type LineEnds,
} from './model/arrowhead';
export {
  effectsOfText,
  invert,
  isPlainReflection,
  isPlainShadow,
  liftTextEffects,
  multiply,
  paintOverhang,
  readEffects,
  readReflection,
  reflectionPlace,
  shadowMatrix,
  TEXT_OVERHANG,
  type Affine,
} from './model/effects';
export { readThreeD, type ThreeD } from './model/three-d';
export {
  bakeSolid,
  isSolid,
  isTurned,
  MAX_LIGHT,
  projection,
  type Projection,
  type SolidBake,
  type SolidOutline,
} from './model/three-d-bake';
export { isWire, wireLines } from './model/three-d-wire';
export { addSolidCell, solidCellsOutline, type SolidCells } from './model/table-solids';
export { lineOutline, pictureOutline, sideColor, solidOutline } from './view/canvas/shapes/outline';
export { freeformParts, freeformSubpaths, freeformTextRect } from './model/freeform-parts';
export { compoundGaps, compoundLines, frameLine, strokePasses } from './model/stroke-compound';
export type {
  Master,
  PlaceholderStyle,
  MasterBackground,
  MasterBackgroundImage,
} from './model/master';
export { DEFAULT_MASTER } from './model/master';
export { seedPlaceholderBlocks } from './model/placeholder-blocks';
export {
  bandElementNumerics,
  bandLayoutNumerics,
  bandMasterNumerics,
  bandPlaceholderStyleNumerics,
  bandSlidesDocumentNumerics,
} from './model/band-numerics';

export type {
  AnimCategory,
  AnimDirection,
  AnimEasing,
  AnimEffect,
  AnimStart,
  AutofitMode,
  TextDirection,
  CellBorder,
  CellStyle,
  ChartElement,
  ChartKind,
  Crop,
  DropShadow,
  Effects,
  Element,
  ElementBase,
  ElementInit,
  ElementType,
  FreeformCommand,
  Frame,
  GroupElement,
  ImageClip,
  ImageRecolor,
  Reflection,
  ImageElement,
  ObjectAnimation,
  PlaceholderRef,
  PlaceholderType,
  ShapeElement,
  ShapeKind,
  ShapeStroke,
  Stroke,
  TableCell,
  TableElement,
  TableRow,
  TextBody,
  TextWarp,
  TextElement,
  VerticalAnchorMode,
} from './model/element';
export {
  DEFAULT_CELL_BORDER,
  DEFAULT_CELL_PADDING,
  generateId,
  isBlocksEmpty,
  isElementEmpty,
} from './model/element';

export type { GroupTransform } from './model/group';
export {
  IDENTITY_GROUP_TRANSFORM,
  applyGroupTransform,
  applyInverseMatrix,
  applyInversePoint,
  bakeGroupScale,
  buildElementWorldLookup,
  composeAncestorTransform,
  composeGroupMatrix,
  findElementPath,
  flattenElements,
  groupToTransform,
  isGroupDescendantOf,
  normalizeToGroupLocal,
  worldChildrenAABB,
  worldTightFrame,
} from './model/group';
export {
  applyGroupTransformToPoint,
  applyGroupTransform as applyGroupTransformMatrix,
} from './import/pptx/group';

export type {
  ArrowheadKind,
  ArrowheadPair,
  ArrowheadStyle,
  ConnectorElement,
  ConnectorPreset,
  ConnectorRouting,
  Endpoint,
} from './model/connector';
export {
  buildConnectorPath,
  computeConnectorFrame,
  resolveEndpoint,
} from './view/canvas/connector-frame';
export { mapConnectorPreset } from './model/connector-preset';
export { pathMidpoint } from './view/canvas/connector-label-layout';
export {
  CURVE_BEND_DEFAULT,
  CURVE_BEND_MAX,
  CURVE_BEND_MIN,
  connectorEnds,
  pathCurves,
  pathPoints,
} from './view/canvas/routing';
// Importers pick a `siteIndex` while building `ElementInit`s, before any
// `Element` exists — so they need the site list by shape kind, and the same
// world-space resolution the renderer uses. Assuming the four-cardinal list
// instead is wrong for every kind with an override.
export type { ConnectionSite } from './model/connection-site';
// The direction constants travel with them: a consumer choosing a site has to
// name a direction in the same convention the sites are stored in, and a
// private copy of `DIR_N = -π/2` would drift silently if that ever changed.
export {
  DIR_E,
  DIR_N,
  DIR_NE,
  DIR_NW,
  DIR_S,
  DIR_SE,
  DIR_SW,
  DIR_W,
} from './model/connection-site';
export {
  connectionSitesForKind,
  getConnectionSites,
  siteWorldPos,
} from './view/canvas/connection-sites';
export { presetLayers, presetTextInset, type PresetLayer } from './view/canvas/shapes/preset';
export { autofitLimit, blocksToFit, savedAutofit, scaleTextEffects } from './model/autofit';
export { gradientPathOf } from './view/canvas/shapes/preset';
export { readTextWarp, warpText, warpWraps, type InkOf, type WarpedText } from './view/canvas/shapes/text-warp';

export type { Point } from './model/frame';
export { flowAnchor, readTextColumns, textBodyFrame, textFlowFrame, textLayoutOptions } from './model/text-flow';
export { boundingBox, combinedBoundingBox, containsPoint, framesApproxEqual, toLocal } from './model/frame';
export {
  FREEFORM_QUANTUM,
  decodeFreeformCommands,
  decodeFreeformData,
  decodeFreeformElements,
  encodeFreeformCommands,
  encodeFreeformData,
  encodeFreeformElement,
  encodeFreeformElements,
  isPackableFreeform,
} from './model/freeform-codec';
// One chart layout for the canvas and the server's SVG preview (no DOM).
export { chartLook, readChartData, readChartFormat } from './model/chart';
export type { ChartAxes, ChartFormat, ChartLabels, ChartPlot, ChartSeriesFormat } from './model/chart';
export { layoutChart, type ChartEnv, type ChartHit, type ChartMark, type ChartRegion } from './view/canvas/chart-layout';
// Sheets paint their charts with it.
export { paintChart } from './view/canvas/chart-renderer';
export { MAX_GROUP_DEPTH } from './model/group-depth';

export {
  BUILT_IN_LAYOUTS,
  applyLayoutToSlide,
  createBuiltInLayouts,
  buildLayoutSlide,
  getLayout,
  resolveDeckLayout,
  layoutEditSlideId,
  layoutImageArea,
  parsePlaceholderElementId,
  placeholderElementId,
  slotRefsForLayout,
} from './model/layout';
// Agent-facing builder: a table from a plain description (the /api/v1
// slides routes). Slide-text Markdown is read by the backend through the
// docs importer, which stays out of this browser-bundled package.
export {
  DEFAULT_TABLE_FONT_SIZE,
  buildTableElement,
  estimateCellHeight,
} from './model/table-build';
export type {
  TableCellBase,
  TableCellReader,
  TableSpec,
} from './model/table-build';

export { migrateDocument, migrateMeta } from './model/migrate';
export { collectFontFamilies, collectFontUsage, type FontUsage } from './model/font-usage';
export {
  aliasFontFamily,
  deckFontAliases,
  isStoredFontSrc,
  newDeckFonts,
  normalizeDeckFonts,
  type DeckFont,
  type FontAliases,
} from './model/deck-fonts';
export { fieldContext, withLiveFields } from './model/fields';
export { readLink, slideHref, type CustomShow } from './model/links';
export { MEDIA_TYPES, mediaFileId, readMedia, readSound, type MediaPlayback, type SlideMedia, type SoundEffect } from './model/media';
export { pruneMotion, remapMotion, type SlideMotion } from './model/motion';
export { slideTriggers, type SlideTrigger } from './model/presentation';
export { defaultPresentationTitle, defaultSectionName, untitledSectionName } from './model/messages';

// Themes — built-in theme registry (Phase 5 / themed authoring)
export {
  defaultLight,
  defaultDark,
  streamline,
  focus,
  material,
  BUILT_IN_THEMES,
  getBuiltInTheme,
} from './themes';

// Store
export type {
  SlidesStore,
  ThemePatch,
  MasterPatch,
  LayoutPatch,
} from './store/store';
export { MemSlidesStore } from './store/memory';
export { LayoutEditStore } from './store/layout-edit-store';

// View — Canvas renderers (Phase 2)
export { GHOST_ALPHA, SlideRenderer, type SlideRendererOptions } from './view/canvas/slide-renderer';
// `dashArray` is exported for the toolbar's border-style previews: the
// picker draws the same pattern the canvas strokes, so the preview can
// never drift from what the user gets (see `shape-picker`'s use of
// `renderShapeIcon` for the same reasoning).
export { dashFamily, type StrokeDash } from './model/stroke-dash';
export { dashArray, getActiveTheme, type RenderContext } from './view/canvas/render-context';
export { drawElement } from './view/canvas/element-renderer';
export { drawShape } from './view/canvas/shape-renderer';
export { DEFAULT_CONNECTOR_STROKE } from './view/canvas/connector-renderer';
export { drawText } from './view/canvas/text-renderer';
export { drawImage } from './view/canvas/image-renderer';
export { renderThumbnail, ThumbnailScheduler } from './view/canvas/thumbnail';
export {
  getOrLoadImage,
  hasPendingImageLoads,
  setImageUrlResolver,
} from './view/canvas/image-cache';
export { onFontsLoaded } from './view/font-loads';
export { renderShapeIcon } from './view/canvas/shape-icon';
export { PATH_BUILDERS } from './view/canvas/shapes';
export type { PathBuilder, FrameSize } from './view/canvas/shapes/builder';

// View — Viewport (pan/zoom transform for infinite canvas)
export { worldToScreen, screenToWorld, type Viewport } from './view/canvas/viewport';

// View — Element hit-test (groups + nested)
export type { HitResult } from './view/editor/hit-test-elements';
export { hitTestSlide } from './view/editor/hit-test-elements';

// View — Snap candidates (scope-aware, rotated AABB)
export { collectSnapCandidates } from './view/editor/snap-candidates';

// View — Editor (Phase 3a)
export { initialize as initializeEditor, type SlidesEditor, type SlidesEditorOptions, type HostElementMenuContext, type InsertKind, type ConnectorInsertKind } from './view/editor/editor';
export type { ShapeInsertStyle, ShapeInsertStyleHook } from './view/editor/interactions/insert';
export type { PeerView } from './view/editor/peers';

// View — Ruler (H/V rulers + future guides)
export {
  SlidesRuler,
  RULER_SIZE as SLIDES_RULER_SIZE,
  SLIDES_PX_PER_INCH,
  type SlidesRulerOptions,
  type SlidesRulerViewport,
} from './view/editor/ruler';
export type { ClientBox, SlidesTextBoxEditor } from './view/editor/text-box-editor';
export { isEmptyPlaceholder } from './view/editor/interactions/select';
export { textEditRevealDelta, type TextEditRects } from './view/editor/text-edit-reveal';
export type { LiveStroke } from './view/editor/live-ink-layer';
export {
  SLIDES_DEFAULT_TEXT_SIZE,
  makeDefaultSlidesTextBlock,
} from './view/editor/default-text';
export type { AlignDirection, DistributeAxis, AlignReference } from './view/editor/align';

// View — Editor (Phase 3b additions)
export { mountThumbnailPanel, type ThumbnailPanelHandle, type MountThumbnailPanelOptions } from './view/editor/thumbnail-panel';
export { mountLayoutListPanel, type LayoutListPanelHandle, type MountLayoutListPanelOptions } from './view/editor/layout-list-panel';
export { mountNotesPanel, slideNotesBlocks, slideNotesText, type MountNotesPanelOptions, type NotesPanelHandle } from './view/editor/notes-panel';
export { showLayoutPicker, type LayoutPickerOptions } from './view/editor/layout-picker';
export { showContextMenu, dismiss as dismissContextMenu, type ContextMenuItem } from './view/editor/context-menu';
export { MIME_TYPE as SLIDES_CLIPBOARD_MIME, serializeElements, deserializeElements } from './view/editor/interactions/clipboard';
export { resizeFrameToSize } from './view/editor/interactions/resize';
export {
  SHORTCUTS,
  SHORTCUT_CATEGORY_ORDER,
  formatCombo,
  shortcutCategoryLabel,
  type ShortcutEntry,
  type ShortcutCategory,
  type ShortcutSource,
} from './view/editor/shortcuts-catalog';

// View — Presenter (presentation mode)
export {
  startPresenter,
  type Presenter,
  type PresenterOptions,
} from './view/present';

// Anim engine
export * from './anim';

// Export — PDF (browser-only raster pipeline)
export {
  exportSlidesPdf,
  type ExportSlidesPdfOptions,
  type SlidesImageFetcher,
} from './export/pdf';
// Export — a world region of one slide's plane as PNG / single-page PDF
// (the board's "Download as PNG / PDF"). Browser-only.
export {
  rasterizeSlideRegion,
  exportSlideRegionPdf,
  regionRasterSize,
  regionPageSize,
  REGION_MAX_SIDE,
  REGION_MAX_AREA,
  type WorldRegion,
  type RasterizeRegionOptions,
  type RasterizedRegion,
} from './export/region';

// Export — PPTX (DOM-free; works in both browser and Node)
export { exportPptx } from './export/pptx/index.js';
export type { ExportPptxOptions } from './export/pptx/index.js';

// Export — one shape of an XLSX drawing part (DOM-free)
export { serializeXlsxDrawingObject } from './export/xlsx-drawing';


// Slide layout report + deterministic linter (contrast / out-of-bounds /
// overlap / edge-margin / min-font / overflow / token-wrap / empty-region /
// inset-inconsistent) — pure, Node-safe.
// Design: docs/design/slides/slides-lint.md.
export { layoutReport } from './lint/layout-report';
export type { ElementLayout, SlideLayout } from './lint/layout-report';
export { estimateMeasurer } from './lint/estimate-measurer';
export { applyAllowlist, lintSlides } from './lint/index';
export type {
  AllowlistEntry,
  Finding,
  LintableDeck,
  LintOptions,
  LintRuleId,
  LintSeverity,
} from './lint/index';
export { blurSigma, filterColor, opacityAfter, readPictureFilters } from './model/picture-filters';
export type { PictureFilter } from './model/picture-filters';
