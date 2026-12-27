import { describe, expect, it } from 'vitest';
import type { DocumentLayout } from '@wafflebase/docs';
import type { Affine } from '../../../../src/model/effects';
import { TEXT_WARP_PRESETS } from '../../../../src/view/canvas/shapes/preset';
import { readTextWarp, warpText, warpWraps, type InkOf } from '../../../../src/view/canvas/shapes/text-warp';

const SIZE = { w: 400, h: 200 };
/** Lines of ten 10 px characters each, 20 px high, with ink from 4 to 16. */
function lines(count: number, text = 'abcdefghij', alignment = 'left'): DocumentLayout {
  const run = { text, x: 0, width: 10 * text.length, inline: { text, style: {} }, charOffsets: [...text].map((_, i) => 10 * (i + 1)) };
  const line = (i: number) => ({ x: 0, y: 20 * i, height: 20, maxFontSizePx: 16, baseline: 16, runs: [run] });
  const block = { block: { id: 'b', type: 'paragraph', inlines: [run.inline], style: { alignment } }, x: 0, y: 0, lines: Array.from({ length: count }, (_, i) => line(i)) };
  return { blocks: [block], totalHeight: 20 * count } as unknown as DocumentLayout;
}
const ink: InkOf = (run) => (run.text.trim() ? { left: run.x, right: run.x + run.width, top: 4, bottom: 16 } : undefined);
const warp = (preset: string, layout = lines(1), adjustments?: number[]) =>
  warpText({ preset, adjustments }, SIZE, layout, { x: 0, y: 0 }, ink, { columns: 16, rows: 4 });
const map = (m: Affine, x: number, y: number) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];

