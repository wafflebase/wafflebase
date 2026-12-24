import type { Stroke } from './element';

/**
 * Lines made of parallel ones (`<a:ln cmpd>`), and lines kept within their
 * outline (`algn="in"`). Shared by the canvas and the server's SVG preview.
 */

/**
 * The gaps of each kind, from the outer edge of the line to the inner one, as
 * shares of its width. ECMA-376 names the kinds without proportions: a double
 * line is taken as three equal bands, the others as the simplest shares that
 * make one line clearly the thicker.
 */
const GAPS = new Map<unknown, ReadonlyArray<readonly [number, number]>>([
  ['double', [[1 / 3, 2 / 3]]],
  ['thickThin', [[3 / 5, 4 / 5]]],
  ['thinThick', [[1 / 5, 2 / 5]]],
  ['triple', [[1 / 6, 1 / 3], [2 / 3, 5 / 6]]],
]);

/** One pass over the outline: `width` in line widths, cleared or painted. */
export type StrokePass = { width: number; erase: boolean; side: 'both' | 'in' | 'out' };

/**
 * The passes that draw `stroke` along an outline, or `undefined` when one
 * plain stroke does. A `closed` outline has an inside to keep the line in.
 */
export function strokePasses(stroke: Stroke, closed: boolean): StrokePass[] | undefined {
  const inside = stroke.align === 'inside' && closed;
  const gaps = GAPS.get(stroke.compound);
  if (!inside && !gaps) return undefined;
  const passes: StrokePass[] = [{ width: inside ? 2 : 1, erase: false, side: inside ? 'in' : 'both' }];
  if (!gaps) return passes;
  // How far each gap edge is outside (> 0) the outline.
  const outer = inside ? 0 : 1 / 2;
  const symmetric = !inside && gaps.every(([a, b]) => gaps.some(([c, d]) => near(a + d, 1) && near(b + c, 1)));
  const rings = gaps
    .map(([a, b]) => [outer - a, outer - b])
    // Of a symmetric line one half says it all.
    .filter(([a, b]) => !symmetric || a + b > -1e-9);
  const bands = rings.map(([a, b]) => ({
    far: Math.max(Math.abs(a), Math.abs(b)),
    near: a * b < 0 ? 0 : Math.min(Math.abs(a), Math.abs(b)),
    side: symmetric ? ('both' as const) : a + b < 0 ? ('in' as const) : ('out' as const),
  }));
  // From the outside in, so that what lies further in is painted again.
  for (const { far, near: close, side } of bands.sort((p, q) => q.far - p.far)) {
    passes.push({ width: 2 * far, erase: true, side });
    if (close > 1e-9) passes.push({ width: 2 * close, erase: false, side });
  }
  return passes;
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;
