/** A .bmp file as PNG, for hosts without a canvas to convert it with (Node). */
import { decodeDib } from './metafile/dib.js';

/** Length of the file header; its last field says where the pixels are. */
const FILE_HEADER = 14;

/** Most pixels decoded: an A4 page scanned at 400 dpi. */
const MAX_PIXELS = 16_000_000;

/**
 * `bytes` as a PNG, or `undefined` when they are broken, compressed (RLE) or
 * of more than `maxPixels`.
 *
 * SECURITY: the bytes are untrusted. `decodeDib` checks the size the header
 * claims against the pixels there are before it allocates any for them.
 */
export async function bmpToPng(bytes: Uint8Array, maxPixels = MAX_PIXELS): Promise<Uint8Array | undefined> {
  if (bytes.byteLength < FILE_HEADER + 4 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) return undefined;
  const at = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(10, true);
  const pixels = at > FILE_HEADER && at < bytes.byteLength ? bytes.subarray(at) : undefined;
  const image = decodeDib(bytes.subarray(FILE_HEADER), pixels, { maxPixels: Math.min(maxPixels, MAX_PIXELS) });
  return image && encodePng(image.width, image.height, image.data);
}

/** An RGB PNG of RGBA pixels, which are all opaque. */
async function encodePng(width: number, height: number, rgba: Uint8ClampedArray): Promise<Uint8Array> {
  const stride = width * 3 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0, from = 0; y < height; y++) {
    let to = y * stride;
    // Each byte less the one of the pixel before (Sub) packs areas of one colour and slow changes alike.
    raw[to++] = 1;
    for (let x = 0; x < width; x++, from += 4) {
      for (let c = 0; c < 3; c++) raw[to++] = rgba[from + c] - (x > 0 ? rgba[from + c - 4] : 0);
    }
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  // 8 bits a channel, RGB.
  header.set([8, 2], 8);
  const packed = new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'));
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', header),
    chunk('IDAT', new Uint8Array(await new Response(packed).arrayBuffer())),
    chunk('IEND', new Uint8Array(0)),
  ];
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

/** A chunk of a PNG: its length, type, body and checksum. */
function chunk(type: string, body: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(body.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < body.length + 8; i++) crc = CRC_TABLE[(crc ^ out[i]) & 0xff] ^ (crc >>> 8);
  view.setUint32(body.length + 8, ~crc >>> 0);
  return out;
}
