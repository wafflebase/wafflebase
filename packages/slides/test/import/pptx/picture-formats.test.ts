// @vitest-environment node
import { deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createBitmap, encodePng, encodePngWithin, MAX_PIXELS, type Bitmap } from '../../../src/import/pptx/picture/bitmap';
import { decodeBmp } from '../../../src/import/pptx/picture/dib';
import { playEmf } from '../../../src/import/pptx/picture/emf';
import { convertPicture } from '../../../src/import/pptx/picture';
import { sniffForeign } from '../../../src/import/pptx/picture/sniff';
import { decodeTiff } from '../../../src/import/pptx/picture/tiff';
import { playWmf } from '../../../src/import/pptx/picture/wmf';
import {
  buildBmp, buildEmf, buildTiff, buildWmf, emfFont, emfStretchDib, emfText, emr, f32, i16, i32, wmr,
} from './__fixtures__/build-pictures';

const RED = [255, 0, 0];
const BLUE = [0, 0, 255];
const pixels = (data: Uint8ClampedArray): number[][] =>
  Array.from({ length: data.length / 4 }, (_, i) => Array.from(data.subarray(i * 4, i * 4 + 4)));

describe('PNG encoder', () => {
  it('writes every pixel, with and without alpha', async () => {
    for (const alpha of [255, 90]) {
      const bitmap = createBitmap(5, 4);
      bitmap.data.forEach((_, i) => (bitmap.data[i] = i % 4 === 3 ? alpha : (i * 37) % 256));
      const png = await encodePng(bitmap);
      const view = new DataView(png.buffer);
      expect([view.getUint32(16), view.getUint32(20), png[25]]).toEqual([5, 4, alpha === 255 ? 2 : 6]);
      const length = view.getUint32(33);
      const raw = inflateSync(png.subarray(41, 41 + length));
      expect(raw).toHaveLength(4 * (1 + 5 * (alpha === 255 ? 3 : 4)));
    }
  });

  it('shrinks a picture that would be too large a file', async () => {
    const noise = createBitmap(64, 64);
    let seed = 1;
    noise.data.forEach((_, i) => (noise.data[i] = (seed = (seed * 16807) % 2147483647) % 256));
    const png = await encodePngWithin(noise, 6000);
    expect(png!.length).toBeLessThanOrEqual(6000);
    expect(new DataView(png!.buffer).getUint32(16)).toBe(32);
    expect(await encodePngWithin(noise, 10)).toBeUndefined();
  });
});

