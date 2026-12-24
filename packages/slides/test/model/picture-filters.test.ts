import { describe, expect, it } from 'vitest';
import { filterPixels, readPictureFilters, type PictureFilter } from '../../src/model/picture-filters';
import type { PaintedColor } from '../../src/model/theme';
import { defaultLight } from '../../src/themes/default-light';

const srgb = (value: string, alpha?: number) => ({ kind: 'srgb', value, ...(alpha === undefined ? {} : { alpha }) }) as const;
/** A row of `pixel.length / 4` of them, two to a deck px. */
const SIZE = { w: 1, h: 1, density: { x: 2, y: 2 } };
const PAINT = Uint8ClampedArray.from([0, 0, 255, 51]);
const run = (pixel: number[], ...filters: PictureFilter[]) => {
  const px = Uint8ClampedArray.from(pixel);
  filterPixels(px, filters, defaultLight, { ...SIZE, paint: () => PAINT });
  return [...px];
};

describe('picture filters', () => {
  it('turn the hue and scale saturation and luminance', () => {
    expect(run([255, 0, 0, 9], { kind: 'hsl', hue: 120, sat: 0, lum: 0 })).toEqual([0, 255, 0, 9]);
    expect(run([255, 0, 0, 255], { kind: 'hsl', hue: 0, sat: -1, lum: 0 })).toEqual([128, 128, 128, 255]);
    expect(run([255, 0, 0, 255], { kind: 'hsl', hue: 0, sat: 0, lum: -0.5 })).toEqual([128, 0, 0, 255]);
  });

  it('replace and overlay colors but keep the opacity', () => {
    expect(run([1, 2, 3, 40], { kind: 'replace', color: srgb('#102030') })).toEqual([16, 32, 48, 40]);
    const over = (blend: 'mult' | 'over' | 'lighten', alpha = 1) =>
      run([200, 100, 0, 255], { kind: 'overlay', color: srgb('#FF8000', alpha), blend }).slice(0, 3);
    expect(over('mult')).toEqual([200, 50, 0]);
    expect(over('lighten')).toEqual([255, 128, 0]);
    expect(over('over', 0.5)[0]).toBeCloseTo(228, -1);
  });

  it('change the opacity', () => {
    const alpha = (op: 'cut' | 'ceil' | 'floor' | 'invert' | 'set', a: number, value?: number) =>
      run([9, 9, 9, a], { kind: 'alpha', op, value })[3];
    expect([alpha('cut', 100, 0.5), alpha('cut', 200, 0.5)]).toEqual([0, 255]);
    expect([alpha('ceil', 0), alpha('ceil', 1)]).toEqual([0, 255]);
    expect([alpha('floor', 254), alpha('floor', 255)]).toEqual([0, 255]);
    expect(alpha('invert', 55)).toBe(200);
    expect(alpha('set', 0, 0.4)).toBe(102);
  });

  const gradient = {
    ...srgb('#0000FF'),
    paint: { kind: 'gradient', type: 'linear', angle: 0, stops: [{ pos: 0, color: srgb('#000000') }, { pos: 1, color: srgb('#FFFFFF') }] },
  } as PaintedColor;

  it('lay a paint over a picture, or take its opacity from one', () => {
    expect(run([200, 100, 0, 255], { kind: 'overlay', color: gradient, blend: 'over' })).toEqual([160, 80, 51, 255]);
    expect(run([200, 100, 0, 100], { kind: 'alphaMod', by: [{ kind: 'fill', color: gradient }] })).toEqual([200, 100, 0, 20]);
    expect(run([9, 9, 9, 200], { kind: 'alphaMod', by: [{ kind: 'alpha', op: 'scale', value: 0.5 }] })[3]).toBe(78);
  });

  it('blur by the size shown, and leave the edges opaque', () => {
    const row = (radius: number) => {
      const px = new Uint8ClampedArray(4 * 41).fill(255);
      for (let i = 0; i < 20; i++) px[4 * i] = 0;
      filterPixels(px, [{ kind: 'blur', radius }], defaultLight, { ...SIZE, w: 41, paint: () => undefined });
      return px;
    };
    const px = row(4);
    expect([px[0], px[4 * 40], px[3], px[4 * 20 + 3]]).toEqual([0, 255, 255, 255]);
    // A deviation of 2 deck px is 4 pixels: 16 % and 84 % there and as far on.
    expect(px[4 * 15] / 255).toBeCloseTo(0.16, 1);
    expect(px[4 * 24] / 255).toBeCloseTo(0.84, 1);
    // What is clear lends no color.
    const clear = Uint8ClampedArray.from([255, 0, 0, 0, 0, 0, 255, 255, 255, 0, 0, 0]);
    filterPixels(clear, [{ kind: 'blur', radius: 2 }], defaultLight, { ...SIZE, w: 3, paint: () => undefined });
    expect([...clear.slice(0, 3)]).toEqual([0, 0, 255]);
    expect(clear[3]).toBeGreaterThan(0);
  });

  it('are checked: what cannot be read is left out, and the list ends', () => {
    expect(readPictureFilters('x')).toBeUndefined();
    expect(readPictureFilters([null, 3, { kind: 'replace' }, { kind: 'overlay', color: srgb('#000000'), blend: 'x' }, { kind: 'alpha', op: 'constructor' }])).toBeUndefined();
    expect(readPictureFilters([{ kind: 'hsl', hue: NaN, sat: 1e9, lum: '2' }])).toEqual([{ kind: 'hsl', hue: 0, sat: 10, lum: 0 }]);
    expect(readPictureFilters([{ kind: 'blur', radius: 'x' }, { kind: 'alphaMod', by: 3 }, { kind: 'fill' }])).toBeUndefined();
    const deep = { kind: 'alphaMod', by: [{ kind: 'alphaMod', by: [{ kind: 'alpha', op: 'ceil' }] }] };
    expect(readPictureFilters([deep])).toBeUndefined();
    const picture = (filters?: unknown) => ({ ...srgb('#000000'), paint: { kind: 'picture', src: 'a', filters } });
    expect(readPictureFilters([{ kind: 'overlay', blend: 'over', color: picture([deep]) }]))
      .toEqual([{ kind: 'overlay', blend: 'over', color: picture() }]);
    expect(readPictureFilters(Array(1000).fill({ kind: 'alpha', op: 'ceil' }))).toHaveLength(16);
  });
});
