import { describe, expect, it } from 'vitest';
import { arrowheadGeometry } from '../../src/model/arrowhead';
import type { ArrowheadStyle } from '../../src/model/connector';

const at = { x: 0, y: 0, angle: 0 };
/** Length along the line and breadth across it. */
const extent = (style: ArrowheadStyle, lineWidth: number) => {
  const { points } = arrowheadGeometry(at, style, lineWidth)!;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)].map((v) => Math.round(v * 100) / 100);
};

describe('arrowhead size', () => {
  it.each([
    ['sm', 'sm', 10, [20, 20]],
    ['md', 'md', 10, [30, 30]],
    ['lg', 'sm', 10, [50, 20]],
    // Below 2pt the head stops shrinking with the line.
    ['md', 'md', 1, [12, 12]],
  ] as const)('an imported %s / %s head on a %dpx line', (size, width, line, expected) => {
    expect(extent({ kind: 'triangle', size, width }, line)).toEqual(expected);
  });

  it('notches a stealth head, which an unaware client reads as a triangle', () => {
    const style: ArrowheadStyle = { kind: 'triangle', stealth: true, size: 'md', width: 'md' };
    const { points, cut, closed, open } = arrowheadGeometry(at, style, 10)!;
    expect(points.map((p) => [p.x + 0, p.y + 0])).toEqual([[0, 0], [-30, 15], [-18, 0], [-30, -15]]);
    expect([closed, open]).toEqual([true, false]);
    // The line must reach into the notch, or a gap shows there.
    expect(Math.min(...cut!.map((p) => p.x))).toBeGreaterThan(-18);
    expect(extent(style, 10)).toEqual(extent({ ...style, stealth: undefined }, 10));
  });

  it('takes no other stored value or kind for a stealth head', () => {
    const count = (style: object) => arrowheadGeometry(at, style as ArrowheadStyle, 10)!.points.length;
    expect(count({ kind: 'triangle', stealth: 'yes', size: 'md' })).toBe(3);
    expect(count({ kind: 'triangle-open', stealth: true, size: 'md' })).toBe(3);
  });

  it('a native head keeps its fixed size', () => {
    expect(extent({ kind: 'triangle', size: 'md' }, 2)).toEqual([12, 10]);
    expect(extent({ kind: 'triangle', size: 'md' }, 5)).toEqual([12, 10]);
    expect(arrowheadGeometry(at, { kind: 'triangle', size: 'md' }, 2)!.cut).toBeUndefined();
  });

  it('but is never narrower than twice its line', () => {
    expect(extent({ kind: 'triangle', size: 'md' }, 20)).toEqual([48, 40]);
  });

  it('cuts the line back so its square end does not cover the tip', () => {
    const { cut } = arrowheadGeometry(at, { kind: 'triangle', size: 'md', width: 'md' }, 10)!;
    const xs = cut!.map((p) => p.x);
    // The triangle is as wide as the line a third of the way back.
    expect(Math.min(...xs)).toBeCloseTo(-10, 0);
    expect(Math.max(...xs)).toBeGreaterThan(0);
  });

  it('cuts a thick native line too, but leaves a thin one alone', () => {
    const cut = (line: number) => arrowheadGeometry(at, { kind: 'triangle', size: 'md' }, line)!.cut;
    expect(cut(3)).toBeUndefined();
    expect(cut(5)).toBeDefined();
  });

  it('puts ovals and diamonds on the end point', () => {
    for (const kind of ['circle', 'diamond', 'square'] as const) {
      const { points } = arrowheadGeometry(at, { kind, size: 'md', width: 'md' }, 10)!;
      expect(Math.max(...points.map((p) => p.x))).toBeCloseTo(15, 5);
      expect(Math.min(...points.map((p) => p.x))).toBeCloseTo(-15, 5);
    }
  });

  it.each([{ kind: 'constructor', size: 'md' }, { kind: 'triangle', size: 'constructor', width: 5 }, null])('survives %j', (style) => {
    const g = arrowheadGeometry(at, style as never, NaN);
    expect(g === undefined || g.points.every((p) => Number.isFinite(p.x + p.y))).toBe(true);
  });
});
