import {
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
  SHAPE_TEXT_RECT_FRACTIONS,
  arrowheadGeometry,
  buildConnectorPath,
  buildElementWorldLookup,
  dashArray,
  flowAnchor,
  freeformEnds,
  readPicture,
  readTile,
  textFlowFrame,
  textLayoutOptions,
} from '@wafflebase/slides';
import type {
  ArrowheadEndpoint,
  ArrowheadPair,
  ConnectorElement,
  Element,
  Frame,
  ImageClip,
  Stroke,
  TextBody,
  Theme,
} from '@wafflebase/slides';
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
import { freeformPathData, shapePathData } from './path';
import { attrs, esc, fontStack, n } from './svg';
import { paintLayout, type TextPaint } from './text';

/**
 * The slides scene model (slides and boards share it) painted as SVG.
 *
 * Geometry is exact: frames, rotation, the preset shape outlines (from the
 * slides `PATH_BUILDERS`), connector routes (`buildConnectorPath`), table
 * grids. Text is laid out by the docs engine with an estimating measurer,
 * so line breaks are close to, not identical with, the browser's. Images
 * are embedded when the caller can fetch their bytes, else drawn as
 * labelled placeholders; charts are placeholders. Effects (shadows,
 * reflections) and image brightness and contrast are not drawn.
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
  charts: number;
}

export interface SceneContext {
  theme: Theme;
  /** Deck font pre-scale (`deckFontScale`); 1 for boards. */
  fontScale: number;
  measurer: TextMeasurer;
  images: SceneImages;
  stats: SceneStats;
  /** Gradients, patterns and clips the markup refers to; see {@link defsMarkup}. */
  defs: Defs;
}

export function newStats(): SceneStats {
  return {
    elements: 0,
    elementsSkipped: 0,
    imagesEmbedded: 0,
    imagePlaceholders: 0,
    pictureFillsMissing: 0,
    charts: 0,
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
      case 'group':
        return (el.data?.children ?? [])
          .filter(isElement)
          .map((child) =>
            renderElement(world.get(child.id) ?? child, world, ctx),
          )
          .join('');
      case 'connector':
        return renderConnector(el, world, ctx);
      default:
        return framed(el.frame, renderLocal(el, ctx));
    }
  } catch {
    // A malformed element must not sink the whole preview.
    return '';
  }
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

function renderLocal(el: Element, ctx: SceneContext): string {
  const { w, h } = el.frame;
  switch (el.type) {
    case 'text': {
      const box = boxMarkup(w, h, el.data.fill, el.data.stroke, ctx);
      return (
        box + textBody(el.data, w, h, el.data.inset ?? ZERO_INSET, 'top', ctx)
      );
    }
    case 'shape':
      return shape(el, ctx);
    case 'image':
      return image(el, ctx);
    case 'table':
      return table(el, ctx);
    case 'chart':
      return chart(el, ctx);
    default:
      return '';
  }
}

function strokeAttrs(
  stroke: { color: unknown; width: number; dash?: string } | undefined,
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
        : // The OOXML presets a PPTX import keeps.
          dashArray(stroke.dash as Stroke['dash'], stroke.width)
            .map(n)
            .join(' ') || undefined;
  const server = paintServer(stroke.color, box, ctx.theme, ctx.defs);
  return {
    stroke: server ?? paint.color,
    'stroke-opacity': !server && paint.opacity < 1 ? paint.opacity : undefined,
    'stroke-width': stroke.width,
    'stroke-dasharray': dash,
  };
}

