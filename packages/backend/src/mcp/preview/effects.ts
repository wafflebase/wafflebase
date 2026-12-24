import {
  isPlainReflection,
  isPlainShadow,
  readEffects,
  readReflection,
  reflectionPlace,
  shadowMatrix,
  type Affine,
} from '@wafflebase/slides';
import type { Frame, Reflection, Theme } from '@wafflebase/slides';
import { resolvePaint } from './color';
import { addDef, type Defs } from './paint';
import { attrs } from './svg';

/**
 * Effects a PPTX import brings, as SVG filters on what the element paints.
 * The canvas makes them the same way (`silhouette-effects.ts` in the slides
 * package): shadows and halos are blurs of the silhouette.
 */

/**
 * What the filters and masks of one scene may cost the rasterizer, where 1 is
 * a blur of the whole view: about 0.7 s in the largest preview.
 */
const MAX_RASTER_COST = 6;
/** The smallest filter or mask is not free. */
const MIN_AREA = 0.01;
/** A mask, next to a blur. */
export const MASK_COST = 0.15;

/**
 * Whether the scene can still afford a filter or mask over an area of `size`,
 * and if so, takes it. The rasterizer cuts what lies outside the view.
 */
export function spendRaster(
  { stats, view }: Pick<EffectContext, 'stats' | 'view'>,
  weight: number,
  { w, h }: { w: number; h: number },
): boolean {
  const share = (w * h) / (view.w * view.h);
  const cost = weight * Math.min(1, Math.max(MIN_AREA, share || 0));
  if (stats.rasterCost + cost > MAX_RASTER_COST) {
    stats.effectsSkipped += 1;
    return false;
  }
  stats.rasterCost += cost;
  return true;
}

const PREFIX = 'fx';

type Box = Pick<Frame, 'x' | 'y' | 'w' | 'h'> & { rotation?: number };

export interface EffectContext {
  theme: Theme;
  defs: Defs;
  view: { w: number; h: number };
  stats: { rasterCost: number; effectsSkipped: number };
}

type Rect = { x0: number; y0: number; x1: number; y1: number };

const grow = (r: Rect, by: number): Rect => ({
  x0: r.x0 - by,
  y0: r.y0 - by,
  x1: r.x1 + by,
  y1: r.y1 + by,
});

/** The upright box around `r` after `m`. */
function through(m: Affine, { x0, y0, x1, y1 }: Rect): Rect {
  const corners = [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1],
  ].map(([x, y]) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]);
  const [xs, ys] = [corners.map((p) => p[0]), corners.map((p) => p[1])];
  return {
    x0: Math.min(...xs),
    y0: Math.min(...ys),
    x1: Math.max(...xs),
    y1: Math.max(...ys),
  };
}

/** Coordinates multiply these, so {@link attrs}' two decimals will not do. */
export const matrix = ({ a, b, c, d, e, f }: Affine) =>
  `matrix(${[a, b, c, d, e, f].map((v) => Number(v.toFixed(6))).join(' ')})`;

const blurred = (px: number, from: string, result: string) =>
  `<feGaussianBlur ${attrs({ in: from, stdDeviation: px, result })}/>`;

/**
 * As on the canvas: a blur fades to 1/92 at 2.3 standard deviations, which
 * the slope brings back to one half, so this widens `from` by `radius`.
 */
const widened = (radius: number, from: string, result: string) =>
  blurred(radius / 2.3, from, `${result}Soft`) +
  `<feComponentTransfer ${attrs({ in: `${result}Soft`, result })}><feFuncA type="linear" slope="46"/></feComponentTransfer>`;

const inverted = (from: string, result: string) =>
  `<feComponentTransfer ${attrs({ in: from, result })}><feFuncA type="linear" slope="-1" intercept="1"/></feComponentTransfer>`;

function filterOn(
  body: string,
  region: Rect,
  steps: string,
  ctx: EffectContext,
): string {
  const area = {
    filterUnits: 'userSpaceOnUse',
    x: region.x0,
    y: region.y0,
    width: region.x1 - region.x0,
    height: region.y1 - region.y0,
    'color-interpolation-filters': 'sRGB',
  };
  const filter = addDef(
    ctx.defs,
    (id) => `<filter ${attrs({ id, ...area })}>${steps}</filter>`,
  );
  return `<g ${attrs({ filter })}>${body}</g>`;
}

/**
 * `body` with its drop shadow and glow behind it, shaded and faded. It is
 * markup in the coordinates `frame` is in, and paints up to `overhang` beyond
 * it. Unchanged when `effects` holds nothing to draw.
 */
