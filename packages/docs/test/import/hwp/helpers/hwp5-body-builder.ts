/**
 * Hand-encoding helpers for HWP 5.0 BodyText record streams in tests.
 * Records are described as a tree; `encodeTree` serializes it with the
 * matching levels so tests exercise `parseRecords` + `buildRecordTree`.
 */
import { TAG, buildRecordTree, parseRecords, type HwpRecordNode } from '../../../../src/import/hwp/hwp5/records.js';
import { DEFAULT_HWP_LIMITS, type HwpReadContext } from '../../../../src/import/hwp/limits.js';
import { HwpImportReport } from '../../../../src/import/hwp/report.js';

export { TAG };

export interface RecSpec {
  tag: number;
  data: Uint8Array;
  children?: RecSpec[];
}

export function rec(tag: number, data: Uint8Array = new Uint8Array(), children: RecSpec[] = []): RecSpec {
  return { tag, data, children };
}

/** Little-endian byte writer. */
export class W {
  private bytes: number[] = [];
  u8(v: number) { this.bytes.push(v & 0xff); return this; }
  u16(v: number) { return this.u8(v).u8(v >>> 8); }
  i16(v: number) { return this.u16(v & 0xffff); }
  u32(v: number) { return this.u16(v & 0xffff).u16((v >>> 16) & 0xffff); }
  i32(v: number) { return this.u32(v >>> 0); }
  /** 4-char control id as stored (u32 LE of the big-endian chars). */
  id(s: string) { return this.u32(((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0); }
  utf16(s: string) { for (let i = 0; i < s.length; i++) this.u16(s.charCodeAt(i)); return this; }
  str(s: string) { return this.u16(s.length).utf16(s); }
  zeros(n: number) { for (let i = 0; i < n; i++) this.u8(0); return this; }
  done(): Uint8Array { return Uint8Array.from(this.bytes); }
}

function encodeRecord(tag: number, level: number, data: Uint8Array, out: number[]): void {
  const size = data.byteLength;
  const header = (tag & 0x3ff) | ((level & 0x3ff) << 10) | ((size >= 0xfff ? 0xfff : size) << 20);
  const push32 = (v: number) => out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  push32(header >>> 0);
  if (size >= 0xfff) push32(size);
  for (const b of data) out.push(b);
}

export function encodeTree(specs: RecSpec[], level = 0, out: number[] = []): Uint8Array {
  for (const s of specs) {
    encodeRecord(s.tag, level, s.data, out);
    if (s.children) encodeTree(s.children, level + 1, out);
  }
  return Uint8Array.from(out);
}

export function makeCtx(): HwpReadContext {
  return { report: new HwpImportReport(), limits: { ...DEFAULT_HWP_LIMITS }, totalBytes: 0 };
}

export function toTree(specs: RecSpec[], ctx = makeCtx()): HwpRecordNode[] {
  return buildRecordTree(parseRecords(encodeTree(specs), ctx));
}

// ---- PARA_TEXT ----------------------------------------------------------

/** One PARA_TEXT piece: a string, or a control char (8 units unless single). */
export type TextPiece = string | { ctrl: number; id?: string };

const SINGLE = new Set([0, 10, 13, 24, 25, 26, 27, 28, 29, 30, 31]);

export function textUnits(pieces: TextPiece[]): number[] {
  const units: number[] = [];
  for (const p of pieces) {
    if (typeof p === 'string') {
      for (let i = 0; i < p.length; i++) units.push(p.charCodeAt(i));
    } else if (SINGLE.has(p.ctrl)) {
      units.push(p.ctrl);
    } else {
      const id = p.id ?? '\0\0\0\0';
      const v = ((id.charCodeAt(0) << 24) | (id.charCodeAt(1) << 16) | (id.charCodeAt(2) << 8) | id.charCodeAt(3)) >>> 0;
      units.push(p.ctrl, v & 0xffff, v >>> 16, 0, 0, 0, 0, p.ctrl);
    }
  }
  return units;
}

export function paraTextData(pieces: TextPiece[]): Uint8Array {
  const w = new W();
  for (const u of textUnits([...pieces, { ctrl: 13 }])) w.u16(u);
  return w.done();
}

export interface ParaOpts {
  paraShapeId?: number;
  styleId?: number;
  breakType?: number;
  /** [position, charShapeId] pairs. */
  charShapes?: Array<[number, number]>;
  controls?: RecSpec[];
}

export function para(pieces: TextPiece[], opts: ParaOpts = {}): RecSpec {
  const nChars = textUnits(pieces).length + 1;
  const header = new W()
    .u32(nChars)
    .u32(0)
    .u16(opts.paraShapeId ?? 0)
    .u8(opts.styleId ?? 0)
    .u8(opts.breakType ?? 0)
    .done();
  const children: RecSpec[] = [];
  if (pieces.length > 0) children.push(rec(TAG.PARA_TEXT, paraTextData(pieces)));
  const cs = new W();
  for (const [p, id] of opts.charShapes ?? [[0, 0]]) cs.u32(p).u32(id);
  children.push(rec(TAG.PARA_CHAR_SHAPE, cs.done()));
  children.push(...(opts.controls ?? []));
  return rec(TAG.PARA_HEADER, header, children);
}

// ---- Controls -----------------------------------------------------------

export function ctrl(id: string, payload: Uint8Array = new Uint8Array(), children: RecSpec[] = []): RecSpec {
  const w = new W().id(id);
  const bytes = new Uint8Array(4 + payload.byteLength);
  bytes.set(w.done(), 0);
  bytes.set(payload, 4);
  return rec(TAG.CTRL_HEADER, bytes, children);
}

export interface CommonOpts {
  /** Left, right, above, below. */
  outerMargin?: [number, number, number?, number?];
  treatAsChar?: boolean;
  width?: number;
  height?: number;
  description?: string;
  /** Attribute bits past bit 0 (relative-to / alignment fields, 표 70). */
  attr?: number;
  vertOffset?: number;
  horzOffset?: number;
}

/** Common object attributes (표 69). */
export function commonAttr(o: CommonOpts = {}): W {
  const w = new W()
    .u32(((o.attr ?? 0) | (o.treatAsChar ? 1 : 0)) >>> 0)
    .i32(o.vertOffset ?? 0)
    .i32(o.horzOffset ?? 0)
    .u32(o.width ?? 0)
    .u32(o.height ?? 0)
    .i32(0)
    .i16(o.outerMargin?.[0] ?? 0)
    .i16(o.outerMargin?.[1] ?? 0)
    .i16(o.outerMargin?.[2] ?? 0)
    .i16(o.outerMargin?.[3] ?? 0)
    .u32(0)
    .i32(0);
  w.str(o.description ?? '');
  return w;
}

export function listHeader(paraCount: number, attr = 0, extra?: Uint8Array, flags = 0): RecSpec {
  const w = new W().u16(paraCount).u32(attr).u16(flags);
  const head = w.done();
  if (!extra) return rec(TAG.LIST_HEADER, head);
  const out = new Uint8Array(head.byteLength + extra.byteLength);
  out.set(head);
  out.set(extra, head.byteLength);
  return rec(TAG.LIST_HEADER, out);
}

export function fieldCtrl(id: string, command: string, attributes = 0): RecSpec {
  return ctrl(id, new W().u32(attributes).u8(0).str(command).u32(1).done());
}

/** SHAPE_COMPONENT payload. `top` repeats the control id like a gso root. */
export function shapeComponent(
  id: string,
  dims: { ow?: number; oh?: number; cw?: number; ch?: number } = {},
  top = true,
): Uint8Array {
  const w = new W().id(id);
  if (top) w.id(id);
  return w
    .i32(0)
    .i32(0)
    .u16(0)
    .u16(1)
    .u32(dims.ow ?? 0)
    .u32(dims.oh ?? 0)
    .u32(dims.cw ?? 0)
    .u32(dims.ch ?? 0)
    .done();
}

export function pictureRecord(binId: number, crop: [number, number, number, number] = [0, 0, 0, 0]): Uint8Array {
  return new W()
    .u32(0)
    .i32(0)
    .u32(0)
    .zeros(32)
    .i32(crop[0])
    .i32(crop[1])
    .i32(crop[2])
    .i32(crop[3])
    .zeros(8)
    .u8(0)
    .u8(0)
    .u8(0)
    .u16(binId)
    .done();
}
