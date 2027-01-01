/**
 * Drawing object (`HwpDrawItem[]`) → a small EMF metafile.
 *
 * Shapes reach the document the same way Hangul's own metafile charts do:
 * as `image/emf` bytes through the injected `convertImage` hook, which the
 * browser plays back with the docs metafile rasterizer (`./metafile/`) into
 * a PNG. Encoding to EMF rather than painting directly keeps one canvas
 * path, one set of raster caps (pixel budget, record and point limits) and
 * one converter contract for every vector image the importer meets; a host
 * without a canvas (the CLI) draws the simple ones as SVG (`./metafile/svg.ts`).
 *
 * Logical units are HWPUNIT (device = 72000 units per 254 mm), so the
 * metafile's frame is the drawing's displayed size and nothing is rescaled.
 */
import type { HwpArrowHead, HwpDrawItem, HwpDrawText, HwpLineType, HwpPathOp, HwpShapeStroke } from './ir.js';

const HWPUNIT_PER_PX = 75;
/** Thinnest line Hangul draws (and the painter's 1 px floor), half of it. */
const MIN_HALF_LINE = HWPUNIT_PER_PX / 2;
const EMF_SIGNATURE = 0x464d4520;

export interface DrawingEmf {
  bytes: Uint8Array;
  /** Picture size (HWPUNIT): the frame plus any stroke / arrowhead overhang. */
  width: number;
  height: number;
  /** Where the picture starts in the coordinates of the drawing (HWPUNIT). */
  left: number;
  top: number;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Encode `items` as EMF. `frame` is the object's displayed box (0,0)–(w,h);
 * the picture covers it and whatever the strokes and arrowheads overhang.
 * Without a frame the picture is the drawing's own bounds. Returns
 * `undefined` when nothing would be drawn or the coordinates are unusable.
 */
export function drawingToEmf(items: readonly HwpDrawItem[], frame?: { width: number; height: number }): DrawingEmf | undefined {
  const painted = items.flatMap(withArrowHeads).filter((it) => it.text || (it.path.length > 0 && (it.fill || it.stroke)));
  if (painted.length === 0) return undefined;

  let box: Box | undefined;
  for (const item of painted) {
    // How wide text comes out is not known here; what it is drawn in is, and
    // may come as its path.
    if (item.text && item.path.length === 0) continue;
    const pad = item.stroke ? Math.max(item.stroke.width / 2, MIN_HALF_LINE) : 0;
    const b = pathBounds(item.path);
    if (!b) return undefined;
    box = union(box, { left: b.left - pad, top: b.top - pad, right: b.right + pad, bottom: b.bottom + pad });
  }
  if (!box) return undefined;
  if (frame && frame.width > 0 && frame.height > 0) {
    box = union(box, { left: 0, top: 0, right: frame.width, bottom: frame.height });
  }
  const left = Math.floor(box.left);
  const top = Math.floor(box.top);
  const width = Math.ceil(box.right) - left;
  const height = Math.ceil(box.bottom) - top;
  // Past ±2^31 the int32 records overflow; real shapes are a few 10^5.
  if (!(width > 0 && height > 0 && width < 1e8 && height < 1e8)) return undefined;

  const w = new EmfWriter();
  w.record(19, [2]); // SETPOLYFILLMODE: WINDING (nonzero)
  for (const item of painted) {
    const tx = (x: number) => Math.round(x - left);
    const ty = (y: number) => Math.round(y - top);
    if (item.text) {
      writeText(w, item.text, tx(item.text.x), ty(item.text.y));
      continue;
    }
    if (item.stroke) {
      w.record(95, penRecord(item.stroke));
      w.record(37, [1]);
    } else {
      w.record(37, [0x80000008]); // NULL_PEN
    }
    if (item.fill) {
      w.record(39, [2, 0, colorRef(item.fill), 0]); // CREATEBRUSHINDIRECT: BS_SOLID
      w.record(37, [2]);
    } else {
      w.record(37, [0x80000005]); // NULL_BRUSH
    }
    w.record(59, []); // BEGINPATH
    for (const op of item.path) {
      switch (op[0]) {
        case 'M':
          w.record(27, [tx(op[1]), ty(op[2])]);
          break;
        case 'L':
          w.record(54, [tx(op[1]), ty(op[2])]);
          break;
        case 'C':
          // POLYBEZIERTO: bounds (unused), count, points.
          w.record(5, [0, 0, 0, 0, 3, tx(op[1]), ty(op[2]), tx(op[3]), ty(op[4]), tx(op[5]), ty(op[6])]);
          break;
        case 'Z':
          w.record(61, []); // CLOSEFIGURE
          break;
      }
    }
    w.record(60, []); // ENDPATH
    w.record(item.fill && item.stroke ? 63 : item.fill ? 62 : 64, [0, 0, 0, 0]);
    if (item.stroke) w.record(40, [1]);
    if (item.fill) w.record(40, [2]);
  }
  return { bytes: w.finish(width, height), width, height, left, top };
}

// ── Arrowheads ─────────────────────────────────────────────────────────

/** The item, plus one item per arrowhead on an open stroked path. */
function withArrowHeads(item: HwpDrawItem): HwpDrawItem[] {
  const stroke = item.stroke;
  if (!stroke || (!stroke.startArrow && !stroke.endArrow) || item.path.some((op) => op[0] === 'Z')) return [item];
  const pts = pathPoints(item.path);
  const out: HwpDrawItem[] = [item];
  if (stroke.startArrow) {
    const head = arrowHead(stroke, stroke.startArrow, pts[0], nextDistinct(pts, 0, 1));
    if (head) out.push(head);
  }
  if (stroke.endArrow) {
    const n = pts.length - 1;
    const head = arrowHead(stroke, stroke.endArrow, pts[n], nextDistinct(pts, n, -1));
    if (head) out.push(head);
  }
  return out;
}

function nextDistinct(pts: [number, number][], from: number, step: number): [number, number] | undefined {
  const [x, y] = pts[from] ?? [NaN, NaN];
  for (let i = from + step; i >= 0 && i < pts.length; i += step) {
    if (pts[i][0] !== x || pts[i][1] !== y) return pts[i];
  }
  return undefined;
}

/**
 * Arrowhead with its tip on `tip`, pointing away from `toward`. Sizes follow
 * rhwp (MIT) `renderer/arrow.rs`: a unit of max(line width, 3.84 px),
 * length 2/4/6 units by size ÷ 3, width 2/4/6 units by size mod 3.
 */
function arrowHead(
  stroke: HwpShapeStroke,
  arrow: HwpArrowHead,
  tip: [number, number] | undefined,
  toward: [number, number] | undefined,
): HwpDrawItem | undefined {
  if (!tip || !toward) return undefined;
  const unit = Math.max(stroke.width, 3.84 * HWPUNIT_PER_PX);
  const length = unit * (2 + 2 * Math.floor(arrow.size / 3));
  const h = (unit * (2 + 2 * (arrow.size % 3))) / 2;
  const dx = toward[0] - tip[0];
  const dy = toward[1] - tip[1];
  const d = Math.hypot(dx, dy);
  if (!(d > 0)) return undefined;
  const ux = dx / d;
  const uy = dy / d;
  // Local (along, across) → page: tip at the origin, base along +along.
  const p = (a: number, c: number): [number, number] => [tip[0] + a * ux - c * uy, tip[1] + a * uy + c * ux];
  let local: HwpPathOp[];
  switch (arrow.style) {
    case 'spear':
      local = [['M', ...p(length, -h)], ['L', ...p(0, 0)], ['L', ...p(length, h)]];
      break;
    case 'concave':
      local = [['M', ...p(0, 0)], ['L', ...p(length, -h)], ['L', ...p(length * 0.7, 0)], ['L', ...p(length, h)], ['Z']];
      break;
    case 'diamond':
      local = [['M', ...p(0, 0)], ['L', ...p(length / 2, -h)], ['L', ...p(length, 0)], ['L', ...p(length / 2, h)], ['Z']];
      break;
    case 'square':
      local = [['M', ...p(0, -h)], ['L', ...p(length, -h)], ['L', ...p(length, h)], ['L', ...p(0, h)], ['Z']];
      break;
    case 'circle': {
      const cx = length / 2;
      const rx = length * 0.4;
      const ry = h * 0.8;
      const k = 0.5522847498307936;
      local = [
        ['M', ...p(cx + rx, 0)],
        ['C', ...p(cx + rx, k * ry), ...p(cx + k * rx, ry), ...p(cx, ry)],
        ['C', ...p(cx - k * rx, ry), ...p(cx - rx, k * ry), ...p(cx - rx, 0)],
        ['C', ...p(cx - rx, -k * ry), ...p(cx - k * rx, -ry), ...p(cx, -ry)],
        ['C', ...p(cx + k * rx, -ry), ...p(cx + rx, -k * ry), ...p(cx + rx, 0)],
        ['Z'],
      ];
      break;
    }
    default:
      local = [['M', ...p(0, 0)], ['L', ...p(length, -h)], ['L', ...p(length, h)], ['Z']];
  }
  const solid: HwpShapeStroke = { color: stroke.color, width: stroke.width, lineType: 'solid' };
  return arrow.filled && arrow.style !== 'spear' ? { path: local, fill: stroke.color, stroke: solid } : { path: local, stroke: solid };
}

// ── Geometry ───────────────────────────────────────────────────────────

function pathPoints(path: readonly HwpPathOp[]): [number, number][] {
  const pts: [number, number][] = [];
  for (const op of path) {
    for (let i = 1; i + 1 < op.length; i += 2) pts.push([op[i] as number, op[i + 1] as number]);
  }
  return pts;
}

/** Bounds of every point including bezier controls (conservative). */
function pathBounds(path: readonly HwpPathOp[]): Box | undefined {
  let box: Box | undefined;
  for (const [x, y] of pathPoints(path)) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
    box = union(box, { left: x, top: y, right: x, bottom: y });
  }
  return box;
}

