import {
  isPlainShadow,
  readEffects,
  shadowMatrix,
  type Affine,
} from '@wafflebase/slides';
import type { Frame, Theme } from '@wafflebase/slides';
import { resolvePaint } from './color';
import { addDef, type Defs } from './paint';
import { attrs } from './svg';

/**
 * Effects a PPTX import brings, as SVG filters on what the element paints.
 * The canvas makes them the same way (`silhouette-effects.ts` in the slides
 * package): shadows and halos are blurs of the silhouette.
 */

/** Most elements with effects one scene draws: each is painted several times. */
const MAX_EFFECTS = 100;

const PREFIX = 'fx';

export interface EffectContext {
  theme: Theme;
  defs: Defs;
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
const matrix = ({ a, b, c, d, e, f }: Affine) =>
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
  if (used >= MAX_EFFECTS || !(w >= 0) || !(h >= 0)) return body;
  const { shadow, glow, innerShadow, softEdge } = e;
  const rotation = frame.rotation ?? 0;
  const [cos, sin] = [Math.cos(rotation), Math.sin(rotation)];
  // The element's own coordinates → those of the markup: about its center.
  const place: Affine = {
    a: cos,
    b: sin,
    c: -sin,
    d: cos,
    e: frame.x + w / 2 - (cos * w) / 2 + (sin * h) / 2,
    f: frame.y + h / 2 - (sin * w) / 2 - (cos * h) / 2,
  };
  const local = grow({ x0: 0, y0: 0, x1: w, y1: h }, overhang);
  const box = through(place, local);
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
