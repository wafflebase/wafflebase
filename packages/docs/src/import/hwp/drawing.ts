/**
 * Format-neutral geometry helpers the readers use to turn a drawing
 * object's primitive (line, rectangle, ellipse, arc, polygon, curve) into
 * `HwpDrawItem` paths in its displayed box. Readers decode their own record
 * or XML layout, then call these so every format shares one notion of the
 * shapes, the rendering matrix and the line attributes.
 *
 * Curve smoothing and the line-attribute bit layout are ported from rhwp
 * (MIT): `renderer/layout/shape_layout/curve_geometry.rs`,
 * `renderer/layout/utils.rs` `drawing_to_shape_style`.
 */
import type { HwpArrowHead, HwpDrawItem, HwpLineType, HwpPathOp, HwpShapeStroke } from './ir.js';

/** Affine matrix `[a, b, tx, c, d, ty]`: `x' = a·x + b·y + tx`, `y' = c·x + d·y + ty`. */
export type Matrix = readonly [number, number, number, number, number, number];
export type Point = readonly [number, number];

export const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0];

/** `a × b` (apply `b` first). */
export function composeMatrix(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[1] * b[3],
    a[0] * b[1] + a[1] * b[4],
    a[0] * b[2] + a[1] * b[5] + a[2],
    a[3] * b[0] + a[4] * b[3],
    a[3] * b[1] + a[4] * b[4],
    a[3] * b[2] + a[4] * b[5] + a[5],
  ];
}

/**
 * HWP's rendering info: a translation, then (scale, rotation) pairs, composed
 * as `translation × rotation₁ × scale₁ × …`. A non-finite result, or one
 * that collapses both axes (missing or corrupt data), is `undefined` so
 * callers can fall back. One collapsed axis is real: a horizontal line has
 * a zero vertical scale.
 */
export function renderingMatrix(translation: Matrix, pairs: readonly (readonly [Matrix, Matrix])[]): Matrix | undefined {
  let m = translation;
  for (const [scale, rotation] of pairs) m = composeMatrix(composeMatrix(m, rotation), scale);
  if (!m.every(Number.isFinite)) return undefined;
  if (Math.max(Math.abs(m[0]), Math.abs(m[1]), Math.abs(m[3]), Math.abs(m[4])) < 1e-9) return undefined;
  return m;
}

/** Fallback matrix when rendering info is unusable: stretch original → current size. */
export function sizeMatrix(originalWidth: number, originalHeight: number, width: number, height: number): Matrix {
  const sx = originalWidth > 0 && width > 0 ? width / originalWidth : 1;
  const sy = originalHeight > 0 && height > 0 ? height / originalHeight : 1;
  return [sx, 0, 0, 0, sy, 0];
}

/** The box a `width` × `height` object covers once `m` has placed it in its group. */
export function memberBox(m: Matrix, width: number, height: number): { offset: [number, number]; width: number; height: number } {
  const span = (a: number, b: number, c: number) => {
    const from = c + Math.min(0, a * width) + Math.min(0, b * height);
    return [from, Math.abs(a * width) + Math.abs(b * height)];
  };
  const [x, w] = span(m[0], m[1], m[2]);
  const [y, h] = span(m[3], m[4], m[5]);
  return { offset: [x, y], width: w, height: h };
}

export function transformPath(path: HwpPathOp[], m: Matrix): HwpPathOp[] {
  const x = (px: number, py: number) => m[0] * px + m[1] * py + m[2];
  const y = (px: number, py: number) => m[3] * px + m[4] * py + m[5];
  return path.map((op): HwpPathOp => {
    switch (op[0]) {
      case 'M':
      case 'L':
        return [op[0], x(op[1], op[2]), y(op[1], op[2])];
      case 'C':
        return ['C', x(op[1], op[2]), y(op[1], op[2]), x(op[3], op[4]), y(op[3], op[4]), x(op[5], op[6]), y(op[5], op[6])];
      default:
        return op;
    }
  });
}

/** Number of coordinate pairs in a set of items (the limit counts these). */
export function countPoints(items: readonly HwpDrawItem[]): number {
  let n = 0;
  for (const item of items) for (const op of item.path) n += op[0] === 'C' ? 3 : op[0] === 'Z' ? 0 : 1;
  return n;
}

/** True when the path spans a non-empty area or length. */
export function hasExtent(path: readonly HwpPathOp[]): boolean {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const op of path) {
    for (let i = 1; i + 1 < op.length; i += 2) {
      const px = op[i] as number;
      const py = op[i + 1] as number;
      if (!Number.isFinite(px) || !Number.isFinite(py)) return false;
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minY = Math.min(minY, py);
      maxY = Math.max(maxY, py);
    }
  }
  return maxX - minX > 0 || maxY - minY > 0;
}

