import { BUILT_IN_LAYOUTS } from '../../model/layout';
import type { MasterBackground } from '../../model/master';
import type { Background, Layout } from '../../model/presentation';
import { isInheritableFill } from '../../model/presentation';
import type { ClrMap } from './color';
import { tagBulletPictures } from './bullet-picture';
import type { ImageParseContext } from './image';
import { collectPlaceholders, type PlaceholderDef } from './inherit';
import { ImportReport } from './report';
import { pinBackground, readBackground } from './background';
import type { FillStyles } from './style-matrix';
import { attr, child, descendant, parseXml } from './xml';

/**
 * OOXML `<p:sldLayout type>` value → one of our built-in layout ids.
 *
 * PPTX defines ~30 layout `type` tokens; we collapse them onto the 11
 * Google-Slides-parity layouts shipped in v0.4.0. Any unrecognised
 * token falls back to `title-body` (the most common one in real decks)
 * and bumps `report.unknownLayoutTypes`.
 *
 * The benchmark Yorkie 캐즘 deck uses only `tx`, `secHead`, `body`, and
 * `title` — all covered explicitly below.
 */
const TYPE_TO_BUILT_IN: Record<string, string> = {
  title: 'title-slide',
  ctrTitle: 'title-slide',
  secHead: 'section-header',
  obj: 'title-body',
  tx: 'title-body',
  body: 'one-column-text',
  titleOnly: 'title-only',
  twoColTx: 'title-two-columns',
  twoObj: 'title-two-columns',
  twoTxTwoObj: 'title-two-columns',
  blank: 'blank',
};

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
  if (sldLayout && bgCtx) tagBulletPictures(sldLayout, bgCtx.imageCtx);
  const rawType = sldLayout ? attr(sldLayout, 'type') : undefined;
  const builtInId = rawType ? TYPE_TO_BUILT_IN[rawType] : undefined;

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
    placeholders: sldLayout ? collectPlaceholders(sldLayout) : [],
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