export function withEffects(
  body: string,
  effects: unknown,
  frame: Frame,
  overhang: number,
  ctx: EffectContext,
): string {
  const e = body ? readEffects(effects) : undefined;
  if (!e) return body;
  const { w, h } = frame;
  const used = [...ctx.defs.keys()].filter((k) => k.startsWith(PREFIX)).length;
  if (!(w >= 0) || !(h >= 0)) return body;
  const { shadow, glow, innerShadow, softEdge } = e;
  const rotation = frame.rotation ?? 0;
  const place = placeOf(frame);
  const local = grow({ x0: 0, y0: 0, x1: w, y1: h }, overhang);
  const box = through(place, local);
  const reach = Math.max(
    shadow ? shadow.distance + 1.5 * shadow.blur : 0,
    glow ? 2 * glow.radius : 0,
    softEdge ? 2 * softEdge.radius : 0,
    innerShadow ? innerShadow.distance + 2 * innerShadow.blur : 0,
  );
  const area = grow(box, reach);
  const blurs = [shadow, glow, innerShadow, softEdge].filter(Boolean).length;
  const size = { w: area.x1 - area.x0, h: area.y1 - area.y0 };
  if (!spendRaster(ctx, blurs, size)) return body;
  const tint = (
    { color, opacity }: { color: unknown; opacity: number },
    of: string,
    result?: string,
  ) => {
    const c = resolvePaint(color, ctx.theme) ?? {
      color: '#000000',
      opacity: 1,
    };
    const flood = {
      'flood-color': c.color,
      'flood-opacity': c.opacity * opacity,
      result: `${of}Tint`,
    };
    return (
      `<feFlood ${attrs(flood)}/>` +
      `<feComposite ${attrs({ in: `${of}Tint`, in2: of, operator: 'in', result })}/>`
    );
  };

  // The element once, for each of its copies.
  const id = `${PREFIX}${used}`;
  let main = `<use ${attrs({ href: `#${id}` })}/>`;
  ctx.defs.set(id, `<g ${attrs({ id })}>${body}</g>`);
  let behind = '';

  if (shadow) {
    const m = shadowMatrix(shadow, { w, h }, place);
    const cast = isPlainShadow(shadow)
      ? { a: 1, b: 0, c: 0, d: 1, e: m.e, f: m.f }
      : m;
    const region = grow(through(cast, box), 1.5 * shadow.blur + 1);
    const steps =
      blurred(shadow.blur / 2, 'SourceAlpha', 'soft') + tint(shadow, 'soft');
    const copy = `<g ${attrs({ transform: matrix(cast) })}>${main}</g>`;
    behind += filterOn(copy, region, steps, ctx);
  }
  if (glow) {
    const half = glow.radius / 2;
    const steps =
      widened(half, 'SourceAlpha', 'wide') +
      blurred(half / 2, 'wide', 'soft') +
      tint(glow, 'soft');
    behind += filterOn(main, grow(box, 2 * glow.radius), steps, ctx);
  }
  if (innerShadow || softEdge) {
    let steps = inverted('SourceAlpha', 'around');
    let last = 'SourceGraphic';
    let reach = 0;
    if (innerShadow) {
      const { angle, distance, blur } = innerShadow;
      const turned = angle + rotation;
      steps +=
        `<feOffset ${attrs({ in: 'around', dx: distance * Math.cos(turned), dy: distance * Math.sin(turned), result: 'moved' })}/>` +
        blurred(blur / 2, 'moved', 'shade') +
        tint(innerShadow, 'shade', 'dark') +
        `<feComposite in="dark" in2="SourceGraphic" operator="atop" result="shaded"/>`;
      last = 'shaded';
      reach = distance + 2 * blur;
    }
    if (softEdge) {
      const half = softEdge.radius / 2;
      steps +=
        widened(half, 'around', 'wide') +
        blurred(half / 2, 'wide', 'fade') +
        `<feComposite ${attrs({ in: last, in2: 'fade', operator: 'out' })}/>`;
      reach = Math.max(reach, 2 * softEdge.radius);
    }
    main = filterOn(main, grow(box, reach), steps, ctx);
  }
  return behind + main;
}

/** The element's own coordinates → those of the markup: about its center. */
export function placeOf({ x, y, w, h, rotation = 0 }: Frame): Affine {
  const [cos, sin] = [Math.cos(rotation), Math.sin(rotation)];
  return {
    a: cos,
    b: sin,
    c: -sin,
    d: cos,
    e: x + w / 2 - (cos * w) / 2 + (sin * h) / 2,
    f: y + h / 2 - (sin * w) / 2 - (cos * h) / 2,
  };
}

