import { describe, it, expect } from 'vitest';
import { imageDeclaredSizes, imageNaturalSize } from '../src/image-size';

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n: number) => [(n >>> 8) & 255, n & 255];
const le16 = (n: number) => [n & 255, (n >>> 8) & 255];
const le24 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];

function pngHeader(w: number, h: number): Uint8Array {
  return new Uint8Array([
    0x89, ...ascii('PNG'), 0x0d, 0x0a, 0x1a, 0x0a,
    ...be32(13), ...ascii('IHDR'), ...be32(w), ...be32(h), 8, 6, 0, 0, 0,
  ]);
}

describe('imageNaturalSize', () => {
  it('reads PNG', () => {
    expect(imageNaturalSize(pngHeader(640, 480))).toEqual({ w: 640, h: 480 });
  });

  it('reads GIF', () => {
    const gif = new Uint8Array([...ascii('GIF89a'), ...le16(320), ...le16(200), 0, 0, 0]);
    expect(imageNaturalSize(gif)).toEqual({ w: 320, h: 200 });
  });

  it('reads JPEG, skipping segments before the SOF marker', () => {
    const jpeg = new Uint8Array([
      0xff, 0xd8,
      0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, // APP0, length 4
      0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x2c, 0x01, 0x90, 0x03, // SOF0: h=300, w=400
      0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(imageNaturalSize(jpeg)).toEqual({ w: 400, h: 300 });
  });

  it('reads WebP VP8X (extended)', () => {
    const webp = new Uint8Array([
      ...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'), ...ascii('VP8X'),
      10, 0, 0, 0, 0, 0, 0, 0, ...le24(1919), ...le24(1079), 0, 0,
    ]);
    expect(imageNaturalSize(webp)).toEqual({ w: 1920, h: 1080 });
  });

  it('reads WebP VP8L (lossless)', () => {
    const bits = (100 - 1) | ((50 - 1) << 14);
    const webp = new Uint8Array([
      ...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'), ...ascii('VP8L'),
      0, 0, 0, 0, 0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255,
      0, 0, 0, 0, 0,
    ]);
    expect(imageNaturalSize(webp)).toEqual({ w: 100, h: 50 });
  });

  it('returns null for formats it cannot read (SVG, truncated)', () => {
    expect(imageNaturalSize(new Uint8Array(ascii('<svg xmlns="http://www.w3.org/2000/svg"/>')))).toBeNull();
    expect(imageNaturalSize(pngHeader(10, 10).subarray(0, 12))).toBeNull();
  });

  it('reads WebP VP8 (lossy)', () => {
    const webp = new Uint8Array([
      ...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'), ...ascii('VP8 '),
      0, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(640), ...le16(360),
    ]);
    expect(imageNaturalSize(webp)).toEqual({ w: 640, h: 360 });
  });

  it('rejects a WebP payload without its signature', () => {
    const vp8 = new Uint8Array([
      ...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'), ...ascii('VP8 '),
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...le16(640), ...le16(360),
    ]);
    expect(imageNaturalSize(vp8)).toBeNull();
    const vp8l = new Uint8Array([
      ...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'), ...ascii('VP8L'),
      0, 0, 0, 0, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(imageNaturalSize(vp8l)).toBeNull();
  });

  describe('JPEG', () => {
    const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, ...be16(300), ...be16(400), 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    // APP1 EXIF with a single IFD0 entry: Orientation (0x0112, SHORT, 1) = v.
    function exif(v: number, le: boolean): number[] {
      const u16 = (n: number) => (le ? le16(n) : be16(n));
      const u32 = (n: number) => (le ? [...le16(n & 0xffff), ...le16(n >>> 16)] : be32(n));
      const tiff = [
        ...(le ? ascii('II') : ascii('MM')), ...u16(42), ...u32(8),
        ...u16(1), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(v), 0, 0,
        ...u32(0),
      ];
      const payload = [...ascii('Exif'), 0, 0, ...tiff];
      return [0xff, 0xe1, ...be16(payload.length + 2), ...payload];
    }
    const jpeg = (...segments: number[][]) =>
      new Uint8Array([0xff, 0xd8, ...segments.flat()]);

    it('swaps the coded size for a quarter-turn EXIF orientation', () => {
      for (const le of [false, true]) {
        for (const v of [5, 6, 7, 8]) {
          expect(imageNaturalSize(jpeg(exif(v, le), sof))).toEqual({ w: 300, h: 400 });
        }
        for (const v of [1, 2, 3, 4]) {
          expect(imageNaturalSize(jpeg(exif(v, le), sof))).toEqual({ w: 400, h: 300 });
        }
      }
    });

    it('skips 0xFF fill bytes and standalone markers', () => {
      expect(imageNaturalSize(jpeg([0xff, 0xff], [0xff, 0xd0], sof))).toEqual({ w: 400, h: 300 });
    });

    it('steps over DHT rather than reading it as a frame', () => {
      const dht = [0xff, 0xc4, 0x00, 0x04, 0x00, 0x00];
      expect(imageNaturalSize(jpeg(dht, sof))).toEqual({ w: 400, h: 300 });
    });

    it('returns null for a malformed segment walk', () => {
      // A zero length would never advance the walk.
      expect(imageNaturalSize(jpeg([0xff, 0xe0, 0x00, 0x00], sof))).toBeNull();
      // A byte that is not a marker where one must be.
      expect(imageNaturalSize(jpeg([0x12, 0x34], sof))).toBeNull();
      // A SOF cut off before its dimensions.
      expect(imageNaturalSize(jpeg(sof.slice(0, 6)))).toBeNull();
      // End of image before any frame.
      expect(imageNaturalSize(jpeg([0xff, 0xd9], sof))).toBeNull();
      // A malformed EXIF block is ignored, not trusted.
      expect(imageNaturalSize(jpeg([0xff, 0xe1, 0x00, 0x08, ...ascii('Exif'), 0, 0], sof))).toEqual({ w: 400, h: 300 });
    });
  });
});

describe('imageDeclaredSizes', () => {
  const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  const chunk = (kind: string, payload: number[]) => [
    ...ascii(kind),
    ...le32(payload.length),
    ...payload,
    ...(payload.length & 1 ? [0] : []),
  ];
  const vp8l = (w: number, h: number) => {
    const bits = ((w - 1) | ((h - 1) << 14)) >>> 0;
    return chunk('VP8L', [0x2f, ...le32(bits)]);
  };
  const vp8 = (w: number, h: number) =>
    chunk('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(w), ...le16(h)]);
  const anmf = (w: number, h: number, frame: number[]) =>
    chunk('ANMF', [...le24(0), ...le24(0), ...le24(w - 1), ...le24(h - 1), ...le24(100), 0, ...frame]);
  const webp = (...chunks: number[][]) => {
    const body = [...ascii('WEBP'), ...chunks.flat()];
    return new Uint8Array([...ascii('RIFF'), ...le32(body.length), ...body]);
  };
  const vp8x = (w: number, h: number) =>
    chunk('VP8X', [0, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);

  it('is just the natural size outside VP8X', () => {
    expect(imageDeclaredSizes(pngHeader(64, 32))).toEqual([{ w: 64, h: 32 }]);
    // A real lossless stream runs past the 30-byte floor; pad to it.
    expect(imageDeclaredSizes(webp(vp8l(20, 10), chunk('EXIF', [0, 0])))).toEqual([{ w: 20, h: 10 }]);
  });

  it('adds the frame a VP8X canvas wraps, so a small canvas cannot hide a huge frame', () => {
    expect(imageDeclaredSizes(webp(vp8x(64, 64), vp8l(16383, 16383)))).toEqual([
      { w: 64, h: 64 },
      { w: 16383, h: 16383 },
    ]);
    expect(imageDeclaredSizes(webp(vp8x(64, 64), chunk('ALPH', [0, 1, 2]), vp8(64, 64)))).toEqual([
      { w: 64, h: 64 },
      { w: 64, h: 64 },
    ]);
  });

  it('reads every animation frame and the bitstream inside it', () => {
    const sizes = imageDeclaredSizes(
      webp(vp8x(64, 64), chunk('ANIM', [0, 0, 0, 0, 0, 0]), anmf(64, 64, vp8l(64, 64)), anmf(4000, 8, vp8l(4000, 8))),
    );
    expect(sizes).toEqual([
      { w: 64, h: 64 },
      { w: 64, h: 64 },
      { w: 64, h: 64 },
      { w: 4000, h: 8 },
      { w: 4000, h: 8 },
    ]);
  });

  it('refuses a VP8X that holds no readable frame', () => {
    expect(imageDeclaredSizes(webp(vp8x(64, 64)))).toBeNull();
    expect(imageDeclaredSizes(webp(vp8x(64, 64), chunk('EXIF', [1, 2, 3, 4])))).toBeNull();
  });

  it('refuses a chunk that runs past the file or a bad frame signature', () => {
    const cut = webp(vp8x(64, 64), vp8l(64, 64));
    expect(imageDeclaredSizes(cut.subarray(0, cut.length - 2))).toBeNull();
    const badVp8l = webp(vp8x(64, 64), chunk('VP8L', [0x00, 0, 0, 0, 0]));
    expect(imageDeclaredSizes(badVp8l)).toBeNull();
    const badVp8 = webp(vp8x(64, 64), chunk('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x00, 1, 0, 1, 0]));
    expect(imageDeclaredSizes(badVp8)).toBeNull();
    expect(imageDeclaredSizes(webp(vp8x(64, 64), anmf(64, 64, vp8l(64, 64)).slice(0, 20)))).toBeNull();
  });

  it('is null when the natural size is unreadable', () => {
    expect(imageDeclaredSizes(new Uint8Array(ascii('<svg/>')))).toBeNull();
  });
});
