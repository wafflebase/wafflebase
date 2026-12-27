import {
  bandRunExtras,
  computeLayout,
  normalizeBlockStyle,
  SLIDES_LAYOUT_OPTIONS,
} from '@wafflebase/docs';
import type {
  Block,
  DocumentLayout,
  LayoutOptions,
  TextMeasurer,
} from '@wafflebase/docs';
import {
  OPEN_KIND_ENDS,
  TEXT_OVERHANG,
  addSolidCell,
  arrowheadGeometry,
  autofitLimit,
  blocksToFit,
  buildConnectorPath,
  connectorEnds,
  pathCurves,
  pathMidpoint,
  pathPoints,
  pointBounds,
  buildElementWorldLookup,
  compoundGaps,
  compoundLines,
  effectsOfText,
  dashArray,
  flowAnchor,
  freeformEnds,
  freeformParts,
  freeformSubpaths,
  isTurned,
  isWire,
  layoutChart,
  lineBounds,
  lineOutline,
  liftTextEffects,
  paintOverhang,
  presetTextInset,
  readChartData,
  readPaint,
  gradientPathOf,
  chartLook,
  readEffects,
  readPicture,
  readTextWarp,
  readThreeD,
  readTile,
  scaleBlocks,
  shadeFill,
  solidCellsOutline,
  frameLine,
  strokePasses,
  textBodyFrame,
  textLayoutOptions,
  warpText,
} from '@wafflebase/slides';
import type {
  ArrowheadPair,
  ChartMark,
  ConnectorElement,
  Element,
  Frame,
  ImageClip,
  LineEnds,
  SolidCells,
  Stroke,
  TextBody,
  TextWarp,
  Theme,
} from '@wafflebase/slides';
import {
  MASK_COST,
  matrix,
  reflected,
  spendRaster,
  withEffects,
  withReflection,
} from './effects';
import { resolveFill, resolvePaint, luminance, type Paint } from './color';
import {
  addDef,
  paintServer,
  pictureEffects,
  pictureServer,
  readCrop,
  type Box,
  type Defs,
} from './paint';
import { freeformPathData, shapeLayers, type ShapeLayer } from './path';
import {
  solidElement,
  solidPaint,
  solidText,
  turnedGroup,
  type StandingText,
} from './solid';
import { attrs, esc, fontStack, n } from './svg';
import {
  estimatedInk,
  paintLayout,
  PX_PER_PT,
  type TextBudget,
  type TextPaint,
} from './text';

/**
 * The slides scene model (slides and boards share it) painted as SVG.
 *
 * Geometry is exact: frames, rotation, the preset shape outlines (from the
 * slides preset definitions), connector routes (`buildConnectorPath`), table
 * grids. Text is laid out by the docs engine with an estimating measurer,
 * so line breaks are close to, not identical with, the browser's. Images
 * are embedded when the caller can fetch their bytes, else drawn as
 * labelled placeholders, and so are charts that do not say how they look
 * (`data.format`, which a PPTX import writes). Of the effects, those a PPTX
 * import brings are drawn (`effects.ts`, `solid.ts`), and reflections; shadows
 * made in the app and image brightness and contrast are not.
 */

export interface SceneImages {
  /** A `data:` URI for an image `src`, or undefined to draw a placeholder. */
  href(src: string): string | undefined;
}

export interface SceneStats {
  /** Elements drawn (group members included). */
  elements: number;
  /** Elements past {@link MAX_SCENE_ELEMENTS}, not drawn. */
  elementsSkipped: number;
  imagesEmbedded: number;
  imagePlaceholders: number;
  /** Picture fills drawn as their base colour. */
  pictureFillsMissing: number;
  /** Charts drawn as placeholders. */
  charts: number;
  /** Paths and texts of the other charts. */
  chartMarks: number;
  /** What filters and masks take so far; see {@link spendRaster}. */
  rasterCost: number;
  /** Effects and outlines drawn plainly for want of that. */
  effectsSkipped: number;
  /** Pixels of light worked out so far for solid elements. */
  solidCells: number;
}

export interface SceneContext {
  theme: Theme;
  /** Deck font pre-scale (`deckFontScale`); 1 for boards. */
  fontScale: number;
  measurer: TextMeasurer;
  images: SceneImages;
  stats: SceneStats;
  /** Size of what is shown, in the units elements are placed in. */
  view: { w: number; h: number };
  /** Gradients, patterns and clips the markup refers to; see {@link defsMarkup}. */
  defs: Defs;
  /** What the text effects of the scene may still take. */
  textBudget: TextBudget;
  /**
   * Set within a group with effects. Those of a group in it are left out: each
   * level would multiply what the rasterizer has to paint.
   */
  grouped?: boolean;
  /** Where a turned group collects the text that faces the viewer. */
  standing?: StandingText[];
}

export function newStats(): SceneStats {
  return {
    elements: 0,
    elementsSkipped: 0,
    imagesEmbedded: 0,
    imagePlaceholders: 0,
    pictureFillsMissing: 0,
    charts: 0,
    chartMarks: 0,
    rasterCost: 0,
    effectsSkipped: 0,
    solidCells: 0,
  };
}

/** The `<defs>` content everything drawn with `ctx` refers to. */
export function defsMarkup(ctx: SceneContext): string {
  return [...ctx.defs.values()].join('');
}

/**
 * Most elements (group members included) one scene draws. Bounds the SVG
 * built on the request path for a huge board or slide; a viewer zooms into
 * a region long before this many elements are legible.
 */
export const MAX_SCENE_ELEMENTS = 2000;
/** Most paths and texts the charts of one scene take, for the same reason. */
export const MAX_CHART_MARKS = 20_000;

const SHAPE_PAD = { left: 14.4, top: 7.2, right: 14.4, bottom: 7.2 };
const ZERO_INSET = { left: 0, top: 0, right: 0, bottom: 0 };
const CELL_PAD = { top: 4, right: 8, bottom: 4, left: 8 };
const CELL_BORDER = { color: '#D1D5DB', width: 1 };

type Inset = typeof ZERO_INSET;

/** Paint `elements` (top level of a slide or board) in order. */
export function renderElements(
  elements: readonly Element[],
  ctx: SceneContext,
  include: (el: Element) => boolean = () => true,
): string {
  const list = Array.isArray(elements) ? elements.filter(isElement) : [];
  // Connectors and groups resolve against every element, drawn or not.
  const world = buildElementWorldLookup(list);
  return list
    .filter(include)
    .map((el) => renderElement(el, world, ctx))
    .join('');
}

function isElement(value: unknown): value is Element {
  const el = value as Element | null;
  return (
    !!el &&
    typeof el === 'object' &&
    typeof el.type === 'string' &&
    (el.type === 'connector' || !!el.frame)
  );
}

