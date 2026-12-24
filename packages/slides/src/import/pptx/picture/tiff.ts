import { concat, createBitmap, encodedPicture, inflate, MAX_PIXELS, type Bitmap, type Encoded } from './bitmap';
import { unpackFax } from './fax';

/** Strips or tiles, in all planes: 64 thousand decode in moments. */
const MAX_BOXES = 1 << 16;
/** Bytes that strips may have beyond those of the file, as when some share theirs. */
const MAX_SHARED = 1 << 26;
/** Values one tag may hold: a palette for 16 bits has the most. */
const MAX_VALUES = 3 << 16;
const TYPE_SIZES: Record<number, number> = { 1: 1, 3: 2, 4: 4, 6: 1, 7: 1, 8: 2, 9: 4 };

const TAG = {
  width: 256, height: 257, bits: 258, compression: 259, photometric: 262, fillOrder: 266,
  stripOffsets: 273, samples: 277, rowsPerStrip: 278, stripSizes: 279, planar: 284, faxOptions: 292, predictor: 317,
  colorMap: 320, tileWidth: 322, tileHeight: 323, tileOffsets: 324, tileSizes: 325,
  extraSamples: 338, sampleFormat: 339, jpegTables: 347,
} as const;
const KNOWN: ReadonlySet<number> = new Set(Object.values(TAG));

/** A picture in pieces that are pictures themselves, to be put side by side. */
export interface Mosaic {
  width: number;
  height: number;
  pieces: Array<{ x: number; y: number; picture: Encoded }>;
}

/**
 * Decode the first picture of a TIFF 6.0 file: gray, palette, RGB(A) and CMYK
 * in strips or tiles, stored plain or with PackBits, LZW, Deflate or fax
 * compression. JPEG data stays as it is. Throws on anything else and on a
 * broken file.
 */
