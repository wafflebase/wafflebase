/**
 * Bounds-checked little-endian reads over one metafile record. Every read
 * outside the record throws `RecordOverrunError`; the players catch it per
 * record, so a malformed record is skipped instead of reading its
 * neighbour's bytes.
 */

export class RecordOverrunError extends Error {
  constructor() {
    super('metafile record overrun');
  }
}

/** A hard cap was hit; the player stops and keeps what it has drawn. */
export class MetafileLimitError extends Error {
  constructor(what: string) {
    super(`metafile limit: ${what}`);
  }
}

export class RecordView {
  constructor(
    private readonly dv: DataView,
    private readonly bytesView: Uint8Array,
    /** Absolute offset of byte 0 of this view. */
    readonly start: number,
    /** Absolute end (exclusive). */
    readonly end: number,
  ) {}

  get size(): number {
    return this.end - this.start;
  }

  has(offset: number, length: number): boolean {
    return offset >= 0 && length >= 0 && this.start + offset + length <= this.end;
  }

  private at(offset: number, length: number): number {
    if (!this.has(offset, length)) throw new RecordOverrunError();
    return this.start + offset;
  }

  u8(o: number): number {
    return this.dv.getUint8(this.at(o, 1));
  }
  u16(o: number): number {
    return this.dv.getUint16(this.at(o, 2), true);
  }
  i16(o: number): number {
    return this.dv.getInt16(this.at(o, 2), true);
  }
  u32(o: number): number {
    return this.dv.getUint32(this.at(o, 4), true);
  }
  i32(o: number): number {
    return this.dv.getInt32(this.at(o, 4), true);
  }
  f32(o: number): number {
    return this.dv.getFloat32(this.at(o, 4), true);
  }
  /** A zero-copy slice of `length` bytes at `o`. */
  bytes(o: number, length: number): Uint8Array {
    const p = this.at(o, length);
    return this.bytesView.subarray(p, p + length);
  }
  /** The bytes from `o` to the end of the record. */
  rest(o: number): Uint8Array {
    const p = this.at(o, 0);
    return this.bytesView.subarray(p, this.end);
  }
}

export function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
