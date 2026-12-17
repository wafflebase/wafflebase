import { type ShapeKind } from "@wafflebase/slides";
import {
  shapesMessages,
  type ShapeCategoryId,
  type ShapeLabelKey,
} from "./shapes.messages";

/**
 * One entry in a `Category.kinds` list — a single `ShapeKind` paired
 * with the user-facing label used as both the IconButton's tooltip
 * and `aria-label` for keyboard / screen-reader users.
 *
 * Note: connector kinds (`'connector:line'` / `'connector:arrow'`)
 * are NOT part of the shape picker. They are surfaced by the sibling
 * `<LinePicker />` dropdown — line insertion is endpoint-anchored
 * (snap-to-shape), fundamentally different UX from shape drag-to-size,
 * so they're split out of this picker rather than buried inside it.
 */
export type CategoryEntry = {
  kind: ShapeKind;
  label: string;
};

/**
 * One section in the `<ShapePicker />` popover, resolved for the UI
 * language. The picker renders each category as a titled section
 * containing a 6-column grid of icon buttons (`CategoryEntry`).
 */
export type Category = {
  id: ShapeCategoryId;
  title: string;
  kinds: readonly CategoryEntry[];
};

/** One section of the language-neutral catalogue: ids only. */
export type CatalogueCategory = {
  id: ShapeCategoryId;
  kinds: readonly { kind: ShapeKind & ShapeLabelKey }[];
};

/**
 * Shape catalogue surfaced by the toolbar's `Shape ▾` picker. Grows
 * with each shape-library phase; entry count + section order are
 * pinned via `shape-picker.test.ts` invariants.
 *
 * Categories mirror the OOXML / Google Slides shape menu groups —
 * Shapes, Block arrows, Banners, Flowchart, Callouts, Equation,
 * Stars, Action buttons — and the ordering inside each category
 * matches Google Slides so habits transfer. Each `kind` MUST be a
 * `ShapeKind` registered in `PATH_BUILDERS` (or, for action buttons,
 * an `ACTION_BUTTON_GLYPHS` entry) and have a label in
 * `shapes.messages.ts` (the type checker enforces the latter). Line
 * connectors live in `<LinePicker />`, not here.
 *
 * The catalogue holds ids only, so it can live at module scope;
 * `shapePickerCategories()` resolves titles and labels at render time.
 */