export async function decodeTiff(file: Uint8Array): Promise<Bitmap | Mosaic> {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const little = view.getUint16(0) === 0x4949;
  const u16 = (at: number): number => view.getUint16(at, little);
  const u32 = (at: number): number => view.getUint32(at, little);

  const directory = u32(4);
  const tags = new Map<number, number[]>();
  for (let i = 0, n = u16(directory); i < n; i++) {
    const at = directory + 2 + i * 12;
    const tag = u16(at);
    // Only what is used, once: many tags may point at the same long list.
    if (!KNOWN.has(tag) || tags.has(tag)) continue;
    const size = TYPE_SIZES[u16(at + 2)];
    const count = u32(at + 4);
    if (!size) continue;
    if (count > MAX_VALUES) throw new RangeError('TIFF tag too long');
    const start = size * count <= 4 ? at + 8 : u32(at + 8);
    const read = (p: number): number => (size === 1 ? view.getUint8(p) : size === 2 ? u16(p) : u32(p));
    tags.set(tag, Array.from({ length: count }, (_, k) => read(start + k * size)));
  }
  const list = (tag: number): number[] => tags.get(tag) ?? [];
  const one = (tag: number, absent: number): number => tags.get(tag)?.[0] ?? absent;

  const [width, height] = [one(TAG.width, 0), one(TAG.height, 0)];
  const samples = one(TAG.samples, 1);
  const bits = one(TAG.bits, 1);
  const photometric = one(TAG.photometric, 1);
  const planar = one(TAG.planar, 1) === 2;
  const colors = new Map([[0, 1], [1, 1], [2, 3], [3, 1], [5, 4]]).get(photometric);
  const compression = one(TAG.compression, 1);
  const fax = compression >= 2 && compression <= 4;
  const reversed = one(TAG.fillOrder, 1) === 2;
  const supported =
    compression === 7 ||
    (colors !== undefined &&
    samples >= colors &&
    samples <= 8 &&
    [1, 2, 4, 8, 16].includes(bits) &&
    list(TAG.bits).every((b) => b === bits) &&
    one(TAG.sampleFormat, 1) === 1 &&
    (!fax || (bits === 1 && samples === 1)));
  if (!supported) throw new Error('unsupported kind of TIFF');

  const tiled = tags.has(TAG.tileOffsets);
  const boxW = tiled ? one(TAG.tileWidth, 0) : width;
  const boxH = tiled ? one(TAG.tileHeight, 0) : Math.min(height, one(TAG.rowsPerStrip, height));
  if (!(width > 0 && height > 0) || width * height > MAX_PIXELS) throw new RangeError('TIFF size');
  if (!(boxW > 0 && boxH > 0) || boxW * boxH > MAX_PIXELS) throw new RangeError('TIFF tile size');
  const offsets = list(tiled ? TAG.tileOffsets : TAG.stripOffsets);
  const sizes = list(tiled ? TAG.tileSizes : TAG.stripSizes);
  const across = Math.ceil(width / boxW);
  const down = Math.ceil(height / boxH);
  const boxes = across * down;
  const planes = planar ? samples : 1;
  // Tiles may reach over the edge, but not so far that they are the real cost.
  const work = across * boxW * down * boxH * samples;
  if (boxes * planes > MAX_BOXES || work > MAX_PIXELS * 8) throw new RangeError('TIFF too large');
  let packedBytes = 0;
  for (let i = 0; i < boxes * planes; i++) packedBytes += Math.min(sizes[i] ?? file.length, file.length);
  if (packedBytes > file.length + MAX_SHARED) throw new RangeError('TIFF strips too large');
  if (compression === 7) {
    if (planar) throw new Error('unsupported TIFF of JPEG planes');
    const tables = Uint8Array.from(list(TAG.jpegTables));
    const pieces = Array.from({ length: boxes }, (_, box) => {
      const at = offsets[box] ?? 0;
      const picture = encodedPicture(wholeJpeg(file.subarray(at, at + (sizes[box] ?? 0)), tables, photometric === 2));
      // One larger than it should be costs what no limit has counted.
      if (!picture || picture.width > boxW || picture.height > boxH) throw new Error('broken JPEG in TIFF');
      return { x: (box % across) * boxW, y: Math.floor(box / across) * boxH, picture };
    });
    return { width, height, pieces };
  }
  if (colors === undefined) throw new Error('unsupported kind of TIFF');
  const out = createBitmap(width, height);
  const perPixel = planar ? 1 : samples;
  const stride = Math.ceil((boxW * perPixel * bits) / 8);

  const max = 2 ** bits - 1;
  const palette = list(TAG.colorMap);
  const extra = one(TAG.extraSamples, 0);
  const alpha = samples > colors && (extra === 1 || extra === 2) ? colors : -1;
  /** All samples of each pixel, scaled to a byte except for palette indices. */
  const pixels = new Uint8Array(width * height * samples);

  for (let plane = 0; plane < planes; plane++) {
    for (let box = 0; box < boxes; box++) {
      const index = plane * boxes + box;
      const [x0, y0] = [(box % across) * boxW, Math.floor(box / across) * boxH];
      const rows = tiled ? boxH : Math.min(boxH, height - y0);
      const at = offsets[index] ?? 0;
      let packed = file.subarray(at, at + (sizes[index] ?? file.length));
      if (reversed) packed = packed.map(reverseBits);
      if (at === 0 || packed.length === 0) continue; // a box left out is blank
      const data = fax
        ? unpackFax(packed, boxW, rows, { compression, twoDimensional: (one(TAG.faxOptions, 0) & 1) !== 0 })
        : await unpack(packed, compression, stride * rows);
      if (one(TAG.predictor, 1) === 2) undoPredictor(data, stride, rows, perPixel, bits, little);
      for (let y = 0; y < Math.min(rows, height - y0); y++) {
        for (let x = 0; x < Math.min(boxW, width - x0); x++) {
          for (let s = 0; s < perPixel; s++) {
            const n = x * perPixel + s;
            const row = y * stride;
            let value: number;
            if (bits === 8) value = data[row + n];
            else if (bits === 16) value = data[row + n * 2 + (little ? 1 : 0)];
            else {
              const bit = n * bits;
              value = (data[row + (bit >> 3)] >> (8 - bits - (bit & 7))) & max;
              if (photometric !== 3) value = (value * 255) / max;
            }
            pixels[((y0 + y) * width + x0 + x) * samples + (planar ? plane : s)] = value;
          }
        }
      }
    }
  }

  for (let i = 0, p = 0; p < pixels.length; i += 4, p += samples) {
    let [r, g, b] = [pixels[p], pixels[p], pixels[p]];
    if (photometric === 0) r = g = b = 255 - r;
    else if (photometric === 2) [g, b] = [pixels[p + 1], pixels[p + 2]];
    else if (photometric === 3) {
      const count = palette.length / 3;
      [r, g, b] = [0, 1, 2].map((c) => (palette[pixels[p] + c * count] ?? 0) >> 8);
    } else if (photometric === 5) {
      const light = 1 - pixels[p + 3] / 255;
      [r, g, b] = [0, 1, 2].map((c) => (255 - pixels[p + c]) * light);
    }
    const a = alpha < 0 ? 255 : pixels[p + alpha];
    // Associated alpha has the colors multiplied by it.
    const undo = extra === 1 && a > 0 ? 255 / a : 1;
    out.data.set([r * undo, g * undo, b * undo, a], i);
  }
  return out;
}

