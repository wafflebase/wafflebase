import { describe, expect, it } from 'vitest';
import {
  arcPath,
  composeMatrix,
  countPoints,
  curvePath,
  ellipsePath,
  polygonPath,
  rectPath,
  renderingMatrix,
  strokeFromAttr,
  type Matrix,
} from '../../../src/import/hwp/drawing.js';
import type { HwpPathOp } from '../../../src/import/hwp/ir.js';

/** Quarter-circle bézier constant (rhwp `renderer/ellipse.rs` `K`). */
const K = 0.5522847498307936;

function expectPath(actual: HwpPathOp[], expected: HwpPathOp[]): void {
  expect(actual.map((op) => op[0])).toEqual(expected.map((op) => op[0]));
  actual.forEach((op, i) => {
    for (let j = 1; j < op.length; j++) expect(op[j] as number).toBeCloseTo(expected[i][j] as number, 6);
  });
}

/** Point of the cubic from `from` through control `c` at t = 0.5. */
function bezierMid(from: [number, number], c: HwpPathOp): [number, number] {
  const [, x1, y1, x2, y2, x3, y3] = c as [string, number, number, number, number, number, number];
  return [(from[0] + 3 * x1 + 3 * x2 + x3) / 8, (from[1] + 3 * y1 + 3 * y2 + y3) / 8];
}

describe('polygonPath', () => {
  it('closes with Z instead of repeating the first point as a vertex', () => {
    const closed = polygonPath([[0, 0], [10, 0], [10, 10], [0, 0]]);
    expect(closed).toEqual([['M', 0, 0], ['L', 10, 0], ['L', 10, 10], ['Z']]);
    // Three points against the cap, not four.
    expect(countPoints([{ path: closed }])).toBe(3);
  });

  it('leaves an open polyline open and draws two points as a line', () => {
    expect(polygonPath([[0, 0], [10, 0], [10, 10]])).toEqual([['M', 0, 0], ['L', 10, 0], ['L', 10, 10]]);
    expect(polygonPath([[0, 0], [0, 0]])).toEqual([['M', 0, 0], ['L', 0, 0]]);
    expect(polygonPath([[0, 0]])).toEqual([]);
  });
});

describe('rectPath', () => {
  const corners: [number, number][] = [[0, 0], [1000, 0], [1000, 500], [0, 500]];

  it('rounds corners by the rate times the shorter side, as rhwp does', () => {
    // rhwp `shape_layout.rs`: radius = round_rate / 100 × min(w, h).
    const r = 100;
    const k = r * (1 - K);
    expectPath(rectPath(corners, 20), [
      ['M', r, 0],
      ['L', 1000 - r, 0],
      ['C', 1000 - k, 0, 1000, k, 1000, r],
      ['L', 1000, 500 - r],
      ['C', 1000, 500 - k, 1000 - k, 500, 1000 - r, 500],
      ['L', r, 500],
      ['C', k, 500, 0, 500 - k, 0, 500 - r],
      ['L', 0, r],
      ['C', 0, k, k, 0, r, 0],
      ['Z'],
    ]);
  });

  it('caps the rate at 50 % (semicircular ends) and keeps sharp corners when rotated', () => {
    // 50 % and anything above it: radius = half the shorter side.
    const capped = rectPath(corners, 80);
    expectPath(capped, rectPath(corners, 50));
    expect(capped[0]).toEqual(['M', 250, 0]);
    expect(capped[3]).toEqual(['L', 1000, 250]);
    const rotated: [number, number][] = [[500, 0], [1000, 500], [500, 1000], [0, 500]];
    expect(rectPath(rotated, 20)).toEqual([['M', 500, 0], ['L', 1000, 500], ['L', 500, 1000], ['L', 0, 500], ['Z']]);
    expect(rectPath(corners.slice(0, 3))).toEqual([]);
  });
});

