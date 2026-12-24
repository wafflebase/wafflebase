/** Builders for the picture formats browsers do not show. */

const bytesOf = (view: DataView): Uint8Array => new Uint8Array(view.buffer);

export const join = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
};

/** 32-bit little-endian values. */
export const i32 = (...values: number[]): Uint8Array => {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  values.forEach((v, i) => view.setUint32(i * 4, v >>> 0, true));
  return bytesOf(view);
};
/** 16-bit little-endian values. */
export const i16 = (...values: number[]): Uint8Array => {
  const view = new DataView(new ArrayBuffer(values.length * 2));
  values.forEach((v, i) => view.setUint16(i * 2, v & 0xffff, true));
  return bytesOf(view);
};
export const f32 = (...values: number[]): Uint8Array => {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  values.forEach((v, i) => view.setFloat32(i * 4, v, true));
  return bytesOf(view);
};
export const utf16 = (text: string, chars = text.length): Uint8Array =>
  i16(...Array.from({ length: chars }, (_, i) => text.charCodeAt(i) || 0));

/** One EMF record: its type, then its data padded to 4 bytes. */
export const emr = (type: number, ...data: Uint8Array[]): Uint8Array => {
  const body = join(data);
  const size = 8 + Math.ceil(body.length / 4) * 4;
  return join([i32(type, size), body, new Uint8Array(size - 8 - body.length)]);
};

/** An EMF+ record: its type and flags, then its data. */
export const plus = (type: number, flags: number, ...data: Uint8Array[]): Uint8Array => {
  const body = join(data);
  const size = 12 + Math.ceil(body.length / 4) * 4;
  return join([i16(type, flags), i32(size, size - 12), body, new Uint8Array(size - 12 - body.length)]);
};
/** Version 2 of GDI+, at the start of brushes, pens and the like. */
export const V2 = i32(0xdbc01002);
const PLUS = { brush: 1, pen: 2, path: 3, region: 4, image: 5, font: 6, format: 7 } as const;
export const plusObject = (kind: keyof typeof PLUS, id: number, ...data: Uint8Array[]): Uint8Array =>
  plus(0x4008, (PLUS[kind] << 8) | id, V2, ...data);

/** An EMF whose only drawing is its EMF+ records, at 96 dpi. */
export const buildEmfPlus = (w: number, h: number, records: Uint8Array[]): Uint8Array => {
  const body = join([plus(0x4001, 0, V2, i32(0, 96, 96)), ...records, plus(0x4002, 0)]);
  return buildEmf(w, h, [emr(70, i32(body.length + 4, 0x2b464d45), body)]);
};

/** Big-endian values for a PICT. */
export const be16 = (...values: number[]): Uint8Array =>
  Uint8Array.from(values.flatMap((v) => [(v >> 8) & 255, v & 255]));
export const be32 = (...values: number[]): Uint8Array =>
  be16(...values.flatMap((v) => [(v >>> 16) & 0xffff, v & 0xffff]));

/** One operation of a version 2 PICT. */
export const pictOp = (op: number, ...data: Uint8Array[]): Uint8Array => {
  const body = join(data);
  return join([be16(op), body, new Uint8Array(body.length % 2)]);
};
export function buildPict(w: number, h: number, ops: Uint8Array[], header = 512): Uint8Array {
  return join([
    new Uint8Array(header), be16(0, 0, 0, h, w, 0x11, 0x2ff),
    pictOp(0xc00, be32(0xffffffff, 0, 0, 0, 0, 0)), ...ops, be16(0xff),
  ]);
}

/** JPEG files of 16 x 8 pixels: all red, all blue. */
export const JPEGS = [
  '/9j/wAARCAAIABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9sAQwACAgICAgIDAgIDBAMDAwQFBAQEBAUHBQUFBQUHCAcHBwcHBwgICAgICAgICgoKCgoKCwsLCwsNDQ0NDQ0NDQ0N/9sAQwECAgIDAwMGAwMGDQkHCQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0N/90ABAAB/9oADAMBAAIRAxEAPwD4vooor+Uz/fw//9k=',
  '/9j/wAARCAAIABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9sAQwACAgICAgIDAgIDBAMDAwQFBAQEBAUHBQUFBQUHCAcHBwcHBwgICAgICAgICgoKCgoKCwsLCwsNDQ0NDQ0NDQ0N/9sAQwECAgIDAwMGAwMGDQkHCQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0N/90ABAAB/9oADAMBAAIRAxEAPwD8c6KKK/38Pys//9k=',
].map((data) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));

/** An EMF of `w` × `h` device px at 96 dpi. */
export function buildEmf(w: number, h: number, records: Uint8Array[]): Uint8Array {
  const mm = (px: number): number => Math.round((px / 96) * 2540);
  // 960 px are 254 mm.
  const header = emr(
    1,
    i32(0, 0, w - 1, h - 1, 0, 0, mm(w), mm(h), 0x464d4520, 0x10000, 0, records.length + 2),
    i16(1, 0),
    i32(0, 0, 0, 960, 960, 254, 254),
  );
  return join([header, ...records, emr(14, i32(0, 16, 20))]);
}

export const emfText = (text: string, x: number, y: number, advances?: number[]): Uint8Array =>
  emr(
    84,
    i32(0, 0, 0, 0, 1),
    f32(1, 1),
    i32(x, y, text.length, 76, 0, 0, 0, 0, 0, advances ? 76 + Math.ceil(text.length / 2) * 4 : 0),
    utf16(text, Math.ceil(text.length / 2) * 2),
    i32(...(advances ?? [])),
  );

