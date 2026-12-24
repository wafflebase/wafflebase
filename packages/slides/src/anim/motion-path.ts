/** Points of one curve; enough for a slide-wide arc to look smooth. */
const CURVE_STEPS = 16;
/** A longer path is junk, not a drawing. */
const MAX_POINTS = 4096;
const MAX_LENGTH = 100_000;

type Point = readonly [x: number, y: number];

/**
 * `<p:animMotion path>` as a polyline, in fractions of the slide from where the
 * element stands. The grammar is ECMA-376's (19.5.4): `M`, `L`, `C`, `Z` and
 * `E`, lower case for coordinates relative to the current point. `undefined`
 * for anything else.
 */
function flatten(path: string): Point[] | undefined {
  if (path.length > MAX_LENGTH) return undefined;
  const tokens = path.match(/[a-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|[^\s,]/gi) ?? [];
  const points: Point[] = [];
  let at: Point = [0, 0];
  let first: Point = at;
  let command = '';
  for (let i = 0; i < tokens.length; ) {
    if (/^[a-z]$/i.test(tokens[i])) {
      command = tokens[i++];
      if (/^e$/i.test(command)) break;
      if (/^z$/i.test(command)) {
        points.push((at = first));
        continue;
      }
    }
    const pairs = /^[ml]$/i.test(command) ? 1 : /^c$/i.test(command) ? 3 : 0;
    const values = tokens.slice(i, i + pairs * 2).map(Number);
    if (!pairs || values.length < pairs * 2 || !values.every(Number.isFinite)) return undefined;
    i += pairs * 2;
    const [ox, oy] = command === command.toLowerCase() ? at : [0, 0];
    const p = (n: number): Point => [values[n * 2] + ox, values[n * 2 + 1] + oy];
    if (pairs === 3) {
      const [a, b, c, d] = [at, p(0), p(1), p(2)];
      for (let s = 1; s <= CURVE_STEPS; s++) {
        const t = s / CURVE_STEPS;
        const u = 1 - t;
        const mix = (k: 0 | 1): number =>
          u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k];
        points.push([mix(0), mix(1)]);
      }
      at = d;
    } else {
      points.push((at = p(0)));
      if (/^m$/i.test(command)) first = at;
    }
    if (points.length > MAX_POINTS) return undefined;
  }
  return points.length > 0 ? points : undefined;
}

/** Playing animations ask for their paths on every frame. */
const flattened = new Map<string, Point[] | undefined>();
const MAX_CACHED = 64;

function pointsOf(path: string): Point[] | undefined {
  if (flattened.has(path)) return flattened.get(path);
  if (flattened.size >= MAX_CACHED) flattened.clear();
  const points = flatten(path);
  flattened.set(path, points);
  return points;
}

export function isMotionPath(path: unknown): path is string {
  return typeof path === 'string' && pointsOf(path) !== undefined;
}

/** Where `path` is after the share `p` of its length, or `undefined` when it is not a path. */
export function motionPathPoint(path: unknown, p: number): { x: number; y: number } | undefined {
  if (typeof path !== 'string') return undefined;
  const points = pointsOf(path);
  if (!points) return undefined;
  const lengths = points.map(([x, y], i) => (i ? Math.hypot(x - points[i - 1][0], y - points[i - 1][1]) : 0));
  let left = lengths.reduce((a, b) => a + b, 0) * Math.max(0, Math.min(1, p));
  for (let i = 1; i < points.length; i++) {
    if (left <= lengths[i] && lengths[i] > 0) {
      const t = left / lengths[i];
      const [[ax, ay], [bx, by]] = [points[i - 1], points[i]];
      return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t };
    }
    left -= lengths[i];
  }
  const [x, y] = points[points.length - 1];
  return { x, y };
}
