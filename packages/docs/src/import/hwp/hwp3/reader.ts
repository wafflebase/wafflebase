/**
 * Strict little-endian cursor for HWP 3.x streams. Unlike the HWP 5.0
 * `ByteReader` (whose records may legitimately end early), HWP 3.x is one
 * sequential stream without record lengths, so reading past the end means
 * the file is truncated: we throw `Hwp3Eof` and let the caller keep what it
 * has decoded so far.
 */
export class Hwp3Eof extends Error {
  constructor() {
    super('Unexpected end of HWP 3.x data');
    this.name = 'Hwp3Eof';
  }
}

export class Hwp3Reader {
  private readonly view: DataView;
  pos = 0;

  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get length(): number {
    return this.bytes.byteLength;
  }

  get remaining(): number {
    return this.bytes.byteLength - this.pos;
  }

  private need(n: number): void {
    if (n < 0 || this.pos + n > this.bytes.byteLength) throw new Hwp3Eof();
  }

  u8(): number {
    this.need(1);
    return this.view.getUint8(this.pos++);
  }

  i8(): number {
    this.need(1);
    return this.view.getInt8(this.pos++);
  }

  u16(): number {
    this.need(2);
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }

  i16(): number {
    this.need(2);
    const v = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return v;
  }

  u32(): number {
    this.need(4);
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }

  i32(): number {
    this.need(4);
    const v = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return v;
  }

  /** `n` raw bytes as a view (no copy). */
  bytesN(n: number): Uint8Array {
    this.need(n);
    const out = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }

  skip(n: number): void {
    this.need(n);
    this.pos += n;
  }
}

/** Read u16 LE from a byte view (0 past the end). */
export function u16At(b: Uint8Array, off: number): number {
  return off + 1 < b.length ? b[off] | (b[off + 1] << 8) : 0;
}

/** Read i16 LE from a byte view (0 past the end). */
export function i16At(b: Uint8Array, off: number): number {
  const v = u16At(b, off);
  return v >= 0x8000 ? v - 0x10000 : v;
}

/** Read u32 LE from a byte view (0 past the end). */
export function u32At(b: Uint8Array, off: number): number {
  return off + 3 < b.length ? (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0 : 0;
}
