/**
 * HWP 3.x drawing objects (그리기 개체, picture type 3). The picture's extra
 * data holds a frame header and a sibling/child tree of objects. Each object
 * has a common header (size, position in the picture frame, line and fill
 * attributes, an optional rotation parallelogram) and a per-type detail
 * block. Simple objects (line, rectangle, ellipse, polygon, curve, an empty
 * text box) are decoded into `HwpShape.drawing` paths in the picture
 * frame's coordinates, like the HWP 5.0 and HWPX readers do; text-box text
 * is recovered and flattened by the mapper.
 *
 * Record layouts and the colour / line / fill rules are ported from rhwp
 * (MIT), `src/parser/hwp3/drawing.rs` and `drawing/shape_mapping.rs`.
 */
import {
  curvePath,
  ellipsePath,
  hasExtent,
  linePath,
  polygonPath,
  rectPath,
  strokeFromAttr,
  transformPath,
  type Matrix,
  type Point,
} from '../drawing.js';
import { checkDepth, HwpImportError } from '../limits.js';
import { colorRefToHex } from '../ir.js';
import type { HwpControl, HwpDrawItem, HwpParagraph, HwpPathOp, HwpShape } from '../ir.js';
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

/** Basic-attribute option bits (spec 표 69). */
const OPT_ROUND = 1 << 0;
const OPT_SEMICIRCLE = 1 << 2;
const OPT_GRADIENT = 1 << 16;
const OPT_ROTATION = 1 << 17;
const OPT_BITMAP = 1 << 18;

/**
 * "No colour" marker. Not black (0x000000): on a line it means no outline,
 * on a plain rectangle no fill (rhwp `hwp3_uses_no_line_marker`,
 * `hwp3_rectangle_uses_no_fill_marker`).
 */
const NO_COLOR = 0x1000_0000;