describe('TIFF', () => {
  const rgb = Uint8Array.from([...RED, ...BLUE, 0, 255, 0, 9, 8, 7]);
  const want = [[...RED, 255], [...BLUE, 255], [0, 255, 0, 255], [9, 8, 7, 255]];
  const read = async (o: Parameters<typeof buildTiff>[0]) => pixels(((await decodeTiff(buildTiff(o))) as Bitmap).data);

  it('reads plain, PackBits, LZW and Deflate strips', async () => {
    const base = { w: 2, h: 2, samples: 3, photometric: 2 };
    expect(await read({ ...base, data: [rgb] })).toEqual(want);
    expect(await read({ ...base, data: [rgb.slice(0, 6), rgb.slice(6)], bigEndian: true })).toEqual(want);
    expect(await read({ ...base, compression: 8, data: [new Uint8Array(deflateSync(rgb))] })).toEqual(want);
    expect(await read({ ...base, compression: 32773, data: [Uint8Array.from([11, ...rgb])] })).toEqual(want);
    // Clear, the twelve bytes as 9-bit codes, end.
    const bits = [256, ...rgb, 257].map((c) => c.toString(2).padStart(9, '0')).join('');
    const lzw = Uint8Array.from(bits.match(/.{1,8}/g)!, (b) => parseInt(b.padEnd(8, '0'), 2));
    expect(await read({ ...base, compression: 5, data: [lzw] })).toEqual(want);
  });

  it('undoes the predictor, in tiles and separate planes', async () => {
    const diff = Uint8Array.from([...RED, 1, 0, 255, 0, 255, 0, 9, 9, 7]);
    const base = { w: 2, h: 2, samples: 3, photometric: 2 };
    expect(await read({ ...base, tags: [[317, 3, [2]]], data: [diff] })).toEqual(want);
    const planes = [0, 1, 2].map((c) => rgb.filter((_, i) => i % 3 === c));
    expect(await read({ ...base, tags: [[284, 3, [2]], [278, 4, [2]]], data: planes })).toEqual(want);
    const tiles = [0, 3, 6, 9].map((i) => rgb.slice(i, i + 3));
    expect(await read({ ...base, tile: { w: 1, h: 1 }, data: tiles })).toEqual(want);
  });

  it('reads bilevel, palette, CMYK, 16-bit and alpha', async () => {
    const one = async (o: Omit<Parameters<typeof buildTiff>[0], 'w' | 'h'>, w = 1) => read({ w, h: 1, ...o });
    expect(await one({ bits: 1, photometric: 0, data: [Uint8Array.of(0b10000000)] }, 2)).toEqual([[0, 0, 0, 255], [255, 255, 255, 255]]);
    const map = Array<number>(48).fill(0);
    map[1 + 16] = 0xffff;
    expect(await one({ bits: 4, photometric: 3, tags: [[320, 3, map]], data: [Uint8Array.of(0x10)] })).toEqual([[0, 255, 0, 255]]);
    expect(await one({ samples: 4, photometric: 5, data: [Uint8Array.of(0, 255, 255, 0)] })).toEqual([[255, 0, 0, 255]]);
    expect(await one({ bits: 16, data: [Uint8Array.of(0x34, 0x12)] })).toEqual([[0x12, 0x12, 0x12, 255]]);
    // Associated alpha: the color is stored multiplied by it.
    expect(await one({ samples: 4, photometric: 2, tags: [[338, 3, [1]]], data: [Uint8Array.of(51, 0, 0, 51)] })).toEqual([[255, 0, 0, 51]]);
  });

  it('reads no tag it does not use, nor one twice', async () => {
    // As many tags as a file can have, all with one long list.
    const plain = buildTiff({ w: 1, h: 1, data: [new Uint8Array(190_000), new Uint8Array(1)] });
    const count = 65_535;
    const file = new Uint8Array(plain.length + 2 + count * 12);
    file.set(plain);
    const view = new DataView(file.buffer);
    view.setUint32(4, plain.length, true);
    view.setUint16(plain.length, count, true);
    for (let i = 0; i < count; i++) {
      const at = plain.length + 2 + i * 12;
      view.setUint16(at, i % 2 ? 320 : 40_000, true);
      view.setUint16(at + 2, 1, true);
      view.setUint32(at + 4, 180_000, true);
      view.setUint32(at + 8, 8, true);
    }
    const start = performance.now();
    await expect(decodeTiff(file)).rejects.toThrow();
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('refuses what it cannot read or what costs too much', async () => {
    const data = [new Uint8Array(8)];
    const refused = [
      { w: 1, h: 1, compression: 7, data },
      { w: 60000, h: 60000, data },
      { w: 1, h: 1, tile: { w: 60000, h: 60000 }, data },
      { w: 1, h: 20000, tile: { w: 16000, h: 1 }, data },
      // Unpacks to far more than its strip holds.
      { w: 1, h: 1, compression: 8, data: [new Uint8Array(deflateSync(new Uint8Array(5_000_000)))] },
    ];
    for (const o of refused) await expect(decodeTiff(buildTiff(o))).rejects.toThrow();
    // Few bytes, listed as the content of every strip.
    const shared = { w: 1, h: 200, data: [new Uint8Array(1 << 20)], shared: 199 };
    await expect(decodeTiff(buildTiff(shared))).rejects.toThrow('too large');
    const cut = buildTiff({ w: 2, h: 2, data }).slice(0, 30);
    await expect(decodeTiff(cut)).rejects.toThrow();
  });
});

describe('BMP', () => {
  it('reads bottom-up rows', () => {
    const { width, height, data } = decodeBmp(buildBmp([[RED, BLUE], [BLUE, RED], [RED, RED]])) as Bitmap;
    expect([width, height]).toEqual([2, 3]);
    expect(pixels(data).map((p) => p.slice(0, 3))).toEqual([RED, BLUE, BLUE, RED, RED, RED]);
  });

  it('allocates nothing for a header without its pixels', () => {
    const file = buildBmp([[RED]]);
    new DataView(file.buffer).setInt32(18, 5000, true);
    new DataView(file.buffer).setInt32(22, 5000, true);
    expect(() => decodeBmp(file)).toThrow(/cut short/);
  });
});

describe('EMF', () => {
  const play = async (records: Uint8Array[], w = 200, h = 100) => {
    const drawing = await playEmf(buildEmf(w, h, records));
    return { svg: drawing?.svg ?? '', unsupported: drawing?.unsupported };
  };
  const brush = (index: number, color: number) => emr(39, i32(index, 0, color, 0));
  const select = (index: number) => emr(37, i32(index));

  it('fills and strokes shapes in the window it maps', async () => {
    const { svg, unsupported } = await play([
      emr(17, i32(8)), // anisotropic
      emr(9, i32(100, 50)), // window
      emr(11, i32(200, 100)), // viewport
      brush(1, 0x0000ff),
      select(1),
      emr(38, i32(2, 0, 3, 0, 0x00ff00)),
      select(2),
      emr(43, i32(10, 10, 60, 40)),
    ]);
    expect(svg).toContain('<path d="M20 20L120 20L120 80L20 80Z" fill="#ff0000" fill-rule="evenodd" stroke="#00ff00" stroke-width="6"');
    expect(svg).toMatch(/^<svg [^>]*viewBox="0 0 200(\.\d+)? 100(\.\d+)?"/);
    expect(unsupported).toBe(0);
  });

  it('draws 16-bit polygons, curves and paths with a hole', async () => {
    const { svg, unsupported } = await play([
      emr(86, i32(0, 0, 0, 0, 3), i16(0, 0, 10, 0, 10, 10)),
      emr(59),
      emr(27, i32(5, 5)),
      emr(88, i32(0, 0, 0, 0, 3), i16(6, 5, 7, 6, 8, 8)),
      emr(61),
      emr(60),
      emr(62, i32(0, 0, 0, 0)),
    ]);
    expect(svg).toContain('d="M0 0L10 0L10 10Z"');
    expect(svg).toContain('d="M5 5C6 5 7 6 8 8Z" fill="#ffffff" fill-rule="evenodd"/>');
    expect(unsupported).toBe(0);
  });

  it('turns arcs the way the record says', async () => {
    // From the right to the top of a circle: a quarter counterclockwise, three clockwise.
    const arc = emr(45, i32(0, 0, 20, 20, 20, 10, 10, 0));
    const curves = async (records: Uint8Array[]) => (await play(records)).svg.match(/C/g)?.length;
    expect(await curves([arc])).toBe(1);
    expect(await curves([emr(57, i32(2)), arc])).toBe(3);
  });

  it('places text by its advances, escaped', async () => {
    const { svg } = await play([
      emfFont(1, -20, 'Arial', 700),
      select(1),
      emr(18, i32(1)),
      emr(24, i32(0xff0000)),
      emr(22, i32(24)),
      emfText('a<b', 10, 50, [8, 9, 10]),
    ]);
    expect(svg).toContain('translate(10 50)');
    expect(svg).toContain(' x="0 8 17" y="0" xml:space="preserve" fill="#0000ff" font-size="20" font-family="\'Arial\', sans-serif" font-weight="bold">a&#60;b</text>');
  });

  it('turns text the other way where the page has y upwards', async () => {
    const turn = async (height: number) => {
      const font = emfFont(1, -20, 'Arial', 400);
      new DataView(font.buffer, font.byteOffset).setInt32(8 + 4 + 8, 2700, true);
      const { svg } = await play([
        emr(17, i32(8)), emr(9, i32(200, height)), emr(11, i32(200, 100)),
        font, select(1), emfText('a', 10, height / 2, [8]),
      ]);
      return /<text transform="([^"]+)"/.exec(svg)?.[1];
    };
    expect(await turn(100)).toBe('translate(10 50) rotate(-270)');
    expect(await turn(-100)).toBe('translate(10 50) rotate(270)');
  });

  it('keeps bitmaps as inline PNGs, upright', async () => {
    const { svg, unsupported } = await play([emfStretchDib([[RED, BLUE]], [10, 20, 40, 30])]);
    expect(svg).toMatch(/<image transform="matrix\(20 0 0 30 10 20\)" width="2" height="1" [^>]*href="data:image\/png;base64,iVBOR/);
    expect(unsupported).toBe(0);
  });

  it('leaves an icon drawn with a mask without a box', async () => {
    const [black, white] = [[0, 0, 0], [255, 255, 255]];
    const { svg, unsupported } = await play([
      emfStretchDib([[white, black]], [0, 0, 2, 1], 0x8800c6),
      emfStretchDib([[black, RED]], [0, 0, 2, 1], 0x660046),
    ]);
    const pngs = [...svg.matchAll(/base64,([^"]+)/g)].map((m) => Buffer.from(m[1], 'base64'));
    const rows = pngs.map((png) => [...inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)))].slice(1));
    expect(rows.map((row) => row[3])).toEqual([0, 0]);
    expect(svg).toMatch(/mix-blend-mode:multiply.*mix-blend-mode:difference/);
    expect(unsupported).toBe(0);
  });

  it('clips, saves and restores', async () => {
    const rect = emr(43, i32(0, 0, 9, 9));
    const { svg } = await play([emr(33), emr(30, i32(0, 0, 5, 5)), rect, emr(34, i32(-1)), rect]);
    expect(svg.match(/<g clip-path="url\(#c1\)">/g)).toHaveLength(1);
  });

  it('counts what it does not draw', async () => {
    const rect = emr(43, i32(0, 0, 9, 9));
    expect((await play([rect, emr(116, i32(0)), emr(78)])).unsupported).toBe(2);
    // A record that names points outside itself.
    expect((await play([rect, emr(3, i32(0, 0, 0, 0, 0xffffffff))])).unsupported).toBe(1);
    // EMF+ alone leaves nothing plain to play.
    const plus = emr(70, i32(16, 0x2b464d45), i16(0x4001, 0), i32(12, 0));
    expect(await playEmf(buildEmf(9, 9, [plus]))).toBeUndefined();
  });

  it('stays within its bounds on a hostile file', async () => {
    const huge = emfStretchDib([[RED]], [0, 0, 1, 1]);
    // Run-length data that claims 30 million pixels, in many records.
    new DataView(huge.buffer).setInt32(84, 6000, true);
    new DataView(huge.buffer).setInt32(88, 5000, true);
    new DataView(huge.buffer).setUint16(94, 8, true);
    new DataView(huge.buffer).setUint32(96, 1, true);
    const rect = emr(43, i32(0, 0, 9, 9));
    const nan = emr(35, f32(NaN, 0, 0, 1, 0, 0));
    const start = performance.now();
    const { svg, unsupported } = await play([rect, ...Array<Uint8Array>(2000).fill(huge), nan, rect]);
    expect(performance.now() - start).toBeLessThan(20_000);
    expect(unsupported).toBeGreaterThan(1990);
    expect(svg).not.toContain('NaN');
  }, 30_000);
});

describe('WMF', () => {
  const triangle = wmr(0x324, i16(3, 0, 0, 100, 0, 100, 50));

  it('fills the picture with its window', async () => {
    const records = [
      wmr(0x20b, i16(0, 0)),
      wmr(0x20c, i16(50, 100)),
      wmr(0x2fc, i16(0), i32(0x0000ff), i16(0)),
      wmr(0x12d, i16(0)),
      triangle,
    ];
    const plain = await playWmf(buildWmf(records));
    expect(plain!.svg).toContain('width="1000" height="500"');
    expect(plain!.svg).toContain('<path d="M0 0L1000 0L1000 500Z" fill="#ff0000"');
    expect(plain!.unsupported).toBe(0);
    const placed = await playWmf(buildWmf(records, { w: 100, h: 50 }));
    expect(placed!.svg).toContain('width="100" height="50"');
  });

  it('gives an object it cannot read its index all the same', async () => {
    const drawing = await playWmf(
      buildWmf([
        wmr(0x20c, i16(50, 100)),
        wmr(0x142, i16(3, 0), i32(7)),
        wmr(0x2fc, i16(0), i32(0x00ff00), i16(0)),
        wmr(0x12d, i16(1)),
        triangle,
      ]),
    );
    expect(drawing!.svg).toContain('fill="#00ff00"');
    expect(drawing!.unsupported).toBe(1);
  });

  it('takes the lowest index that is free', async () => {
    const brush = (color: number) => wmr(0x2fc, i16(0), i32(color), i16(0));
    const drawing = await playWmf(
      buildWmf([
        wmr(0x20c, i16(50, 100)), brush(1), brush(2), brush(3),
        wmr(0x1f0, i16(1)), wmr(0x1f0, i16(0)), brush(0x0000ff), brush(0x00ff00),
        wmr(0x12d, i16(1)), triangle,
      ]),
    );
    expect(drawing!.svg).toContain('fill="#00ff00"');
  });

  it('makes no end of objects in moments', async () => {
    const brush = wmr(0x2fc, i16(0), i32(0), i16(0));
    const start = performance.now();
    await playWmf(buildWmf([wmr(0x20c, i16(50, 100)), ...Array<Uint8Array>(190_000).fill(brush)]));
    expect(performance.now() - start).toBeLessThan(5000);
  });

  it('is nothing without a window', async () => {
    expect(await playWmf(buildWmf([triangle]))).toBeUndefined();
  });
});

describe('convertPicture', () => {
  it('knows the formats by content', async () => {
    const emf = buildEmf(10, 10, [emr(43, i32(0, 0, 9, 9))]);
    expect(sniffForeign(emf)).toBe('emf');
    expect(sniffForeign(buildWmf([], { w: 1, h: 1 }))).toBe('wmf');
    expect(sniffForeign(buildWmf([wmr(0x20c, i16(50, 100))]))).toBe('wmf');
    expect(sniffForeign(buildBmp([[RED]]))).toBe('bmp');
    expect(sniffForeign(buildTiff({ w: 1, h: 1, data: [new Uint8Array(1)] }))).toBe('tiff');
    expect(sniffForeign(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeUndefined();
    const { gzipSync } = await import('node:zlib');
    const packed = new Uint8Array(gzipSync(emf));
    expect(await convertPicture(packed, sniffForeign(packed)!)).toMatchObject({ kind: 'svg', partial: false });
    expect(await convertPicture(buildBmp([[RED]]), 'bmp')).toMatchObject({ kind: 'bitmap', mime: 'image/png' });
    expect(MAX_PIXELS).toBeLessThanOrEqual(32_000_000);
  });
});
