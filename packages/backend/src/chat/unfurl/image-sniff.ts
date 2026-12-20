/**
 * Image type and size from the bytes themselves (docs/design/chat-link-
 * previews.md § Fetch): a Content-Type header is never trusted, so a page
 * cannot get HTML or SVG stored as an "image".
 */

export type SniffedMime =
  | 'image/png'
  | 'image/jpeg'
  | 'image/gif'
  | 'image/webp';

export interface SniffedImage {
  mime: SniffedMime;
  /** Null when the header could not be read cheaply. */
  width: number | null;
  height: number | null;
}

function startsWith(bytes: Buffer, signature: number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((b, i) => bytes[offset + i] === b);
}

function ascii(bytes: Buffer, offset: number, length: number): string {
  if (bytes.length < offset + length) return '';
  return bytes.toString('latin1', offset, offset + length);
}

type Size = { width: number; height: number } | null;

function size(width: number, height: number): Size {
  return width > 0 && height > 0 ? { width, height } : null;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function pngSize(bytes: Buffer): Size {
  // The IHDR chunk comes first: length(4) "IHDR"(4) width(4) height(4).
  if (bytes.length < 24 || ascii(bytes, 12, 4) !== 'IHDR') return null;
  return size(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
}

function gifSize(bytes: Buffer): Size {
  if (bytes.length < 10) return null;
  return size(bytes.readUInt16LE(6), bytes.readUInt16LE(8));
}

/** Walk the marker segments to the first start-of-frame. */
function jpegSize(bytes: Buffer): Size {
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker === 0xff) {
      i += 1; // fill byte
      continue;
    }
    // Standalone markers carry no length.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      i += 2;
      continue;
    }
    const length = bytes.readUInt16BE(i + 2);
    if (length < 2) return null;
    // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC).
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isSof) {
      if (i + 9 > bytes.length) return null;
      return size(bytes.readUInt16BE(i + 7), bytes.readUInt16BE(i + 5));
    }
    i += 2 + length;
  }
  return null;
}

function webpSize(bytes: Buffer): Size {
  const chunk = ascii(bytes, 12, 4);
  if (chunk === 'VP8 ') {
    // Key frame: start code 9d 01 2a, then 14-bit width and height.
    if (bytes.length < 30 || !startsWith(bytes, [0x9d, 0x01, 0x2a], 23)) {
      return null;
    }
    return size(
      bytes.readUInt16LE(26) & 0x3fff,
      bytes.readUInt16LE(28) & 0x3fff,
    );
  }
  if (chunk === 'VP8L') {
    // Signature 0x2f, then 14-bit width-1 and height-1, packed LSB first.
    if (bytes.length < 25 || bytes[20] !== 0x2f) return null;
    const b = bytes.subarray(21, 25);
    return size(
      1 + (b[0] | ((b[1] & 0x3f) << 8)),
      1 + ((b[1] >> 6) | (b[2] << 2) | ((b[3] & 0x0f) << 10)),
    );
  }
  if (chunk === 'VP8X') {
    // 24-bit canvas width-1 and height-1 after 4 bytes of flags.
    if (bytes.length < 30) return null;
    return size(1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3));
  }
  return null;
}

/**
 * The image's type by magic bytes, with its size when the header gives it.
 * Null for anything that is not png/jpeg/gif/webp.
 */
export function sniffImage(bytes: Buffer): SniffedImage | null {
  let mime: SniffedMime;
  let dims: Size;
  if (startsWith(bytes, PNG)) {
    mime = 'image/png';
    dims = pngSize(bytes);
  } else if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    mime = 'image/jpeg';
    dims = jpegSize(bytes);
  } else if (
    ascii(bytes, 0, 6) === 'GIF87a' ||
    ascii(bytes, 0, 6) === 'GIF89a'
  ) {
    mime = 'image/gif';
    dims = gifSize(bytes);
  } else if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    mime = 'image/webp';
    dims = webpSize(bytes);
  } else {
    return null;
  }
  return { mime, width: dims?.width ?? null, height: dims?.height ?? null };
}
