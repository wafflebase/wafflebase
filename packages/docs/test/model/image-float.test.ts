import { describe, it, expect } from 'vitest';
import { floatsEqual, normalizeFloat, parseFloatAttrs, serializeFloatAttrs } from '../../src/model/image-float.js';
import { inlineStylesEqual, type ImageFloat } from '../../src/model/types.js';

describe('floating picture', () => {
  it('keeps a place, and nothing else a writer adds to it', () => {
    expect(normalizeFloat({ x: -4.5, y: 8, fromPage: false, behind: true, z: 1 })).toEqual({ x: -4.5, y: 8, behind: true });
    expect(normalizeFloat({ x: 1, y: 2, fromPage: true })).toEqual({ x: 1, y: 2, fromPage: true });
  });

  it('is in the line where the place is not one', () => {
    for (const raw of [undefined, null, 'x', {}, { x: 1 }, { x: NaN, y: 0 }, { x: 0, y: Infinity }, { x: '1', y: 0 }]) {
      expect(normalizeFloat(raw)).toBeUndefined();
    }
  });

  it('stays within a hundred inches', () => {
    expect(normalizeFloat({ x: 1e12, y: -1e12 })).toEqual({ x: 9600, y: -9600 });
  });

  it('survives storing, and a move over what was stored', () => {
    for (const float of [{ x: 1.5, y: -2 }, { x: 0, y: 0, fromPage: true as const, behind: true as const }]) {
      expect(parseFloatAttrs(serializeFloatAttrs({ float }))).toEqual({ float });
    }
    const merged = {
      ...serializeFloatAttrs({ float: { x: 1, y: 2, fromPage: true, behind: true } }),
      ...serializeFloatAttrs({ float: { x: 3, y: 4 } }),
    };
    expect(parseFloatAttrs(merged)).toEqual({ float: { x: 3, y: 4 } });
    expect(serializeFloatAttrs({})).toEqual({});
    expect(parseFloatAttrs({ 'image.floatX': 'x', 'image.floatY': '1' })).toEqual({});
    expect(parseFloatAttrs({ 'image.floatX': '', 'image.floatY': '' })).toEqual({});
  });

  it('tells two pictures apart', () => {
    const image = { src: 'a', width: 1, height: 1 };
    expect(floatsEqual({ x: 1, y: 2 }, { x: 1, y: 2 })).toBe(true);
    const style = (float?: ImageFloat) => ({ image: { ...image, float } });
    expect(inlineStylesEqual(style({ x: 1, y: 2 }), style())).toBe(false);
    expect(inlineStylesEqual(style({ x: 1, y: 2 }), style({ x: 1, y: 2, behind: true }))).toBe(false);
    expect(inlineStylesEqual(style({ x: 1, y: 2 }), style({ x: 1, y: 2 }))).toBe(true);
  });
});
