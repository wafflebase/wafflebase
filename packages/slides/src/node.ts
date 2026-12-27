// DOM-free public surface for `@wafflebase/slides`.
//
// Exports only the data-model layer — types + pure math + the
// built-in layout templates. Node consumers (NestJS backend, CLI,
// future SSR) reach all of this without pulling in Canvas,
// `OffscreenCanvas`, or any DOM dependency. Modules that *do* touch
// the DOM (canvas renderers, the editor controller, the thumbnail
// scheduler, the React-adjacent panels) stay behind the browser entry
// at `src/index.ts`.
//
// Wired in two places:
//   - `packages/backend/tsconfig.json` paths map `@wafflebase/slides`
//     directly to this file. Backend tsc therefore type-checks the
//     transitive imports of every symbol re-exported below — but
//     still does NOT see the DOM-only modules in `src/index.ts`.
//   - `packages/slides/package.json` exposes this file as a `./node`
//     subpath (`@wafflebase/slides/node`) for downstream consumers
//     that prefer Node module resolution over a tsconfig paths entry.
//
// **If a backend caller needs a new symbol, add it here ONLY AFTER
// confirming the symbol's source module — and its transitive
// imports — have no DOM/Canvas dependency.** A regression here will
// only surface when a backend test imports something DOM-shaped at
// runtime, not at build time.

export type {
  Background,
  BackgroundImage,
  Guide,
  GuideAxis,
  Layout,
  Meta,
  PlaceholderSpec,
  Slide,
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
  ColorRole,
  ColorScheme,
  Fill,
  FontScheme,
  GradientFill,
  GradientStop,
  Paint,
  PaintedColor,
  PatternFill,
  Theme,
  ThemeColor,
  ThemeFont,
} from './model/theme';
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
export type { Master, MasterBackground, MasterBackgroundImage } from './model/master';
// Default master + placeholder-block seeding — pure data-model helpers
// (sources import only model types). `YorkieSlidesStore` imports these from
// `@wafflebase/slides`; the slides `.integration.ts` suite runs that store
// under Node, which resolves to this entry, so they must be re-exported here.
// Kept in sync with the browser entry (`src/index.ts`).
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
  ChartElement,
  ChartKind,
  Crop,
  Element,
  ElementBase,
  ElementInit,
  ElementType,
  FreeformCommand,
  Frame,
  ImageClip,
  ImageElement,
  PlaceholderRef,
  Reflection,
  PlaceholderType,
  ShapeElement,
  ShapeKind,
  ShapeStroke,
  Stroke,
  TextBody,
  TextWarp,
  TextElement,
} from './model/element';
export { generateId, isBlocksEmpty, isElementEmpty } from './model/element';
// The empty-paragraph seed every new text body starts from. It lives under
// `view/editor/` but is pure data (its only import is the docs block style),
// and `@wafflebase/board`'s sticky factory needs it on its node entry, which
// the backend's `/api/v1` board endpoints build stickies with.
export {
  SLIDES_DEFAULT_TEXT_SIZE,
  makeDefaultSlidesTextBlock,
} from './view/editor/default-text';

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
export { layoutChart, type ChartEnv, type ChartMark } from './view/canvas/chart-layout';
export { MAX_GROUP_DEPTH } from './model/group-depth';

// Group geometry / transform math — pure functions over the data model
// (no DOM). Re-exported for `YorkieSlidesStore` running under Node.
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

// Connector geometry — `buildConnectorPath` / `computeConnectorFrame` /
// `resolveEndpoint` live
// under `view/canvas/` but are pure geometry (their transitive deps
// `connection-sites` and `routing` touch no DOM), so they are node-safe.
export {
  buildConnectorPath,
  computeConnectorFrame,
  resolveEndpoint,
} from './view/canvas/connector-frame';
export { mapConnectorPreset } from './model/connector-preset';
export { pathMidpoint } from './view/canvas/connector-label-layout';
// Connection sites and the per-kind shape text rectangles — pure data and
// geometry (no DOM), used by the backend's slide composition builders to
// attach connectors to the right side of a shape and to size the text a
// shape can hold. Kept in sync with `src/index.ts`.
export {
  connectionSitesForKind,
  getConnectionSites,
  siteWorldPos,
} from './view/canvas/connection-sites';
export { presetLayers, presetTextInset, type PresetLayer } from './view/canvas/shapes/preset';
export { scaleTextEffects } from './model/autofit';
export { gradientPathOf } from './view/canvas/shapes/preset';
export { readTextWarp, warpText, warpWraps, type InkOf, type WarpedText } from './view/canvas/shapes/text-warp';
export type {
  ArrowheadKind,
  ArrowheadPair,
  ArrowheadStyle,
  ConnectorElement,
  ConnectorPreset,
  ConnectorRouting,
  Endpoint,
} from './model/connector';