describe('ellipsePath', () => {
  it('matches rhwp outline() for axes along x and y', () => {
    // rhwp projects the unit-circle quarters through (cx + rx·x, cy + ry·y).
    const [cx, cy, rx, ry] = [500, 300, 400, 200];
    const p = (x: number, y: number) => [cx + rx * x, cy + ry * y];
    const quarters = [
      [[1, K], [K, 1], [0, 1]],
      [[-K, 1], [-1, K], [-1, 0]],
      [[-1, -K], [-K, -1], [0, -1]],
      [[K, -1], [1, -K], [1, 0]],
    ];
    const expected: HwpPathOp[] = [['M', ...p(1, 0)] as unknown as HwpPathOp];
    for (const q of quarters) expected.push(['C', ...q.flatMap(([x, y]) => p(x, y))] as unknown as HwpPathOp);
    expected.push(['Z']);
    expectPath(ellipsePath([cx, cy], [cx + rx, cy], [cx, cy + ry]), expected);
  });

  it('keeps every quarter on the ellipse for rotated (conjugate) axes', () => {
    // A 30°-rotated ellipse, semi-axes 400 and 150.
    const c: [number, number] = [1000, 1000];
    const [cos, sin] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
    const path = ellipsePath(c, [c[0] + 400 * cos, c[1] + 400 * sin], [c[0] - 150 * sin, c[1] + 150 * cos]);
    let from: [number, number] = [path[0][1] as number, path[0][2] as number];
    for (const op of path.slice(1, 5)) {
      const [mx, my] = bezierMid(from, op);
      // Back into the ellipse's own frame: (u/400)² + (v/150)² = 1.
      const dx = mx - c[0];
      const dy = my - c[1];
      const u = dx * cos + dy * sin;
      const v = -dx * sin + dy * cos;
      expect(Math.hypot(u / 400, v / 150)).toBeCloseTo(1, 3);
      from = [op[5] as number, op[6] as number];
    }
    expect(from).toEqual([path[0][1], path[0][2]]);
  });
});

describe('arcPath', () => {
  // rhwp's default arc in a 1000×600 box: centre mid, axis1 right, axis2 top
  // (`object_ops/shape.rs`), drawn as ArcTo(rx 500, ry 300) — a quarter.
  const center: [number, number] = [500, 300];
  const axis1: [number, number] = [1000, 300];
  const axis2: [number, number] = [500, 0];
  const curve: HwpPathOp = ['C', 1000, 300 - 300 * K, 500 + 500 * K, 0, 500, 0];

  it('draws an open quarter arc whose midpoint lies on the ellipse at 45°', () => {
    const path = arcPath(center, axis1, axis2, 0);
    expectPath(path, [['M', 1000, 300], curve]);
    const [mx, my] = bezierMid(axis1, path[1]);
    expect(mx).toBeCloseTo(500 + 500 * Math.SQRT1_2, 0);
    expect(my).toBeCloseTo(300 - 300 * Math.SQRT1_2, 0);
  });

  it('closes a pie through the centre and a chord straight back', () => {
    expectPath(arcPath(center, axis1, axis2, 1), [['M', 1000, 300], curve, ['L', 500, 300], ['Z']]);
    expectPath(arcPath(center, axis1, axis2, 2), [['M', 1000, 300], curve, ['Z']]);
  });
});

describe('curvePath (rhwp curve_geometry::commands)', () => {
  it('smooths an open chain, carrying each end tangent into the next segment', () => {
    // Hand-run of rhwp's algorithm over the chain below.
    expectPath(curvePath([[0, 0], [600, 0], [600, 600], [0, 600]], [1, 1, 1]), [
      ['M', 0, 0],
      // b = end − (p2 − start)/6; a = mid(start, b)
      ['C', 250, -50, 500, -100, 600, 0],
      // a = 2·start − previous b
      ['C', 700, 100, 700, 500, 600, 600],
      // last: b = mid(a, end)
      ['C', 500, 700, 250, 650, 0, 600],
    ]);
  });

  it('shares the closing tangent on a cyclic chain', () => {
    expectPath(curvePath([[0, 0], [600, 0], [600, 600], [0, 0]], [1, 1, 1]), [
      ['M', 0, 0],
      // a = first + (p1 − p[n−2])/6; b = mid(a, end)
      ['C', 0, -100, 300, -50, 600, 0],
      ['C', 900, 50, 700, 600, 600, 600],
      // last: b = 2·end − first a
      ['C', 500, 600, 0, 100, 0, 0],
    ]);
  });

  it('restarts smoothing after a straight segment and draws two points straight', () => {
    expectPath(curvePath([[0, 0], [600, 0], [600, 600]], [0, 1]), [
      ['M', 0, 0],
      ['L', 600, 0],
      // No previous end: a = start + (end − p[i−1])/6.
      ['C', 700, 100, 650, 350, 600, 600],
    ]);
    expect(curvePath([[0, 0], [10, 10]], [1])).toEqual([['M', 0, 0], ['L', 10, 10]]);
    expect(curvePath([[0, 0]], [])).toEqual([]);
  });
});

