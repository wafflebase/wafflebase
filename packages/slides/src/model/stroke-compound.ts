import type { Point } from '@wafflebase/core/geometry';
import type { Stroke } from './element';

/**
 * Lines made of parallel ones (`<a:ln cmpd>`), and lines kept within their
 * outline (`algn="in"`) or around it (a picture's). Shared by the canvas and the server's SVG preview.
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
  const side = (closed && ({ inside: 'in', outside: 'out' } as const)[stroke.align!]) || 'both';
  const gaps = GAPS.get(stroke.compound);
  if (side === 'both' && !gaps) return undefined;
  const passes: StrokePass[] = [{ width: side === 'both' ? 1 : 2, erase: false, side }];
  if (!gaps) return passes;
  // How far each gap edge is outside (> 0) the outline.
  const outer = { in: 0, both: 1 / 2, out: 1 }[side];
  const symmetric = side === 'both' && gaps.every(([a, b]) => gaps.some(([c, d]) => near(a + d, 1) && near(b + c, 1)));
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

/**
 * A picture's frame and its line, for a picture without a clip. A line around
 * it is one centered on a larger frame, which also rounds its corners by half
 * its width, as PowerPoint does.
 */
export function frameLine(stroke: Stroke, { w, h }: { w: number; h: number }): { stroke: Stroke; x: number; y: number; w: number; h: number } {
  if (stroke.align !== 'outside') return { stroke, x: 0, y: 0, w, h };
  const { align: _, ...centered } = stroke;
  const by = stroke.width / 2;
  return { stroke: centered, x: -by, y: -by, w: w + 2 * by, h: h + 2 * by };
}

/**
 * The gaps of a line along `points`, each a line of its own to clear from one
 * plain stroke: such a line has no inside for {@link strokePasses} to clip to.
 * `undefined` for a single line. Its outer edge is on the left of the way it
 * runs, as it is on a closed outline drawn clockwise.
 */
export function compoundGaps(stroke: Stroke, points: readonly Point[]): Array<{ points: Point[]; width: number }> | undefined {
  const gaps = GAPS.get(stroke.compound);
  const line = points.filter((p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y);
  if (!gaps || line.length < 2) return undefined;
  const { width } = stroke;
  // On past the ends, through whatever caps they have.
  line[0] = beyond(line[1], line[0], width);
  line.push(beyond(line[line.length - 2], line.pop()!, width));
  return gaps.map(([a, b]) => ({ width: (b - a) * width, points: beside(line, (1 / 2 - (a + b) / 2) * width) }));
}

/**
 * The lines a straight one from `from` to `to` is made of, itself when it is
 * single. The outer one is above a level line and left of an upright one.
 */
export function compoundLines(
  { compound, width }: Pick<Stroke, 'compound' | 'width'>,
  from: Point,
  to: Point,
): Array<{ from: Point; to: Point; width: number }> {
  const gaps = GAPS.get(compound);
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (!gaps || !(length > 0)) return [{ from, to, width }];
  const edges = [0, ...gaps.flat(), 1];
  let [nx, ny] = [(to.y - from.y) / length, (from.x - to.x) / length];
  if (ny > 1e-9 || (Math.abs(ny) <= 1e-9 && nx > 0)) [nx, ny] = [-nx, -ny];
  return Array.from({ length: edges.length / 2 }, (_, i) => {
    const [a, b] = [edges[2 * i], edges[2 * i + 1]];
    const by = (1 / 2 - (a + b) / 2) * width;
    const beside = (p: Point): Point => ({ x: p.x + nx * by, y: p.y + ny * by });
    return { from: beside(from), to: beside(to), width: (b - a) * width };
  });
}

/** The point `by` past `to`, coming from `from`. */
function beyond(from: Point, to: Point, by: number): Point {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  return { x: to.x + ((to.x - from.x) / length) * by, y: to.y + ((to.y - from.y) / length) * by };
}

/** The line that runs `by` to the left of `points`, its corners mitered. */
function beside(points: readonly Point[], by: number): Point[] {
  const normals = points.slice(1).map((q, i) => {
    const p = points[i];
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    return { x: (q.y - p.y) / length, y: (p.x - q.x) / length };
  });
  return points.flatMap((p, i) => {
    const [m, n] = [normals[i - 1] ?? normals[i], normals[i] ?? normals[i - 1]];
    const k = 1 + m.x * n.x + m.y * n.y;
    // Where the line turns back on itself a miter has no end.
    if (k < 0.1) return [m, n].map((o) => ({ x: p.x + o.x * by, y: p.y + o.y * by }));
    return [{ x: p.x + ((m.x + n.x) / k) * by, y: p.y + ((m.y + n.y) / k) * by }];
  });
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;
