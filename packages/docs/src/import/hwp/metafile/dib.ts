/**
 * Device-independent bitmap (DIB) decoding for metafile blits: the
 * BITMAPCOREHEADER / BITMAPINFOHEADER (+V4/V5) layouts, 1/4/8/16/24/32-bit
 * uncompressed (BI_RGB / BI_BITFIELDS) pixels. RLE, JPEG and PNG payloads
 * are skipped. Layouts follow [MS-WMF] 2.2.2.9 (ported from rhwp (MIT)
 * `wmf/parser/objects/structure/device_independent_bitmap.rs`).
 */
import type { RasterImage } from './display-list.js';
import { viewOf } from './reader.js';

const BI_RGB = 0;
const BI_BITFIELDS = 3;
const BI_ALPHABITFIELDS = 6;

export const DIB_MAX_SIDE = 16384;

export interface DibOptions {
  /** Max width × height; larger bitmaps are refused. */
  maxPixels: number;
  /** Keep the 32-bit alpha channel (premultiplied, as AlphaBlend passes it). */
  premultipliedAlpha?: boolean;
}

interface DibHeader {
  width: number;
  height: number;
  topDown: boolean;
  bitCount: number;
  compression: number;
  headerSize: number;
  colorsUsed: number;
  masks?: [number, number, number, number];
}

function readHeader(dv: DataView, len: number): DibHeader | undefined {
  if (len < 4) return undefined;
  const headerSize = dv.getUint32(0, true);
  if (headerSize === 12) {
    if (len < 12) return undefined;
    return {
      width: dv.getUint16(4, true),
      height: dv.getUint16(6, true),
      topDown: false,
      bitCount: dv.getUint16(10, true),
      compression: BI_RGB,
      headerSize,
      colorsUsed: 0,
    };
  }
  if (headerSize < 40 || headerSize > len) return undefined;
  const rawHeight = dv.getInt32(8, true);
  const header: DibHeader = {
    width: dv.getInt32(4, true),
    height: Math.abs(rawHeight),
    topDown: rawHeight < 0,
    bitCount: dv.getUint16(14, true),
    compression: dv.getUint32(16, true),
    headerSize,
    colorsUsed: dv.getUint32(32, true),
  };
  if (header.compression === BI_BITFIELDS || header.compression === BI_ALPHABITFIELDS) {
    const count = header.compression === BI_ALPHABITFIELDS ? 4 : 3;
    // V4/V5 headers carry the masks inside; a 40-byte header is followed by them.
    const at = 40;
    if (len < at + count * 4) return undefined;
    header.masks = [
      dv.getUint32(at, true),
      dv.getUint32(at + 4, true),
      dv.getUint32(at + 8, true),
      count === 4 || headerSize >= 56 ? dv.getUint32(at + 12, true) : 0,
    ];
  }
  return header;
}

function maskShift(mask: number): { shift: number; max: number } {
  if (mask === 0) return { shift: 0, max: 0 };
  let shift = 0;
  while (((mask >>> shift) & 1) === 0 && shift < 32) shift++;
  return { shift, max: mask >>> shift };
}

/**
 * Decode `bmi` (header + color table, optionally followed by the bits) into
 * top-down RGBA. `bits` is the separate pixel buffer EMF records point at;
 * omit it for WMF, where the bits follow the color table. Returns
 * `undefined` for anything unsupported, truncated or over the size cap.
 */