const reverseBits = (v: number): number => {
  let out = 0;
  for (let i = 0; i < 8; i++) out |= ((v >> i) & 1) << (7 - i);
  return out;
};

/**
 * A strip as a JPEG file of its own: with the tables all strips share, and for
 * RGB a note of Adobe's that says so, since a reader would expect YCbCr.
 */
function wholeJpeg(strip: Uint8Array, tables: Uint8Array, rgb: boolean): Uint8Array {
  const isJpeg = (b: Uint8Array): boolean => b[0] === 0xff && b[1] === 0xd8;
  if (!isJpeg(strip)) return strip;
  // Between the marks of start and end.
  const shared = isJpeg(tables) && tables.length > 4 ? tables.subarray(2, tables.length - 2) : tables.subarray(0, 0);
  const adobe = rgb ? Uint8Array.of(0xff, 0xee, 0, 14, 0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, 0) : shared.subarray(0, 0);
  return concat([strip.subarray(0, 2), adobe, shared, strip.subarray(2)]);
}

async function unpack(bytes: Uint8Array, compression: number, size: number): Promise<Uint8Array> {
  const out = new Uint8Array(size);
  switch (compression) {
    case 1:
      out.set(bytes.subarray(0, size));
      return out;
    case 5:
      unpackLzw(bytes, out);
      return out;
    case 8:
    case 32946:
      // A strip may be padded, so a little more than its size is no bomb.
      out.set((await inflate(bytes, 'deflate', size + 65536)).subarray(0, size));
      return out;
    case 32773:
      unpackBits(bytes, out);
      return out;
  }
  throw new Error(`unsupported TIFF compression ${compression}`);
}

function unpackBits(bytes: Uint8Array, out: Uint8Array): void {
  for (let i = 0, o = 0; i < bytes.length && o < out.length; ) {
    const n = (bytes[i++] << 24) >> 24;
    if (n >= 0) {
      out.set(bytes.subarray(i, i + Math.min(n + 1, out.length - o)), o);
      i += n + 1;
      o += n + 1;
    } else if (n > -128) {
      out.fill(bytes[i++] ?? 0, o, o + 1 - n);
      o += 1 - n;
    }
  }
}

/** TIFF's LZW: codes of 9–12 bits, high bit first, that widen one code early. */
function unpackLzw(bytes: Uint8Array, out: Uint8Array): void {
  const [CLEAR, END] = [256, 257];
  // An entry is `length` bytes already written, from `start`.
  const start = new Uint32Array(4096);
  const length = new Uint32Array(4096);
  let next = 258;
  let bits = 9;
  let previous = -1;
  let o = 0;
  for (let bit = 0; bit + bits <= bytes.length * 8 && o < out.length; ) {
    const at = bit >> 3;
    const word = (bytes[at] << 16) | ((bytes[at + 1] ?? 0) << 8) | (bytes[at + 2] ?? 0);
    const code = (word >> (24 - bits - (bit & 7))) & ((1 << bits) - 1);
    bit += bits;
    if (code === END) return;
    if (code === CLEAR) {
      [next, bits, previous] = [258, 9, -1];
      continue;
    }
    if (code > next || (code >= 258 && previous < 0)) throw new Error('broken LZW data');
    const from = o;
    // The entry of the code before is what it wrote and the first byte now.
    if (previous >= 0 && next < 4096) {
      start[next] = previous;
      length[next] = from - previous + 1;
      next++;
    }
    if (code < 256) out[o++] = code;
    else for (let k = 0; k < length[code] && o < out.length; k++) out[o++] = out[start[code] + k];
    previous = from;
    if (next >= (1 << bits) - 1 && bits < 12) bits++;
  }
}

/** Predictor 2 stores each sample as the difference from the pixel before. */
function undoPredictor(
  data: Uint8Array,
  stride: number,
  rows: number,
  samples: number,
  bits: number,
  little: boolean,
): void {
  if (bits !== 8 && bits !== 16) throw new Error('unsupported TIFF predictor');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let y = 0; y < rows; y++) {
    const row = y * stride;
    if (bits === 8) {
      for (let i = samples; i < stride; i++) data[row + i] += data[row + i - samples];
    } else {
      for (let i = samples * 2; i + 1 < stride; i += 2) {
        const sum = view.getUint16(row + i, little) + view.getUint16(row + i - samples * 2, little);
        view.setUint16(row + i, sum & 0xffff, little);
      }
    }
  }
}
