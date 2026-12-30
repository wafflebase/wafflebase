import { describe, it, expect } from 'vitest';
import { drawCropped, normalizeCrop, parseCropAttrs, serializeCropAttrs, turnedSize, visiblePart } from '../../src/model/image-crop.js';

describe('picture crop', () => {
  it('gives the part that shows', () => {
    expect(visiblePart({})).toBeUndefined();
    expect(visiblePart({ cropLeft: 0.25, cropRight: 0.25, cropTop: 0.5 })).toEqual({ x: 0.25, y: 0.5, width: 0.5, height: 0.5 });
  });

  it('ignores what no reader can show', () => {
    expect(normalizeCrop({ cropLeft: 0.6, cropRight: 0.6 })).toEqual({});
    expect(normalizeCrop({ cropLeft: -0.2, cropTop: 0.1, cropBottom: NaN })).toEqual({ cropTop: 0.1 });
    expect(parseCropAttrs({ 'image.cropTop': 'x', 'image.cropLeft': '7' })).toEqual({});
  });

  it('survives storing', () => {
    const attrs = serializeCropAttrs({ cropTop: 0.92329, cropRight: 0 });
    expect(attrs).toEqual({ 'image.cropTop': '0.92329' });
    expect(parseCropAttrs(attrs)).toEqual({ cropTop: 0.92329 });
  });

  it('draws only that part, at the size of the picture', () => {
    const calls: number[][] = [];
    const ctx = { drawImage: (_: unknown, ...rest: number[]) => calls.push(rest) } as unknown as CanvasRenderingContext2D;
    const img = { naturalWidth: 200, naturalHeight: 100 } as HTMLImageElement;
    drawCropped(ctx, img, { cropTop: 0.5 }, 1, 2, 30, 40);
    drawCropped(ctx, img, {}, 1, 2, 30, 40);
    expect(calls).toEqual([[0, 50, 200, 50, 1, 2, 30, 40], [1, 2, 30, 40]]);
  });

  it('stores the angle of a turned picture as one between 0 and 360', () => {
    expect(serializeCropAttrs({ rotation: -90 })).toEqual({ 'image.rotation': '270' });
    expect(parseCropAttrs({ 'image.rotation': '270' })).toEqual({ rotation: 270 });
    expect(serializeCropAttrs({ rotation: 360 })).toEqual({});
    expect(parseCropAttrs({ 'image.rotation': 'x' })).toEqual({});
  });

  it('fits a turned picture into its box', () => {
    expect(turnedSize({ rotation: 90 }, 30, 40, 2)).toEqual({ width: 40, height: 30 });
    expect(turnedSize({ rotation: 180 }, 30, 40, 2)).toEqual({ width: 30, height: 40 });
    const { width, height } = turnedSize({ rotation: 45 }, 30, 30, 1);
    expect([width, height]).toEqual([expect.closeTo(30 / Math.SQRT2), expect.closeTo(30 / Math.SQRT2)]);
  });

  it('turns the picture clockwise around the middle of its box', () => {
    const log: unknown[][] = [];
    const spy = (name: string) => (...args: unknown[]) => { log.push([name, ...args]); };
    const ctx = {
      save: spy('save'), restore: spy('restore'), translate: spy('translate'), rotate: spy('rotate'),
      drawImage: (_: unknown, ...rest: number[]) => log.push(['draw', ...rest]),
    } as unknown as CanvasRenderingContext2D;
    drawCropped(ctx, { naturalWidth: 200, naturalHeight: 100 } as HTMLImageElement, { rotation: 90 }, 1, 2, 30, 40);
    expect(log).toEqual([['save'], ['translate', 16, 22], ['rotate', Math.PI / 2], ['draw', -20, -15, 40, 30], ['restore']]);
  });
});