export function decodeDib(
  bmi: Uint8Array,
  bits: Uint8Array | undefined,
  options: DibOptions,
): RasterImage | undefined {
  const dv = viewOf(bmi);
  const h = readHeader(dv, bmi.byteLength);
  if (!h) return undefined;
  const { width, height, bitCount } = h;
  if (width <= 0 || height <= 0 || width > DIB_MAX_SIDE || height > DIB_MAX_SIDE) return undefined;
  if (width * height > options.maxPixels) return undefined;
  if (![1, 4, 8, 16, 24, 32].includes(bitCount)) return undefined;
  if (h.compression !== BI_RGB && h.compression !== BI_BITFIELDS && h.compression !== BI_ALPHABITFIELDS) {
    return undefined;
  }

  const core = h.headerSize === 12;
  const entrySize = core ? 3 : 4;
  const paletteCount =
    bitCount <= 8 ? Math.min(h.colorsUsed || 1 << bitCount, 1 << bitCount) : Math.min(h.colorsUsed, 256);
  let paletteAt = h.headerSize;
  if (h.headerSize === 40 && h.masks) paletteAt += h.compression === BI_ALPHABITFIELDS ? 16 : 12;
  const paletteEnd = paletteAt + paletteCount * entrySize;
  if (paletteEnd > bmi.byteLength && bitCount <= 8) return undefined;
  const palette = new Uint8Array(256 * 3);
  for (let i = 0; i < paletteCount && bitCount <= 8; i++) {
    const p = paletteAt + i * entrySize;
    palette[i * 3] = bmi[p + 2];
    palette[i * 3 + 1] = bmi[p + 1];
    palette[i * 3 + 2] = bmi[p];
  }

  const pixels = bits ?? bmi.subarray(Math.min(paletteEnd, bmi.byteLength));
  const stride = Math.floor((width * bitCount + 31) / 32) * 4;
  // Tolerate a short final row (some writers drop the padding).
  const needed = stride * (height - 1) + Math.ceil((width * bitCount) / 8);
  if (pixels.byteLength < needed) return undefined;

  let masks = h.masks;
  if (!masks && bitCount === 16) masks = [0x7c00, 0x03e0, 0x001f, 0];
  const channels = masks?.map(maskShift);
  const out = new Uint8ClampedArray(width * height * 4);
  const keepAlpha = !!options.premultipliedAlpha && bitCount === 32;
  const pdv = viewOf(pixels);

  for (let row = 0; row < height; row++) {
    const src = (h.topDown ? row : height - 1 - row) * stride;
    let o = row * width * 4;
    for (let x = 0; x < width; x++, o += 4) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 255;
      if (bitCount <= 8) {
        const bitPos = x * bitCount;
        const byte = pixels[src + (bitPos >> 3)];
        const idx = (byte >> (8 - bitCount - (bitPos & 7))) & ((1 << bitCount) - 1);
        r = palette[idx * 3];
        g = palette[idx * 3 + 1];
        b = palette[idx * 3 + 2];
      } else if (bitCount === 24) {
        const p = src + x * 3;
        b = pixels[p];
        g = pixels[p + 1];
        r = pixels[p + 2];
      } else if (bitCount === 32 && !channels) {
        const p = src + x * 4;
        b = pixels[p];
        g = pixels[p + 1];
        r = pixels[p + 2];
        if (keepAlpha) a = pixels[p + 3];
      } else {
        const value = bitCount === 16 ? pdv.getUint16(src + x * 2, true) : pdv.getUint32(src + x * 4, true);
        const [cr, cg, cb, ca] = channels!;
        const scale = (c: { shift: number; max: number }) =>
          c.max ? Math.round((((value >>> c.shift) & c.max) * 255) / c.max) : 0;
        r = scale(cr);
        g = scale(cg);
        b = scale(cb);
        if (keepAlpha && ca.max) a = scale(ca);
      }
      if (keepAlpha && a < 255) {
        // AlphaBlend's AC_SRC_ALPHA pixels are premultiplied.
        if (a === 0) {
          r = g = b = 0;
        } else {
          r = (r * 255) / a;
          g = (g * 255) / a;
          b = (b * 255) / a;
        }
      }
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = a;
    }
  }
  return { width, height, data: out };
}

/** Average colour of a pattern-brush bitmap, as a COLORREF (0x00BBGGRR). */
export function averageColor(image: RasterImage): number {
  let r = 0;
  let g = 0;
  let b = 0;
  const n = image.width * image.height;
  for (let i = 0; i < n; i++) {
    r += image.data[i * 4];
    g += image.data[i * 4 + 1];
    b += image.data[i * 4 + 2];
  }
  if (n === 0) return 0;
  return Math.round(r / n) | (Math.round(g / n) << 8) | (Math.round(b / n) << 16);
}
