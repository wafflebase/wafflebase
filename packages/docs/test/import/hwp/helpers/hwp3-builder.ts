/**
 * Minimal HWP 3.x file builder for reader tests. Produces the signature,
 * document info, summary, an (optionally raw-deflated) body with font lists,
 * styles, one paragraph list and additional info blocks.
 */
import { deflateRawSync } from 'node:zlib';

const SIGNATURE = 'HWP Document File V3.00 \x1a\x01\x02\x03\x04\x05';

const JUNG_INV = [3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 15, 18, 19, 20, 21, 22, 23, 26, 27, 28, 29];
const JONG_INV = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29];

/** Unicode Hangul syllable → KSSM johab code. */
export function johabEncode(ch: string): number {
  const s = ch.charCodeAt(0) - 0xac00;
  if (s < 0 || s >= 11172) throw new Error(`not a syllable: ${ch}`);
  const cho = Math.floor(s / 588);
  const jung = Math.floor((s % 588) / 28);
  const jong = s % 28;
  return 0x8000 | ((cho + 2) << 10) | (JUNG_INV[jung] << 5) | JONG_INV[jong];
}

/** Text → hchar codes (ASCII + Hangul syllables). */
export function hchars(text: string): number[] {
  return Array.from(text, (c) => (c.charCodeAt(0) < 0x80 ? c.charCodeAt(0) : johabEncode(c)));
}

class Bytes {
  private parts: number[] = [];
  u8(v: number) { this.parts.push(v & 0xff); return this; }
  u16(v: number) { return this.u8(v).u8(v >> 8); }
  u32(v: number) { return this.u16(v & 0xffff).u16(v >>> 16); }
  raw(b: ArrayLike<number>) { for (let i = 0; i < b.length; i++) this.parts.push(b[i] & 0xff); return this; }
  zeros(n: number) { for (let i = 0; i < n; i++) this.parts.push(0); return this; }
  /** kchar string padded to `n` bytes (ASCII / johab big-endian pairs). */
  kchar(text: string, n: number) {
    const b: number[] = [];
    for (const c of text) {
      const code = c.charCodeAt(0);
      if (code < 0x80) b.push(code);
      else { const j = johabEncode(c); b.push(j >> 8, j & 0xff); }
    }
    return this.raw(b.slice(0, n)).zeros(Math.max(0, n - b.length));
  }
  get length() { return this.parts.length; }
  build() { return new Uint8Array(this.parts); }
}

export interface CharShapeSpec {
  /** hunit (250 = 10 pt). */
  size?: number;
  font?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: number;
  ratio?: number;
}

export interface ParaShapeSpec {
  left?: number;
  right?: number;
  indent?: number;
  lineSpacing?: number;
  before?: number;
  after?: number;
  align?: number;
}

function charShape(b: Bytes, s: CharShapeSpec = {}) {
  b.u16(s.size ?? 250);
  for (let i = 0; i < 7; i++) b.u8(s.font ?? 0);
  for (let i = 0; i < 7; i++) b.u8(s.ratio ?? 100);
  for (let i = 0; i < 7; i++) b.u8(0);
  b.u8(0).u8(s.color ?? 0).u8(0);
  b.u8((s.italic ? 1 : 0) | (s.bold ? 2 : 0) | (s.underline ? 4 : 0));
  b.zeros(4);
}

function paraShape(b: Bytes, s: ParaShapeSpec = {}) {
  b.u16(s.left ?? 0).u16(s.right ?? 0).u16((s.indent ?? 0) & 0xffff).u16(s.lineSpacing ?? 160).u16(s.after ?? 0);
  b.u8(0).u8(s.align ?? 0);
  b.zeros(160 + 8);
  b.u8(0).u8(0).u8(0).u16(s.before ?? 0).zeros(2);
}