function union(a: Box | undefined, b: Box): Box {
  if (!a) return { ...b };
  return {
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

// ── EMF encoding ───────────────────────────────────────────────────────

function colorRef(hex: string): number {
  const v = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!v) return 0;
  const n = parseInt(v[1], 16);
  return (((n & 0xff) << 16) | (n & 0xff00) | ((n >>> 16) & 0xff)) >>> 0;
}

/** Dash pattern in multiples of the line width (PS_USERSTYLE entries are scaled by it). */
const DASHES: Partial<Record<HwpLineType, number[]>> = {
  dash: [4, 2],
  dot: [1, 1],
  dashDot: [4, 2, 1, 2],
  dashDotDot: [4, 2, 1, 2, 1, 2],
  longDash: [8, 3],
  circle: [0.01, 2],
};

/** EXTCREATEPEN into handle 1: a geometric pen of the stroke's width, colour and dash. */
function penRecord(stroke: HwpShapeStroke): number[] {
  const width = Math.max(1, Math.round(stroke.width));
  const dash = DASHES[stroke.lineType];
  const PS_GEOMETRIC = 0x10000;
  const PS_ENDCAP_FLAT = 0x200;
  const PS_USERSTYLE = 7;
  // Dots need round caps to show; other dashes keep crisp ends.
  const style = PS_GEOMETRIC | (dash ? PS_USERSTYLE | (stroke.lineType === 'circle' ? 0 : PS_ENDCAP_FLAT) : 0);
  const entries = (dash ?? []).map((m) => Math.max(1, Math.round(m * width)));
  // ih, offBmi, cbBmi, offBits, cbBits, style, width, brushStyle(BS_SOLID), color, hatch, numEntries, entries…
  return [1, 0, 0, 0, 0, style, width, 0, colorRef(stroke.color), 0, entries.length, ...entries];
}

/** Two UTF-16 units a word, padded to `words`. */
function utf16Words(text: string, words = Math.ceil(text.length / 2)): number[] {
  return Array.from({ length: words }, (_, i) => (text.charCodeAt(i * 2) || 0) | ((text.charCodeAt(i * 2 + 1) || 0) << 16));
}

/** One line of text on its baseline, in a font of its own (handle 1). */
function writeText(w: EmfWriter, line: HwpDrawText, x: number, y: number): void {
  // EXTCREATEFONTINDIRECTW: ih, height, width, escapement, orientation, weight, flags, precision, face.
  w.record(82, [1, -Math.round(line.size), 0, 0, 0, line.bold ? 700 : 400, line.italic ? 1 : 0, 0, ...utf16Words((line.font ?? '').slice(0, 31), 16)]);
  w.record(37, [1]);
  w.record(18, [1]); // SETBKMODE: TRANSPARENT
  w.record(24, [colorRef(line.color)]);
  w.record(22, [24 | { left: 0, right: 2, center: 6 }[line.align]]); // SETTEXTALIGN: baseline
  // EXTTEXTOUTW: bounds, graphics mode, scale, reference point, length, offsets, no rectangle.
  w.record(84, [0, 0, 0, 0, 1, 0, 0, x, y, line.text.length, 76, 0, 0, 0, 0, 0, 0, ...utf16Words(line.text)]);
  w.record(40, [1]);
}

class EmfWriter {
  private readonly chunks: number[][] = [];
  private count = 0;

  /** Append a record whose payload is 32-bit words (type and size are added). */
  record(type: number, words: number[]): void {
    this.chunks.push([type, 8 + words.length * 4, ...words]);
    this.count++;
  }

  finish(width: number, height: number): Uint8Array {
    this.record(14, [0, 16, 20]); // EOF: nPalEntries, offPalEntries, nSizeLast
    const HEADER = 88;
    const body = this.chunks.reduce((n, c) => n + c.length * 4, 0);
    const out = new Uint8Array(HEADER + body);
    const dv = new DataView(out.buffer);
    const frameW = Math.max(1, Math.round((width * 2540) / 7200));
    const frameH = Math.max(1, Math.round((height * 2540) / 7200));
    const header = [
      1, HEADER,
      0, 0, width - 1, height - 1, // bounds (device units = HWPUNIT)
      0, 0, frameW, frameH, // frame (0.01 mm)
      EMF_SIGNATURE, 0x10000, out.byteLength, this.count + 1,
      3, // handles (u16) + reserved (u16)
      0, 0, 0, // description, palette
      72000, 72000, 254, 254, // device px, millimetres: 1 device unit = 1 HWPUNIT
    ];
    header.forEach((v, i) => dv.setUint32(i * 4, v >>> 0, true));
    let off = HEADER;
    for (const chunk of this.chunks) {
      for (const v of chunk) {
        dv.setUint32(off, v >>> 0, true);
        off += 4;
      }
    }
    return out;
  }
}
