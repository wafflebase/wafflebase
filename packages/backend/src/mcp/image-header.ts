/**
 * Read an image's type and pixel size from its header bytes — enough for
 * `upload_image` to refuse bytes that are not the image they claim to be
 * and to tell the model the picture's aspect ratio, without decoding it
 * or taking an image library dependency.
 */

export type SniffedMime =
  | 'image/png'
  | 'image/jpeg'
  | 'image/gif'
  | 'image/webp';

export interface ImageHeader {
  mimeType: SniffedMime;
  width: number;
  height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function ascii(bytes: Uint8Array, at: number, length: number): string {
  if (at + length > bytes.length) return '';
  return String.fromCharCode(...bytes.subarray(at, at + length));
}

function u16be(b: Uint8Array, at: number): number {
  return (b[at] << 8) | b[at + 1];
}

function u16le(b: Uint8Array, at: number): number {
  return b[at] | (b[at + 1] << 8);
}

function u24le(b: Uint8Array, at: number): number {
  return b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
}

function u32be(b: Uint8Array, at: number): number {
  return (
    ((b[at] << 24) >>> 0) + ((b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3])
  );
}

/** The type the magic bytes name, or `undefined` for none of the four. */
export function sniffMime(bytes: Uint8Array): SniffedMime | undefined {
  if (PNG_SIGNATURE.every((v, i) => bytes[i] === v)) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  const gif = ascii(bytes, 0, 6);
  if (gif === 'GIF87a' || gif === 'GIF89a') return 'image/gif';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    return 'image/webp';
  }
  return undefined;
}

function pngSize(b: Uint8Array): [number, number] | undefined {
  if (b.length < 24 || ascii(b, 12, 4) !== 'IHDR') return undefined;
  return [u32be(b, 16), u32be(b, 20)];
}

function gifSize(b: Uint8Array): [number, number] | undefined {
  if (b.length < 10) return undefined;
  return [u16le(b, 6), u16le(b, 8)];
}

/** SOFn markers carry the frame size; C4 (DHT), C8 (JPG) and CC (DAC) do not. */
function isSof(marker: number): boolean {
  return (
    marker >= 0xc0 &&
    marker <= 0xcf &&
    marker !== 0xc4 &&
    marker !== 0xc8 &&
    marker !== 0xcc
  );
}

function jpegSize(b: Uint8Array): [number, number] | undefined {
  let at = 2;
  while (at + 3 < b.length) {
    if (b[at] !== 0xff) return undefined;
    const marker = b[at + 1];
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    // Standalone markers carry no length.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      at += 2;
      continue;
    }
    const length = u16be(b, at + 2);
    if (length < 2) return undefined;
    if (isSof(marker)) {
      if (at + 9 > b.length) return undefined;
      return [u16be(b, at + 7), u16be(b, at + 5)];
    }
    at += 2 + length;
  }
  return undefined;
}

function webpSize(b: Uint8Array): [number, number] | undefined {
  const chunk = ascii(b, 12, 4);
  if (chunk === 'VP8 ') {
    // Key frame start code 9D 01 2A, then 14-bit width / height.
    if (b.length < 30 || b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) {
      return undefined;
    }
    return [u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff];
  }
  if (chunk === 'VP8L') {
    if (b.length < 25 || b[20] !== 0x2f) return undefined;
    const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  if (chunk === 'VP8X') {
    if (b.length < 30) return undefined;
    return [u24le(b, 24) + 1, u24le(b, 27) + 1];
  }
  return undefined;
}

/**
 * The image's type and size, or `undefined` when the bytes are not a PNG,
 * JPEG, GIF or WebP whose header can be read.
 */
export function readImageHeader(bytes: Uint8Array): ImageHeader | undefined {
  const mimeType = sniffMime(bytes);
  if (!mimeType) return undefined;
  const size =
    mimeType === 'image/png'
      ? pngSize(bytes)
      : mimeType === 'image/gif'
        ? gifSize(bytes)
        : mimeType === 'image/jpeg'
          ? jpegSize(bytes)
          : webpSize(bytes);
  if (!size || size[0] <= 0 || size[1] <= 0) return undefined;
  return { mimeType, width: size[0], height: size[1] };
}
