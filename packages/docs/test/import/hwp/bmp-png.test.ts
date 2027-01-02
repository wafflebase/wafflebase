import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { bmpToPng } from '../../../src/import/hwp/bmp-png.js';
import { imagePixelSize, resolveImages } from '../../../src/import/hwp/images.js';
import { HwpImportReport } from '../../../src/import/hwp/report.js';
import { bin } from './map-fixtures.js';

interface BmpParts { width: number; height: number; bits: number; rows: number[][]; palette?: number[][]; compression?: number; gap?: number }

/** A .bmp file; `rows` are its bytes as stored, bottom row first, without the padding. */
function bmp({ width, height, bits, rows, palette = [], compression = 0, gap = 0 }: BmpParts): Uint8Array {
  const stride = Math.floor((width * bits + 31) / 32) * 4;
  const offset = 54 + palette.length * 4 + gap;
  const out = new Uint8Array(offset + stride * rows.length);
  const view = new DataView(out.buffer);
  out.set([0x42, 0x4d]);
  view.setUint32(10, offset, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, bits, true);
  view.setUint32(30, compression, true);
  view.setUint32(46, palette.length, true);
  palette.forEach(([r, g, b], i) => out.set([b, g, r, 0], 54 + i * 4));
  rows.forEach((row, i) => out.set(row, offset + i * stride));
  return out;
}

/** The pixels of an RGB PNG with Sub or no filter, as `rrggbb`. */
function pixels(png: Uint8Array): string[][] {
  const { width, height } = imagePixelSize(png, 'png')!;
  const view = new DataView(png.buffer, png.byteOffset);
  let data: Uint8Array | undefined;
  for (let at = 8; at < png.length;) {
    const length = view.getUint32(at);
    if (String.fromCharCode(...png.subarray(at + 4, at + 8)) === 'IDAT') data = inflateSync(png.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  return Array.from({ length: height }, (_, y) => {
    const row = data!.slice(y * (width * 3 + 1), (y + 1) * (width * 3 + 1));
    const line = row.subarray(1);
    if (row[0] === 1) for (let i = 3; i < line.length; i++) line[i] += line[i - 3];
    return Array.from({ length: width }, (_, x) => Buffer.from(line.subarray(x * 3, x * 3 + 3)).toString('hex'));
  });
}

const RED = [0, 0, 255];
const BLUE = [255, 0, 0];
const TWO = { width: 2, height: 2, bits: 24, rows: [[...RED, ...BLUE], [...BLUE, 1, 2, 3]] };

describe('bmpToPng', () => {
  it('turns an uncompressed bitmap into a PNG, bottom row last', async () => {
    const png = await bmpToPng(bmp(TWO));
    expect(pixels(png!)).toEqual([['0000ff', '030201'], ['ff0000', '0000ff']]);
    const topDown = await bmpToPng(bmp({ ...TWO, height: -2 }));
    expect(pixels(topDown!)).toEqual([['ff0000', '0000ff'], ['0000ff', '030201']]);
  });

  it('reads palettes, and 16 and 32 bits', async () => {
    const palette = [[1, 2, 3], [255, 255, 255]];
    const one = (bits: number, row: number[], colors?: number[][]) =>
      bmpToPng(bmp({ width: 2, height: 1, bits, rows: [row], palette: colors })).then((png) => pixels(png!)[0]);
    for (const [bits, row] of [[1, [0x40]], [4, [0x01]], [8, [0, 1]]] as const) {
      expect(await one(bits, [...row], palette)).toEqual(['010203', 'ffffff']);
    }
    expect(await one(16, [0x00, 0x7c, 0x1f, 0x00])).toEqual(['ff0000', '0000ff']);
    // The fourth byte is not used: 0 there does not make it transparent.
    expect(await one(32, [...RED, 0, ...BLUE, 0])).toEqual(['ff0000', '0000ff']);
  });

  it('takes the pixels from where the file header has them', async () => {
    expect(pixels((await bmpToPng(bmp({ ...TWO, gap: 8 })))!)).toEqual([['0000ff', '030201'], ['ff0000', '0000ff']]);
  });

  it('gives up on a broken, compressed or too large one', async () => {
    const whole = bmp(TWO);
    for (let length = 0; length < whole.length - 2; length++) expect(await bmpToPng(whole.subarray(0, length))).toBeUndefined();
    expect(await bmpToPng(bmp({ ...TWO, compression: 1 }))).toBeUndefined();
    const sized = (width: number, height: number) => {
      const view = new DataView(whole.slice().buffer);
      view.setInt32(18, width, true);
      view.setInt32(22, height, true);
      return new Uint8Array(view.buffer);
    };
    for (const [width, height] of [[0, 2], [-2, 2], [2, 0], [2, -2147483648], [20_000, 1], [16_000, 16_000]]) {
      expect(await bmpToPng(sized(width, height))).toBeUndefined();
    }
    expect(await bmpToPng(whole, 3)).toBeUndefined();
    const far = whole.slice();
    new DataView(far.buffer).setUint32(10, 0xffffffff, true);
    // Without a usable place they come right after the header.
    expect(pixels((await bmpToPng(far))!)).toHaveLength(2);
  });
});

describe('BMP pictures without a canvas', () => {
  const load = async (convertImage?: () => Promise<undefined>) => {
    const report = new HwpImportReport();
    const urls = await resolveImages(['1'], new Map([['1', bin(bmp(TWO), 'bmp')]]), {
      report, imageUploader: async (blob, name) => `${blob.type} ${name}`, convertImage,
    });
    return [urls.get('1'), report.unsupportedImages];
  };

  it('are converted without a converter, and when that has no answer', async () => {
    expect(await load()).toEqual(['image/png 1.png', 0]);
    expect(await load(async () => undefined)).toEqual(['image/png 1.png', 0]);
  });
});