/** The picture a fill carries, or undefined to paint its base colour. */
function pictureFill(
  fill: unknown,
  box: Box,
  ctx: SceneContext,
): string | undefined {
  const picture = readPicture(fill);
  if (!picture) return undefined;
  const href = ctx.images.href(picture.src);
  if (href) return pictureServer(picture, href, box, ctx.theme, ctx.defs);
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

function boxMarkup(
  w: number,
  h: number,
  fill: unknown,
  stroke: { color: unknown; width: number; dash?: string } | undefined,
  ctx: SceneContext,
): string {
  const paint = resolveFill(fill as never, ctx.theme);
  if (!paint && !(stroke && stroke.width > 0)) return '';
  const box = { x: 0, y: 0, w, h };
  return `<rect ${attrs({ x: 0, y: 0, width: w, height: h, ...fillAttrs(paint, fill, ctx, box), ...strokeAttrs(stroke, ctx, box) })}/>`;
}

/** Path data of a preset or freeform outline, or undefined for neither. */
function outlinePath(
  geom: Pick<ImageClip, 'kind' | 'adjustments' | 'path'>,
  w: number,
  h: number,
): string | undefined {
  if (geom.kind !== 'freeform') {
    return shapePathData(geom.kind, w, h, geom.adjustments);
  }
  return geom.path?.commands
    ? freeformPathData(geom.path.commands, w, h)
    : undefined;
}

/** The box of a preset or freeform, with the outline its gradients follow. */
function outlinedBox(
  kind: string,
  d: string | undefined,
  w: number,
  h: number,
): Box {
  // A rectangle's own gradient is exact, and lighter.
  return { x: 0, y: 0, w, h, outline: kind === 'rect' ? undefined : d };
}

/** The mirror transform of a flipped frame, about its own box. */
function flipTransform({ w, h, flipH, flipV }: Frame): string | undefined {
  if (!flipH && !flipV) return undefined;
  return `translate(${flipH ? n(w) : 0} ${flipV ? n(h) : 0}) scale(${flipH ? -1 : 1} ${flipV ? -1 : 1})`;
}

function shape(
  el: Extract<Element, { type: 'shape' }>,
  ctx: SceneContext,
): string {
  const { w, h } = el.frame;
  const data = el.data;
  const d = outlinePath(data, w, h);
  const paint = resolveFill(data.fill, ctx.theme);
  const box = outlinedBox(data.kind, d, w, h);
  const stroke = strokeAttrs(data.stroke, ctx, box);
  let outline = d
    ? `<path ${attrs({ transform: flipTransform(el.frame), d, ...fillAttrs(paint, data.fill, ctx, box), ...stroke })}/>`
    : boxMarkup(w, h, data.fill, data.stroke, ctx);
  if (d && data.path && data.arrowheads && stroke.stroke !== 'none') {
    const transform = flipTransform(el.frame);
    const line = `<path ${attrs({ d, ...fillAttrs(paint, data.fill, ctx, box), ...stroke })}/>`;
    const ends = freeformEnds(data.path, box);
    outline = lineWithHeads(line, ends, data.arrowheads, stroke, ctx);
    if (transform) outline = `<g ${attrs({ transform })}>${outline}</g>`;
  }
  let inset: Inset = data.text?.inset ?? SHAPE_PAD;
  const rect = (
    SHAPE_TEXT_RECT_FRACTIONS as Record<
      string,
      { l: number; t: number; r: number; b: number } | undefined
    >
  )[data.kind];
  if (rect) {
    inset = {
      left: rect.l * w + inset.left,
      top: rect.t * h + inset.top,
      right: (1 - rect.r) * w + inset.right,
      bottom: (1 - rect.b) * h + inset.bottom,
    };
  }
  const text = data.text
    ? textBody(data.text, w, h, inset, 'middle', ctx, paint?.color)
    : '';
  return outline + text;
}

// ------------------------------------------------------------------- text

function scaleBlocks(blocks: Block[], scale: number): Block[] {
  if (scale === 1) return blocks;
  return blocks.map((b) => ({
    ...b,
    style: {
      ...b.style,
      ...(b.style.lineHeightPt
        ? { lineHeightPt: b.style.lineHeightPt * scale }
        : {}),
      marginTop: b.style.marginTop * scale,
      marginBottom: b.style.marginBottom * scale,
      marginLeft: b.style.marginLeft * scale,
      textIndent: b.style.textIndent * scale,
    },
    inlines: (b.inlines ?? []).map((inl) => ({
      ...inl,
      style: {
        ...inl.style,
        fontSize: (inl.style?.fontSize ?? 11) * scale,
        ...(inl.style?.letterSpacing
          ? { letterSpacing: inl.style.letterSpacing * scale }
          : {}),
      },
    })),
    ...(b.marker?.fontSize != null
      ? { marker: { ...b.marker, fontSize: b.marker.fontSize * scale } }
      : {}),
  }));
}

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
    inlines: b.inlines ?? [],
    style: normalizeBlockStyle(b.style ?? {}),
  }));
  prepared = scaleBlocks(prepared, ctx.fontScale);
  let { layout } = lay(prepared);
  if (shrinkToHeight !== undefined && layout.totalHeight > shrinkToHeight) {
    let lo = 0.25;
    let hi = 1;
    let best = lay(scaleBlocks(prepared, lo));
    for (let i = 0; i < 6; i++) {
      const mid = (lo + hi) / 2;
      const attempt = lay(scaleBlocks(prepared, mid));
      if (attempt.layout.totalHeight <= shrinkToHeight) {
        lo = mid;
        best = attempt;
      } else hi = mid;
    }
    layout = best.layout;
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
): string {
  if (!body || !hasText(body.blocks)) return '';
  const box = textFlowFrame(
    {
      x: inset.left,
      y: inset.top,
      w: Math.max(0, w - inset.left - inset.right),
      h: Math.max(0, h - inset.top - inset.bottom),
      rotation: 0,
    },
    body.direction,
  );
  const layout = layoutBlocks(
    body.blocks,
    box.w,
    ctx,
    body.autofit === 'shrink' ? box.h : undefined,
    textLayoutOptions(body),
  );
  const anchor = flowAnchor(
    body.verticalAnchor ?? defaultAnchor,
    body.direction,
  );
  const slack = box.h - layout.totalHeight;
  const originY =
    box.y + (anchor === 'middle' ? slack / 2 : anchor === 'bottom' ? slack : 0);
  const text = paintLayout(layout, box.x, originY, textPaint(ctx, backdrop));
  if (!body.direction) return text;
  const angle = (box.rotation * 180) / Math.PI;
  return `<g transform="rotate(${n(angle)} ${n(box.x + box.w / 2)} ${n(box.y + box.h / 2)})">${text}</g>`;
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
  if (!data || (data.opacity ?? 1) <= 0) return '';
  const frame = { x: 0, y: 0, w, h };
  const transform = flipTransform(el.frame);
  const src = data.src ?? '';
  const outline = data.clip && outlinePath(data.clip, w, h);
  let picture: string;
  const href = src ? ctx.images.href(src) : undefined;
  if (href && readTile(data.tile)) {
    ctx.stats.imagesEmbedded += 1;
    const d = outline ?? `M0 0H${n(w)}V${n(h)}H0Z`;
    const fill = pictureServer(data, href, frame, ctx.theme, ctx.defs);
    picture = `<path ${attrs({ transform, d, fill })}/>`;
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
      pictureEffects(data, ctx.theme, ctx.defs),
    );
    if (outline || cropped) {
      const shape = outline
        ? `<path ${attrs({ d: outline })}/>`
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
  const stroke = strokeAttrs(
    data.stroke,
    ctx,
    data.clip ? outlinedBox(data.clip.kind, outline, w, h) : frame,
  );
  if (stroke.stroke === 'none') return picture;
  const d = outline ?? `M0 0H${n(w)}V${n(h)}H0Z`;
  return `${picture}<path ${attrs({ transform, d, fill: 'none', ...stroke, 'stroke-linejoin': 'round' })}/>`;
}

function chart(
  el: Extract<Element, { type: 'chart' }>,
  ctx: SceneContext,
): string {
  ctx.stats.charts += 1;
  const d = el.data;
  const series = Array.isArray(d?.series) ? d.series.length : 0;
  const cats = Array.isArray(d?.categories) ? d.categories.length : 0;
  return placeholder(
    { x: 0, y: 0, w: el.frame.w, h: el.frame.h },
    `${d?.kind ?? ''} chart${d?.title ? ` "${d.title}"` : ''} (${series}×${cats})`,
  );
}

// ------------------------------------------------------------------ table

type Edge = {
  border: { color: unknown; width: number; dash?: string } | undefined;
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
      if (!hasText(cell.body?.blocks)) return;
      const lay = layoutBlocks(cell.body.blocks, inner, ctx);
      hgt = Math.max(hgt, lay.totalHeight + pad.top + pad.bottom);
    });
    return hgt;
  });
  const rowY = heights.map((_, i) =>
    heights.slice(0, i).reduce((a, b) => a + b, 0),
  );

  const out: string[] = [];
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
      const fill = resolvePaint(cell.style?.fill, ctx.theme);
      out.push(
        `<rect ${attrs({ x, y, width: cw, height: ch, ...fillAttrs(fill, cell.style?.fill, ctx, box) })}/>`,
      );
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
  for (const { border, ...line } of lines) {
    const s = strokeAttrs(border, ctx, {
      x: Math.min(line.x1, line.x2),
      y: Math.min(line.y1, line.y2),
      w: Math.abs(line.x2 - line.x1),
      h: Math.abs(line.y2 - line.y1),
    });
    if (s.stroke !== 'none') out.push(`<line ${attrs({ ...line, ...s })}/>`);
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
  let d: string;
  let end: { x: number; y: number };
  let beforeEnd: { x: number; y: number };
  let start: { x: number; y: number };
  let afterStart: { x: number; y: number };
  let mid: { x: number; y: number };
  let points: readonly { x: number; y: number }[];
  if ('p0' in path) {
    d = `M${n(path.p0.x)} ${n(path.p0.y)}C${n(path.c1.x)} ${n(path.c1.y)} ${n(path.c2.x)} ${n(path.c2.y)} ${n(path.p1.x)} ${n(path.p1.y)}`;
    points = [path.p0, path.p1];
    start = path.p0;
    afterStart = path.c1;
    end = path.p1;
    beforeEnd = path.c2;
    const t = 0.5;
    const u = 1 - t;
    mid = {
      x:
        u ** 3 * path.p0.x +
        3 * u * u * t * path.c1.x +
        3 * u * t * t * path.c2.x +
        t ** 3 * path.p1.x,
      y:
        u ** 3 * path.p0.y +
        3 * u * u * t * path.c1.y +
        3 * u * t * t * path.c2.y +
        t ** 3 * path.p1.y,
    };
  } else {
    const pts = path.points;
    if (pts.length < 2) return '';
    d = pts.map((p, i) => `${i ? 'L' : 'M'}${n(p.x)} ${n(p.y)}`).join('');
    points = pts;
    start = pts[0];
    afterStart = pts[1];
    end = pts[pts.length - 1];
    beforeEnd = pts[pts.length - 2];
    mid = midpoint(pts);
  }
  const stroke = el.stroke ?? {
    color: { kind: 'role', role: 'text' },
    width: 2,
  };
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const s = strokeAttrs(stroke, ctx, {
    x: x0,
    y: y0,
    w: Math.max(...xs) - x0,
    h: Math.max(...ys) - y0,
  });
  const pose = (
    from: { x: number; y: number },
    to: { x: number; y: number },
  ): ArrowheadEndpoint => ({
    x: to.x,
    y: to.y,
    angle: Math.atan2(to.y - from.y, to.x - from.x),
  });
  const out = [
    lineWithHeads(
      `<path ${attrs({ d, fill: 'none', ...s })}/>`,
      { start: pose(afterStart, start), end: pose(beforeEnd, end) },
      el.arrowheads,
      s,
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

function midpoint(pts: { x: number; y: number }[]) {
  const segs = pts
    .slice(1)
    .map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
  let half = segs.reduce((a, b) => a + b, 0) / 2;
  for (let i = 0; i < segs.length; i++) {
    if (half <= segs[i] && segs[i] > 0) {
      const t = half / segs[i];
      return {
        x: pts[i].x + (pts[i + 1].x - pts[i].x) * t,
        y: pts[i].y + (pts[i + 1].y - pts[i].y) * t,
      };
    }
    half -= segs[i];
  }
  return pts[0];
}

/**
 * A line's `<path>` with the heads at its ends, the line kept out of the area
 * each head reserves. `stroke` is what {@link strokeAttrs} made of the line's.
 */
function lineWithHeads(
  line: string,
  ends: { start?: ArrowheadEndpoint; end?: ArrowheadEndpoint },
  styles: ArrowheadPair | undefined,
  stroke: ReturnType<typeof strokeAttrs>,
  ctx: SceneContext,
): string {
  const width = Number(stroke['stroke-width']);
  const poly = (pts: { x: number; y: number }[], closed: boolean) =>
    `M${pts.map((p) => `${n(p.x)} ${n(p.y)}`).join('L')}${closed ? 'Z' : ''}`;
  let out = line;
  let heads = '';
  for (const side of ['start', 'end'] as const) {
    const at = ends[side];
    const head = at && arrowheadGeometry(at, styles?.[side], width);
    if (!head) continue;
    if (head.cut) {
      const d = `M-1000000 -1000000H1000000V1000000H-1000000Z${poly(head.cut, true)}`;
      const clip = addDef(
        ctx.defs,
        (id) =>
          `<clipPath ${attrs({ id })}><path ${attrs({ d, 'clip-rule': 'evenodd' })}/></clipPath>`,
      );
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
