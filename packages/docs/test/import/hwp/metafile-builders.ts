/** Tiny WMF / EMF byte-stream builders for the metafile tests. */

export class Bytes {
  private parts: number[] = [];
  u8(...v: number[]) {
    for (const x of v) this.parts.push(x & 0xff);
    return this;
  }
  u16(...v: number[]) {
    for (const x of v) this.parts.push(x & 0xff, (x >> 8) & 0xff);
    return this;
  }
  u32(...v: number[]) {
    for (const x of v) this.parts.push(x & 0xff, (x >>> 8) & 0xff, (x >>> 16) & 0xff, (x >>> 24) & 0xff);
    return this;
  }
  f32(...v: number[]) {
    const b = new Uint8Array(new Float32Array(v).buffer);
    this.parts.push(...b);
    return this;
  }
  bytes(b: ArrayLike<number>) {
    for (let i = 0; i < b.length; i++) this.parts.push(b[i] & 0xff);
    return this;
  }
  get length() {
    return this.parts.length;
  }
  build() {
    return new Uint8Array(this.parts);
  }
}

/** A WMF record: function + raw parameter bytes (padded to whole words). */
export function wmfRecord(fn: number, params: Bytes | number[] = []): Uint8Array {
  const body = Array.isArray(params) ? new Bytes().u16(...params).build() : params.build();
  const padded = body.length % 2 ? [...body, 0] : [...body];
  return new Bytes()
    .u32(3 + padded.length / 2)
    .u16(fn)
    .bytes(padded)
    .build();
}

export function wmf(records: Uint8Array[], opts: { placeable?: [number, number, number, number, number]; objects?: number } = {}): Uint8Array {
  const out = new Bytes();
  if (opts.placeable) {
    const [l, t, r, b, inch] = opts.placeable;
    out.u32(0x9ac6cdd7).u16(0, l, t, r, b, inch).u32(0).u16(0);
  }
  const body = [...records, wmfRecord(0)];
  const words = 9 + body.reduce((s, r) => s + r.length / 2, 0);
  out.u16(1, 9, 0x300).u32(words).u16(opts.objects ?? 8).u32(0).u16(0);
  for (const r of body) out.bytes(r);
  return out.build();
}

/** An EMF record: type + payload after the 8-byte type/size prefix. */
export function emfRecord(type: number, payload: Bytes = new Bytes()): Uint8Array {
  const body = payload.build();
  const pad = (4 - (body.length % 4)) % 4;
  return new Bytes()
    .u32(type, 8 + body.length + pad)
    .bytes(body)
    .bytes(new Array(pad).fill(0))
    .build();
}

/** EMF on a 1000×500 px / 250×125 mm device (4 px per mm); the frame defaults to all of it. */
export function emf(records: Uint8Array[], frame: [number, number, number, number] = [0, 0, 25000, 12500]): Uint8Array {
  const header = new Bytes()
    .u32(0, 0, 999, 499) // bounds
    .u32(...frame) // frame, 0.01 mm
    .u32(0x464d4520, 0x10000, 0, records.length + 2)
    .u16(8, 0)
    .u32(0, 0, 0)
    .u32(1000, 500) // szlDevice
    .u32(250, 125); // szlMillimeters
  const all = [emfRecord(1, header), ...records, emfRecord(14, new Bytes().u32(0, 16, 20))];
  const out = new Bytes();
  for (const r of all) out.bytes(r);
  return out.build();
}