export const SHAPE_PICKER_CATEGORIES: readonly CatalogueCategory[] = [
  {
    id: "shapes",
    kinds: [
      { kind: "rect" },
      { kind: "roundRect" },
      { kind: "ellipse" },
      { kind: "triangle" },
      { kind: "rtTriangle" },
      { kind: "diamond" },
      { kind: "parallelogram" },
      { kind: "trapezoid" },
      { kind: "pentagon" },
      { kind: "hexagon" },
      { kind: "heptagon" },
      { kind: "octagon" },
      { kind: "decagon" },
      { kind: "dodecagon" },
      { kind: "plus" },
      { kind: "donut" },
      { kind: "can" },
      { kind: "cloud" },
      { kind: "pie" },
      { kind: "chord" },
      { kind: "arc" },
      { kind: "blockArc" },
      { kind: "frame" },
      { kind: "halfFrame" },
      { kind: "corner" },
      { kind: "diagStripe" },
      { kind: "plaque" },
      { kind: "bevel" },
      { kind: "foldedCorner" },
      { kind: "cube" },
      { kind: "teardrop" },
      { kind: "smileyFace" },
      { kind: "heart" },
      { kind: "lightningBolt" },
      { kind: "sun" },
      { kind: "moon" },
      { kind: "noSmoking" },
      { kind: "snip1Rect" },
      { kind: "snip2SameRect" },
      { kind: "snip2DiagRect" },
      { kind: "snipRoundRect" },
      { kind: "round1Rect" },
      { kind: "round2SameRect" },
      { kind: "round2DiagRect" },
      { kind: "bracketPair" },
      { kind: "bracePair" },
    ],
  },
  {
    id: "block-arrows",
    kinds: [
      { kind: "rightArrow" },
      { kind: "leftArrow" },
      { kind: "upArrow" },
      { kind: "downArrow" },
      { kind: "leftRightArrow" },
      { kind: "quadArrow" },
      { kind: "chevron" },
      { kind: "pentagonArrow" },
      { kind: "upDownArrow" },
      { kind: "leftRightUpArrow" },
      { kind: "notchedRightArrow" },
      { kind: "stripedRightArrow" },
      { kind: "bentArrow" },
      { kind: "bentUpArrow" },
      { kind: "uturnArrow" },
      { kind: "swooshArrow" },
      { kind: "circularArrow" },
      { kind: "curvedRightArrow" },
      { kind: "curvedLeftArrow" },
      { kind: "curvedUpArrow" },
      { kind: "curvedDownArrow" },
    ],
  },
  {
    id: "banners",
    kinds: [
      { kind: "ribbon" },
      { kind: "ribbon2" },
      { kind: "horizontalScroll" },
      { kind: "verticalScroll" },
      { kind: "leftRightRibbon" },
      { kind: "wave" },
      { kind: "doubleWave" },
      { kind: "ellipseRibbon" },
      { kind: "ellipseRibbon2" },
    ],
  },
  {
    id: "flowchart",
    kinds: [
      { kind: "flowChartTerminator" },
      { kind: "flowChartPredefinedProcess" },
      { kind: "flowChartInternalStorage" },
      { kind: "flowChartDocument" },
      { kind: "flowChartMultidocument" },
      { kind: "flowChartManualInput" },
      { kind: "flowChartManualOperation" },
      { kind: "flowChartOffpageConnector" },
      { kind: "flowChartPunchedCard" },
      { kind: "flowChartPunchedTape" },
      { kind: "flowChartSummingJunction" },
      { kind: "flowChartOr" },
      { kind: "flowChartDelay" },
      { kind: "flowChartDisplay" },
      { kind: "flowChartPreparation" },
      { kind: "flowChartConnector" },
      { kind: "flowChartCollate" },
      { kind: "flowChartSort" },
      { kind: "flowChartExtract" },
      { kind: "flowChartMerge" },
      { kind: "flowChartOnlineStorage" },
      { kind: "flowChartMagneticDisk" },
      { kind: "flowChartMagneticDrum" },
      { kind: "flowChartMagneticTape" },
    ],
  },
  {
    id: "callouts",
    kinds: [
      { kind: "wedgeRectCallout" },
      { kind: "wedgeRoundRectCallout" },
      { kind: "wedgeEllipseCallout" },
      { kind: "cloudCallout" },
      { kind: "borderCallout1" },
      { kind: "borderCallout2" },
      { kind: "borderCallout3" },
    ],
  },
  {
    id: "equation",
    kinds: [
      { kind: "mathPlus" },
      { kind: "mathMinus" },
      { kind: "mathMultiply" },
      { kind: "mathDivide" },
      { kind: "mathEqual" },
      { kind: "mathNotEqual" },
    ],
  },
  {
    id: "stars",
    kinds: [
      { kind: "star4" },
      { kind: "star5" },
      { kind: "star6" },
      { kind: "star7" },
      { kind: "star8" },
      { kind: "star10" },
      { kind: "star12" },
      { kind: "star16" },
      { kind: "star24" },
      { kind: "star32" },
      { kind: "irregularSeal1" },
      { kind: "irregularSeal2" },
    ],
  },
  {
    id: "action-buttons",
    kinds: [
      { kind: "actionButtonBlank" },
      { kind: "actionButtonBackPrevious" },
      { kind: "actionButtonForwardNext" },
      { kind: "actionButtonBeginning" },
      { kind: "actionButtonEnd" },
      { kind: "actionButtonHome" },
      { kind: "actionButtonInformation" },
      { kind: "actionButtonReturn" },
      { kind: "actionButtonMovie" },
      { kind: "actionButtonSound" },
      { kind: "actionButtonDocument" },
      { kind: "actionButtonHelp" },
    ],
  },
];

/** The catalogue with titles and labels in the UI language. */
export function shapePickerCategories(): readonly Category[] {
  const t = shapesMessages();
  return SHAPE_PICKER_CATEGORIES.map((cat) => ({
    id: cat.id,
    title: t.categories[cat.id],
    kinds: cat.kinds.map(({ kind }) => ({ kind, label: t.shapes[kind] })),
  }));
}