function renderElement(
  el: Element,
  world: ReadonlyMap<string, Element>,
  ctx: SceneContext,
): string {
  if (ctx.stats.elements >= MAX_SCENE_ELEMENTS) {
    ctx.stats.elementsSkipped += 1;
    return '';
  }
  ctx.stats.elements += 1;
  try {
    switch (el.type) {
      case 'group': {
        const effects = ctx.grouped ? undefined : el.data?.effects;
        const texts: StandingText[] = [];
        const turns = isTurned(readThreeD(effects?.threeD)?.scene);
        const inner =
          readEffects(effects) || effects?.threeD || effects?.reflection
            ? { ...ctx, grouped: true, ...(turns && { standing: texts }) }
            : ctx;
        const body = (el.data?.children ?? [])
          .filter(isElement)
          .map((child) =>
            renderElement(world.get(child.id) ?? child, world, inner),
          )
          .join('');
        const frame = world.get(el.id)?.frame ?? el.frame;
        const shown = turnedGroup(
          body,
          frame,
          effects,
          TEXT_OVERHANG,
          ctx,
          texts,
        ) ?? {
          markup: body + texts.map((t) => t.markup).join(''),
          overhang: TEXT_OVERHANG,
        };
        return withReflection(
          withEffects(shown.markup, effects, frame, shown.overhang, ctx),
          effects,
          frame,
          ctx,
        );
      }
      case 'connector':
        return renderConnector(el, world, ctx);
      default:
        return renderFramed(el, ctx);
    }
  } catch {
    // A malformed element must not sink the whole preview.
    return '';
  }
}

/** An element with its effects, which its text only has when it is all there is. */
function renderFramed(
  el: Exclude<Element, { type: 'connector' }>,
  ctx: SceneContext,
): string {
  const { body, text: letters } = renderLocal(el, ctx);
  let flat = letters;
  const own =
    el.type === 'text' ? el.data : el.type === 'shape' && el.data.text;
  const stands = flat && own ? readThreeD(own.threeD)?.flat : undefined;
  if (stands && ctx.standing) {
    const markup = framed(el.frame, flat);
    ctx.standing.push({ markup, frame: el.frame, z: stands.z });
    flat = '';
  }
  const text = own ? solidText(flat, own, el.frame, TEXT_OVERHANG, ctx) : flat;
  const data = el.data as {
    effects?: unknown;
    fill?: unknown;
    stroke?: Stroke;
  };
  const bare = !body && (el.type === 'shape' || el.type === 'text');
  const overhang = bare
    ? TEXT_OVERHANG
    : paintOverhang(el.frame, data as Parameters<typeof paintOverhang>[1]);
  const single =
    el.type === 'shape' || el.type === 'text' || el.type === 'image';
  const solid = single
    ? solidElement(el, body, text, overhang, ctx)
    : undefined;
  let drawn: string;
  if (solid) {
    const markup = framed(el.frame, solid.markup);
    drawn = withEffects(markup, data?.effects, el.frame, solid.overhang, ctx);
  } else {
    const affected = framed(el.frame, bare ? text : body);
    drawn =
      withEffects(affected, data?.effects, el.frame, overhang, ctx) +
      (bare ? '' : framed(el.frame, text));
  }
  return single ? withReflection(drawn, el.data.effects, el.frame, ctx) : drawn;
}

/** Wrap element-local markup in the frame's translate + rotation. */
function framed(frame: Frame, body: string): string {
  if (!body) return '';
  const deg = ((frame.rotation ?? 0) * 180) / Math.PI;
  const rotate = deg
    ? ` rotate(${n(deg)} ${n(frame.w / 2)} ${n(frame.h / 2)})`
    : '';
  return `<g transform="translate(${n(frame.x)} ${n(frame.y)})${rotate}">${body}</g>`;
}

type Local = { body: string; text: string };

/** What an element paints in its own coordinates, its text apart. */
function renderLocal(el: Element, ctx: SceneContext): Local {
  const { w, h } = el.frame;
  switch (el.type) {
    case 'text': {
      const box = boxMarkup(w, h, el.data.fill, el.data.stroke, ctx);
      const { rotation } = el.frame;
      const inset = el.data.inset ?? ZERO_INSET;
      return {
        body: box,
        text: textBody(el.data, w, h, inset, 'top', ctx, undefined, rotation),
      };
    }
    case 'shape':
      return shape(el, ctx);
    case 'image':
      return { body: image(el, ctx), text: '' };
    case 'table':
      return { body: table(el, ctx), text: '' };
    case 'chart':
      return { body: chart(el, ctx), text: '' };
    default:
      return { body: '', text: '' };
  }
}

/** A stored stroke or cell border, unchecked. */
type StoredLine = {
  color: unknown;
  width: number;
  dash?: string;
  dashes?: number[];
  compound?: Stroke['compound'];
  align?: Stroke['align'];
};

function strokeAttrs(
  stroke: StoredLine | undefined,
  ctx: SceneContext,
  box: Box,
): Record<string, string | number | undefined> {
  if (!stroke || !(stroke.width > 0)) return { stroke: 'none' };
  const paint = resolvePaint(stroke.color, ctx.theme);
  if (!paint) return { stroke: 'none' };
  const dash =
    stroke.dash === 'dashed'
      ? `${n(stroke.width * 4)} ${n(stroke.width * 3)}`
      : stroke.dash === 'dotted'
        ? `${n(stroke.width)} ${n(stroke.width * 2)}`
        : // The OOXML presets and custom dashes a PPTX import keeps.
          dashArray(
            stroke.dash as Stroke['dash'],
            stroke.width,
            undefined,
            stroke.dashes,
          )
            .map(n)
            .join(' ') || undefined;
  // As `strokePaint` of the slides package has it.
  const own = readPaint(stroke.color);
  const around: Box =
    own?.kind === 'gradient' && own.type === 'shape'
      ? {
          x: box.x - stroke.width / 2,
          y: box.y - stroke.width / 2,
          w: box.w + stroke.width,
          h: box.h + stroke.width,
          as: 'other',
        }
      : box;
  const server = paintServer(stroke.color, around, ctx.theme, ctx.defs);
  return {
    stroke: server ?? paint.color,
    'stroke-opacity': !server && paint.opacity < 1 ? paint.opacity : undefined,
    'stroke-width': stroke.width,
    'stroke-dasharray': dash,
  };
}

type StrokeStyle = ReturnType<typeof strokeAttrs>;

/** Beyond any slide or board coordinate. */
const EVERYWHERE = 'M-1000000 -1000000H1000000V1000000H-1000000Z';

function clipTo(d: string, evenodd: boolean, ctx: SceneContext): string {
  const rule = evenodd ? 'evenodd' : undefined;
  return addDef(
    ctx.defs,
    (id) =>
      `<clipPath ${attrs({ id })}><path ${attrs({ d, 'clip-rule': rule })}/></clipPath>`,
  );
}

