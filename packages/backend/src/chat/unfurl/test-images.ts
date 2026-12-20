/**
 * Minimal image headers for tests: enough bytes for `sniffImage` to read the
 * type and size, not decodable pictures.
 */

export function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

export function gif(width: number, height: number): Buffer {
  const b = Buffer.alloc(13);
  b.write('GIF89a', 0, 'latin1');
  b.writeUInt16LE(width, 6);
  b.writeUInt16LE(height, 8);
  return b;
}

/**
 * SOI, an APP0 segment to skip (or, with `orientation`, an APP1 EXIF block
 * whose IFD0 holds only that Orientation tag), then SOF2 (progressive).
 */
export function jpeg(
  width: number,
  height: number,
  orientation?: number,
): Buffer {
  const app = orientation === undefined ? app0() : exif(orientation);
  const sof = Buffer.alloc(19);
  sof[0] = 0xff;
  sof[1] = 0xc2;
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app, sof]);
}

function app0(): Buffer {
  return Buffer.from([
    0xff,
    0xe0,
    0x00,
    0x10,
    ...new Array<number>(14).fill(0),
  ]);
}

/** Big-endian TIFF: header, one IFD0 entry (0x0112 SHORT 1), no next IFD. */
function exif(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x0112, 10);
  tiff.writeUInt16BE(3, 12);
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt16BE(orientation, 18);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

function riff(chunk: string, payload: Buffer): Buffer {
  const head = Buffer.alloc(20);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(12 + payload.length, 4);
  head.write('WEBP', 8, 'latin1');
  head.write(chunk, 12, 'latin1');
  head.writeUInt32LE(payload.length, 16);
  return Buffer.concat([head, payload]);
}

export function webpLossy(width: number, height: number): Buffer {
  const p = Buffer.alloc(10);
  Buffer.from([0x9d, 0x01, 0x2a]).copy(p, 3);
  p.writeUInt16LE(width, 6);
  p.writeUInt16LE(height, 8);
  return riff('VP8 ', p);
}
