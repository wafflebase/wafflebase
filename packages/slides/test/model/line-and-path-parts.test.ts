import { describe, expect, it } from 'vitest';
import { freeformEnds, OPEN_KIND_ENDS } from '../../src/model/arrowhead';
import type { FreeformCommand, FreeformPath, Stroke } from '../../src/model/element';
import { freeformParts, freeformSubpaths, freeformTextRect } from '../../src/model/freeform-parts';
import { compoundGaps, frameLine, strokePasses } from '../../src/model/stroke-compound';
import { readDashes } from '../../src/model/stroke-dash';

const stroke = (s: Partial<Stroke>): Stroke => ({ color: { kind: 'srgb', value: '#000000' }, width: 6, ...s });
const M = (x: number, y: number): FreeformCommand => ({ c: 'M', x, y });
const L = (x: number, y: number): FreeformCommand => ({ c: 'L', x, y });
const Z: FreeformCommand = { c: 'Z' };

/** Bands left by the passes at `offset` line widths outside the outline. */
function painted(s: Partial<Stroke>, offset: number, closed = true): boolean {
  let on = false;
  for (const p of strokePasses(stroke(s), closed)!) {
    const sideOk = p.side === 'both' || (p.side === 'out') === offset > 0;
    if (sideOk && Math.abs(offset) < p.width / 2) on = !p.erase;
  }
  return on;
}
const bands = (s: Partial<Stroke>, from: number, closed = true) =>
  // The middle of each thirtieth of the line, from its outer edge in.
  Array.from({ length: 30 }, (_, i) => (painted(s, from - (i + 0.5) / 30, closed) ? '#' : '.')).join('');

describe('strokePasses', () => {
  it('needs none for a plain line or a value it does not know', () => {
    expect(strokePasses(stroke({}), true)).toBeUndefined();
    expect(strokePasses(stroke({ compound: 'constructor' as never }), true)).toBeUndefined();
    expect(strokePasses(stroke({ align: 'inside' }), false)).toBeUndefined();
  });

  const shape = {
    double: '##########..........##########',
    thickThin: '##################......######',
    thinThick: '######......##################',
    triple: '#####.....##########.....#####',
  } as const;
  it.each(Object.entries(shape))('leaves the gaps of a %s line', (compound, expected) => {
    const s = { compound: compound as Stroke['compound'] };
    expect(bands(s, 0.5)).toBe(expected);
    expect(bands({ ...s, align: 'inside' }, 0)).toBe(expected);
    expect(bands({ ...s, align: 'outside' }, 1)).toBe(expected);
  });
});

describe('frameLine', () => {
  it('centers a line around a picture on a larger frame', () => {
    const { stroke: line, ...box } = frameLine(stroke({ align: 'outside' }), { w: 40, h: 20 });
    expect(line).not.toHaveProperty('align');
    expect(box).toEqual({ x: -3, y: -3, w: 46, h: 26 });
    expect(frameLine(stroke({}), { w: 40, h: 20 })).toMatchObject({ x: 0, y: 0, w: 40, h: 20 });
  });
});

describe('compoundGaps', () => {
  const gaps = (compound: string, points: [number, number][], width = 10) =>
    compoundGaps(stroke({ compound: compound as never, width }), points.map(([x, y]) => ({ x, y })))
      ?.map((g) => ({ width: expect.closeTo(g.width), points: g.points.map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]) }));

  it('clears beside a straight line, on past its ends, the outer edge to its left', () => {
    // Up is left of the way to the right.
    expect(gaps('thickThin', [[0, 0], [100, 0]])).toEqual([{ width: 2, points: [[-10, 2], [110, 2]] }]);
    expect(gaps('thinThick', [[0, 0], [100, 0]])).toEqual([{ width: 2, points: [[-10, -2], [110, -2]] }]);
    expect(gaps('double', [[0, 100], [0, 0]])).toEqual([{ width: 10 / 3, points: [[0, 110], [0, -10]] }]);
    expect(gaps('triple', [[0, 0], [100, 0]])).toHaveLength(2);
  });

  it('keeps its distance around corners', () => {
    expect(gaps('thickThin', [[0, 0], [50, 0], [50, 50]])![0].points).toEqual([[-10, 2], [48, 2], [48, 60]]);
    // Turned back on itself, it has no corner to miter.
    expect(gaps('thickThin', [[0, 0], [50, 0], [0, 0]])![0].points).toEqual([[-10, 2], [50, 2], [50, -2], [-10, -2]]);
  });

  it('has none for a single line, a kind it does not know or a line without length', () => {
    for (const kind of ['single', 'constructor']) expect(gaps(kind, [[0, 0], [9, 0]])).toBeUndefined();
    expect(gaps('double', [[5, 5], [5, 5]])).toBeUndefined();
  });
});