export const emfFont = (index: number, height: number, face: string, weight = 400): Uint8Array =>
  emr(82, i32(index, height, 0, 0, 0, weight), new Uint8Array(8), utf16(face, 32));

/** One WMF record: its function, then 16-bit values or bytes. */
export const wmr = (type: number, ...data: Uint8Array[]): Uint8Array => {
  const body = join(data);
  return join([i32(3 + Math.ceil(body.length / 2)), i16(type), body, new Uint8Array(body.length % 2)]);
};

/** A WMF; with `placeable` it states its box at 96 units per inch. */
export function buildWmf(records: Uint8Array[], placeable?: { w: number; h: number }): Uint8Array {
  const place = placeable
    ? join([i32(0x9ac6cdd7), i16(0, 0, 0, placeable.w, placeable.h, 96), i32(0), i16(0)])
    : new Uint8Array(0);
  return join([place, i16(1, 9, 0x300, 0, 0, 16, 100, 0, 0), ...records, wmr(0)]);
}

/** A 24-bit DIB, header and bits; `rows` are RGB triples, top row first. */
export function buildDib(rows: number[][][]): { header: Uint8Array; bits: Uint8Array } {
  const [h, w] = [rows.length, rows[0].length];
  const stride = Math.ceil((w * 3) / 4) * 4;
  const bits = new Uint8Array(stride * h);
  rows.forEach((row, y) =>
    row.forEach(([r, g, b], x) => bits.set([b, g, r], (h - 1 - y) * stride + x * 3)),
  );
  return { header: join([i32(40, w, h), i16(1, 24), i32(0, bits.length, 0, 0, 0, 0)]), bits };
}

export function buildBmp(rows: number[][][]): Uint8Array {
  const { header, bits } = buildDib(rows);
  return join([i16(0x4d42), i32(14 + 40 + bits.length, 0, 54), header, bits]);
}

export const emfStretchDib = (
  rows: number[][][],
  [x, y, w, h]: number[],
  rop = 0xcc0020,
): Uint8Array => {
  const { header, bits } = buildDib(rows);
  return emr(
    81,
    i32(0, 0, 0, 0, x, y, 0, 0, rows[0].length, rows.length, 80, 40, 120, bits.length, 0, rop, w, h),
    header,
    bits,
  );
};

export interface TiffOptions {
  /** Times the strips are listed again, all sharing the same bytes. */
  shared?: number;
  w: number;
  h: number;
  bits?: number;
  samples?: number;
  photometric?: number;
  compression?: number;
  tags?: Array<[tag: number, type: 3 | 4, values: number[]]>;
  /** One entry per strip or tile. */
  data: Uint8Array[];
  tile?: { w: number; h: number };
  bigEndian?: boolean;
}

export function buildTiff(o: TiffOptions): Uint8Array {
  const samples = o.samples ?? 1;
  const tags: Array<[number, 3 | 4, number[]]> = [
    [256, 4, [o.w]],
    [257, 4, [o.h]],
    [258, 3, Array<number>(samples).fill(o.bits ?? 8)],
    [259, 3, [o.compression ?? 1]],
    [262, 3, [o.photometric ?? 1]],
    [277, 3, [samples]],
    ...(o.tags ?? []),
  ];
  let at = 8;
  const offsets = o.data.map((d) => (at += d.length) - d.length);
  const sizes = o.data.map((d) => d.length);
  for (let i = 0, n = offsets.length * (o.shared ?? 0); i < n; i++) {
    offsets.push(offsets[i]);
    sizes.push(sizes[i]);
  }
  if (o.tile) {
    tags.push([322, 4, [o.tile.w]], [323, 4, [o.tile.h]], [324, 4, offsets], [325, 4, sizes]);
  } else {
    tags.push([273, 4, offsets], [279, 4, sizes]);
    if (!tags.some(([tag]) => tag === 278)) tags.push([278, 4, [Math.ceil(o.h / offsets.length)]]);
  }
  tags.sort((a, b) => a[0] - b[0]);
  const directory = at + (at % 2);
  let extra = directory + 2 + tags.length * 12 + 4;
  const size = (type: 3 | 4) => (type === 3 ? 2 : 4);
  const total = extra + tags.reduce((n, [, type, v]) => n + v.length * size(type), 0);
  const view = new DataView(new ArrayBuffer(total));
  const out = bytesOf(view);
  const little = !o.bigEndian;
  out.set(little ? [0x49, 0x49, 42, 0] : [0x4d, 0x4d, 0, 42]);
  view.setUint32(4, directory, little);
  o.data.forEach((d, i) => out.set(d, offsets[i]));
  view.setUint16(directory, tags.length, little);
  tags.forEach(([tag, type, values], i) => {
    const entry = directory + 2 + i * 12;
    view.setUint16(entry, tag, little);
    view.setUint16(entry + 2, type, little);
    view.setUint32(entry + 4, values.length, little);
    let p = entry + 8;
    if (values.length * size(type) > 4) {
      view.setUint32(p, extra, little);
      p = extra;
      extra += values.length * size(type);
    }
    values.forEach((v, k) =>
      type === 3 ? view.setUint16(p + k * 2, v, little) : view.setUint32(p + k * 4, v, little),
    );
  });
  return out;
}
