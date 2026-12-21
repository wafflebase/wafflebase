/**
 * HWP 3.x drawing objects (그리기 개체, picture type 3). The picture's extra
 * data holds a frame header and a sibling/child tree of objects. We only
 * recover the structure and the text of text boxes; geometry and styling are
 * left to the mapper's "shape dropped / text flattened" policy.
 *
 * Record layouts ported from rhwp (MIT), `src/parser/hwp3/drawing.rs`.
 */
import { checkDepth, HwpImportError } from '../limits.js';
import type { HwpControl, HwpParagraph, HwpShape } from '../ir.js';
import { parseParagraphList, type Hwp3State } from './paragraph.js';
import { HWP3_UNIT } from './records.js';
import { Hwp3Eof, Hwp3Reader } from './reader.js';

const SHAPE_TYPES: Record<number, string> = {
  0: 'container',
  1: 'line',
  2: 'rect',
  3: 'ellipse',
  4: 'arc',
  5: 'polygon',
  6: 'textBox',
  7: 'curve',
  8: 'ellipse',
  9: 'arc',
  10: 'curve',
  11: 'polygon',
};

const FRAME_HEADER_SIZE = 28;
const HYPERTEXT_INFO_SIZE = 4 + 256 + 32 + 325 + 1 + 3;
const MAX_HEADER_SKIP = 64 * 1024;

export interface Hwp3Drawing {
  shapeType: string;
  textParagraphs?: HwpParagraph[];
  children?: HwpControl[];
}

/** Parse a drawing-object tree; `null` when the data is unreadable. */
export function parseDrawing(data: Uint8Array, st: Hwp3State, depth: number): Hwp3Drawing | null {
  const r = new Hwp3Reader(data);
  try {
    const headerLength = r.u32();
    r.skip(FRAME_HEADER_SIZE - 4);
    if (headerLength > 24) r.skip(HYPERTEXT_INFO_SIZE);
    const roots = parseShapeList(r, st, depth + 1);
    if (roots.length === 1) {
      const [root] = roots;
      return { shapeType: root.shapeType, textParagraphs: root.textParagraphs, children: root.children };
    }
    return { shapeType: 'container', children: roots };
  } catch (err) {
    if (err instanceof HwpImportError) throw err;
    if (err instanceof Hwp3Eof) return null;
    throw err;
  }
}

function parseShapeList(r: Hwp3Reader, st: Hwp3State, depth: number): HwpShape[] {
  checkDepth(st.ctx, depth);
  const list: HwpShape[] = [];
  for (;;) {
    const { shape, connection } = parseObject(r, st, depth);
    if (connection & 0x02) {
      const children = parseShapeList(r, st, depth + 1);
      if (shape.shapeType === 'container') shape.children = children;
    }
    list.push(shape);
    if (!(connection & 0x01)) return list;
  }
}

function parseObject(r: Hwp3Reader, st: Hwp3State, depth: number): { shape: HwpShape; connection: number } {
  const start = r.pos;
  const headerLength = r.u32();
  const type = r.u16();
  const connection = r.u16();
  r.skip(8); // relative position
  const width = r.u32();
  const height = r.u32();
  r.skip(8 + 16); // absolute position, bounds
  r.skip(4 * 10); // basic attributes before options
  const options = r.u32();
  if (options & (1 << 17)) r.skip(32); // rotation
  if (options & (1 << 16)) r.skip(28); // gradient
  if (options & (1 << 18)) r.skip(16 + 261 + 1); // bitmap pattern

  let textList: Uint8Array | undefined;
  // Declared header longer than the flag-derived size: the surplus is
  // usually an optional text-box block ([info1 len][info2 len][list]).
  const declaredEnd = start + 4 + headerLength;
  if (declaredEnd > r.pos && declaredEnd - r.pos <= MAX_HEADER_SKIP && declaredEnd <= r.length) {
    const surplus = declaredEnd - r.pos;
    let recovered = false;
    if (type !== 6 && surplus >= 8) {
      const info1 = r.u32();
      const info2 = r.u32();
      if (info1 + info2 === surplus - 8 && info2 > 0) {
        r.skip(info1);
        textList = r.bytesN(info2);
        recovered = true;
      }
    }
    if (!recovered) r.pos = declaredEnd;
  }

  switch (type) {
    case 0:
    case 2:
    case 3:
      r.skip(8);
      break;
    case 1:
    case 4:
      r.skip(12);
      break;
    case 5:
    case 7: {
      r.u32();
      const count = r.u32();
      r.u32();
      r.skip(count * 8);
      break;
    }
    case 6: {
      r.u32(); // info1 length (not skipped, as in rhwp)
      const info2 = r.u32();
      textList = r.bytesN(info2);
      break;
    }
    case 8:
      r.skip(24);
      break;
    case 9:
      break;
    case 10:
    case 11: {
      r.u32();
      const count = r.u32();
      r.u32();
      r.skip(count * 9);
      break;
    }
    default: {
      r.skip(r.u32());
      r.skip(r.u32());
    }
  }

  const shape: HwpShape = {
    kind: 'shape',
    shapeType: SHAPE_TYPES[type] ?? 'unknown',
    width: width * HWP3_UNIT,
    height: height * HWP3_UNIT,
    placement: 'inline',
  };
  if (textList && textList.byteLength > 0) {
    const paragraphs: HwpParagraph[] = [];
    try {
      parseParagraphList(new Hwp3Reader(textList), st, depth + 1, paragraphs);
    } catch (err) {
      if (!(err instanceof Hwp3Eof)) throw err;
    }
    if (paragraphs.length > 0) shape.textParagraphs = paragraphs;
  }
  return { shape, connection };
}
