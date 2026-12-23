import { DEFAULT_HWP_LIMITS } from '../../../src/import/hwp/limits.js';
import { describe, it, expect, vi } from 'vitest';
import { sniffImage, resolveImages, cropKey, cropRectToInsets, imagePixelSize } from '../../../src/import/hwp/images.js';
import { HwpImportReport } from '../../../src/import/hwp/report.js';
import { bin, PNG_BYTES, JPEG_BYTES, BMP_BYTES, WMF_BYTES } from './map-fixtures.js';

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

describe('sniffImage', () => {
  it('identifies formats by magic bytes, not extension', () => {
    expect(sniffImage(PNG_BYTES)).toBe('png');
    expect(sniffImage(JPEG_BYTES)).toBe('jpeg');
    expect(sniffImage(new Uint8Array(ascii('GIF89a....')))).toBe('gif');
    expect(sniffImage(new Uint8Array([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBPVP8 ')]))).toBe('webp');
    expect(sniffImage(BMP_BYTES)).toBe('bmp');
    expect(sniffImage(new Uint8Array([0x49, 0x49, 0x2a, 0]))).toBe('tiff');
    expect(sniffImage(new Uint8Array([0x4d, 0x4d, 0, 0x2a]))).toBe('tiff');
    expect(sniffImage(WMF_BYTES)).toBe('wmf');
    const emf = new Uint8Array(48);
    emf[0] = 1;
    emf.set(ascii(' EMF'), 40);
    expect(sniffImage(emf)).toBe('emf');
    expect(sniffImage(new Uint8Array(ascii('%!PS-Adobe')))).toBe('eps');
    expect(sniffImage(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toBe('unknown');
    expect(sniffImage(new Uint8Array())).toBe('unknown');
  });
});

describe('resolveImages', () => {
  it('uploads displayable images regardless of declared extension', async () => {
    const report = new HwpImportReport();
    const uploader = vi.fn(async (b: Blob, name: string) => `${b.type}|${name}`);
    const urls = await resolveImages(['a', 'b', 'a'], new Map([['a', bin(JPEG_BYTES, 'bmp')], ['b', bin(PNG_BYTES)]]), {
      report,
      imageUploader: uploader,
    });
    expect(urls.get('a')).toBe('image/jpeg|a.jpg');
    expect(urls.get('b')).toBe('image/png|b.png');
    expect(uploader).toHaveBeenCalledTimes(2);
    expect(report.notices()).toEqual([]);
  });

  it('rejects a converter result that is not really displayable', async () => {
    const report = new HwpImportReport();
    const urls = await resolveImages(['b'], new Map([['b', bin(BMP_BYTES, 'bmp')]]), {
      report,
      imageUploader: async () => 'u',
      convertImage: async () => ({ bytes: BMP_BYTES, mime: 'image/png' }),
    });
    expect(urls.size).toBe(0);
    expect(report.unsupportedImages).toBe(1);
  });

  it('hands WMF and EMF to the converter as image/wmf and image/emf', async () => {
    const report = new HwpImportReport();
    const emf = new Uint8Array(48);
    emf[0] = 1;
    emf.set(ascii(' EMF'), 40);
    const convert = vi.fn(async (_b: Uint8Array, mime: string) =>
      mime === 'image/wmf' ? { bytes: PNG_BYTES, mime: 'image/png' } : undefined,
    );
    const urls = await resolveImages(['w', 'e'], new Map([['w', bin(WMF_BYTES, 'wmf')], ['e', bin(emf, 'emf')]]), {
      report,
      imageUploader: async (_b, name) => name,
      convertImage: convert,
    });
    expect(convert.mock.calls.map((c) => c[1])).toEqual(['image/wmf', 'image/emf']);
    expect(urls.get('w')).toBe('w.png');
    expect(urls.has('e')).toBe(false);
    expect(report.unsupportedImages).toBe(1);
  });

  it('counts a load failure as skipped and keeps going', async () => {
    const report = new HwpImportReport();
    const progress = vi.fn();
    const failing = { ext: 'png', kind: 'storage' as const, load: () => Promise.reject(new Error('limit')) };
    const urls = await resolveImages(['x', 'y'], new Map([['x', failing], ['y', bin(PNG_BYTES)]]), {
      report,
      imageUploader: async () => 'ok',
      onProgress: progress,
    });
    expect(report.imagesSkipped).toBe(1);
    expect(urls.get('y')).toBe('ok');
    expect(progress.mock.calls).toEqual([[0, 2], [1, 2], [2, 2]]);
  });

  it('loads nothing without an uploader but still reports the total', async () => {
    const load = vi.fn(async () => PNG_BYTES);
    const progress = vi.fn();
    const report = new HwpImportReport();
    const urls = await resolveImages(['x'], new Map([['x', { ext: 'png', kind: 'embedding' as const, load }]]), {
      report,
      onProgress: progress,
    });
    expect(urls.size).toBe(0);
    expect(load).not.toHaveBeenCalled();
    expect(progress.mock.calls).toEqual([[0, 1]]);
  });
});

/** A PNG signature plus an IHDR carrying `w`×`h`. */
function pngOfSize(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
}

describe('imagePixelSize', () => {
  it('reads PNG, GIF and JPEG headers', () => {
    expect(imagePixelSize(pngOfSize(868, 349), 'png')).toEqual({ width: 868, height: 349 });
    // Screen 16 × 32, a graphic-control extension, then a 300 × 8 frame: the
    // browser's canvas is the larger of the two on each side.
    const gif = new Uint8Array([
      ...ascii('GIF89a'), 0x10, 0, 0x20, 0, 0, 0, 0,
      0x21, 0xf9, 4, 0, 0, 0, 0, 0,
      0x2c, 0, 0, 0, 0, 0x2c, 1, 8, 0, 0,
    ]);
    expect(imagePixelSize(gif, 'gif')).toEqual({ width: 300, height: 32 });
    // SOI, an APP0 segment, then SOF0: precision, height 0x0102, width 0x0304.
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0,
      0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x02, 0x03, 0x04, 0x03,
    ]);
    expect(imagePixelSize(jpeg, 'jpeg')).toEqual({ width: 0x0304, height: 0x0102 });
    expect(imagePixelSize(PNG_BYTES, 'png')).toBeUndefined();
  });
});

describe('cropRectToInsets', () => {
  it("places the sample's screenshot crop at 75 HWPUNIT per pixel", () => {
    // sample.hwp page 2: an 868×349 px PNG whose record keeps 0,0–65100,23424
    // while the component's original size is 65760×26460 (the object's).
    const insets = cropRectToInsets({ left: 0, top: 0, right: 65100, bottom: 23424 }, 868, 349)!;
    expect(insets.left).toBe(0);
    expect(insets.top).toBe(0);
    expect(insets.right).toBe(0);
    expect(insets.bottom).toBeCloseTo(1 - 23424 / 75 / 349, 6);
  });

  it('takes the larger zero-origin scale for both axes', () => {
    // 100 HWPUNIT per pixel (a non-96-dpi scan): the right edge spans the
    // image, so the bottom edge is a crop at the same scale.
    const insets = cropRectToInsets({ left: 0, top: 0, right: 20000, bottom: 5000 }, 200, 100)!;
    expect(insets.right).toBe(0);
    expect(insets.bottom).toBeCloseTo(0.5, 6);
  });

  it('returns undefined for a full or degenerate rect', () => {
    expect(cropRectToInsets({ left: 0, top: 0, right: 15000, bottom: 7500 }, 200, 100)).toBeUndefined();
    expect(cropRectToInsets({ left: 0, top: 0, right: 0, bottom: 0 }, 200, 100)).toBeUndefined();
  });
});

describe('resolveImages crops', () => {
  it('bakes a crop into its own upload through the converter', async () => {
    const report = new HwpImportReport();
    const png = pngOfSize(868, 349);
    const cropped = pngOfSize(868, 312);
    const convert = vi.fn(async () => ({ bytes: cropped, mime: 'image/png' }));
    const crop = { rect: { left: 0, top: 0, right: 65100, bottom: 23424 } };
    const uploader = vi.fn(async (_b: Blob, name: string) => name);
    const urls = await resolveImages([], new Map([['1', bin(png)]]), {
      report,
      imageUploader: uploader,
      convertImage: convert,
      crops: new Map([['1', [crop]]]),
    });
    expect(convert).toHaveBeenCalledOnce();
    const [, mime, insets] = convert.mock.calls[0] as unknown as [Uint8Array, string, { bottom: number }];
    expect(mime).toBe('image/png');
    expect(insets.bottom).toBeCloseTo(0.105, 3);
    expect(urls.get(cropKey('1', crop))).toBe('1-crop.png');
    // Only cropped pictures use it, so the uncropped image is not uploaded.
    expect(urls.has('1')).toBe(false);
    expect(uploader).toHaveBeenCalledOnce();
  });

  it('never converts a bitmap of unknown or unaffordable size', async () => {
    const convert = vi.fn(async () => ({ bytes: pngOfSize(1, 1), mime: 'image/png' }));
    const bmp = (w: number, h: number) => {
      const b = new Uint8Array(54);
      b.set(ascii('BM'));
      const v = new DataView(b.buffer);
      v.setUint32(14, 40, true);
      v.setInt32(18, w, true);
      v.setInt32(22, h, true);
      return b;
    };
    const tiff = (w: number, h: number) => {
      const b = new Uint8Array(38);
      b.set([0x49, 0x49, 0x2a, 0]);
      const v = new DataView(b.buffer);
      v.setUint32(4, 8, true);
      v.setUint16(8, 2, true);
      [[256, w], [257, h]].forEach(([tag, value], n) => {
        v.setUint16(10 + n * 12, tag, true);
        v.setUint16(12 + n * 12, 4, true);
        v.setUint32(18 + n * 12, value, true);
      });
      return b;
    };
    const run = async (bytes: Uint8Array, maxDecodePixels?: number) => {
      convert.mockClear();
      const report = new HwpImportReport();
      await resolveImages(['1'], new Map([['1', bin(bytes)]]), {
        report, imageUploader: async (_b, name) => name, convertImage: convert,
        ...(maxDecodePixels ? { limits: { ...DEFAULT_HWP_LIMITS, maxDecodePixels } } : {}),
      });
      return [convert.mock.calls.length, report.unsupportedImages];
    };
    expect(await run(bmp(100, -50))).toEqual([1, 0]);
    expect(await run(tiff(100, 50))).toEqual([1, 0]);
    // Big-endian, with SHORT values: they sit in the high half of the slot.
    const be = new Uint8Array([
      0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 2,
      1, 0, 0, 3, 0, 0, 0, 1, 0, 100, 0, 0,
      1, 1, 0, 3, 0, 0, 0, 1, 0, 50, 0, 0,
    ]);
    expect(imagePixelSize(be, 'tiff')).toEqual({ width: 100, height: 50 });
    expect(await run(bmp(50_000, 50_000))).toEqual([0, 1]);
    expect(await run(tiff(50_000, 50_000))).toEqual([0, 1]);
    expect(await run(bmp(0, 0))).toEqual([0, 1]);
    // The caller's limit wins, in both directions.
    expect(await run(bmp(9_000, 8_000), 100_000_000)).toEqual([1, 0]);
    expect(await run(bmp(100, 50), 1_000)).toEqual([0, 1]);
  });

  it('never decodes a crop over the pixel limits', async () => {
    const convert = vi.fn(async () => ({ bytes: pngOfSize(1, 1), mime: 'image/png' }));
    const cropOf = (left: number) => ({ fractions: { left, top: 0, right: 0, bottom: 0 } });
    const run = (png: Uint8Array, crops: ReturnType<typeof cropOf>[]) =>
      resolveImages([], new Map([['1', bin(png)]]), {
        report: new HwpImportReport(),
        imageUploader: async (_b, name) => name,
        convertImage: convert,
        crops: new Map([['1', crops]]),
      });
    // A few header bytes claiming a 10 GB bitmap: kept uncropped.
    const bomb = await run(pngOfSize(50_000, 50_000), [cropOf(0.1)]);
    expect(convert).not.toHaveBeenCalled();
    expect(bomb.get('1')).toBe('1.png');
    // One affordable picture cropped many ways stops at the import's total.
    const many = Array.from({ length: 30 }, (_, i) => cropOf((i + 1) / 100));
    await run(pngOfSize(8_000, 8_000), many);
    expect(convert).toHaveBeenCalledTimes(15);
  });

  it('reads the size of an image once, however many crops it has', async () => {
    // 9000 × 9000 screen, then a long comment of one-byte blocks to walk.
    const gif = new Uint8Array(13 + 2 + 20_000 + 1 + 10);
    gif.set([...ascii('GIF89a'), 0x28, 0x23, 0x28, 0x23, 0, 0, 0, 0x21, 0xfe]);
    gif.fill(1, 15, 15 + 20_000);
    gif.set([0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0], 15 + 20_000);
    let reads = 0;
    const counted = new Proxy(gif, {
      get: (target, key) => {
        if (key === '14') reads++; // the comment's label: one per walk at most
        if (key === '15') reads++; // its first block
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const crops = Array.from({ length: 50 }, (_, i) => (
      { fractions: { left: (i + 1) / 100, top: 0, right: 0, bottom: 0 } }
    ));
    await resolveImages([], new Map([['1', bin(counted)]]), {
      report: new HwpImportReport(), imageUploader: async (_b, name) => name,
      convertImage: async () => undefined, crops: new Map([['1', crops]]),
    });
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThan(10);
  });

  it('falls back to the uncropped upload when it cannot crop', async () => {
    const report = new HwpImportReport();
    const crop = { fractions: { left: 0.1, top: 0, right: 0, bottom: 0 } };
    const urls = await resolveImages([], new Map([['1', bin(PNG_BYTES)]]), {
      report,
      imageUploader: async (_b, name) => name,
      crops: new Map([['1', [crop]]]),
    });
    expect(urls.has(cropKey('1', crop))).toBe(false);
    expect(urls.get('1')).toBe('1.png');
    expect(report.notices()).toEqual([]);
  });
});