export interface Hwp3Drawing {
  shapeType: string;
  textParagraphs?: HwpParagraph[];
  children?: HwpControl[];
  drawing?: HwpDrawItem[];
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
      const out: Hwp3Drawing = { shapeType: root.shapeType };
      if (root.textParagraphs) out.textParagraphs = root.textParagraphs;
      if (root.children) out.children = root.children;
      if (root.drawing) out.drawing = root.drawing;
      return out;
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

/** Common header fields the geometry needs (raw HWP 3.x units unless noted). */
interface ObjectHeader {
  type: number;
  width: number;
  height: number;
  absX: number;
  absY: number;
  lineStyle: number;
  arrowEnd: number;
  arrowStart: number;
  lineColor: number;
  lineWidth: number;
  fillColor: number;
  patternType: number;
  options: number;
  /** Rotation parallelogram: three corners (x0, y0, x1, y1, x2, y2). */
  parallelogram?: number[];
  /** Gradient start / end colours (COLORREF). */
  gradient?: [number, number];
}

/** Per-type detail data the geometry needs. */
interface ObjectDetail {
  /** Line: bit 0 / 1 flip the end points horizontally / vertically. */
  shapeInfo?: number;
  /** Polygon / curve points; `null` when over the point cap. */
  points?: Point[] | null;
}

function readHeader(r: Hwp3Reader): { header: ObjectHeader; headerLength: number; connection: number } {
  const headerLength = r.u32();
  const type = r.u16();
  const connection = r.u16();
  r.skip(8); // relative position
  const width = r.u32();
  const height = r.u32();
  const absX = r.u32();
  const absY = r.u32();
  r.skip(16); // bounds (line-width overhang included)
  const header: ObjectHeader = {
    type,
    width,
    height,
    absX,
    absY,
    lineStyle: r.u32(),
    arrowEnd: r.u32(),
    arrowStart: r.u32(),
    lineColor: r.u32(),
    lineWidth: r.u32(),
    fillColor: r.u32(),
    patternType: r.u32(),
    options: 0,
  };
  r.u32(); // pattern colour
  r.skip(8); // text-box margins
  header.options = r.u32();
  if (header.options & OPT_ROTATION) {
    r.skip(8); // rotation centre
    header.parallelogram = [r.i32(), r.i32(), r.i32(), r.i32(), r.i32(), r.i32()];
  }
  if (header.options & OPT_GRADIENT) {
    header.gradient = [r.u32(), r.u32()];
    r.skip(20); // kind, angle, centre, step
  }
  if (header.options & OPT_BITMAP) r.skip(16 + 261 + 1);
  return { header, headerLength, connection };
}

/**
 * `count` points of `stride` bytes each. The count is untrusted: past the
 * bytes present the data is truncated (`Hwp3Eof`), past `maxPoints` the
 * geometry is skipped (`null`) but the stream stays aligned.
 */
function readPoints(r: Hwp3Reader, count: number, stride: number, maxPoints: number): Point[] | null {
  if (count * stride > r.remaining) throw new Hwp3Eof();
  if (count > maxPoints) {
    r.skip(count * stride);
    return null;
  }
  const points: Point[] = [];
  for (let i = 0; i < count; i++) points.push([r.i32() * HWP3_UNIT, r.i32() * HWP3_UNIT]);
  return points;
}

function parseObject(r: Hwp3Reader, st: Hwp3State, depth: number): { shape: HwpShape; connection: number } {
  const start = r.pos;
  const { header, headerLength, connection } = readHeader(r);
  const { type } = header;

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

  const maxPoints = st.ctx.limits.maxDrawingPoints;
  const detail: ObjectDetail = {};
  switch (type) {
    case 0:
    case 2:
    case 3:
      r.skip(8);
      break;
    case 1:
    case 4:
      r.u32();
      detail.shapeInfo = r.u32();
      r.u32();
      break;
    case 5:
    case 7: {
      r.u32();
      const count = r.u32();
      r.u32();
      detail.points = readPoints(r, count, 8, maxPoints);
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
      if (count * 9 > r.remaining) throw new Hwp3Eof();
      // Points, then one line attribute byte per point. An extended
      // curve's points are not drawn (see `localPath`).
      const points = readPoints(r, count, 8, maxPoints);
      if (type === 11) detail.points = points;
      r.skip(count);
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
    width: header.width * HWP3_UNIT,
    height: header.height * HWP3_UNIT,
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
  if (!shape.textParagraphs) {
    const drawing = decodeDrawing(header, detail);
    if (drawing) shape.drawing = drawing;
  }
  return { shape, connection };
}

// ── Geometry ───────────────────────────────────────────────────────────

/**
 * Object box (HWPUNIT, 0..width × 0..height) → picture frame. `absX/absY`
 * already include every parent container's offset; the rotation
 * parallelogram, when present, holds the object's three displayed corners
 * relative to that position (rhwp `map_to_shape_object`).
 */
function objectMatrix(h: ObjectHeader): Matrix {
  const tx = h.absX * HWP3_UNIT;
  const ty = h.absY * HWP3_UNIT;
  const p = h.parallelogram;
  if (!p || h.width <= 0 || h.height <= 0) return [1, 0, tx, 0, 1, ty];
  let a = (p[2] - p[0]) / h.width;
  const c = (p[3] - p[1]) / h.width;
  const b = (p[4] - p[2]) / h.height;
  let d = (p[5] - p[3]) / h.height;
  // An all-zero parallelogram (never rotated) would collapse the shape.
  if (Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d)) < 1e-9) return [1, 0, tx, 0, 1, ty];
  // An axis-aligned line already has its true end points from its size;
  // a stale parallelogram scale would change its length (rhwp, as Hangul).
  if (h.type === 1 && b === 0 && c === 0 && a >= 0 && d >= 0) {
    if (a > 0) a = 1;
    if (d > 0) d = 1;
  }
  return [a, b, tx + p[0] * HWP3_UNIT, c, d, ty + p[1] * HWP3_UNIT];
}

/** Object-local path (HWPUNIT), or `undefined` for kinds that are not drawn. */
function localPath(h: ObjectHeader, detail: ObjectDetail): HwpPathOp[] | undefined {
  const w = h.width * HWP3_UNIT;
  const hh = h.height * HWP3_UNIT;
  switch (h.type) {
    case 1: {
      const info = detail.shapeInfo ?? 0;
      const flipX = (info & 1) !== 0;
      const flipY = (info & 2) !== 0;
      return linePath([flipX ? w : 0, flipY ? hh : 0], [flipX ? 0 : w, flipY ? 0 : hh]);
    }
    case 2:
    case 6: {
      // An empty text box is drawn as its frame (rhwp maps it to a rectangle).
      const round = h.options & OPT_SEMICIRCLE ? 50 : h.options & OPT_ROUND ? 10 : 0;
      return rectPath(
        [
          [0, 0],
          [w, 0],
          [w, hh],
          [0, hh],
        ],
        round,
      );
    }
    case 3:
    case 8:
      return ellipsePath([w / 2, hh / 2], [w / 2, 0], [w, hh / 2]);
    case 5:
    case 11:
      return detail.points ? polygonPath(detail.points) : undefined;
    case 7:
      return detail.points ? curvePath(detail.points, detail.points.map(() => 1)) : undefined;
    default:
      // Containers hold no geometry; arcs and extended curves carry too
      // little in their records to place (rhwp draws them empty too).
      return undefined;
  }
}

/** HWP 3.x line style → HWP's packed line attribute (type + arrowheads). */
function lineAttr(h: ObjectHeader): number {
  if (h.lineColor === NO_COLOR) return 0;
  let attr = h.lineStyle >>> 0;
  const type = attr & 0x3f;
  // Style 0 with a width is drawn solid by Hangul; style 2 is HWP 5.0's dot.
  if (type === 0 && h.lineWidth > 0) attr |= 0x01;
  else if (type === 2) attr = (attr & ~0x3f) | 0x03;
  const arrows =
    ((h.arrowStart & 0x3f) << 10) |
    ((h.arrowEnd & 0x3f) << 16) |
    (h.arrowStart !== 0 ? 1 << 30 : 0) |
    (h.arrowEnd !== 0 ? 1 << 31 : 0);
  return (attr | arrows) >>> 0;
}

/** Per-channel mean of two COLORREFs. */
function mixColors(a: number, b: number): number {
  let out = 0;
  for (const shift of [0, 8, 16]) out |= Math.round((((a >>> shift) & 0xff) + ((b >>> shift) & 0xff)) / 2) << shift;
  return out;
}

/**
 * Face colour. A plain rectangle's "no colour" marker is no fill; any
 * other set high byte with a black RGB is Hangul's default white face
 * (text boxes). A gradient (which overrides the face colour) paints the
 * mean of its two colours: HWP 3.x clip art shades almost every face with
 * a white-to-colour gradient, and its start colour alone would turn the
 * whole picture white.
 */
function fillColor(h: ObjectHeader): string | undefined {
  if (h.type === 1) return undefined;
  if (h.gradient) return colorRefToHex(mixColors(h.gradient[0], h.gradient[1]));
  if (h.type === 2 && h.fillColor === NO_COLOR && h.patternType === 0) return undefined;
  const rgb = h.fillColor & 0xffffff;
  return colorRefToHex(h.fillColor >>> 24 !== 0 && rgb === 0 ? 0xffffff : rgb);
}

function decodeDrawing(h: ObjectHeader, detail: ObjectDetail): HwpDrawItem[] | undefined {
  const local = localPath(h, detail);
  if (!local || !hasExtent(local)) return undefined;
  const width = Math.min(h.lineWidth, 0x7fff_ffff / HWP3_UNIT) * HWP3_UNIT;
  const stroke = strokeFromAttr(lineAttr(h), colorRefToHex(h.lineColor & 0xffffff), width);
  // Like the HWP 5.0 reader (and rhwp), everything but a line is filled.
  const fill = fillColor(h);
  if (!stroke && !fill) return undefined;
  const item: HwpDrawItem = { path: transformPath(local, objectMatrix(h)) };
  if (fill) item.fill = fill;
  if (stroke) item.stroke = stroke;
  return [item];
}
