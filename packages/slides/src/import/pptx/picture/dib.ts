import { createBitmap, MAX_PIXELS, type Bitmap } from './bitmap';

/**
 * Decode a device-independent bitmap: a `BITMAPINFO` with its color table at
 * `header`, and its pixels at `bits` ([MS-WMF] 2.2.2.9). `alpha` keeps the
 * fourth byte of 32-bit pixels, which is unused otherwise. `budget` is what all
 * bitmaps of one file may still have. Throws on what it cannot read.
 */
export function decodeDib(header: Uint8Array, bits: Uint8Array, budget = { pixels: MAX_PIXELS }, alpha = false): Bitmap {
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const size = view.getUint32(0, true);
  const core = size === 12;
  if (!core && size < 40) throw new Error('unsupported DIB header');
  const width = core ? view.getUint16(4, true) : view.getInt32(4, true);
  const rows = core ? view.getInt16(6, true) : view.getInt32(8, true);
  const depth = view.getUint16(core ? 10 : 14, true);
  const compression = core ? 0 : view.getUint32(16, true);
  const height = Math.abs(rows);
  const plain = compression === 0 || compression === 3;
  const stride = Math.floor((width * depth + 31) / 32) * 4;
  // Before the pixels are allocated, which a short file could make us do for nothing.
  if (plain && bits.length < stride * (height - 1) + Math.ceil((width * depth) / 8)) throw new RangeError('DIB cut short');
  if (![1, 2, 4, 8, 16, 24, 32].includes(depth)) throw new Error(`unsupported DIB depth ${depth}`);
  if (width > 0) budget.pixels -= width * height;
  if (budget.pixels < 0) throw new RangeError('too many pixels');
  const out = createBitmap(width, height);

  let tableAt = size;
  let masks = depth === 16 ? [0x7c00, 0x3e0, 0x1f, 0] : [0xff0000, 0xff00, 0xff, alpha ? 0xff000000 : 0];
  if (compression === 3) {
    // Newer headers hold the masks themselves, where the old one has them after.
    masks = [40, 44, 48, 52].map((at, i) => (i < 3 || size >= 56 ? view.getUint32(at, true) : 0));
    if (size === 40) tableAt += 12;
    if (alpha && depth === 32) masks[3] ||= 0xff000000;
  }
  const palette = depth <= 8 ? readPalette(view, tableAt, core ? 3 : 4, depth, core ? 0 : view.getUint32(32, true)) : [];
  const put = (x: number, y: number, r: number, g: number, b: number, a = 255): void => {
    const row = rows > 0 ? height - 1 - y : y;
    const i = (row * width + x) * 4;
    out.data[i] = r;
    out.data[i + 1] = g;
    out.data[i + 2] = b;
    out.data[i + 3] = a;
  };
  const putIndex = (x: number, y: number, index: number): void => {
    if (x < width && y < height) put(x, y, ...(palette[index] ?? ([0, 0, 0] as const)));
  };

  if ((compression === 1 && depth === 8) || (compression === 2 && depth === 4)) {
    unpackRle(bits, depth, height, putIndex);
    return out;
  }
  if (!plain) throw new Error(`unsupported DIB compression ${compression}`);

  const data = new DataView(bits.buffer, bits.byteOffset, bits.byteLength);
  const channels = masks.map((mask) => {
    const shift = mask ? 31 - Math.clz32(mask & -mask) : 0;
    const max = mask ? mask >>> shift : 0;
    return (v: number): number => (max ? (((v & mask) >>> shift) * 255) / max : 255);
  });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const row = y * stride;
      if (depth <= 8) {
        const bit = x * depth;
        putIndex(x, y, (bits[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & (2 ** depth - 1));
      } else if (depth === 24) {
        const i = row + x * 3;
        put(x, y, bits[i + 2], bits[i + 1], bits[i]);
      } else {
        const v = depth === 16 ? data.getUint16(row + x * 2, true) : data.getUint32(row + x * 4, true);
        const [r, g, b, a] = channels.map((channel) => channel(v));
        put(x, y, r, g, b, a);
      }
    }
  }
  return out;
}

type Rgb = readonly [r: number, g: number, b: number];

function readPalette(view: DataView, at: number, entry: number, depth: number, used: number): Rgb[] {
  const room = Math.floor((view.byteLength - at) / entry);
  const count = Math.max(0, Math.min(used || 2 ** depth, 2 ** depth, room));
  return Array.from({ length: count }, (_, i) => {
    const p = at + i * entry;
    return [view.getUint8(p + 2), view.getUint8(p + 1), view.getUint8(p)] as const;
  });
}

function unpackRle(
  bytes: Uint8Array,
  depth: number,
  height: number,
  put: (x: number, y: number, index: number) => void,
): void {
  let [x, y] = [0, 0];
  const pixel = (value: number, k: number): number =>
    depth === 8 ? value : k % 2 === 0 ? value >> 4 : value & 15;
  for (let i = 0; i + 1 < bytes.length && y < height; ) {
    const [count, value] = [bytes[i], bytes[i + 1]];
    i += 2;
    if (count > 0) {
      for (let k = 0; k < count; k++) put(x++, y, pixel(value, k));
    } else if (value === 0) {
      [x, y] = [0, y + 1];
    } else if (value === 1) {
      return;
    } else if (value === 2) {
      x += bytes[i] ?? 0;
      y += bytes[i + 1] ?? 0;
      i += 2;
    } else {
      for (let k = 0; k < value; k++) put(x++, y, pixel(bytes[i + (depth === 8 ? k : k >> 1)] ?? 0, k));
      const length = depth === 8 ? value : (value + 1) >> 1;
      i += length + (length & 1);
    }
  }
}

/** The size of a packed DIB's header, masks and color table: its pixels follow. */
export function dibHeaderSize(dib: Uint8Array): number {
  const view = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
  const size = view.getUint32(0, true);
  const core = size === 12;
  const depth = view.getUint16(core ? 10 : 14, true);
  const used = core ? 0 : view.getUint32(32, true);
  const masks = !core && size === 40 && view.getUint32(16, true) === 3 ? 12 : 0;
  const colors = depth <= 8 ? used || 2 ** depth : used;
  return size + masks + colors * (core ? 3 : 4);
}

/** Decode a `.bmp` file. */
export function decodeBmp(file: Uint8Array): Bitmap {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  return decodeDib(file.subarray(14), file.subarray(view.getUint32(10, true)));
}