/**
 * The outline `d` filled and stroked. A line of several, or one kept inside
 * its outline, is a mask of {@link strokePasses} over a plain stroke.
 */
function outlineMarkup(
  d: string,
  stored: StoredLine | undefined,
  style: StrokeStyle,
  own: Record<string, string | number | undefined>,
  ctx: SceneContext,
  box: { w: number; h: number },
  { open = false, evenodd = false }: { open?: boolean; evenodd?: boolean } = {},
): string {
  const passes =
    stored && style.stroke !== 'none'
      ? strokePasses(stored as Stroke, !open)
      : undefined;
  if (!passes || !spendRaster(ctx, MASK_COST, box))
    return `<path ${attrs({ d, ...own, ...style })}/>`;
  const side = (at: 'in' | 'out' | 'both') =>
    at === 'in'
      ? clipTo(d, evenodd, ctx)
      : at === 'out'
        ? // Turned inside out, which even-odd filling makes exact.
          clipTo(EVERYWHERE + d, true, ctx)
        : undefined;
  const join = { fill: 'none', 'stroke-linejoin': 'round' };
  const lines = passes.map((p) => {
    const line = {
      d,
      ...join,
      stroke: p.erase ? '#000000' : '#ffffff',
      'stroke-width': p.width * stored!.width,
      'clip-path': side(p.side),
    };
    return `<path ${attrs(line)}/>`;
  });
  const mask = maskOf(lines.join(''), ctx);
  const line = {
    d,
    ...style,
    ...join,
    'stroke-width': passes[0].width * stored!.width,
    mask,
  };
  const filled = own.fill !== 'none' ? `<path ${attrs({ d, ...own })}/>` : '';
  return `${filled}<path ${attrs(line)}/>`;
}

/** What {@link compoundGaps} leaves of an open line. */
function gapMask(
  stroke: Stroke,
  points: readonly { x: number; y: number }[],
  ctx: SceneContext,
): string | undefined {
  const gaps = compoundGaps(stroke, points);
  if (!gaps || !spendRaster(ctx, MASK_COST, pointBounds(points)))
    return undefined;
  const lines = gaps.map(({ points: gap, width }) => {
    const d = `M${gap.map((p) => `${n(p.x)} ${n(p.y)}`).join('L')}`;
    const line = { d, fill: 'none', stroke: '#000000', 'stroke-width': width };
    return `<path ${attrs(line)}/>`;
  });
  return maskOf(
    `<rect ${attrs({ ...bigBox, fill: '#ffffff' })}/>${lines.join('')}`,
    ctx,
  );
}

function maskOf(markup: string, ctx: SceneContext): string {
  const area = { maskUnits: 'userSpaceOnUse', ...bigBox };
  return addDef(
    ctx.defs,
    (id) => `<mask ${attrs({ id, ...area })}>${markup}</mask>`,
  );
}

const bigBox = { x: -1e6, y: -1e6, width: 2e6, height: 2e6 };

/** The picture a fill carries, or undefined to paint its base colour. */
function pictureFill(
  fill: unknown,
  box: Box,
  ctx: SceneContext,
): string | undefined {
  const picture = readPicture(fill);
  if (!picture) return undefined;
  const href = (src: string) => ctx.images.href(src);
  const server = pictureServer(picture, href, box, ctx.theme, ctx.defs);
  if (server) return server;
  ctx.stats.pictureFillsMissing += 1;
  return undefined;
}

/** `paint` is `fill` already resolved to a solid (for its text to contrast with). */
function fillAttrs(
  paint: Paint | undefined,
  fill: unknown,
  ctx: SceneContext,
  box: Box,
) {
  const server =
    paint &&
    (pictureFill(fill, box, ctx) ??
      paintServer(fill, box, ctx.theme, ctx.defs));
  if (server) return { fill: server };
  return paint
    ? {
        fill: paint.color,
        'fill-opacity': paint.opacity < 1 ? paint.opacity : undefined,
      }
    : { fill: 'none' };
}

const rectPath = (w: number, h: number) => `M0 0H${n(w)}V${n(h)}H0Z`;

function boxMarkup(
  w: number,
  h: number,
  fill: unknown,
  stroke: StoredLine | undefined,
  ctx: SceneContext,
): string {
  const paint = resolveFill(fill as never, ctx.theme);
  if (!paint && !(stroke && stroke.width > 0)) return '';
  const box = { x: 0, y: 0, w, h };
  const style = strokeAttrs(stroke, ctx, box);
  if (stroke?.compound || stroke?.align) {
    const own = fillAttrs(paint, fill, ctx, box);
    return outlineMarkup(rectPath(w, h), stroke, style, own, ctx, box);
  }
  return `<rect ${attrs({ x: 0, y: 0, width: w, height: h, ...fillAttrs(paint, fill, ctx, box), ...style })}/>`;
}

/** One path of a shape, with the ends of its lines where a freeform has them. */
type Layer = ShapeLayer & { ends?: LineEnds[] };

/** The paths of a preset or freeform, or undefined for neither. */
function outlineLayers(
  geom: Pick<ImageClip, 'kind' | 'adjustments' | 'path'>,
  w: number,
  h: number,
): Layer[] | undefined {
  if (geom.kind !== 'freeform') {
    return shapeLayers(geom.kind, w, h, geom.adjustments);
  }
  if (!geom.path?.commands) return undefined;
  return freeformParts(geom.path).map(({ fill, stroke, shade, ...part }) => {
    const commands = [...part.commands];
    return {
      d: freeformPathData(commands, w, h),
      fill,
      stroke,
      shade,
      open: freeformSubpaths(commands).some((sub) => !sub.closed),
      ends: freeformEnds({ commands }, { w, h }),
    };
  });
}

/** The area of a preset or freeform: all that it fills. */
function areaPath(
  geom: Pick<ImageClip, 'kind' | 'adjustments' | 'path'>,
  w: number,
  h: number,
): string | undefined {
  if (geom.path?.commands) return freeformPathData(geom.path.commands, w, h);
  const filled = outlineLayers(geom, w, h)?.filter((l) => l.fill);
  return filled?.map((l) => l.d).join('') || undefined;
}

/** The box of a preset or freeform, with the outline its gradients follow. */
function outlinedBox(
  kind: string,
  d: string | undefined,
  w: number,
  h: number,
): Box {
  // A rectangle's own gradient is exact, and lighter.
  const as = gradientPathOf(kind);
  return { x: 0, y: 0, w, h, as, outline: as === 'rect' ? undefined : d };
}

/** The mirror transform of a flipped frame, about its own box. */
function flipTransform({ w, h, flipH, flipV }: Frame): string | undefined {
  if (!flipH && !flipV) return undefined;
  return `translate(${flipH ? n(w) : 0} ${flipV ? n(h) : 0}) scale(${flipH ? -1 : 1} ${flipV ? -1 : 1})`;
}