// ── Primitives (source-local coordinates) ──────────────────────────────

export function linePath(start: Point, end: Point): HwpPathOp[] {
  return [['M', start[0], start[1]], ['L', end[0], end[1]]];
}

/** Connector kinds 3 to 5 bend at right angles; 0 to 2 are straight, 6 to 8 curved. */
export function isElbowConnector(kind: number): boolean {
  return kind >= 3 && kind <= 5;
}

/** An open line through the corners of an elbow connector. */
export function elbowPath(corners: readonly Point[]): HwpPathOp[] {
  return corners.map(([x, y], i) => [i === 0 ? 'M' : 'L', x, y]);
}

/**
 * Polygon through the points; HWP closes it only when the last point
 * repeats the first. That repeat becomes the `Z`, not another vertex, so
 * it does not count against the point cap.
 */
export function polygonPath(points: readonly Point[]): HwpPathOp[] {
  if (points.length < 2) return [];
  const first = points[0];
  const last = points[points.length - 1];
  const closed = points.length >= 3 && first[0] === last[0] && first[1] === last[1];
  const path: HwpPathOp[] = [['M', first[0], first[1]]];
  for (const p of points.slice(1, closed ? -1 : undefined)) path.push(['L', p[0], p[1]]);
  if (closed) path.push(['Z']);
  return path;
}

/** Ellipse bezier constant: control-point distance for a quarter circle. */
const K = 0.5522847498307936;

/**
 * Rectangle from its four corners. `roundRate` (0..50, percent of the
 * shorter side) rounds the corners of an axis-aligned rectangle.
 */
export function rectPath(corners: readonly Point[], roundRate = 0): HwpPathOp[] {
  if (corners.length !== 4) return [];
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const axisAligned = corners.every((p) => (p[0] === left || p[0] === right) && (p[1] === top || p[1] === bottom));
  const r = (Math.min(right - left, bottom - top) * Math.min(Math.max(roundRate, 0), 50)) / 100;
  if (!axisAligned || r <= 0) {
    const [p0, p1, p2, p3] = corners;
    return [['M', p0[0], p0[1]], ['L', p1[0], p1[1]], ['L', p2[0], p2[1]], ['L', p3[0], p3[1]], ['Z']];
  }
  const k = r * (1 - K);
  return [
    ['M', left + r, top],
    ['L', right - r, top],
    ['C', right - k, top, right, top + k, right, top + r],
    ['L', right, bottom - r],
    ['C', right, bottom - k, right - k, bottom, right - r, bottom],
    ['L', left + r, bottom],
    ['C', left + k, bottom, left, bottom - k, left, bottom - r],
    ['L', left, top + r],
    ['C', left, top + k, left + k, top, left + r, top],
    ['Z'],
  ];
}

/** Ellipse from its centre and the end points of its two axes. */
export function ellipsePath(center: Point, axis1: Point, axis2: Point): HwpPathOp[] {
  const [cx, cy] = center;
  const a = [axis1[0] - cx, axis1[1] - cy];
  const b = [axis2[0] - cx, axis2[1] - cy];
  const p = (u: number, v: number): [number, number] => [cx + u * a[0] + v * b[0], cy + u * a[1] + v * b[1]];
  const quarters: [number, number][][] = [
    [[1, K], [K, 1], [0, 1]],
    [[-K, 1], [-1, K], [-1, 0]],
    [[-1, -K], [-K, -1], [0, -1]],
    [[K, -1], [1, -K], [1, 0]],
  ];
  const path: HwpPathOp[] = [['M', ...p(1, 0)]];
  for (const [c1, c2, end] of quarters) path.push(['C', ...p(...c1), ...p(...c2), ...p(...end)]);
  path.push(['Z']);
  return path;
}

/**
 * Quarter-ellipse arc from `axis1` to `axis2` around `center`. `arcType`
 * 0 = open arc, 1 = pie (closed through the centre), 2 = chord.
 */
export function arcPath(center: Point, axis1: Point, axis2: Point, arcType: number): HwpPathOp[] {
  const [cx, cy] = center;
  const a = [axis1[0] - cx, axis1[1] - cy];
  const b = [axis2[0] - cx, axis2[1] - cy];
  const path: HwpPathOp[] = [
    ['M', axis1[0], axis1[1]],
    ['C', axis1[0] + K * b[0], axis1[1] + K * b[1], axis2[0] + K * a[0], axis2[1] + K * a[1], axis2[0], axis2[1]],
  ];
  if (arcType === 1) path.push(['L', cx, cy], ['Z']);
  else if (arcType === 2) path.push(['Z']);
  return path;
}