/** `body`, an element placed at `frame`, over its reflection, if it has one. */
export function withReflection(
  body: string,
  effects: { reflection?: unknown } | undefined,
  frame: Frame,
  ctx: EffectContext,
): string {
  const reflection = body && readReflection(effects?.reflection);
  if (!reflection) return body;
  if (!spendRaster(ctx, MASK_COST, frame)) return body;
  const used = [...ctx.defs.keys()].filter((k) =>
    k.startsWith('mirror'),
  ).length;
  const id = `mirror${used}`;
  ctx.defs.set(id, `<g ${attrs({ id })}>${body}</g>`);
  const copy = `<use ${attrs({ href: `#${id}` })}/>`;
  return reflected(copy, reflection, frame, ctx) + copy;
}

/**
 * `body` mirrored about the bottom of `box` and faded, as `paintReflection`
 * does on the canvas. Goes behind the body itself.
 */
export function reflected(
  body: string,
  reflection: Reflection,
  box: Box,
  ctx: EffectContext,
): string {
  const { opacity, size, distance } = reflection;
  if (!isPlainReflection(reflection) || box.rotation) {
    return copied(body, reflection, box, ctx);
  }
  const { defs } = ctx;
  const top = box.y + box.h + distance;
  const fade = Math.min(1, size) * box.h;
  if (!body || !(fade > 0)) return '';
  const stop = (offset: number, alpha: number) =>
    `<stop ${attrs({ offset, 'stop-color': '#ffffff', 'stop-opacity': alpha })}/>`;
  const axis = { x1: 0, y1: top, x2: 0, y2: top + fade };
  const fill = addDef(
    defs,
    (id) =>
      `<linearGradient ${attrs({ id, gradientUnits: 'userSpaceOnUse', ...axis })}>${stop(0, opacity)}${stop(1, 0)}</linearGradient>`,
  );
  // Glyphs lean out of the box on either side.
  const area = { x: box.x - box.h, y: top, width: box.w + 2 * box.h };
  const mask = addDef(
    defs,
    (id) =>
      `<mask ${attrs({ id, maskUnits: 'userSpaceOnUse', ...area, height: fade })}>` +
      `<rect ${attrs({ ...area, height: fade, fill })}/></mask>`,
  );
  const flip = { a: 1, b: 0, c: 0, d: -1, e: 0, f: top + box.y + box.h };
  return `<g ${attrs({ mask })}><g ${attrs({ transform: matrix(flip) })}>${body}</g></g>`;
}

/** A reflection that is blurred, slanted or turned: a copy, faded where it falls. */
function copied(
  body: string,
  reflection: Reflection,
  box: Box,
  ctx: EffectContext,
): string {
  const { w, h } = box;
  if (!body || !(w > 0) || !(h > 0)) return '';
  const { defs } = ctx;
  const place = placeOf({ rotation: 0, ...box });
  const { matrix: m, fade } = reflectionPlace(reflection, { w, h }, place);
  const { stops, ...axis } = fade;
  const blur = reflection.blur ?? 0;
  // Glyphs lean out of the box on either side.
  const lean = box.rotation ? 0 : h / 4;
  const corner = through(place, { x0: -lean, y0: 0, x1: w + lean, y1: h });
  const cut = addDef(
    defs,
    (id) =>
      `<clipPath ${attrs({ id })}><rect ${attrs({ x: -lean, y: 0, width: w + 2 * lean, height: h, transform: matrix(place) })}/></clipPath>`,
  );
  let copy = `<g ${attrs({ 'clip-path': cut })}>${body}</g>`;
  if (blur > 0) {
    const region = grow(corner, 2 * blur);
    const size = { w: region.x1 - region.x0, h: region.y1 - region.y0 };
    if (spendRaster(ctx, 1, size)) {
      copy = filterOn(
        copy,
        region,
        blurred(blur / 2, 'SourceGraphic', 'soft'),
        ctx,
      );
    }
  }
  const fill = addDef(
    defs,
    (id) =>
      `<linearGradient ${attrs({ id, gradientUnits: 'userSpaceOnUse', ...axis })}>` +
      stops
        .map(
          ([offset, alpha]) =>
            `<stop ${attrs({ offset, 'stop-color': '#ffffff', 'stop-opacity': alpha })}/>`,
        )
        .join('') +
      '</linearGradient>',
  );
  const to = grow(through(m, corner), 2 * blur);
  const area = {
    x: to.x0,
    y: to.y0,
    width: to.x1 - to.x0,
    height: to.y1 - to.y0,
  };
  const mask = addDef(
    defs,
    (id) =>
      `<mask ${attrs({ id, maskUnits: 'userSpaceOnUse', ...area })}><rect ${attrs({ ...area, fill })}/></mask>`,
  );
  return `<g ${attrs({ mask })}><g ${attrs({ transform: matrix(m) })}>${copy}</g></g>`;
}