/** One path of a shape. A picture fill is shaded by black or white over it. */
function layerMarkup(
  { d, fill, stroke, shade, open, ends }: Layer,
  data: Extract<Element, { type: 'shape' }>['data'],
  ctx: SceneContext,
  box: Box,
  strokeStyle: StrokeStyle,
): string {
  const color = fill && data.fill ? data.fill : undefined;
  const style = stroke ? strokeStyle : { stroke: 'none' };
  const evenodd = data.path?.rule === 'evenodd';
  const rule = { 'fill-rule': evenodd ? 'evenodd' : undefined };
  let under = '';
  let own: Record<string, string | number | undefined> = { fill: 'none' };
  if (color) {
    const picture = readPicture(color);
    const shown = picture ? color : shadeFill(color, shade, ctx.theme);
    const paint = resolveFill(shown as never, ctx.theme);
    own = { ...fillAttrs(paint, shown, ctx, box), ...rule };
    if (picture && shade) {
      under = `<path ${attrs({ d, ...own })}/>`;
      own = {
        fill: shade > 0 ? '#ffffff' : '#000000',
        'fill-opacity': Math.abs(shade) * (picture.opacity ?? 1),
        ...rule,
      };
    }
  }
  const line = { open, evenodd };
  const drawn =
    under + outlineMarkup(d, data.stroke, style, own, ctx, box, line);
  if (!ends || !data.arrowheads || style.stroke === 'none') return drawn;
  return lineWithHeads(drawn, ends, data.arrowheads, strokeStyle, ctx);
}

function shape(
  el: Extract<Element, { type: 'shape' }>,
  ctx: SceneContext,
): Local {
  const { w, h } = el.frame;
  const data = el.data;
  const layers = outlineLayers(data, w, h);
  const paint = resolveFill(data.fill, ctx.theme);
  const box = outlinedBox(data.kind, areaPath(data, w, h), w, h);
  const stroke = strokeAttrs(data.stroke, ctx, box);
  // Nothing to paint is no markup, which leaves the effects to the text.
  const visible = paint || stroke.stroke !== 'none';
  let outline = !visible
    ? ''
    : layers
      ? layers.map((l) => layerMarkup(l, data, ctx, box, stroke)).join('')
      : boxMarkup(w, h, data.fill, data.stroke, ctx);
  const ends = OPEN_KIND_ENDS.get(data.kind);
  if (ends && data.arrowheads && stroke.stroke !== 'none') {
    const at = ends({ w, h }, data.adjustments);
    outline = lineWithHeads(outline, at, data.arrowheads, stroke, ctx);
  }
  const transform = outline && flipTransform(el.frame);
  if (transform) outline = `<g ${attrs({ transform })}>${outline}</g>`;
  const inset: Inset = presetTextInset(
    data.kind,
    { w, h },
    data.text?.inset ?? SHAPE_PAD,
    data.adjustments,
    el.frame,
    data.path,
  );
  const text = data.text
    ? textBody(
        data.text,
        w,
        h,
        inset,
        'middle',
        ctx,
        paint?.color,
        el.frame.rotation,
      )
    : '';
  return { body: outline, text };
}

// ------------------------------------------------------------------- text

function hasText(blocks: Block[] | undefined): blocks is Block[] {
  return (
    Array.isArray(blocks) &&
    blocks.some((b) => (b?.inlines ?? []).some((i) => i?.text))
  );
}

/**
 * Lay out `blocks` at `width`: styles normalized, deck pre-scale applied,
 * then (for shrink autofit) scaled down until they fit `maxHeight`.
 */