/** Where the mesh puts a point of the flat text. */
function at(preset: string, x: number, y: number, layout?: DocumentLayout): number[] {
  const mesh = warp(preset, layout);
  if (mesh?.kind !== 'mesh') throw new Error(`${preset}: no mesh`);
  const side = (a: { x: number; y: number }, b: { x: number; y: number }) => (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
  const hit = mesh.triangles.find(({ from: [a, b, c] }) => {
    const s = [side(a, b), side(b, c), side(c, a)];
    return s.every((v) => v >= -1e-9) || s.every((v) => v <= 1e-9);
  });
  return map(hit!.m, x, y).map((v) => Math.round(v) + 0);
}

describe('readTextWarp', () => {
  it('knows the presets and nothing else', () => {
    expect(readTextWarp({ preset: 'textWave1', adjustments: [1, 2] })).toEqual({ preset: 'textWave1', adjustments: [1, 2] });
    for (const v of [undefined, null, 7, {}, { preset: 'textNoShape' }, { preset: 'constructor' }, { preset: ['textWave1'] }]) {
      expect(readTextWarp(v)).toBeUndefined();
    }
  });
});

describe('warpText', () => {
  it('fills the box with the ink, whatever the size of the text', () => {
    expect(at('textPlain', 0, 4)).toEqual([0, 0]);
    expect(at('textPlain', 100, 16)).toEqual([400, 200]);
    expect(at('textPlain', 50, 10)).toEqual([200, 100]);
  });

  it('bends it between two paths', () => {
    // The apex of the triangle, and its foot.
    expect(at('textTriangle', 50, 4)).toEqual([200, 0]);
    expect(at('textTriangle', 0, 4)[1]).toBe(100);
    expect(at('textTriangle', 50, 16)).toEqual([200, 200]);
  });

  it('gives each line a pair of paths of its own', () => {
    expect(at('textDeflateInflate', 0, 4, lines(2))).toEqual([0, 0]);
    expect(at('textDeflateInflate', 0, 36, lines(2))).toEqual([0, 200]);
    // The first of three lines shares the upper one.
    expect(at('textDeflateInflate', 0, 36, lines(3))[1]).toBeLessThan(110);
  });

  it('tells which meshes lie on themselves', () => {
    const folded = TEXT_WARP_PRESETS.filter((preset) => {
      const text = warp(preset);
      return text?.kind === 'mesh' && text.fold !== undefined;
    });
    expect(folded).toEqual(['textRingInside', 'textRingOutside']);
  });

  it('stands whole glyphs on a single path', () => {
    const arch = warp('textArchUp', lines(1, 'abcdefghij', 'center'));
    if (arch?.kind !== 'glyphs') throw new Error('no glyphs');
    expect(arch.glyphs.map((g) => g.layout.blocks[0].lines[0].runs[0].text).join('')).toBe('abcdefghij');
    const middles = arch.glyphs.map((g) => map(g.m, 5, 16));
    const turns = arch.glyphs.map((g) => Math.atan2(g.m.b, g.m.a));
    expect(middles[0][0] + middles[9][0]).toBeCloseTo(SIZE.w, 3);
    expect(middles[4][1]).toBeLessThan(middles[0][1]);
    expect(turns[0]).toBeLessThan(0);
    expect(turns[9]).toBeCloseTo(-turns[0], 3);
    // Not bent: the same scale both ways.
    for (const { m } of arch.glyphs) expect(m.a * m.d - m.b * m.c).toBeCloseTo(m.a ** 2 + m.b ** 2, 9);
  });

  it('keeps the size of glyphs on a path, which run just under it', () => {
    for (const [preset, y] of [['textArchUp', 0], ['textArchDown', SIZE.h]] as const) {
      const text = warp(preset, lines(1, 'abc', 'center'));
      if (text?.kind !== 'glyphs') throw new Error('no glyphs');
      const { m } = text.glyphs[1];
      expect(Math.hypot(m.a, m.b)).toBeCloseTo(1, 6);
      expect(map(m, 5, 16)[1]).toBeCloseTo(y + 0.186 * 16, 1);
    }
    // Longer than its half of the ellipse, it does shrink.
    const long = warp('textArchUp', lines(1, 'x'.repeat(90), 'center'));
    if (long?.kind !== 'glyphs') throw new Error('no glyphs');
    expect(Math.hypot(long.glyphs[0].m.a, long.glyphs[0].m.b)).toBeLessThan(1);
  });

  it('does not wrap text on a path', () => {
    const paths = TEXT_WARP_PRESETS.filter((preset) => !warpWraps({ preset }));
    expect(paths.sort()).toEqual(TEXT_WARP_PRESETS.filter((preset) => warp(preset)?.kind === 'glyphs').sort());
  });

  it('stacks the lines on a path away from its inside', () => {
    const [up, down] = ['textArchUp', 'textArchDown'].map((preset) => {
      const text = warp(preset, lines(2, 'ab', 'center'));
      if (text?.kind !== 'glyphs') throw new Error('no glyphs');
      return text.glyphs.map((g) => map(g.m, 5, 16)[1]);
    });
    expect(up[0]).toBeLessThan(up[2]);
    expect(down[0]).toBeLessThan(down[2]);
  });

  it('answers with finite numbers to whatever a peer stored', () => {
    const junk = [undefined, [], [NaN], ['x'], [1e300, -1e300], [0, 0], [-1e9, 1e9]] as never[];
    for (const preset of TEXT_WARP_PRESETS) {
      for (const adjustments of junk) {
        for (const layout of [lines(1), lines(2), lines(9), lines(1, 'a b'), lines(1, '  ')]) {
          const text = warp(preset, layout, adjustments);
          const maps = !text ? [] : text.kind === 'mesh' ? text.triangles.map((t) => t.m) : text.glyphs.map((g) => g.m);
          expect(maps.every((m) => Object.values(m).every(Number.isFinite)), `${preset} ${adjustments}`).toBe(true);
        }
      }
      expect(warpText({ preset }, { w: 0, h: 10 }, lines(1), { x: 0, y: 0 }, ink, { columns: 16, rows: 4 })).toBeUndefined();
    }
  });
});