describe('readDashes', () => {
  it('takes pairs of lengths and nothing else', () => {
    expect(readDashes([8, 3])).toEqual([8, 3]);
    for (const junk of [undefined, 'x', [], [1], [1, -1], [0, 0], [1, NaN], Array(66).fill(1)]) {
      expect(readDashes(junk)).toBeUndefined();
    }
  });
});

describe('freeformParts', () => {
  const commands = [M(0, 0), L(1, 1), M(0, 1), L(1, 0), Z];

  it('is the whole path when it names no parts, or none that fit', () => {
    const whole = [{ commands, fill: true, shade: 0, stroke: true }];
    expect(freeformParts({ commands })).toEqual(whole);
    for (const parts of [[], [{ count: 2 }], [{ count: 9 }], [{ count: -1 }], [null], 'x', [{ count: 1e9 }]]) {
      expect(freeformParts({ commands, parts } as FreeformPath)).toEqual(whole);
    }
  });

  it('gives each its fill mode and outline', () => {
    const parts = freeformParts({ commands, parts: [{ count: 2, fill: 'none' }, { count: 3, fill: 'darken', stroke: false }] });
    expect(parts).toEqual([
      { commands: commands.slice(0, 2), fill: false, shade: 0, stroke: true },
      { commands: commands.slice(2), fill: true, shade: -0.4, stroke: false },
    ]);
  });

  it('tells open subpaths from closed ones', () => {
    expect(freeformSubpaths(commands).map((s) => s.closed)).toEqual([false, true]);
    expect(freeformEnds({ commands }, { w: 10, h: 10 })).toHaveLength(1);
  });

  it('checks the text box', () => {
    const rect = { l: 0.1, t: 0.2, r: 0.9, b: 0.8 };
    expect(freeformTextRect({ commands, textRect: rect })).toEqual(rect);
    expect(freeformTextRect({ commands, textRect: { ...rect, l: 2 } })).toBeUndefined();
    expect(freeformTextRect({ commands, textRect: { ...rect, l: NaN } })).toBeUndefined();
  });
});

describe('OPEN_KIND_ENDS', () => {
  const size = { w: 200, h: 100 };
  it('ends an arc where it is drawn to', () => {
    const [{ start, end }] = OPEN_KIND_ENDS.get('arc')!(size);
    expect([start!.x, start!.y].map(Math.round)).toEqual([100, 0]);
    expect([end!.x, end!.y].map(Math.round)).toEqual([200, 50]);
    expect(OPEN_KIND_ENDS.get('arc')!(size, [0, 0])).toEqual([]);
  });

  it('ends brackets level, a pair on both halves', () => {
    expect(OPEN_KIND_ENDS.get('leftBracket')!(size)).toEqual([
      { start: { x: 200, y: 100, angle: 0 }, end: { x: 200, y: 0, angle: 0 } },
    ]);
    const pair = OPEN_KIND_ENDS.get('bracketPair')!(size, [20_000]);
    expect(pair.map((e) => [e.start!.x, e.end!.y])).toEqual([[20, 0], [180, 100]]);
  });
});
