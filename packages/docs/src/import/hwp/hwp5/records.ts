/**
 * HWP 5.0 record layer: every DocInfo / BodyText stream is a flat sequence
 * of tag-length records whose `level` encodes a tree. Shared by the
 * DocInfo decoder and the BodyText decoder.
 *
 * Record header (little-endian u32):
 *   bits  0– 9  TagID
 *   bits 10–19  Level
 *   bits 20–31  Size (0xFFF → the real size follows as a u32)
 *
 * Reference: Hancom "한글 문서 파일 구조 5.0" rev 1.3, §4.1.
 */
import { HwpImportError, type HwpReadContext } from '../limits.js';

const BEGIN = 0x010;

/** Tag ids (HWPTAG_*). */
export const TAG = {
  // DocInfo
  DOCUMENT_PROPERTIES: BEGIN,
  ID_MAPPINGS: BEGIN + 1,
  BIN_DATA: BEGIN + 2,
  FACE_NAME: BEGIN + 3,
  BORDER_FILL: BEGIN + 4,
  CHAR_SHAPE: BEGIN + 5,
  TAB_DEF: BEGIN + 6,
  NUMBERING: BEGIN + 7,
  BULLET: BEGIN + 8,
  PARA_SHAPE: BEGIN + 9,
  STYLE: BEGIN + 10,
  DOC_DATA: BEGIN + 11,
  DISTRIBUTE_DOC_DATA: BEGIN + 12,
  COMPATIBLE_DOCUMENT: BEGIN + 14,
  LAYOUT_COMPATIBILITY: BEGIN + 15,
  TRACKCHANGE: BEGIN + 16,
  MEMO_SHAPE: BEGIN + 76,
  FORBIDDEN_CHAR: BEGIN + 78,
  TRACK_CHANGE: BEGIN + 80,
  TRACK_CHANGE_AUTHOR: BEGIN + 81,
  // BodyText
  PARA_HEADER: BEGIN + 50,
  PARA_TEXT: BEGIN + 51,
  PARA_CHAR_SHAPE: BEGIN + 52,
  PARA_LINE_SEG: BEGIN + 53,
  PARA_RANGE_TAG: BEGIN + 54,
  CTRL_HEADER: BEGIN + 55,
  LIST_HEADER: BEGIN + 56,
  PAGE_DEF: BEGIN + 57,
  FOOTNOTE_SHAPE: BEGIN + 58,
  PAGE_BORDER_FILL: BEGIN + 59,
  SHAPE_COMPONENT: BEGIN + 60,
  TABLE: BEGIN + 61,
  SHAPE_COMPONENT_LINE: BEGIN + 62,
  SHAPE_COMPONENT_RECTANGLE: BEGIN + 63,
  SHAPE_COMPONENT_ELLIPSE: BEGIN + 64,
  SHAPE_COMPONENT_ARC: BEGIN + 65,
  SHAPE_COMPONENT_POLYGON: BEGIN + 66,
  SHAPE_COMPONENT_CURVE: BEGIN + 67,
  SHAPE_COMPONENT_OLE: BEGIN + 68,
  SHAPE_COMPONENT_PICTURE: BEGIN + 69,
  SHAPE_COMPONENT_CONTAINER: BEGIN + 70,
  CTRL_DATA: BEGIN + 71,
  EQEDIT: BEGIN + 72,
  SHAPE_COMPONENT_TEXTART: BEGIN + 74,
  FORM_OBJECT: BEGIN + 75,
  MEMO_LIST: BEGIN + 77,
  CHART_DATA: BEGIN + 79,
  VIDEO_DATA: BEGIN + 82,
  SHAPE_COMPONENT_UNKNOWN: BEGIN + 99,
} as const;

export interface HwpRecord {
  tag: number;
  level: number;
  /** Payload bytes (a view into the stream; do not mutate). */
  data: Uint8Array;
}

export interface HwpRecordNode extends HwpRecord {
  children: HwpRecordNode[];
}