/** One item of paragraph content. */
export type Item =
  | string
  | { tab: true }
  | { pageNumber: true }
  | { shape: CharShapeSpec } // char shape change at this position
  | { table: TableSpec }
  | { footnote: ParaSpec[] }
  | { header: ParaSpec[]; footer?: boolean }
  | { picture: { name: string; width: number; height: number } }
  | { drawing: DrawingSpec }
  | { box: BoxSpec }
  | { rawCode: number; data: number[]; slots: number };

/**
 * One drawing object (그리기 개체) of a picture-type-3 tree. `type` is the
 * HWP 3.x object type (0 container, 1 line, 2 rect, 3 ellipse, 4 arc,
 * 5 polygon, 6 text box, 7 curve, 8 modified ellipse, 9 modified arc,
 * 10 extended curve, 11 closed polygon). Size is in hunits.
 */
export interface DrawObjSpec {
  type: number;
  width?: number;
  height?: number;
  /** Point count for polygon/curve types (5, 7, 10, 11). */
  points?: number;
  /** Text box paragraphs: type 6 detail block, or the header-surplus block for other types. */
  text?: ParaSpec[];
  /** Container children (connection bit 0x02). */
  children?: DrawObjSpec[];
  /** Basic-attr option flags; defaults to rotation + gradient like Hancom-saved files. */
  options?: number;
  /** Position in the picture frame (hunits). */
  x?: number;
  y?: number;
  /** Basic attributes (표 69): line style / colour / width, arrows, face colour, pattern. */
  lineStyle?: number;
  lineColor?: number;
  lineWidth?: number;
  arrowStart?: number;
  arrowEnd?: number;
  fillColor?: number;
  patternType?: number;
  /** Rotation block's parallelogram (x0, y0, x1, y1, x2, y2); zeros by default. */
  parallelogram?: number[];
  /** Gradient block's start / end colours; zeros by default. */
  gradient?: [number, number];
  /** Line / arc detail `shape_info` (flip bits). */
  shapeInfo?: number;
  /** Explicit polygon/curve points (hunits), overriding `points`. */
  pointList?: [number, number][];
}

export interface DrawingSpec {
  width: number;
  height: number;
  objects: DrawObjSpec[];
  /** Frame header length > 24: a 621-byte hypertext block follows it. */
  hypertext?: boolean;
  /** Drop this many bytes from the end of the drawing data (length stays consistent). */
  truncate?: number;
  /** Raw drawing data overriding `objects`. */
  raw?: Uint8Array;
}

/** Code 10 box of type 1 (text box), 2 (equation) or 3 (button) with one cell. */
export interface BoxSpec {
  type: 1 | 2 | 3;
  width: number;
  height: number;
  paras: ParaSpec[];
  floating?: boolean;
}

const OPT_ROTATION = 1 << 17;
const OPT_GRADIENT = 1 << 16;
const OPT_BITMAP = 1 << 18;
/** Common object header bytes after its own 4-byte length, without optional blocks. */
const OBJ_HEADER_BASE = 2 + 2 + 8 + 8 + 8 + 16 + 44;

function drawObjCount(objs: DrawObjSpec[]): number {
  return objs.reduce((n, o) => n + 1 + drawObjCount(o.children ?? []), 0);
}

function listBytes(paras: ParaSpec[]): Uint8Array {
  const b = new Bytes();
  paragraphList(b, paras);
  return b.build();
}

