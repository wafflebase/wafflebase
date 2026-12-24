import { BUILT_IN_LAYOUTS } from '../../model/layout';
import type { MasterBackground } from '../../model/master';
import type { Background, Layout } from '../../model/presentation';
import { isInheritableFill } from '../../model/presentation';
import type { ClrMap } from './color';
import { tagTextPictures } from './text-picture';
import type { ImageParseContext } from './image';
import { collectPlaceholders, type PlaceholderDef } from './inherit';
import { ImportReport } from './report';
import { pinBackground, readBackground } from './background';
import type { FillStyles } from './style-matrix';
import { attr, child, descendant, parseXml } from './xml';

/**
 * `ST_SlideLayoutType` (19.7.15) → the built-in layout with the same slots.
 * Pictures, charts, tables, diagrams and media stand in for text here: our
 * layouts reserve room for content, not for a kind of it. `cust` is not
 * listed; {@link layoutIdOf} looks at what such a layout holds.
 */
const TYPE_TO_BUILT_IN: Readonly<Record<string, string>> = {
  blank: 'blank',
  title: 'title-slide',
  secHead: 'section-header',
  titleOnly: 'title-only',
  ...Object.fromEntries(
    ['tx', 'obj', 'tbl', 'chart', 'dgm', 'vertTx', 'vertTitleAndTx', 'txOverObj', 'objOverTx', 'vertTitleAndTxOverChart']
      .map((type) => [type, 'title-body']),
  ),
  ...Object.fromEntries(
    [
      'twoColTx', 'txAndChart', 'chartAndTx', 'txAndClipArt', 'clipArtAndTx', 'clipArtAndVertTx', 'txAndObj',
      'objAndTx', 'txAndMedia', 'mediaAndTx', 'txAndTwoObj', 'twoObjAndTx', 'twoObjOverTx', 'fourObj', 'twoObj',
      'twoTxTwoObj', 'objAndTwoObj', 'twoObjAndObj',
    ].map((type) => [type, 'title-two-columns']),
  ),
  objOnly: 'one-column-text',
  objTx: 'caption',
  picTx: 'caption',
  // Not in the schema. Our export wrote `body` once.
  ctrTitle: 'title-slide',
  body: 'one-column-text',
};

/** Before the id of a built-in layout in the `matchingName` our export writes. */
export const LAYOUT_NAME_PREFIX = 'wafflebase:';

/** Slots of the page itself, which say nothing about its layout. */
const PAGE_SLOTS = new Set(['dt', 'ftr', 'hdr', 'sldNum', 'sldImg']);

/** The built-in layout for a `type`; a custom layout goes by its placeholders. */
function layoutIdOf(type: string | undefined, placeholders: readonly PlaceholderDef[]): string | undefined {
  if (type && type !== 'cust') return TYPE_TO_BUILT_IN[type];
  const types = placeholders.map((p) => p.type).filter((t) => !PAGE_SLOTS.has(t));
  if (types.length === 0) return 'blank';
  const rest = types.filter((t) => t !== 'title' && t !== 'ctrTitle');
  if (rest.length === types.length) return 'one-column-text';
  if (types.includes('ctrTitle') || (rest.length === 1 && rest[0] === 'subTitle')) return 'title-slide';
  return rest.length === 0 ? 'title-only' : rest.length === 1 ? 'title-body' : 'title-two-columns';
}

export interface ImportedLayout {
  /** Stable id for this layout part — used by slide rels resolution. */
  ooxmlPartName: string;
  /** Built-in layout id that best matches the OOXML `type`. */
  layout: Layout;
  /** The `<p:sldLayout>` root, for its decoration shapes. */
  root?: Element;
  /** The layout's placeholders, which slide placeholders inherit from. */
  placeholders: PlaceholderDef[];
  /** The layout's `<p:bg>`, for slides that view it through another color map. */
  bg?: Element;
  /**
   * Layout-level `<p:bg>` when it says something the master does not. PPTX
   * background inheritance is slide → layout → master; a slide with no
   * `<p:bg>` of its own inherits this. Absent when the layout has no
   * `<p:bg>`, or names the plain background color the deck falls back to
   * anyway. Requires `bgCtx` to be resolved.
   */
  background?: Background;
}

/**
 * Image + color-map context needed to resolve a layout's `<p:bg>` blipFill
 * / solidFill. Optional on {@link parseLayout} so callers that only need the
 * layout id and placeholders can skip it.
 */
export interface LayoutBackgroundContext {
  imageCtx: ImageParseContext;
  clrMap: ClrMap;
  /** The master's background, which the layout's own one replaces. */
  masterBackground?: MasterBackground;
  /** The theme fills a `<p:bgRef>` points into. */
  fillStyles?: FillStyles;
}

/**
 * Resolve a `ppt/slideLayouts/slideLayoutN.xml` document to one of our
 * eleven built-in layouts. v1 does *not* synthesise per-deck custom
 * layouts; the design doc reserves that for v1.5 alongside theme builder
 * editing of master/layout placeholders.
 */
export async function parseLayout(
  xml: string,
  ooxmlPartName: string,
  report: ImportReport,
  bgCtx?: LayoutBackgroundContext,
): Promise<ImportedLayout> {
  const doc = parseXml(xml);
  const sldLayout = descendant(doc, 'sldLayout');
  if (sldLayout && bgCtx) tagTextPictures(sldLayout, bgCtx.imageCtx);
  const rawType = sldLayout ? attr(sldLayout, 'type') : undefined;
  const placeholders = sldLayout ? collectPlaceholders(sldLayout) : [];
  const name = (sldLayout && attr(sldLayout, 'matchingName')) ?? '';
  const own = name.startsWith(LAYOUT_NAME_PREFIX) ? name.slice(LAYOUT_NAME_PREFIX.length) : undefined;
  const builtInId = BUILT_IN_LAYOUTS.some((l) => l.id === own) ? own : layoutIdOf(rawType, placeholders);

  if (rawType && !builtInId) report.unknownLayoutTypes += 1;

  const targetId = builtInId ?? 'title-body';
  const layout = BUILT_IN_LAYOUTS.find((l) => l.id === targetId) ?? BUILT_IN_LAYOUTS[0];
  const cSld = sldLayout ? child(sldLayout, 'cSld') : undefined;
  const bg = cSld ? child(cSld, 'bg') : undefined;
  const background = bg && bgCtx ? await parseLayoutBackground(bg, bgCtx) : undefined;

  return {
    ooxmlPartName,
    layout,
    ...(sldLayout ? { root: sldLayout } : {}),
    placeholders,
    ...(bg ? { bg } : {}),
    ...(background && { background }),
  };
}

/**
 * Resolve a layout's `<p:bg>` into a {@link Background}. The plain background
 * color is what an inheriting slide resolves to anyway, so it is kept only
 * when it has to hide a different master background.
 */
async function parseLayoutBackground(
  bg: Element,
  ctx: LayoutBackgroundContext,
): Promise<Background | undefined> {
  const parsed = await readBackground(bg, ctx.clrMap, ctx.imageCtx, ctx.fillStyles);
  if (!parsed) return undefined;
  const pinned = pinBackground(parsed, ctx.masterBackground);
  return pinned.image || (pinned.fill && !isInheritableFill(pinned.fill)) ? pinned : undefined;
}