/** Split a decompressed stream into its flat record list. */
export function parseRecords(stream: Uint8Array, ctx: HwpReadContext): HwpRecord[] {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const out: HwpRecord[] = [];
  let pos = 0;
  while (pos + 4 <= stream.byteLength) {
    const header = view.getUint32(pos, true);
    pos += 4;
    const tag = header & 0x3ff;
    const level = (header >>> 10) & 0x3ff;
    let size = (header >>> 20) & 0xfff;
    if (size === 0xfff) {
      if (pos + 4 > stream.byteLength) break;
      size = view.getUint32(pos, true);
      pos += 4;
    }
    if (pos + size > stream.byteLength) {
      // Truncated tail: keep what we have rather than failing the import.
      size = stream.byteLength - pos;
    }
    out.push({ tag, level, data: stream.subarray(pos, pos + size) });
    pos += size;
    if (out.length > ctx.limits.maxRecords) {
      throw new HwpImportError('limit', 'Too many records');
    }
  }
  return out;
}

/**
 * Rebuild the level tree: a record is a child of the nearest preceding
 * record with a lower level. Records whose level jumps by more than one are
 * attached to the deepest open node (HWP writers occasionally do this).
 */
export function buildRecordTree(records: HwpRecord[]): HwpRecordNode[] {
  const roots: HwpRecordNode[] = [];
  const stack: HwpRecordNode[] = [];
  for (const r of records) {
    const node: HwpRecordNode = { ...r, children: [] };
    while (stack.length > 0 && stack[stack.length - 1].level >= node.level) {
      stack.pop();
    }
    if (stack.length === 0) roots.push(node);
    else stack[stack.length - 1].children.push(node);
    stack.push(node);
  }
  return roots;
}

/**
 * Little-endian cursor over a record payload. Reads past the end return 0 /
 * empty values instead of throwing: HWP versions append fields over time,
 * so older files legitimately end early.
 */
export class ByteReader {
  private readonly view: DataView;
  pos = 0;

  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number {
    return Math.max(0, this.bytes.byteLength - this.pos);
  }

  eof(): boolean {
    return this.pos >= this.bytes.byteLength;
  }

  skip(n: number): void {
    this.pos += n;
  }

  u8(): number {
    if (this.pos + 1 > this.bytes.byteLength) { this.pos += 1; return 0; }
    const v = this.view.getUint8(this.pos);
    this.pos += 1;
    return v;
  }

  u16(): number {
    if (this.pos + 2 > this.bytes.byteLength) { this.pos += 2; return 0; }
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }

  i16(): number {
    if (this.pos + 2 > this.bytes.byteLength) { this.pos += 2; return 0; }
    const v = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return v;
  }

  u32(): number {
    if (this.pos + 4 > this.bytes.byteLength) { this.pos += 4; return 0; }
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }

  i32(): number {
    if (this.pos + 4 > this.bytes.byteLength) { this.pos += 4; return 0; }
    const v = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return v;
  }

  f64(): number {
    if (this.pos + 8 > this.bytes.byteLength) { this.pos += 8; return 0; }
    const v = this.view.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }

  /** Raw bytes (clamped to what remains). */
  bytesN(n: number): Uint8Array {
    const end = Math.min(this.bytes.byteLength, this.pos + n);
    const out = this.bytes.subarray(Math.min(this.pos, end), end);
    this.pos += n;
    return out;
  }

  /** `n` UTF-16LE code units. */
  utf16(n: number): string {
    const raw = this.bytesN(n * 2);
    let s = '';
    for (let i = 0; i + 1 < raw.byteLength; i += 2) {
      s += String.fromCharCode(raw[i] | (raw[i + 1] << 8));
    }
    return s;
  }

  /** HWP `WCHAR array` with a leading u16 length (in code units). */
  hwpString(): string {
    const len = this.u16();
    return this.utf16(len);
  }
}

/** Four-char control id as stored in CTRL_HEADER (u32, big-endian chars). */
export function ctrlIdToString(id: number): string {
  return String.fromCharCode((id >>> 24) & 0xff, (id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff);
}