function drawObjList(b: Bytes, objs: DrawObjSpec[]) {
  objs.forEach((o, k) => {
    const options = o.options ?? OPT_ROTATION | OPT_GRADIENT;
    const children = o.children ?? [];
    const conn = (k < objs.length - 1 ? 0x01 : 0) | (children.length > 0 ? 0x02 : 0);
    const text = o.text ? listBytes(o.text) : undefined;
    const optional =
      (options & OPT_ROTATION ? 32 : 0) + (options & OPT_GRADIENT ? 28 : 0) + (options & OPT_BITMAP ? 278 : 0);
    // Non-text-box objects carry text as a header surplus ([info1][info2][list]).
    const surplus = text && o.type !== 6 ? 8 + text.length : 0;
    b.u32(OBJ_HEADER_BASE + optional + surplus).u16(o.type).u16(conn);
    b.zeros(8).u32(o.width ?? 0).u32(o.height ?? 0).u32(o.x ?? 0).u32(o.y ?? 0).zeros(16);
    b.u32(o.lineStyle ?? 0).u32(o.arrowEnd ?? 0).u32(o.arrowStart ?? 0).u32(o.lineColor ?? 0);
    b.u32(o.lineWidth ?? 0).u32(o.fillColor ?? 0).u32(o.patternType ?? 0).u32(0).zeros(8);
    b.u32(options);
    if (options & OPT_ROTATION) {
      b.zeros(8);
      for (let k = 0; k < 6; k++) b.u32((o.parallelogram?.[k] ?? 0) >>> 0);
    }
    if (options & OPT_GRADIENT) b.u32(o.gradient?.[0] ?? 0).u32(o.gradient?.[1] ?? 0).zeros(20);
    if (options & OPT_BITMAP) b.zeros(278);
    if (surplus && text) b.u32(0).u32(text.length).raw(text);
    switch (o.type) {
      case 0:
      case 2:
      case 3:
        b.zeros(8);
        break;
      case 1:
      case 4:
        b.u32(0).u32(o.shapeInfo ?? 0).u32(0);
        break;
      case 5:
      case 7:
      case 10:
      case 11: {
        const pts = o.pointList ?? Array.from({ length: o.points ?? 3 }, (_, p): [number, number] => [p * 100, p * 50]);
        const n = pts.length;
        b.u32(0).u32(n).u32(0);
        for (const [px, py] of pts) b.u32(px >>> 0).u32(py >>> 0);
        if (o.type >= 10) b.zeros(n); // per-point line attributes
        break;
      }
      case 6:
        b.u32(0).u32(text?.length ?? 0);
        if (text) b.raw(text);
        break;
      case 8:
        b.zeros(24);
        break;
      case 9:
        break;
      default:
        b.u32(0).u32(0);
    }
    drawObjList(b, children);
  });
}

/** Drawing-object data of a type-3 picture: frame header, optional hypertext, object tree. */
export function drawingBytes(d: DrawingSpec): Uint8Array {
  if (d.raw) return d.raw;
  const b = new Bytes();
  b.u32(d.hypertext ? 24 + 621 : 24).u32(0).u32(drawObjCount(d.objects)).zeros(16);
  if (d.hypertext) b.u32(621).zeros(256 + 32 + 325 + 1 + 3);
  drawObjList(b, d.objects);
  const out = b.build();
  return d.truncate ? out.subarray(0, Math.max(0, out.length - d.truncate)) : out;
}

function pictureInfo(b: Bytes, o: { extLength: number; width: number; height: number; type: number; name?: string }) {
  const info = new Bytes();
  info.u32(o.extLength).zeros(4).u8(0).zeros(33); // ext len, -, ref pos 0 (inline)
  info.zeros(42 - info.length).u16(o.width).u16(o.height);
  info.zeros(74 - info.length).u8(o.type); // picture type
  info.zeros(83 - info.length).kchar(o.name ?? '', 256);
  info.zeros(348 - info.length);
  b.raw(info.build());
}

export interface TableCellSpec {
  row: number;
  col: number;
  rowSpan?: number;
  colSpan?: number;
  paras: ParaSpec[];
  border?: number;
  /** 1 = \, 2 = /, 3 = both. */
  diagonal?: number;
}

export interface ParaSpec {
  items: Item[];
  para?: ParaShapeSpec;
  followPrev?: boolean;
  rep?: CharShapeSpec;
  flags?: number;
  style?: number;
}

function paragraphList(b: Bytes, paras: ParaSpec[]) {
  for (const p of paras) paragraph(b, p);
  b.u8(0).u16(0).zeros(40); // terminator
}