export function layoutBlocks(
  blocks: Block[],
  width: number,
  ctx: Pick<SceneContext, 'fontScale' | 'measurer'>,
  shrinkToHeight?: number,
  options: LayoutOptions = SLIDES_LAYOUT_OPTIONS,
  /** `autofitLimit`; it comes from stored content. */
  shrinkMin?: number,
): DocumentLayout {
  const lay = (bs: Block[]) =>
    computeLayout(
      bs,
      ctx.measurer,
      Math.max(1, width),
      undefined,
      undefined,
      undefined,
      undefined,
      options,
    );
  let prepared: Block[] = blocks.map((b) => ({
    ...b,
    inlines: (b.inlines ?? []).map((inline) => {
      const style = { ...inline.style };
      bandRunExtras(style);
      return { ...inline, style };
    }),
    style: normalizeBlockStyle(b.style ?? {}),
  }));
  prepared = scaleBlocks(prepared, ctx.fontScale);
  let { layout } = lay(prepared);
  const fits = (scale: number): boolean =>
    lay(blocksToFit(scaleBlocks(prepared, scale), shrinkMin)).layout
      .totalHeight <= shrinkToHeight!;
  if (
    shrinkToHeight !== undefined &&
    layout.totalHeight > shrinkToHeight &&
    !fits(1)
  ) {
    let lo = Math.min(1, Math.max(0.25, Number(shrinkMin) || 0));
    let hi = 1;
    for (let i = 0; i < 6 && lo < hi; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    layout = lay(scaleBlocks(prepared, lo)).layout;
  }
  return layout;
}

export function textPaint(ctx: SceneContext, backdrop?: string): TextPaint {
  const themeText =
    resolvePaint({ kind: 'role', role: 'text' }, ctx.theme)?.color ?? '#000000';
  // On a dark fill with no explicit run colour, prefer a light default.
  const fallback =
    backdrop && luminance(backdrop) < 0.18 && luminance(themeText) < 0.18
      ? '#ffffff'
      : themeText;
  return {
    color: (stored) => {
      if (stored == null || stored === '') return undefined;
      // Mirrors slides `makeColorResolver`: the docs default black string
      // means "theme text colour".
      if (typeof stored === 'string' && stored.toLowerCase() === '#000000') {
        return themeText;
      }
      return resolvePaint(stored, ctx.theme)?.color;
    },
    budget: ctx.textBudget,
    fill: (stored, box) => {
      if (!readPicture(stored)) {
        return paintServer(stored, box, ctx.theme, ctx.defs);
      }
      // Each is a pattern with the picture in it.
      if (ctx.textBudget.copies <= 0) return undefined;
      ctx.textBudget.copies -= 1;
      return pictureFill(stored, box, ctx);
    },
    blur: (px, { w, h }) =>
      // The filter reaches half a box further on every side.
      spendRaster(ctx, 1, { w: 2 * w, h: 2 * h })
        ? addDef(
            ctx.defs,
            (id) =>
              `<filter ${attrs({ id, x: '-50%', y: '-50%', width: '200%', height: '200%' })}><feGaussianBlur ${attrs({ stdDeviation: px })}/></filter>`,
          )
        : undefined,
    effect: (body, effect, box) => {
      const { reflection, ...rest } = effectsOfText(effect);
      if (reflection) return reflected(body, reflection, box, ctx);
      // Room for glyphs that lean out of the box.
      return withEffects(body, rest, { ...box, rotation: 0 }, box.h / 2, ctx);
    },
    ownUnderlines: true,
    defaultColor: fallback,
    defaultFont: ctx.theme.fonts?.body,
    image: (box, src, alt) => imageMarkup(box, src, alt, 'contain', ctx),
  };
}

function textBody(
  body: TextBody,
  w: number,
  h: number,
  inset: Inset,
  defaultAnchor: 'top' | 'middle' | 'bottom',
  ctx: SceneContext,
  backdrop?: string,
  /** Rotation the element's group already has, for `upright` text. */
  rotation = 0,
): string {
  if (!body || !hasText(body.blocks)) return '';
  const box = textBodyFrame(
    {
      x: inset.left,
      y: inset.top,
      w: Math.max(0, w - inset.left - inset.right),
      h: Math.max(0, h - inset.top - inset.bottom),
      rotation: 0,
    },
    body,
    rotation,
  );
  const warp = readTextWarp(body.warp);
  const layout = layoutBlocks(
    body.blocks,
    box.w,
    ctx,
    body.autofit === 'shrink' ? box.h : undefined,
    textLayoutOptions(body, box.h),
    autofitLimit(body.autofitSaved, body.blocks, { w, h }),
  );
  const anchor = flowAnchor(
    body.verticalAnchor ?? defaultAnchor,
    body.direction,
  );
  const slack = box.h - layout.totalHeight;
  const originY =
    box.y + (anchor === 'middle' ? slack / 2 : anchor === 'bottom' ? slack : 0);
  const paint = textPaint(ctx, backdrop);
  const text =
    (warp && warpedText(layout, warp, box, originY - box.y, paint, ctx)) ??
    paintLayout(layout, box.x, originY, paint);
  if (box.rotation === 0) return text;
  const angle = (box.rotation * 180) / Math.PI;
  return `<g transform="rotate(${n(angle)} ${n(box.x + box.w / 2)} ${n(box.y + box.h / 2)})">${text}</g>`;
}

/** The mesh text is bent over: coarse, as each triangle has the text painted again. */
const WARP_MESH = { columns: 16, rows: 1 };
const WARP_PREFIX = 'warp';
/** About what the markup of one glyph takes. */
const GLYPH_MARKUP = 250;

/**
 * WordArt, as `warped-text.ts` of the slides package paints it: the flat text
 * once per triangle of a mesh, clipped to it, or whole glyphs on a path.
 * `undefined` when there is nothing to bend, or when that takes more than is
 * left of the text budget: the rasterizer draws the text anew each time.
 */
function warpedText(
  flat: DocumentLayout,
  warp: TextWarp,
  box: Frame,
  originY: number,
  paint: TextPaint,
  ctx: SceneContext,
): string | undefined {
  const { blocks, effects } = liftTextEffects(flat.blocks.map((b) => b.block));
  // Of the same size: effects take no room.
  const layout: DocumentLayout = {
    ...flat,
    blocks: flat.blocks.map((b, i) => ({
      ...b,
      block: blocks[i],
      lines: b.lines.map((line) => ({
        ...line,
        runs: line.runs.map((run) => ({
          ...run,
          inline: blocks[i].inlines[run.inlineIndex] ?? run.inline,
        })),
      })),
    })),
  };
  const warped = warpText(
    warp,
    box,
    layout,
    { x: 0, y: originY },
    (run, line) =>
      estimatedInk(
        run,
        line.baseline ?? (line.height + (line.maxFontSizePx ?? 0) * 0.8) / 2,
      ),
    WARP_MESH,
  );
  if (!warped) return undefined;
  let body: string;
  const { textBudget } = ctx;
  if (warped.kind === 'glyphs') {
    const cost = warped.glyphs.length * GLYPH_MARKUP;
    if (cost > textBudget.markup) return undefined;
    textBudget.markup -= cost;
    body = warped.glyphs
      .map(({ layout: glyph, m, line }) => {
        const { fill } = paint;
        const across = { x: line.x, w: line.width };
        const own: TextPaint = {
          ...paint,
          place: 'center',
          fill: fill && ((color, at) => fill(color, { ...at, ...across })),
        };
        return `<g ${attrs({ transform: matrix(m) })}>${paintLayout(glyph, 0, 0, own)}</g>`;
      })
      .join('');
  } else {
    const text = paintLayout(layout, 0, originY, { ...paint, place: 'fit' });
    const cost = text.length * warped.triangles.length;
    if (cost > textBudget.markup) return undefined;
    textBudget.markup -= cost;
    const used = [...ctx.defs.keys()].filter((k) => k.startsWith(WARP_PREFIX));
    const id = `${WARP_PREFIX}${used.length}`;
    ctx.defs.set(id, `<g ${attrs({ id })}>${text}</g>`);
    body = warped.triangles
      .map(({ from, m }) => {
        const d = `M${from.map((p) => `${n(p.x)} ${n(p.y)}`).join('L')}Z`;
        // Without anti-aliasing: the triangles meet in hairlines otherwise.
        const clip = addDef(
          ctx.defs,
          (clipId) =>
            `<clipPath ${attrs({ id: clipId })}><path ${attrs({ d, 'shape-rendering': 'crispEdges' })}/></clipPath>`,
        );
        return `<g ${attrs({ transform: matrix(m) })}><g ${attrs({ 'clip-path': clip })}><use ${attrs({ href: `#${id}` })}/></g></g>`;
      })
      .join('');
  }
  if (effects) {
    const { reflection, ...rest } = effects;
    const frame = { x: 0, y: 0, w: box.w, h: box.h, rotation: 0 };
    body = withEffects(body, rest, frame, TEXT_OVERHANG, ctx);
    if (reflection) {
      body = reflected(body, reflection, frame, ctx) + body;
    }
  }
  return `<g ${attrs({ transform: `translate(${n(box.x)} ${n(box.y)})` })}>${body}</g>`;
}

// ------------------------------------------------------------------ media

export function imageMarkup(
  box: { x: number; y: number; w: number; h: number },
  src: string,
  alt: string | undefined,
  fit: string | undefined,
  ctx: SceneContext,
  effects: { opacity?: number; filter?: string } = {},
): string {
  const href = src ? ctx.images.href(src) : undefined;
  if (href) {
    ctx.stats.imagesEmbedded += 1;
    const ratio =
      fit === 'fill'
        ? 'none'
        : fit === 'cover'
          ? 'xMidYMid slice'
          : 'xMidYMid meet';
    return `<image ${attrs({ x: box.x, y: box.y, width: box.w, height: box.h, preserveAspectRatio: ratio, href, ...effects })}/>`;
  }
  ctx.stats.imagePlaceholders += 1;
  return placeholder(box, `image${alt ? `: ${alt}` : ''}`);
}

/** A light box with a cross and a label: "something is here". */
export function placeholder(
  box: { x: number; y: number; w: number; h: number },
  label: string,
): string {
  const { x, y, w, h } = box;
  const size = Math.max(10, Math.min(28, h / 6, w / 12));
  const text = label.length > 80 ? `${label.slice(0, 79)}…` : label;
  return (
    `<g><rect ${attrs({ x, y, width: w, height: h, fill: '#eef1f5', stroke: '#9aa4b2', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' })}/>` +
    `<path ${attrs({ d: `M${n(x)} ${n(y)}L${n(x + w)} ${n(y + h)}M${n(x + w)} ${n(y)}L${n(x)} ${n(y + h)}`, stroke: '#c9d0da', 'stroke-width': 1 })}/>` +
    `<text ${attrs({ x: x + w / 2, y: y + h / 2 + size / 3, 'text-anchor': 'middle', 'font-size': size, 'font-family': fontStack(undefined), fill: '#556070' })}>${esc(text)}</text></g>`
  );
}

function image(
  el: Extract<Element, { type: 'image' }>,
  ctx: SceneContext,
): string {
  const { w, h } = el.frame;
  const data = el.data;
  if (!data || ((data.opacity ?? 1) <= 0 && !data.fill) || !(w > 0 && h > 0)) return '';
  const frame = { x: 0, y: 0, w, h };
  const transform = flipTransform(el.frame);
  const src = data.src ?? '';
  const outline = data.clip && areaPath(data.clip, w, h);
  const evenodd = data.clip?.path?.rule === 'evenodd';
  let picture: string;
  const href = src ? ctx.images.href(src) : undefined;
  if (href && readTile(data.tile)) {
    ctx.stats.imagesEmbedded += 1;
    const d = outline ?? `M0 0H${n(w)}V${n(h)}H0Z`;
    const hrefs = (from: string) => ctx.images.href(from);
    const fill = pictureServer(data, hrefs, frame, ctx.theme, ctx.defs);
    const rule = evenodd ? 'evenodd' : undefined;
    picture = `<path ${attrs({ transform, d, fill, 'fill-rule': rule })}/>`;
  } else if (href) {
    const c = readCrop(data.crop);
    const cropped = c === data.crop;
    // A crop is the whole bitmap drawn so large that its part fills the frame.
    const box = cropped
      ? { x: (-c.x / c.w) * w, y: (-c.y / c.h) * h, w: w / c.w, h: h / c.h }
      : frame;
    picture = imageMarkup(
      box,
      src,
      data.alt,
      cropped ? 'fill' : (data.fit ?? 'fill'),
      ctx,
      pictureEffects(data, ctx.theme, ctx.defs, {
        w: box.w,
        h: box.h,
        unit: { x: 1, y: 1 },
        href: (src) => ctx.images.href(src),
      }),
    );
    if (outline || cropped) {
      const shape = outline
        ? `<path ${attrs({ d: outline, 'clip-rule': evenodd ? 'evenodd' : undefined })}/>`
        : `<rect ${attrs({ width: w, height: h })}/>`;
      const clip = addDef(
        ctx.defs,
        (id) => `<clipPath ${attrs({ id })}>${shape}</clipPath>`,
      );
      picture = `<g ${attrs({ 'clip-path': clip })}>${picture}</g>`;
    }
    if (transform) picture = `<g ${attrs({ transform })}>${picture}</g>`;
  } else {
    // Neither cut nor mirrored: the label has to stay readable.
    picture = imageMarkup(frame, src, data.alt, data.fit, ctx);
  }
  // Also without the picture: the dry run finds those of the fill this way.
  const behind = resolveFill(data.fill, ctx.theme);
  if (behind) {
    const d = outline ?? rectPath(w, h);
    const rule = evenodd ? 'evenodd' : undefined;
    const paint = fillAttrs(behind, data.fill, ctx, frame);
    picture = `<path ${attrs({ transform, d, ...paint, 'fill-rule': rule })}/>${picture}`;
  }
  const around = data.stroke && !outline && frameLine(data.stroke, { w, h });
  const stored = around ? around.stroke : data.stroke;
  const stroke = strokeAttrs(
    stored,
    ctx,
    data.clip ? outlinedBox(data.clip.kind, outline, w, h) : frame,
  );
  if (stroke.stroke === 'none') return picture;
  const d = around
    ? `M${n(around.x)} ${n(around.y)}h${n(around.w)}v${n(around.h)}h${n(-around.w)}Z`
    : outline!;
  const joined = { ...stroke, 'stroke-linejoin': 'round' };
  if (!stored?.compound && !stored?.align) {
    return `${picture}<path ${attrs({ transform, d, fill: 'none', ...joined })}/>`;
  }
  const line = outlineMarkup(d, stored, stroke, { fill: 'none' }, ctx, frame, {
    evenodd,
  });
  return `${picture}<g ${attrs({ transform })}>${line}</g>`;
}

function chart(
  el: Extract<Element, { type: 'chart' }>,
  ctx: SceneContext,
): string {
  const marks = chartMarks(el, ctx);
  if (marks) {
    ctx.stats.chartMarks += costOf(marks);
    return marks.map((mark) => chartMark(mark, ctx)).join('');
  }
  ctx.stats.charts += 1;
  const d = el.data;
  const series = Array.isArray(d?.series) ? d.series.length : 0;
  const cats = Array.isArray(d?.categories) ? d.categories.length : 0;
  return placeholder(
    { x: 0, y: 0, w: el.frame.w, h: el.frame.h },
    `${d?.kind ?? ''} chart${d?.title ? ` "${d.title}"` : ''} (${series}×${cats})`,
  );
}

/** Marks, where a long path (the bands of a surface) counts as several. */
function costOf(marks: ChartMark[]): number {
  return marks.reduce(
    (sum, m) =>
      sum + 1 + (m.kind === 'path' ? Math.floor(m.path.length / 20) : 0),
    0,
  );
}

function chartMarks(
  { data: stored, frame: { w, h } }: Extract<Element, { type: 'chart' }>,
  ctx: SceneContext,
): ChartMark[] | undefined {
  const data = readChartData(stored);
  const format = chartLook(data);
  if (!format) return undefined;
  const marks = layoutChart(
    data,
    format,
    { w, h },
    {
      theme: ctx.theme,
      pxPerPt: ctx.fontScale * PX_PER_PT,
      office: data.format !== undefined,
      measure: (text, { px, bold, italic, family }) =>
        ctx.measurer.measureWidth(text, {
          family,
          size: px,
          weight: bold ? 'bold' : 'normal',
          style: italic ? 'italic' : 'normal',
        }),
    },
  );
  return ctx.stats.chartMarks + costOf(marks) > MAX_CHART_MARKS
    ? undefined
    : marks;
}

/** From the middle of a line of text to its baseline, in ems. */
const MIDDLE_TO_BASELINE = 0.35;

function chartMark(mark: ChartMark, ctx: SceneContext): string {
  if (mark.kind === 'text') {
    const { px, bold, italic, family, color } = mark.style;
    const paint = resolvePaint(color, ctx.theme);
    if (!paint) return '';
    const turn = mark.rotation
      ? `rotate(${n(mark.rotation)} ${n(mark.x)} ${n(mark.y)})`
      : undefined;
    return `<text ${attrs({
      x: mark.x,
      y: mark.y + px * MIDDLE_TO_BASELINE,
      transform: turn,
      'font-family': fontStack(family),
      'font-size': px,
      'font-weight': bold ? 700 : undefined,
      'font-style': italic ? 'italic' : undefined,
      'text-anchor': { left: undefined, center: 'middle', right: 'end' }[
        mark.align
      ],
      fill: paint.color,
      'fill-opacity': paint.opacity < 1 ? paint.opacity : undefined,
    })}>${esc(mark.text)}</text>`;
  }
  const { path, fill, line, box, clip, matrix } = mark;
  const drawn = `<path ${attrs({
    d: freeformPathData(path, 1, 1),
    ...fillAttrs(resolveFill(fill, ctx.theme), fill, ctx, box),
    ...strokeAttrs(line, ctx, box),
    'stroke-linejoin': line ? 'round' : undefined,
  })}/>`;
  const markup = matrix
    ? `<g transform="matrix(${matrix.map((v) => +v.toFixed(5)).join(' ')})">${drawn}</g>`
    : drawn;
  if (!clip) return markup;
  const rect = attrs({ x: clip.x, y: clip.y, width: clip.w, height: clip.h });
  const url = addDef(
    ctx.defs,
    (id) => `<clipPath ${attrs({ id })}><rect ${rect}/></clipPath>`,
  );
  return `<g clip-path="${url}">${markup}</g>`;
}

// ------------------------------------------------------------------ table

type Edge = {
  border: StoredLine | undefined;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

function table(
  el: Extract<Element, { type: 'table' }>,
  ctx: SceneContext,
): string {
  const { w } = el.frame;
  const rows = Array.isArray(el.data?.rows) ? el.data.rows : [];
  const widths = Array.isArray(el.data?.columnWidths)
    ? el.data.columnWidths
    : [];
  if (rows.length === 0 || widths.length === 0) return '';
  const total = widths.reduce((a, b) => a + b, 0) || 1;
  const colW = widths.map((cw) => (cw / total) * w);
  const colX = colW.map((_, i) => colW.slice(0, i).reduce((a, b) => a + b, 0));
  const spanW = (c: number, span: number) =>
    colW.slice(c, c + span).reduce((a, b) => a + b, 0);

  // Rows grow to fit their content, as the canvas table does.
  const heights = rows.map((row) => {
    let hgt = row.height ?? 0;
    (row.cells ?? []).forEach((cell, c) => {
      if (!cell || (cell.rowSpan ?? 1) > 1) return;
      const pad = { ...CELL_PAD, ...(cell.style?.padding ?? {}) };
      const inner = spanW(c, cell.gridSpan ?? 1) - pad.left - pad.right;
      // An empty paragraph is as high as its line, a new cell has none.
      if (!cell.body?.blocks?.length) return;
      const lay = layoutBlocks(
        cell.body.blocks,
        inner,
        ctx,
        undefined,
        textLayoutOptions(cell.body, Infinity),
      );
      hgt = Math.max(hgt, lay.totalHeight + pad.top + pad.bottom);
    });
    return hgt;
  });
  const rowY = heights.map((_, i) =>
    heights.slice(0, i).reduce((a, b) => a + b, 0),
  );

  const out: string[] = [];
  const fills: string[] = [];
  // Cells with one bevel and color are one solid.
  const solids = new Map<string, SolidCells>();
  const raised = new Map<Box, string>();
  const covered = new Set<string>();
  // Two cells share an edge; as on the canvas the heavier border, then the
  // darker one, is drawn, over every fill and text.
  const edges = new Map<string, Edge>();
  const diagonals: Edge[] = [];
  const addEdge = (
    border: Edge['border'],
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => {
    const key = [x1, y1, x2, y2].map(n).join();
    const other = edges.get(key)?.border;
    const lum = (b: Edge['border']) =>
      luminance(resolvePaint(b?.color, ctx.theme)?.color ?? '#808080');
    const wins =
      !other ||
      (border &&
        (border.width > other.width ||
          (border.width === other.width && lum(border) < lum(other))));
    if (wins) edges.set(key, { border, x1, y1, x2, y2 });
  };
  rows.forEach((row, r) => {
    (row.cells ?? []).forEach((cell, c) => {
      if (!cell || covered.has(`${r}:${c}`) || c >= colW.length) return;
      const gs = Math.max(1, cell.gridSpan ?? 1);
      const rs = Math.max(1, cell.rowSpan ?? 1);
      for (let dr = 0; dr < rs; dr++) {
        for (let dc = 0; dc < gs; dc++) {
          if (dr || dc) covered.add(`${r + dr}:${c + dc}`);
        }
      }
      const x = colX[c];
      const y = rowY[r];
      const cw = spanW(c, gs);
      const ch = heights.slice(r, r + rs).reduce((a, b) => a + b, 0);
      const box = { x, y, w: cw, h: ch };
      const own = cell.style?.fill;
      const fill = resolvePaint(own, ctx.theme);
      fills.push(
        `<rect ${attrs({ x, y, width: cw, height: ch, ...fillAttrs(fill, own, ctx, box) })}/>`,
      );
      const threeD = own ? readThreeD(cell.style?.threeD) : undefined;
      if (threeD && addSolidCell(solids, threeD, own!, box)) {
        raised.set(box, fills.pop()!);
      }
      const border = cell.style?.border ?? {};
      const [x2, y2] = [x + cw, y + ch];
      addEdge(border.top, x, y, x2, y);
      addEdge(border.bottom, x, y2, x2, y2);
      addEdge(border.left, x, y, x, y2);
      addEdge(border.right, x2, y, x2, y2);
      diagonals.push({ border: border.tlToBr, x1: x, y1: y, x2, y2 });
      diagonals.push({ border: border.blToTr, x1: x, y1: y2, x2, y2: y });
      const pad = { ...CELL_PAD, ...(cell.style?.padding ?? {}) };
      const text = textBody(
        {
          ...cell.body,
          verticalAnchor:
            cell.style?.verticalAlign ?? cell.body?.verticalAnchor,
        },
        cw,
        ch,
        pad,
        'top',
        ctx,
        fill?.color,
      );
      if (text)
        out.push(`<g transform="translate(${n(x)} ${n(y)})">${text}</g>`);
    });
  });
  const lines = [
    ...[...edges.values()].map((e) => ({
      ...e,
      border: e.border ?? CELL_BORDER,
    })),
    ...diagonals,
  ];
  const size = { w, h: heights.reduce((a, b) => a + b, 0) };
  for (const cells of solids.values()) {
    const { threeD, fill } = cells;
    const body = cells.boxes.map((box) => raised.get(box)).join('');
    const outline = solidCellsOutline(cells);
    const solid = solidPaint({ threeD, size, outline, fill }, body, '', 0, ctx);
    fills.push(solid?.markup ?? body);
  }
  out.unshift(...fills);
  for (const { border, ...line } of lines) {
    const s = strokeAttrs(border, ctx, {
      x: Math.min(line.x1, line.x2),
      y: Math.min(line.y1, line.y2),
      w: Math.abs(line.x2 - line.x1),
      h: Math.abs(line.y2 - line.y1),
    });
    if (!border || s.stroke === 'none') continue;
    const [from, to] = [
      { x: line.x1, y: line.y1 },
      { x: line.x2, y: line.y2 },
    ];
    for (const part of compoundLines(border, from, to)) {
      const ends = {
        x1: part.from.x,
        y1: part.from.y,
        x2: part.to.x,
        y2: part.to.y,
      };
      out.push(
        `<line ${attrs({ ...ends, ...s, 'stroke-width': part.width })}/>`,
      );
    }
  }
  return out.join('');
}

// -------------------------------------------------------------- connector

function renderConnector(
  el: ConnectorElement,
  world: ReadonlyMap<string, Element>,
  ctx: SceneContext,
): string {
  const path = buildConnectorPath(el, world);
  const curves = pathCurves(path);
  const pts = 'points' in path ? path.points : [];
  if (!curves && pts.length < 2) return '';
  const d = curves
    ? `M${n(curves[0].p0.x)} ${n(curves[0].p0.y)}` +
      curves
        .map(
          ({ c1, c2, p1 }) =>
            `C${n(c1.x)} ${n(c1.y)} ${n(c2.x)} ${n(c2.y)} ${n(p1.x)} ${n(p1.y)}`,
        )
        .join('')
    : pts.map((p, i) => `${i ? 'L' : 'M'}${n(p.x)} ${n(p.y)}`).join('');
  const mid = pathMidpoint(path);
  const stroke = el.stroke ?? {
    color: { kind: 'role', role: 'text' },
    width: 2,
  };
  const box = pointBounds(curves ? curves.flatMap((c) => [c.p0, c.p1]) : pts);
  const s = strokeAttrs(stroke, ctx, box);
  const points = pathPoints(path);
  const ends = connectorEnds(path);
  const mask = s.stroke !== 'none' ? gapMask(stroke, points, ctx) : undefined;
  const line = lineWithHeads(
    `<path ${attrs({ d, fill: 'none', ...s, mask })}/>`,
    [ends],
    el.arrowheads,
    s,
    ctx,
  );
  const bounds = lineBounds(points, ends, el.arrowheads, stroke.width);
  const frame = { ...bounds, rotation: 0 };
  const solid = solidLine(line, el, points, ends, bounds, stroke, ctx);
  const out = [
    withEffects(
      solid?.markup ?? line,
      el.effects,
      frame,
      solid?.overhang ?? 1,
      ctx,
    ),
  ];
  if (el.label && hasText(el.label.blocks)) {
    const lay = layoutBlocks(el.label.blocks, 360, ctx);
    const lw = Math.max(
      20,
      ...lay.blocks.flatMap((b) => b.lines.map((l) => l.width)),
    );
    const bg =
      resolvePaint({ kind: 'role', role: 'background' }, ctx.theme)?.color ??
      '#ffffff';
    const x = mid.x - lw / 2;
    const y = mid.y - lay.totalHeight / 2;
    out.push(
      `<rect ${attrs({ x: x - 4, y: y - 2, width: lw + 8, height: lay.totalHeight + 4, fill: bg })}/>`,
      paintLayout(lay, x, y, textPaint(ctx)),
    );
  }
  return out.join('');
}

/** `line` as a solid, still in the coordinates of the slide. */
function solidLine(
  line: string,
  el: ConnectorElement,
  points: { x: number; y: number }[],
  ends: LineEnds,
  { x, y, w, h }: Box,
  stroke: StoredLine,
  ctx: SceneContext,
) {
  const threeD = readThreeD(el.effects?.threeD);
  if (!threeD || isWire(threeD)) return undefined;
  const move = (dx: number, dy: number, markup: string) =>
    `<g transform="translate(${n(dx)} ${n(dy)})">${markup}</g>`;
  const at = (p: { x: number; y: number }) => ({ x: p.x - x, y: p.y - y });
  const [start, end] = [ends.start, ends.end].map(
    (e) => e && { ...e, ...at(e) },
  );
  const outline = lineOutline(
    points.map(at),
    { start, end },
    el.arrowheads,
    stroke.width,
  );
  if (!outline) return undefined;
  const { color } = stroke;
  const solid = solidPaint(
    { threeD, size: { w, h }, outline, side: color, fill: color },
    move(-x, -y, line),
    '',
    1,
    ctx,
  );
  return solid && { ...solid, markup: move(x, y, solid.markup) };
}

/**
 * A line's `<path>` with the heads at its ends, the line kept out of the area
 * each head reserves. `stroke` is what {@link strokeAttrs} made of the line's.
 */
function lineWithHeads(
  line: string,
  ends: LineEnds[],
  styles: ArrowheadPair | undefined,
  stroke: StrokeStyle,
  ctx: SceneContext,
): string {
  const width = Number(stroke['stroke-width']);
  const poly = (pts: { x: number; y: number }[], closed: boolean) =>
    `M${pts.map((p) => `${n(p.x)} ${n(p.y)}`).join('L')}${closed ? 'Z' : ''}`;
  let out = line;
  let heads = '';
  const found = ends.flatMap((line) =>
    (['start', 'end'] as const).map(
      (side) =>
        line[side] && arrowheadGeometry(line[side], styles?.[side], width),
    ),
  );
  for (const head of found) {
    if (!head) continue;
    if (head.cut) {
      const clip = clipTo(EVERYWHERE + poly(head.cut, true), true, ctx);
      out = `<g ${attrs({ 'clip-path': clip })}>${out}</g>`;
    }
    const d = poly(head.points, head.closed);
    const opacity = stroke['stroke-opacity'];
    heads += head.open
      ? `<path ${attrs({ d, fill: 'none', stroke: stroke.stroke, 'stroke-opacity': opacity, 'stroke-width': width, 'stroke-miterlimit': 10 })}/>`
      : `<path ${attrs({ d, fill: stroke.stroke, 'fill-opacity': opacity })}/>`;
  }
  return out + heads;
}
