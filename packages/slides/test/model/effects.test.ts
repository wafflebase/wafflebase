import { describe, expect, it } from 'vitest';
import { multiply, readEffects, shadowMatrix, type Affine } from '../../src/model/effects';
import type { DropShadow } from '../../src/model/element';

const BLACK = { kind: 'srgb', value: '#000000' } as const;
const SHADOW = { color: BLACK, opacity: 1, angle: 0, distance: 10, blur: 0 };

const read = (shadow: Partial<DropShadow>): DropShadow =>
  readEffects({ shadow: { ...SHADOW, rotWithShape: true, ...shadow } })!.shadow!;

const at = (m: Affine, x: number, y: number) => [
  Math.round((m.a * x + m.c * y + m.e) * 1e6) / 1e6 + 0,
  Math.round((m.b * x + m.d * y + m.f) * 1e6) / 1e6 + 0,
];
const IDENTITY: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const BOX = { w: 100, h: 50 };

describe('readEffects', () => {
  it('leaves a shadow made in the app, and a reflection, to the canvas', () => {
    expect(readEffects({ shadow: SHADOW })).toBeUndefined();
    expect(readEffects({ reflection: { opacity: 1, distance: 0, size: 1 } })).toBeUndefined();
    expect(readEffects(undefined)).toBeUndefined();
  });

  it('reads an imported shadow and the other effects', () => {
    const e = readEffects({
      shadow: { ...SHADOW, rotWithShape: false },
      glow: { color: '#ff0000', opacity: 0.5, radius: 8 },
      innerShadow: SHADOW,
      softEdge: { radius: 4 },
    });
    expect(Object.keys(e!)).toEqual(['shadow', 'glow', 'innerShadow', 'softEdge']);
    expect(e!.shadow).toMatchObject({ rotWithShape: false, scaleX: 1, align: 'b' });
  });

  it('bounds junk instead of failing on it', () => {
    expect(readEffects({ glow: 3, softEdge: 'x', innerShadow: [], shadow: null })).toBeUndefined();
    expect(readEffects({ glow: { color: {}, radius: 5 } })).toBeUndefined();
    const s = read({
      opacity: 9,
      distance: Infinity,
      blur: 1e12,
      scaleX: 1e9,
      skewX: Math.PI / 2,
      align: 'nowhere' as never,
    });
    expect(s).toMatchObject({ opacity: 1, distance: 0, blur: 2000, scaleX: 10, align: 'b' });
    expect(Math.tan(s.skewX!)).toBeLessThan(12);
  });
});

describe('shadowMatrix', () => {
  it('moves a plain shadow along its angle', () => {
    expect(at(shadowMatrix(read({ angle: Math.PI / 2 }), BOX, IDENTITY), 0, 0)).toEqual([0, 10]);
  });

  it('scales and slants about the anchor', () => {
    const half = shadowMatrix(read({ distance: 0, scaleY: 0.5, align: 'b' }), BOX, IDENTITY);
    expect(at(half, 0, 50)).toEqual([0, 50]);
    expect(at(half, 0, 0)).toEqual([0, 25]);
    const slanted = shadowMatrix(read({ distance: 0, skewX: Math.PI / 4, align: 'bl' }), BOX, IDENTITY);
    expect(at(slanted, 0, 50)).toEqual([0, 50]);
    expect(at(slanted, 0, 0)).toEqual([-50, 0]);
  });

  it('turns with the shape only when told to', () => {
    const quarter: Affine = { a: 0, b: 2, c: -2, d: 0, e: 0, f: 0 };
    expect(at(shadowMatrix(read({}), BOX, quarter), 0, 0)).toEqual([0, 20]);
    expect(at(shadowMatrix(read({ rotWithShape: false }), BOX, quarter), 0, 0)).toEqual([20, 0]);
  });

  it('is not mirrored with the shape', () => {
    const flipped: Affine = { a: -1, b: 0, c: 0, d: 1, e: 100, f: 0 };
    expect(at(shadowMatrix(read({}), BOX, flipped, { h: true, v: false }), 0, 0)).toEqual([10, 0]);
  });

  it('composes like a canvas', () => {
    const m = multiply({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }, { ...IDENTITY, e: 5 });
    expect(at(m, 0, 0)).toEqual([10, 0]);
  });
});