function paragraph(b: Bytes, p: ParaSpec) {
  // First pass: lay out hchar slots and per-slot shape changes.
  const slots: { code: number; tail?: (out: Bytes) => void; extra?: number[] }[] = [];
  const changes = new Map<number, CharShapeSpec>();
  for (const item of p.items) {
    if (typeof item === 'string') {
      for (const code of hchars(item)) slots.push({ code });
    } else if ('shape' in item) {
      changes.set(slots.length, item.shape);
    } else if ('tab' in item) {
      slots.push({ code: 9, extra: [0, 0, 0, 0, 0, 0] });
      for (let k = 0; k < 3; k++) slots.push({ code: -1 });
    } else if ('pageNumber' in item) {
      slots.push({ code: 18, extra: [0, 0, 0, 0, 0, 0] });
      for (let k = 0; k < 3; k++) slots.push({ code: -1 });
    } else if ('rawCode' in item) {
      slots.push({ code: item.rawCode, extra: item.data });
      for (let k = 1; k < item.slots; k++) slots.push({ code: -1 });
    } else {
      let code = 0;
      let tail: (out: Bytes) => void;
      if ('table' in item) {
        code = 10;
        tail = (out) => table(out, item.table);
      } else if ('footnote' in item) {
        code = 17;
        tail = (out) => { out.zeros(14); paragraphList(out, item.footnote); };
      } else if ('header' in item) {
        code = 16;
        tail = (out) => { out.zeros(8).u8(item.footer ? 1 : 0).u8(0); paragraphList(out, item.header); };
      } else if ('box' in item) {
        code = 10;
        const box = item.box;
        tail = (out) =>
          table(out, {
            cols: [box.width],
            rows: [box.height],
            cells: [{ row: 0, col: 0, paras: box.paras }],
            objType: box.type,
            floating: box.floating,
          });
      } else if ('drawing' in item) {
        code = 11;
        const d = item.drawing;
        tail = (out) => {
          const ext = drawingBytes(d);
          pictureInfo(out, { extLength: ext.length, width: d.width, height: d.height, type: 3 });
          out.raw(ext);
          paragraphList(out, []); // caption
        };
      } else {
        code = 11;
        const pic = item.picture;
        tail = (out) => {
          pictureInfo(out, { extLength: 0, width: pic.width, height: pic.height, type: 2, name: pic.name });
          paragraphList(out, []); // caption
        };
      }
      slots.push({ code, extra: [0, 0, 0, 0, code & 0xff, 0], tail });
      for (let k = 0; k < 3; k++) slots.push({ code: -1 });
    }
  }
  slots.push({ code: 13 });

  const charCount = slots.length;
  b.u8(p.followPrev ? 1 : 0).u16(charCount).u16(0); // no line infos
  b.u8(changes.size > 0 ? 1 : 0).u8(p.flags ?? 0).u32(0).u8(p.style ?? 0);
  charShape(b, p.rep);
  if (!p.followPrev) paraShape(b, p.para);
  if (changes.size > 0) {
    for (let i = 0; i < charCount; i++) {
      const c = changes.get(i);
      if (c) { b.u8(0); charShape(b, c); } else b.u8(1);
    }
  }
  for (const s of slots) {
    if (s.code === -1) continue; // slot consumed by the previous control's extra bytes
    b.u16(s.code);
    if (s.extra) b.raw(s.extra);
    s.tail?.(b);
  }
}

interface TableSpec {
  cols: number[];
  rows: number[];
  cells: TableCellSpec[];
  /** Box type at info[78]: 0 table, 1 text box, 2 equation, 3 button. */
  objType?: number;
  floating?: boolean;
}