describe('renderingMatrix', () => {
  const T: Matrix = [1, 0, 100, 0, 1, 50];
  const S: Matrix = [2, 0, 0, 0, 3, 0];
  const R: Matrix = [0, -1, 0, 1, 0, 0]; // 90°

  it('composes translation × rotation × scale', () => {
    expect(renderingMatrix(T, [[S, R]])).toEqual(composeMatrix(composeMatrix(T, R), S));
    // (1, 1) → scale (2, 3) → rotate (−3, 2) → translate (97, 52).
    const m = renderingMatrix(T, [[S, R]])!;
    expect([m[0] + m[1] + m[2], m[3] + m[4] + m[5]]).toEqual([97, 52]);
  });

  it('keeps one collapsed axis but rejects two, and non-finite values', () => {
    expect(renderingMatrix(T, [[[50, 0, 0, 0, 0, 0], [1, 0, 0, 0, 1, 0]]])).toEqual([50, 0, 100, 0, 0, 50]);
    expect(renderingMatrix(T, [[[0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 1, 0]]])).toBeUndefined();
    expect(renderingMatrix(T, [[[NaN, 0, 0, 0, 1, 0], [1, 0, 0, 0, 1, 0]]])).toBeUndefined();
    expect(renderingMatrix([1, 0, Infinity, 0, 1, 0], [])).toBeUndefined();
  });
});

describe('strokeFromAttr', () => {
  it('unpacks line type, both arrows, their sizes and fill bits', () => {
    const attr =
      (3 | // dot
        (4 << 10) | // start: diamond
        (5 << 16) | // end: circle
        (2 << 22) | // start size 2
        (9 << 26) | // end size 9: out of range → 4
        0x40000000) >>> // start filled; end not
      0;
    expect(strokeFromAttr(attr, '#123456', 30)).toEqual({
      color: '#123456',
      width: 30,
      lineType: 'dot',
      startArrow: { style: 'diamond', filled: true, size: 2 },
      endArrow: { style: 'circle', filled: false, size: 4 },
    });
  });

  it('forces the fill of arrow/concave (filled) and spear (open) heads', () => {
    const attr = (1 | (2 << 10) | (3 << 16) | (0 << 22) | (8 << 26) | 0x40000000) >>> 0;
    const stroke = strokeFromAttr(attr, '#000000', -5)!;
    expect(stroke.width).toBe(0);
    expect(stroke.startArrow).toEqual({ style: 'spear', filled: false, size: 0 });
    expect(stroke.endArrow).toEqual({ style: 'concave', filled: true, size: 8 });
    expect(strokeFromAttr((1 | (1 << 16)) >>> 0, '#000000', 1)!.endArrow).toEqual({ style: 'arrow', filled: true, size: 0 });
  });

  it('drops "none" lines and transparent colours; unknown types draw solid', () => {
    expect(strokeFromAttr(0, '#000000', 10)).toBeUndefined();
    expect(strokeFromAttr(1, undefined, 10)).toBeUndefined();
    expect(strokeFromAttr(63 | (7 << 10), '#000000', 10)).toEqual({ color: '#000000', width: 10, lineType: 'solid' });
  });
});

describe('countPoints', () => {
  it('counts M/L as one point, C as three and Z as none', () => {
    expect(
      countPoints([
        { path: [['M', 0, 0], ['L', 1, 1], ['C', 1, 2, 3, 4, 5, 6], ['Z']] },
        { path: [['M', 0, 0]] },
      ]),
    ).toBe(6);
  });
});
