import { imageNaturalSize } from '@wafflebase/core/image-size';
import { sniffShown } from './sniff';

/** Straight (not premultiplied) RGBA pixels, top row first. */
export interface Bitmap {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** A picture kept as the file it is, for whoever draws it to decode. */
export interface Encoded {
  width: number;
  height: number;
  mime: string;
  bytes: Uint8Array;
  /** The part `width` and `height` are of, in a picture of this full size. */
  part?: { x: number; y: number; fullWidth: number; fullHeight: number };
}

export type Picture = Bitmap | Encoded;

/** `bytes` as a picture any browser decodes, or `undefined` when they are none. */
export function encodedPicture(bytes: Uint8Array): Encoded | undefined {
  const mime = sniffShown(bytes);
  const size = mime && imageNaturalSize(bytes);
  return size ? { width: size.w, height: size.h, mime, bytes } : undefined;
}

/** Pixels one picture may decode to: 128 MB. */
export const MAX_PIXELS = 32_000_000;
/** Longest side of a converted bitmap, as for an SVG raster. */
const MAX_SIDE = 4096;

export function createBitmap(width: number, height: number): Bitmap {
  if (!(width > 0 && height > 0) || width * height > MAX_PIXELS) {
    throw new RangeError(`bitmap of ${width} x ${height}`);
  }
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

/** Average `source` down to `width` x `height`, neither larger than it was. */
function shrink(source: Bitmap, width: number, height: number): Bitmap {
  const out = createBitmap(width, height);
  const from = (i: number, scale: number): number => Math.floor(i * scale);
  const [sx, sy] = [source.width / width, source.height / height];
  for (let y = 0, o = 0; y < height; y++) {
    const [y0, y1] = [from(y, sy), Math.max(from(y, sy) + 1, from(y + 1, sy))];
    for (let x = 0; x < width; x++, o += 4) {
      const [x0, x1] = [from(x, sx), Math.max(from(x, sx) + 1, from(x + 1, sx))];
      let [r, g, b, a] = [0, 0, 0, 0];
      for (let v = y0; v < y1; v++) {
        for (let i = (v * source.width + x0) * 4, end = i + (x1 - x0) * 4; i < end; i += 4) {
          const alpha = source.data[i + 3];
          r += source.data[i] * alpha;
          g += source.data[i + 1] * alpha;
          b += source.data[i + 2] * alpha;
          a += alpha;
        }
      }
      if (a > 0) {
        out.data[o] = r / a;
        out.data[o + 1] = g / a;
        out.data[o + 2] = b / a;
        out.data[o + 3] = a / ((y1 - y0) * (x1 - x0));
      }
    }
  }
  return out;
}

/** `bitmap` as a PNG of at most `maxBytes`, made smaller until it fits. */
export async function encodePngWithin(bitmap: Bitmap, maxBytes: number): Promise<Uint8Array | undefined> {
  let scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  // Each round quarters the pixels, so this ends well before.
  for (let round = 0; round < 12; round++, scale /= 2) {
    const [w, h] = [bitmap.width, bitmap.height].map((n) => Math.max(1, Math.round(n * scale)));
    const png = await encodePng(scale < 1 ? shrink(bitmap, w, h) : bitmap);
    if (png.length <= maxBytes) return png;
  }
  return undefined;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(body.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

/** An RGB or RGBA PNG; each row takes the filter that leaves the least to pack. */
export async function encodePng({ width, height, data }: Bitmap): Promise<Uint8Array> {
  let opaque = true;
  for (let i = 3; opaque && i < data.length; i += 4) opaque = data[i] === 255;
  const bpp = opaque ? 3 : 4;
  const stride = width * bpp;
  const raw = new Uint8Array((stride + 1) * height);
  let above = new Uint8Array(stride);
  let row = new Uint8Array(stride);
  const filtered = [0, 1, 2, 4].map((type) => ({ type, bytes: new Uint8Array(stride) }));
  for (let y = 0, i = 0; y < height; y++) {
    for (let o = 0; o < stride; o += bpp, i += 4) {
      row[o] = data[i];
      row[o + 1] = data[i + 1];
      row[o + 2] = data[i + 2];
      if (!opaque) row[o + 3] = data[i + 3];
    }
    let best = filtered[0];
    let least = Infinity;
    for (const candidate of filtered) {
      let sum = 0;
      for (let o = 0; o < stride; o++) {
        const left = o >= bpp ? row[o - bpp] : 0;
        const predicted =
          candidate.type === 0 ? 0
          : candidate.type === 1 ? left
          : candidate.type === 2 ? above[o]
          : paeth(left, above[o], o >= bpp ? above[o - bpp] : 0);
        const v = (row[o] - predicted) & 0xff;
        candidate.bytes[o] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < least) [best, least] = [candidate, sum];
    }
    raw[y * (stride + 1)] = best.type;
    raw.set(best.bytes, y * (stride + 1) + 1);
    [above, row] = [row, above];
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = opaque ? 2 : 6;
  const packed = await pipe(raw, new CompressionStream('deflate'), Infinity);
  return concat([
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', header),
    chunk('IDAT', packed),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Run `bytes` through a (de)compression stream; stops once it yields more than `limit`. */
async function pipe(
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
  limit: number,
): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  // A broken or cancelled stream rejects here too; the read below reports it.
  writer.write(bytes as Uint8Array<ArrayBuffer>).catch(() => {});
  writer.close().catch(() => {});
  const reader = stream.readable.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return concat(parts);
    size += value.length;
    if (size > limit) {
      reader.cancel().catch(() => {});
      throw new RangeError('unpacks to too much');
    }
    parts.push(value);
  }
}

/** Unpack zlib (`deflate`) or `gzip` data of at most `limit` bytes. */
export function inflate(bytes: Uint8Array, format: 'deflate' | 'gzip', limit: number): Promise<Uint8Array> {
  return pipe(bytes, new DecompressionStream(format), limit);
}
