import { describe, it, expect, vi } from 'vitest';
import { sniffImage, resolveImages } from '../../../src/import/hwp/images.js';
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
