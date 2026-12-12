/**
 * Natural pixel size of an encoded image, read from its header bytes.
 *
 * Shared by the two callers that see image bytes with no decoder: the slides
 * PPTX exporter, which bakes an image's `fit` into OOXML (a `'cover'` crop or
 * a `'contain'` frame), and the backend's custom-emoji upload, which bounds
 * what it stores (`docs/design/chat-custom-emoji.md`). It reads the four
 * formats the workspace image uploader accepts — PNG, JPEG, GIF and WebP.
 * Anything else (SVG, a truncated file) returns `null`.
 */
export function imageNaturalSize(
  bytes: Uint8Array,
): { w: number; h: number } | null {
  const b = bytes;
  const u16be = (o: number) => (b[o] << 8) | b[o + 1];
  const u16le = (o: number) => b[o] | (b[o + 1] << 8);
  const u24le = (o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
  const u32be = (o: number) =>
    ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const ascii = (o: number, n: number) =>
    String.fromCharCode(...b.subarray(o, o + n));
  const ok = (w: number, h: number) => (w > 0 && h > 0 ? { w, h } : null);

  // PNG: signature, then the IHDR chunk's width/height.
  if (b.length >= 24 && b[0] === 0x89 && ascii(1, 3) === 'PNG') {
    return ok(u32be(16), u32be(20));
  }
  // GIF: logical screen width/height, little-endian.
  if (b.length >= 10 && ascii(0, 3) === 'GIF') {
    return ok(u16le(6), u16le(8));
  }
  // WebP: RIFF container, then one of three chunk kinds.
  if (b.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const kind = ascii(12, 4);
    // Each payload opens with a fixed signature; check it rather than read
    // dimensions out of an unexpected layout.
    if (kind === 'VP8 ') {
      if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
      return ok(u16le(26) & 0x3fff, u16le(28) & 0x3fff);
    }
    if (kind === 'VP8L') {
      if (b[20] !== 0x2f) return null;
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      return ok((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    if (kind === 'VP8X') return ok(u24le(24) + 1, u24le(27) + 1);
    return null;
  }
  // JPEG: walk the segments to the first start-of-frame marker.
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // EXIF Orientation 5–8 is a quarter turn. Browsers apply it before
    // reporting `naturalWidth/Height` — the size the canvas renderer fits
    // with — so the exporter must swap the coded size to match.
    let quarterTurn = false;
    let o = 2;
    while (o + 4 <= b.length) {
      if (b[o] !== 0xff) return null;
      const marker = b[o + 1];
      // 0xFF fill bytes may pad before a marker.
      if (marker === 0xff) {
        o += 1;
        continue;
      }
      // End of image before any frame: nothing to read.
      if (marker === 0xd9) return null;
      // Standalone markers (TEM, RST0–7, a stray SOI) carry no length.
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        o += 2;
        continue;
      }
      const len = u16be(o + 2);
      if (len < 2) return null;
      if (marker === 0xe1) quarterTurn ||= exifQuarterTurn(b, o + 4, o + 2 + len);
      // SOF0–SOF15, excluding DHT (C4), JPG (C8) and DAC (CC).
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        if (o + 9 > b.length) return null;
        const w = u16be(o + 7);
        const h = u16be(o + 5);
        return quarterTurn ? ok(h, w) : ok(w, h);
      }
      o += 2 + len;
    }
  }
  return null;
}

/**
 * Every size a decoder may allocate for `bytes`: the natural size, plus —
 * for an extended (`VP8X`) WebP — each frame's own bitstream size and each
 * animation frame's declared size. A `VP8X` header only declares the
 * canvas; the frames inside carry their own 14-bit dimensions, and a decoder
 * sizes its buffers from those, so a 64×64 canvas can wrap a 16383×16383
 * frame. `null` when the natural size is unreadable or a `VP8X` file holds
 * no readable frame, so a caller bounding the sizes can refuse it.
 */
export function imageDeclaredSizes(
  bytes: Uint8Array,
): { w: number; h: number }[] | null {
  const natural = imageNaturalSize(bytes);
  if (!natural) return null;
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== 'VP8X') {
    return [natural];
  }
  const frames: { w: number; h: number }[] = [];
  // The RIFF payload runs from byte 12; VP8X is its first chunk.
  if (!readWebpChunks(bytes, 12, bytes.length, frames)) return null;
  return frames.length > 0 ? [natural, ...frames] : null;
}

/**
 * Walk the RIFF chunks in `b[start, end)`, pushing every frame size found
 * (`VP8 ` / `VP8L` bitstreams, `ANMF` frames and the bitstreams inside
 * them). `false` when a chunk runs past `end` or a bitstream's signature is
 * wrong — a layout no decoder should be trusted to agree with.
 */
function readWebpChunks(
  b: Uint8Array,
  start: number,
  end: number,
  out: { w: number; h: number }[],
): boolean {
  const u16le = (o: number) => b[o] | (b[o + 1] << 8);
  const u24le = (o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
  const u32le = (o: number) =>
    (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  let o = start;
  while (o + 8 <= end) {
    const kind = String.fromCharCode(...b.subarray(o, o + 4));
    const size = u32le(o + 4);
    const data = o + 8;
    if (data + size > end) return false;
    if (kind === 'VP8 ') {
      if (size < 10) return false;
      if (b[data + 3] !== 0x9d || b[data + 4] !== 0x01 || b[data + 5] !== 0x2a) {
        return false;
      }
      out.push({ w: u16le(data + 6) & 0x3fff, h: u16le(data + 8) & 0x3fff });
    } else if (kind === 'VP8L') {
      if (size < 5 || b[data] !== 0x2f) return false;
      const bits = u32le(data + 1);
      out.push({ w: (bits & 0x3fff) + 1, h: ((bits >>> 14) & 0x3fff) + 1 });
    } else if (kind === 'ANMF') {
      // X, Y, width - 1, height - 1, duration (24 bits each), flags; then
      // the frame's own chunks.
      if (size < 16) return false;
      out.push({ w: u24le(data + 6) + 1, h: u24le(data + 9) + 1 });
      if (!readWebpChunks(b, data + 16, data + size, out)) return false;
    }
    // Chunks are padded to an even length.
    o = data + size + (size & 1);
  }
  return true;
}

/**
 * Whether the APP1 payload `b[start, end)` is an EXIF block whose IFD0
 * Orientation (tag 0x0112) is 5–8, i.e. rotates the picture a quarter turn.
 * Anything malformed reads as "no rotation".
 */
function exifQuarterTurn(b: Uint8Array, start: number, end: number): boolean {
  end = Math.min(end, b.length);
  // "Exif\0\0", then the TIFF header.
  const tiff = start + 6;
  if (tiff + 8 > end) return false;
  if (
    b[start] !== 0x45 || b[start + 1] !== 0x78 ||
    b[start + 2] !== 0x69 || b[start + 3] !== 0x66 ||
    b[start + 4] !== 0 || b[start + 5] !== 0
  ) {
    return false;
  }
  const le = b[tiff] === 0x49 && b[tiff + 1] === 0x49; // "II"
  if (!le && !(b[tiff] === 0x4d && b[tiff + 1] === 0x4d)) return false; // "MM"
  const u16 = (o: number) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
  const u32 = (o: number) =>
    (le
      ? b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)
      : (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > end) return false;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) return false;
    if (u16(entry) === 0x0112) {
      const v = u16(entry + 8);
      return v >= 5 && v <= 8;
    }
  }
  return false;
}
