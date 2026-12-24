import { createHash } from 'node:crypto';
import {
  PATTERN_PIXEL,
  gradientAxis,
  gradientFocus,
  patternBitmap,
  readPaint,
} from '@wafflebase/slides';
import type { GradientFill, Theme } from '@wafflebase/slides';
import { resolvePaint } from './color';
import { attrs, n } from './svg';

/** `<defs>` content of one drawing by element id; equal content shares one. */
export type Defs = Map<string, string>;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Register `body(id)` under an id derived from it and return `url(#id)`. */
export function addDef(defs: Defs, body: (id: string) => string): string {
  const id = `d${createHash('sha1').update(body('')).digest('hex').slice(0, 12)}`;
  defs.set(id, body(id));
  return `url(#${id})`;
}

/**
 * The gradient or pattern a stored fill, stroke or cell colour stands for, as
 * an SVG paint server reference. `box` is what a gradient spans, in the
 * coordinates being drawn in. `undefined` for a plain colour.
 */
export function paintServer(
  value: unknown,
  box: Box,
  theme: Theme,
  defs: Defs,
): string | undefined {
  // A shape's own gradient is the fill itself rather than a colour's `paint`.
  const isGradient = (value as { kind?: unknown } | null)?.kind === 'gradient';
  const paint = readPaint(isGradient ? { paint: value } : value);
  if (!paint) return undefined;
  if (paint.kind === 'gradient') {
    if (paint.type !== 'linear') return pathGradient(paint, box, theme, defs);
    const axis = gradientAxis(paint.angle, box.w, box.h, box.x, box.y);
    if (!axis) return undefined;
    return linearGradient(axis, paint, theme, defs);
  }
  const [fg, bg] = [paint.fg, paint.bg].map((c) => resolvePaint(c, theme));
  const cells = (patternBitmap(paint.preset) ?? []).flatMap((row, y) =>
    Array.from({ length: 8 }, (_, x) =>
      (row >> (7 - x)) & 1 ? `M${x} ${y}h1v1h-1z` : '',
    ),
  );
  return addDef(
    defs,
    (id) =>
      `<pattern ${attrs({ id, patternUnits: 'userSpaceOnUse', width: 8, height: 8, patternTransform: `scale(${PATTERN_PIXEL})` })}>` +
      `<rect ${attrs({ width: 8, height: 8, fill: bg?.color, 'fill-opacity': bg?.opacity })}/>` +
      `<path ${attrs({ d: cells.join(''), fill: fg?.color, 'fill-opacity': fg?.opacity })}/></pattern>`,
  );
}

function stopsMarkup(gradient: GradientFill, theme: Theme, inner = 0): string {
  return gradient.stops
    .map((s) => {
      const c = resolvePaint(s.color, theme);
      const offset = `${n((inner + s.pos * (1 - inner)) * 100)}%`;
      return `<stop ${attrs({ offset, 'stop-color': c?.color, 'stop-opacity': c?.opacity })}/>`;
    })
    .join('');
}

function linearGradient(
  axis: { x1: number; y1: number; x2: number; y2: number },
  gradient: GradientFill,
  theme: Theme,
  defs: Defs,
): string {
  const stops = stopsMarkup(gradient, theme);
  return addDef(
    defs,
    (id) =>
      `<linearGradient ${attrs({ id, gradientUnits: 'userSpaceOnUse', ...axis })}>${stops}</linearGradient>`,
  );
}

/** A radial gradient, or a rectangular one as a tile of four linear ones. */
function pathGradient(
  gradient: GradientFill,
  { x, y, w, h }: Box,
  theme: Theme,
  defs: Defs,
): string | undefined {
  const f = gradientFocus(gradient, w, h, x, y);
  if (!f) return undefined;
  if (gradient.type === 'radial') {
    const stops = stopsMarkup(gradient, theme, f.inner);
    return addDef(
      defs,
      (id) =>
        `<radialGradient ${attrs({ id, gradientUnits: 'userSpaceOnUse', cx: f.cx, cy: f.cy, r: f.r })}>${stops}</radialGradient>`,
    );
  }
  const [r, b] = [x + w, y + h];
  const solid = (d: string, stop: GradientFill['stops'][number]) => {
    const c = resolvePaint(stop.color, theme);
    return `<path ${attrs({ d, 'fill-rule': 'evenodd', fill: c?.color, 'fill-opacity': c?.opacity })}/>`;
  };
  const rect = (l: number, t: number, r: number, b: number) =>
    `M${n(l)} ${n(t)}H${n(r)}V${n(b)}H${n(l)}Z`;
  /** From the focus's side `p`-`q` out to the box's side `s`-`t`, along x or y. */
  const side = (
    dir: 'x' | 'y',
    p: number[],
    q: number[],
    s: number[],
    t: number[],
  ) => {
    const i = dir === 'x' ? 0 : 1;
    if (p[i] === s[i]) return '';
    const axis =
      dir === 'x'
        ? { x1: p[0], y1: 0, x2: s[0], y2: 0 }
        : { x1: 0, y1: p[1], x2: 0, y2: s[1] };
    const d = `M${[p, q, t, s].map(([u, v]) => `${n(u)} ${n(v)}`).join('L')}Z`;
    return `<path ${attrs({ d, fill: linearGradient(axis, gradient, theme, defs) })}/>`;
  };
  const sorted = [...gradient.stops].sort((a, c) => a.pos - c.pos);
  // Outlines reach outside the box, where the last stop goes on; on a side
  // the focus touches, the focus does.
  const m = Math.max(w, h, 1) / 4;
  const [x0, x1] = [f.left <= x ? x - m : x, f.right >= r ? r + m : r];
  const [y0, y1] = [f.top <= y ? y - m : y, f.bottom >= b ? b + m : b];
  const [fx0, fx1] = [f.left <= x ? x0 : f.left, f.right >= r ? x1 : f.right];
  const [fy0, fy1] = [f.top <= y ? y0 : f.top, f.bottom >= b ? y1 : f.bottom];
  const [tl, tr, bl, br] = [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1],
  ];
  const [ftl, ftr, fbl, fbr] = [
    [fx0, fy0],
    [fx1, fy0],
    [fx0, fy1],
    [fx1, fy1],
  ];
  const body =
    solid(
      rect(x - m, y - m, r + m, b + m) + rect(x0, y0, x1, y1),
      sorted[sorted.length - 1],
    ) +
    solid(rect(fx0, fy0, fx1, fy1), sorted[0]) +
    side('x', ftl, fbl, tl, bl) +
    side('x', ftr, fbr, tr, br) +
    side('y', ftl, ftr, tl, tr) +
    side('y', fbl, fbr, bl, br);
  const [pw, ph] = [w + 2 * m, h + 2 * m];
  // Without anti-aliasing: the sides meet in hairlines otherwise.
  return addDef(
    defs,
    (id) =>
      `<pattern ${attrs({ id, patternUnits: 'userSpaceOnUse', x: x - m, y: y - m, width: pw, height: ph, viewBox: [x - m, y - m, pw, ph].map(n).join(' ') })}>` +
      `<g shape-rendering="crispEdges">${body}</g></pattern>`,
  );
}
