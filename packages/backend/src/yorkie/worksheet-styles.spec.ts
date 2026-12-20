import { BadRequestException } from '@nestjs/common';
import { pruneShadowedRangeStylePatches } from '@wafflebase/sheets';
import type { CellStyle, RangeStylePatch } from '@wafflebase/sheets';
import {
  MAX_APPENDED_RANGE_STYLES,
  MAX_RANGE_STYLE_PATCHES,
  parseRangeStyles,
  parseSheetStyle,
  shadowedRangeStyleIndices,
} from './worksheet-styles';

const PATCH = {
  range: [
    { r: 0, c: 0 },
    { r: 2, c: 2 },
  ],
  style: { b: true },
};

describe('worksheet-styles validators', () => {
  describe('parseRangeStyles', () => {
    it('accepts a valid patch array', () => {
      const out = parseRangeStyles({ rangeStyles: [PATCH] });
      expect(out).toHaveLength(1);
      expect(out[0].style).toMatchObject({ b: true });
    });
    it('rejects a non-array or an invalid patch', () => {
      expect(() => parseRangeStyles({})).toThrow(BadRequestException);
      expect(() =>
        parseRangeStyles({ rangeStyles: [{ style: { b: true } }] }),
      ).toThrow(BadRequestException);
    });
  });

  describe('parseSheetStyle', () => {
    it('accepts a style and null (clear)', () => {
      expect(parseSheetStyle({ style: { b: true } })).toMatchObject({
        b: true,
      });
      expect(parseSheetStyle({ style: null })).toBeNull();
    });
    it('rejects an unknown style field', () => {
      expect(() => parseSheetStyle({ style: { bogus: 1 } })).toThrow(
        BadRequestException,
      );
    });
    it('rejects an omitted or undefined style rather than clearing', () => {
      expect(() => parseSheetStyle({})).toThrow(BadRequestException);
      expect(() => parseSheetStyle({ styls: { b: true } })).toThrow(
        BadRequestException,
      );
      expect(() => parseSheetStyle({ style: undefined })).toThrow(
        BadRequestException,
      );
    });
  });

  describe('shadowedRangeStyleIndices', () => {
    const cell = (r: number, c: number, style: CellStyle): RangeStylePatch => ({
      range: [
        { r, c },
        { r, c },
      ],
      style,
    });
    const box = (
      r1: number,
      c1: number,
      r2: number,
      c2: number,
      style: CellStyle,
    ): RangeStylePatch => ({
      range: [
        { r: r1, c: c1 },
        { r: r2, c: c2 },
      ],
      style,
    });

    it('reports a stored patch whose every key a containing added patch overrides', () => {
      const stored = [
        cell(1, 1, { b: true }), // covered
        cell(1, 1, { b: true, i: true }), // italic survives
        box(0, 0, 9, 9, { b: true }), // wider than the added range
        undefined, // unreadable: never reported
        cell(20, 20, { b: true }), // outside every added range
      ];
      expect(
        shadowedRangeStyleIndices(stored, [box(0, 0, 2, 2, { b: false })]),
      ).toEqual([0]);
    });

    it('accumulates keys only from added patches that contain the stored range', () => {
      const stored = [
        cell(1, 1, { b: true, i: true }),
        cell(5, 5, { b: true, i: true }),
      ];
      const added = [
        box(0, 0, 2, 2, { b: false }),
        box(1, 1, 1, 1, { i: false }),
        // Overrides italic at (5,5) but bold there comes from nowhere.
        box(4, 4, 6, 6, { i: false }),
        // Contains (1,1) only through a range that misses (5,5).
        box(0, 0, 3, 3, { tc: '#000000' }),
      ];
      expect(shadowedRangeStyleIndices(stored, added)).toEqual([0]);
    });

    it('agrees with pruneShadowedRangeStylePatches on random layers', () => {
      let seed = 7;
      const rand = (n: number) => {
        seed = (seed * 1103515245 + 12345) % 2 ** 31;
        return seed % n;
      };
      const keys: Array<keyof CellStyle> = ['b', 'i', 'u', 'bt'];
      const randomPatch = () => {
        const r = rand(6);
        const c = rand(6);
        const style: CellStyle = {};
        for (const key of keys) {
          if (rand(2)) (style as Record<string, boolean>)[key] = true;
        }
        if (Object.keys(style).length === 0) style.b = true;
        return box(r, c, r + rand(3), c + rand(3), style);
      };
      for (let round = 0; round < 200; round++) {
        const stored = Array.from({ length: 8 }, randomPatch);
        const added = pruneShadowedRangeStylePatches(
          Array.from({ length: 3 }, randomPatch),
        );
        const expected = stored.flatMap((patch, i) =>
          pruneShadowedRangeStylePatches([patch, ...added]).length ===
          added.length
            ? [i]
            : [],
        );
        expect(shadowedRangeStyleIndices(stored, added)).toEqual(expected);
      }
    });

    it('handles a full layer and a full batch quickly', () => {
      const stored = Array.from({ length: MAX_RANGE_STYLE_PATCHES }, (_, i) =>
        cell(Math.floor(i / 100) + 1, (i % 100) + 1, { b: true }),
      );
      const added = Array.from({ length: MAX_APPENDED_RANGE_STYLES }, (_, i) =>
        box(i + 1, 1, i + 1, 100, { b: false, i: true }),
      );
      const start = performance.now();
      const result = shadowedRangeStyleIndices(stored, added);
      const elapsed = performance.now() - start;
      expect(result).toHaveLength(MAX_RANGE_STYLE_PATCHES);
      // ~40–70 ms linear vs ~5.5 s for the old quadratic prune. The bound
      // leaves room for loaded CI machines while still failing the old shape.
      expect(elapsed).toBeLessThan(1500);
    });
  });
});
