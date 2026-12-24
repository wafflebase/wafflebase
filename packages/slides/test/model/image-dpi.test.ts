import { describe, expect, it } from 'vitest';
import { imageDpi } from '../../src/model/image-dpi';

const chunk = (type: string, data: number[]) => [
  0, 0, 0, data.length, ...[...type].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0,
];
const png = (...chunks: number[][]) =>
  Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...chunk('IHDR', Array(13).fill(1)), ...chunks.flat()]);
const jpeg = (unit: number, density: number) =>
  Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, unit, 0, density, 0, density, 0, 0]);

describe('imageDpi', () => {
  it('reads the density a header states', () => {
    // 5906 px/m = 150 dpi.
    const { x, y } = imageDpi(png(chunk('pHYs', [0, 0, 0x17, 0x12, 0, 0, 0x17, 0x12, 1])));
    expect([Math.round(x), Math.round(y)]).toEqual([150, 150]);
    expect(imageDpi(jpeg(1, 72))).toEqual({ x: 72, y: 72 });
    expect(imageDpi(jpeg(2, 100))).toEqual({ x: 254, y: 254 });
  });

  it('is 96 without one, and for bytes it cannot read', () => {
    const plain = { x: 96, y: 96 };
    expect(imageDpi(png(chunk('IDAT', [0])))).toEqual(plain);
    expect(imageDpi(png(chunk('pHYs', [0, 0, 0, 1, 0, 0, 0, 1, 0])))).toEqual(plain);
    expect(imageDpi(jpeg(0, 1))).toEqual(plain);
    expect(imageDpi(new Uint8Array(0))).toEqual(plain);
    expect(imageDpi(png().slice(0, 30))).toEqual(plain);
  });
});