/**
 * Curve through stored points (a point chain, not bezier control points);
 * `segmentTypes[i]` 1 = curved segment from point i to i+1, else straight.
 * Ported from rhwp (MIT) `curve_geometry::commands`.
 */
export function curvePath(points: readonly Point[], segmentTypes: readonly number[]): HwpPathOp[] {
  const count = points.length;
  if (count < 2) return [];
  const add = (p: Point, q: Point): Point => [p[0] + q[0], p[1] + q[1]];
  const sub = (p: Point, q: Point): Point => [p[0] - q[0], p[1] - q[1]];
  const scale = (p: Point, f: number): Point => [p[0] * f, p[1] * f];
  const mid = (p: Point, q: Point): Point => scale(add(p, q), 0.5);
  const isCurve = (i: number) => segmentTypes[i] === 1;
  const first = points[0];
  const last = points[count - 1];
  const cyclic = count > 2 && first[0] === last[0] && first[1] === last[1] && isCurve(0) && isCurve(count - 2);
  const path: HwpPathOp[] = [['M', first[0], first[1]]];
  let previousEnd: Point | undefined;
  let firstStart = first;
  for (let i = 0; i < count - 1; i++) {
    const start = points[i];
    const end = points[i + 1];
    if (count === 2 || !isCurve(i)) {
      path.push(['L', end[0], end[1]]);
      previousEnd = undefined;
      continue;
    }
    let a: Point;
    let b: Point;
    if (cyclic && i === 0) {
      a = add(first, scale(sub(points[1], points[count - 2]), 1 / 6));
      b = mid(a, end);
    } else if (i + 2 < count) {
      b = sub(end, scale(sub(points[i + 2], start), 1 / 6));
      a = previousEnd ? sub(scale(start, 2), previousEnd) : mid(start, b);
    } else {
      a = previousEnd ? sub(scale(start, 2), previousEnd) : add(start, scale(sub(end, points[i - 1]), 1 / 6));
      b = cyclic ? sub(scale(end, 2), firstStart) : mid(a, end);
    }
    if (i === 0) firstStart = a;
    previousEnd = b;
    path.push(['C', a[0], a[1], b[0], b[1], end[0], end[1]]);
  }
  return path;
}

// ── Line attributes ────────────────────────────────────────────────────

/** HWP line-type codes (0 = none), as in BORDER_FILL and shape outlines. */
const LINE_TYPES: HwpLineType[] = [
  'none', 'solid', 'dash', 'dot', 'dashDot', 'dashDotDot', 'longDash', 'circle',
  'double', 'thinThick', 'thickThin', 'thinThickThin', 'wave', 'doubleWave',
];

const ARROW_STYLES: (HwpArrowHead['style'] | undefined)[] = [
  undefined, 'arrow', 'spear', 'concave', 'diamond', 'circle', 'square',
];

function arrowHead(shape: number, size: number, filled: boolean): HwpArrowHead | undefined {
  const style = ARROW_STYLES[shape];
  if (!style) return undefined;
  return { style, filled: style === 'arrow' || style === 'concave' ? true : style === 'spear' ? false : filled, size: size <= 8 ? size : 4 };
}

/**
 * Shape outline from HWP's packed line attribute (bits 0–5 line type,
 * 10–15 / 16–21 start / end arrow shape, 22–25 / 26–29 their sizes,
 * 30 / 31 their fill). `undefined` when the line type is "none" or the
 * colour is transparent. HWPX readers pack their attributes the same way.
 */
export function strokeFromAttr(attr: number, color: string | undefined, width: number): HwpShapeStroke | undefined {
  const lineType = LINE_TYPES[attr & 0x3f] ?? 'solid';
  if (lineType === 'none' || !color) return undefined;
  const stroke: HwpShapeStroke = { color, width: Math.max(0, width), lineType };
  const start = arrowHead((attr >>> 10) & 0x3f, (attr >>> 22) & 0x0f, (attr & 0x40000000) !== 0);
  const end = arrowHead((attr >>> 16) & 0x3f, (attr >>> 26) & 0x0f, (attr & 0x80000000) !== 0);
  if (start) stroke.startArrow = start;
  if (end) stroke.endArrow = end;
  return stroke;
}

/** The arrowheads only belong on open paths (lines, arcs, open curves/polylines). */
export function isOpenPath(path: readonly HwpPathOp[]): boolean {
  return !path.some((op) => op[0] === 'Z');
}
