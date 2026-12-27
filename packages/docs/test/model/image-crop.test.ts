import { describe, it, expect } from 'vitest';
import { drawCropped, normalizeCrop, parseCropAttrs, serializeCropAttrs, visiblePart } from '../../src/model/image-crop.js';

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
});