function table(b: Bytes, t: TableSpec) {
  const xs = [0];
  for (const w of t.cols) xs.push(xs[xs.length - 1] + w);
  const ys = [0];
  for (const h of t.rows) ys.push(ys[ys.length - 1] + h);
  const info = new Bytes();
  info.zeros(8).u8(t.floating ? 1 : 0).zeros(33); // ref pos 0 = inline
  info.zeros(42 - info.length).u16(xs[xs.length - 1]).u16(ys[ys.length - 1]);
  info.zeros(78 - info.length).u16(t.objType ?? 0).u16(t.cells.length).zeros(2); // obj type, cell count
  b.raw(info.build());
  for (const c of t.cells) {
    const x = xs[c.col];
    const y = ys[c.row];
    const w = xs[c.col + (c.colSpan ?? 1)] - x;
    const h = ys[c.row + (c.rowSpan ?? 1)] - y;
    const rec = new Bytes();
    rec.u8(c.row).u8(c.col).u16(0).u16(x).u16(y).u16(w).u16(h);
    rec.zeros(19 - rec.length).u8(1); // valign middle
    const border = c.border ?? 1;
    rec.u8(border).u8(border).u8(border).u8(border).u8(0).u8(c.diagonal ?? 0).u8(0);
    b.raw(rec.build());
  }
  for (const c of t.cells) paragraphList(b, c.paras);
  paragraphList(b, []); // caption
}

export interface Hwp3Spec {
  compressed?: boolean;
  encrypted?: boolean;
  /** Paper in hunits (A4 = 14880 × 21047 roughly). */
  paper?: { width: number; height: number; landscape?: boolean };
  margins?: { left: number; right: number; top: number; bottom: number; header: number; footer: number; gutter: number };
  fonts?: string[][];
  styles?: { name: string; char?: CharShapeSpec; para?: ParaShapeSpec }[];
  paragraphs: ParaSpec[];
  images?: { name: string; bytes: number[] }[];
  title?: string;
}

export function buildHwp3(spec: Hwp3Spec): ArrayBuffer {
  const head = new Bytes();
  for (const c of SIGNATURE) head.u8(c.charCodeAt(0));
  const m = spec.margins ?? { left: 7200, right: 7200, top: 5400, bottom: 3600, header: 3600, footer: 3600, gutter: 0 };
  const paper = spec.paper ?? { width: 14880, height: 21040 };
  // Document info (128 bytes).
  head.zeros(4).u8(0).u8(paper.landscape ? 1 : 0).u16(paper.height).u16(paper.width);
  head.u16(m.top).u16(m.bottom).u16(m.left).u16(m.right).u16(m.header).u16(m.footer).u16(m.gutter);
  head.zeros(4 + 2 + 2 + 40 + 24);
  head.u16(spec.encrypted ? 1 : 0);
  head.zeros(14 + 10 + 2);
  head.u8(spec.compressed ? 1 : 0).u8(0).u16(0); // compressed, sub revision, info block length
  // Summary (1008 bytes).
  head.kchar(spec.title ?? '', 112).zeros(1008 - 112);

  const body = new Bytes();
  const fonts = spec.fonts ?? [['명조'], ['Times'], ['명조'], ['명조'], ['명조'], ['명조'], ['명조']];
  for (let lang = 0; lang < 7; lang++) {
    const list = fonts[lang] ?? [];
    body.u16(list.length);
    for (const name of list) body.kchar(name, 40);
  }
  const styles = spec.styles ?? [];
  body.u16(styles.length);
  for (const s of styles) {
    body.kchar(s.name, 20);
    charShape(body, s.char);
    paraShape(body, s.para);
  }
  paragraphList(body, spec.paragraphs);
  for (const img of spec.images ?? []) {
    body.u32(1).u32(32 + img.bytes.length).kchar(img.name, 16).zeros(16).raw(img.bytes);
  }
  body.u32(0);

  const bodyBytes = spec.compressed ? new Uint8Array(deflateRawSync(body.build())) : body.build();
  const out = new Uint8Array(head.length + bodyBytes.length);
  out.set(head.build(), 0);
  out.set(bodyBytes, head.length);
  return out.buffer;
}