// Curve-bend clamp constants — `YorkieSlidesStore.updateConnectorCurveBend`
// clamps incoming bend through these, so the integration suite (which
// resolves `@wafflebase/slides` to this node entry under `tsx --test`)
// must see them re-exported. Kept in sync with `src/index.ts`.
export {
  CURVE_BEND_DEFAULT,
  CURVE_BEND_MAX,
  CURVE_BEND_MIN,
  connectorEnds,
  pathCurves,
  pathPoints,
} from './view/canvas/routing';

export { migrateDocument, migrateMeta } from './model/migrate';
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
export { inspectSfnt, isEmbeddableFsType, type SfntInfo } from './model/sfnt';
export { defaultPresentationTitle, defaultSectionName, untitledSectionName } from './model/messages';
// Pure colour resolution (no DOM), for server-side renderers such as the
// MCP render_preview.
export { applyShade, resolveColor } from './model/theme';
export { defaultLight } from './themes/default-light';
export { defaultDark } from './themes/default-dark';
// The full built-in theme registry, so Node consumers (e.g. the backend
// template catalogue) can author decks on any of the themes the editor offers,
// not just the two defaults.
export { BUILT_IN_THEMES, getBuiltInTheme } from './themes';

export {
  BUILT_IN_LAYOUTS,
  applyLayoutToSlide,
  createBuiltInLayouts,
  getLayout,
  resolveDeckLayout,
  layoutImageArea,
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

// Store interface (the data contract — implementations may pull in
// DOM, but the interface itself does not). The reference impl
// `MemSlidesStore` is also DOM-free and re-exported here.
export type {
  SlidesStore,
  ThemePatch,
  MasterPatch,
  LayoutPatch,
} from './store/store';
export { MemSlidesStore } from './store/memory';

// Shape registry + icon helper. The `PATH_BUILDERS` map and
// `renderShapeIcon` *signatures* type-reference `Path2D` /
// `CanvasRenderingContext2D` (DOM ambients), but neither calls those
// constructors at module-load time — Path2D is only instantiated when
// a builder is invoked, and the icon helper only runs when given a
// real ctx. Backend code that does not invoke them stays runtime-clean.
export { renderShapeIcon } from './view/canvas/shape-icon';
export { PATH_BUILDERS } from './view/canvas/shapes';
export type { PathBuilder, FrameSize } from './view/canvas/shapes/builder';

// PPTX import — best-effort. Reaches for `DOMParser` at runtime, so
// Node consumers (the CLI) must install a polyfill before calling. The
// CLI's `dom-polyfill.ts` already does this as a side-effect import for
// the docs DOCX importer; the same polyfill covers slides.
export { importPptx } from './import/pptx';
export type {
  ImportPptxOptions,
  ImportPptxResult,
  UploadFont,
  RasterizeSvg,
  RasterizeSvgRequest,
  UploadImage,
  UploadMedia,
} from './import/pptx';
export { dashArray } from './view/canvas/render-context';
export { ImportReport } from './import/pptx/report';
export type { ImportNotice, ImportNoticeKind } from './import/pptx/report';

// XLSX drawing-object import — reuses the PPTX DrawingML parser, so it has
// the same `DOMParser` polyfill requirement as `importPptx` above.
export { parseXlsxDrawingObject } from './import/xlsx-drawing';
export type { XlsxDrawingObjectInput } from './import/xlsx-drawing';

// PPTX export — DOM-free; safe for Node consumers without a polyfill.
export { exportPptx } from './export/pptx/index.js';
export type { ExportPptxOptions } from './export/pptx/index.js';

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

// Text sizes at the deck's scale — the server preview lays text out as the canvas does.
export { autofitLimit, blocksToFit, savedAutofit, scaleBlocks } from './model/autofit';
export { blurSigma, filterColor, opacityAfter, readPictureFilters } from './model/picture-filters';
export type { PictureFilter } from './model/picture-filters';
