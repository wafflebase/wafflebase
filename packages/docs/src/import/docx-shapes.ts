/**
 * Diagrams of a DOCX body: shapes anchored to one otherwise empty paragraph
 * that are a drawing together. The document model has no shapes, so they are
 * drawn as one picture, the way the Hangul importer draws its own: as an EMF
 * for the injected converter to rasterize.
 */
import type { ImageData } from '../model/types.js';
import { textEms } from './docx-estimate.js';
import type { DocxFloats, Place } from './docx-floating.js';
import { parseParagraph } from './docx-parser.js';
import type { DocxStyles } from './docx-styles.js';
import { childElements, childNamed, intOr, wAttr, W, own } from './docx-xml.js';
import {
  composeMatrix, countPoints, ellipsePath, linePath, polygonPath, rectPath, transformPath,
  type Matrix, type Point,
} from './hwp/drawing.js';
import type { ImageConverter } from './hwp/hwp-to-document.js';
import { DISPLAYABLE_MIME, toDisplayable } from './hwp/images.js';
import type { HwpArrowHead, HwpDrawItem, HwpDrawText, HwpLineType, HwpPathOp, HwpShapeStroke } from './hwp/ir.js';
import { DEFAULT_HWP_LIMITS } from './hwp/limits.js';
import { drawingToEmf } from './hwp/shape-emf.js';
import { hwpUnitToPx } from './units.js';

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const WPS = 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape';
/** EMUs per HWPUNIT, the unit drawings are encoded in. */
const EMU = 127;
const UNITS_PER_PX = 75;

/** The file is untrusted; see `HwpLimits` for the caps on what is drawn. */
const MAX_SHAPES = 500;
const MAX_TEXT = 20_000;
const MAX_DEPTH = 16;

/** What a paragraph's shapes become. */
export interface Diagram {
  image: ImageData;
  /** How many page breaks of the paragraph come before the drawing. */
  breaksBefore: number;
  place: Place;
}

interface Shape {
  /** Local coordinates (HWPUNIT, from the shape's own corner) to the paragraph's. */
  matrix: Matrix;
  width: number;
  height: number;
  el: Element;
}

const num = (el: Element | null, name: string) => {
  const n = parseFloat(el?.getAttribute(name) ?? '');
  return Number.isFinite(n) ? n : 0;
};

// ── Colours ────────────────────────────────────────────────────────────

const SCHEME: Record<string, string> = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' };
const FALLBACK: Record<string, string> = { dk1: '000000', lt1: 'FFFFFF', dk2: '44546A', lt2: 'E7E6E6' };

class Theme {
  private readonly scheme: Element | null;
  private readonly lines: number[];

  constructor(xml: string | undefined) {
    const root = xml ? new DOMParser().parseFromString(xml, 'text/xml').documentElement : null;
    this.scheme = root?.getElementsByTagNameNS(A, 'clrScheme')[0] ?? null;
    this.lines = childElements(root?.getElementsByTagNameNS(A, 'lnStyleLst')[0]).map((ln) => num(ln, 'w'));
  }

  lineWidth(index: number): number {
    return this.lines[index - 1] || [6350, 12700, 19050][index - 1] || 9525;
  }

  /** The colour in a DrawingML colour container, or `undefined`. */
  color(parent: Element | null): string | undefined {
    const el = childElements(parent).find((c) => /^(srgb|scheme|sys|prst)Clr$/.test(c.localName));
    if (!el) return undefined;
    let hex = el.getAttribute(el.localName === 'sysClr' ? 'lastClr' : 'val') ?? '';
    if (el.localName === 'schemeClr') {
      const name = own(SCHEME, hex) ?? hex;
      const entry = childElements(childNamed(this.scheme, name))[0];
      hex = entry?.getAttribute('lastClr') ?? entry?.getAttribute('val') ?? own(FALLBACK, name) ?? '808080';
    } else if (el.localName === 'prstClr') hex = own({ black: '000000', white: 'FFFFFF', red: 'FF0000' }, hex) ?? '808080';
    if (!/^[0-9a-f]{6}$/i.test(hex)) return undefined;
    let rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    for (const mod of childElements(el)) {
      const by = num(mod, 'val') / 100_000;
      if (mod.localName === 'shade' || mod.localName === 'lumMod') rgb = rgb.map((v) => v * by);
      else if (mod.localName === 'tint') rgb = rgb.map((v) => 255 - (255 - v) * by);
      else if (mod.localName === 'lumOff') rgb = rgb.map((v) => v + 255 * by);
      else if (mod.localName === 'alpha' && by < 0.05) return undefined;
    }
    return `#${rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
  }

  /** The first colour of any fill, or `undefined` for none. */
  fill(props: Element | null): string | undefined {
    const fill = childElements(props).find((c) => /Fill$/.test(c.localName));
    if (fill?.localName === 'gradFill') return this.color(childElements(childNamed(fill, 'gsLst'))[0] ?? null);
    if (fill?.localName === 'pattFill') return this.color(childNamed(fill, 'bgClr'));
    return fill?.localName === 'solidFill' ? this.color(fill) : undefined;
  }
}

// ── Geometry ───────────────────────────────────────────────────────────

/** Outline of a preset shape of `w` x `h`; `undefined` for one not known here. */
function presetPath(geometry: Element, w: number, h: number): HwpPathOp[] | undefined {
  const adjust = (index: number, fallback: number, max = 100_000) => {
    const formula = childElements(childNamed(geometry, 'avLst'))[index]?.getAttribute('fmla') ?? '';
    const value = /^val (-?\d+)$/.exec(formula)?.[1];
    return Math.max(0, Math.min(max, intOr(value ?? null, fallback))) / 100_000;
  };
  const closed = (...points: Point[]) => polygonPath([...points, points[0]]);
  const corners: Point[] = [[0, 0], [w, 0], [w, h], [0, h]];
  const short = Math.min(w, h);
  /** An arrow of `length` x `breadth` to the right, for `turn` to put in place. */
  const arrow = (length: number, breadth: number, turn: (x: number, y: number) => Point, both = false) => {
    const shaft = (breadth * (1 - adjust(0, 50_000))) / 2;
    const head = Math.min(short * adjust(1, 50_000, 10_000_000), both ? length / 2 : length);
    const back: Point[] = both
      ? [[head, breadth - shaft], [head, breadth], [0, breadth / 2], [head, 0], [head, shaft]]
      : [[0, breadth - shaft], [0, shaft]];
    const points: Point[] = [[length - head, shaft], [length - head, 0], [length, breadth / 2], [length - head, breadth], [length - head, breadth - shaft], ...back];
    return closed(...points.map(([x, y]) => turn(x, y)));
  };
  switch (geometry.getAttribute('prst')) {
    case 'rect': case 'flowChartProcess':
      return rectPath(corners);
    case 'roundRect': case 'flowChartAlternateProcess':
      return rectPath(corners, adjust(0, 16_667, 50_000) * 100);
    case 'flowChartTerminator':
      return rectPath(corners, 50);
    case 'ellipse': case 'flowChartConnector':
      return ellipsePath([w / 2, h / 2], [w, h / 2], [w / 2, h]);
    case 'triangle':
      return closed([w * adjust(0, 50_000), 0], [w, h], [0, h]);
    case 'rtTriangle':
      return closed([0, 0], [w, h], [0, h]);
    case 'diamond': case 'flowChartDecision':
      return closed([w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]);
    case 'parallelogram': case 'flowChartInputOutput': {
      const slant = Math.min(w, short * adjust(0, 25_000, 10_000_000));
      return closed([slant, 0], [w, 0], [w - slant, h], [0, h]);
    }
    case 'line': case 'straightConnector1':
      return linePath([0, 0], [w, h]);
    case 'bentConnector2':
      return polygonPath([[0, 0], [w, 0], [w, h]]);
    case 'bentConnector3': {
      const x = w * adjust(0, 50_000);
      return polygonPath([[0, 0], [x, 0], [x, h], [w, h]]);
    }
    case 'rightArrow': return arrow(w, h, (x, y) => [x, y]);
    case 'leftArrow': return arrow(w, h, (x, y) => [w - x, y]);
    case 'downArrow': return arrow(h, w, (x, y) => [y, x]);
    case 'upArrow': return arrow(h, w, (x, y) => [y, h - x]);
    case 'leftRightArrow': return arrow(w, h, (x, y) => [x, y], true);
    case 'upDownArrow': return arrow(h, w, (x, y) => [y, x], true);
    default: return undefined;
  }
}

/** The matrix of an `a:xfrm`: turned and flipped about its centre, at its offset. */
function placed(xfrm: Element | null, x: number, y: number, w: number, h: number): Matrix {
  const angle = (num(xfrm, 'rot') / 60_000) * (Math.PI / 180);
  const flip = (name: string) => (['1', 'true'].includes(xfrm?.getAttribute(name) ?? '') ? -1 : 1);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const turn: Matrix = [cos * flip('flipH'), -sin * flip('flipV'), x + w / 2, sin * flip('flipH'), cos * flip('flipV'), y + h / 2];
  return composeMatrix(turn, [1, 0, -w / 2, 0, 1, -h / 2]);
}

/** Collect the shapes in `el`; false when something in it is not a shape. */
function collectShapes(el: Element, outer: Matrix, alone: { w: number; h: number } | undefined, out: Shape[], depth = 0): boolean {
  if (depth > MAX_DEPTH || out.length > MAX_SHAPES) return false;
  const group = el.localName === 'wgp' || el.localName === 'grpSp';
  if (!group && el.localName !== 'wsp') return false;
  const xfrm = childNamed(childNamed(el, group ? 'grpSpPr' : 'spPr'), 'xfrm');
  const off = childNamed(xfrm, 'off');
  const ext = childNamed(xfrm, 'ext');
  // On its own a shape has the place and size of its anchor.
  const [w, h] = alone ? [alone.w, alone.h] : [num(ext, 'cx') / EMU, num(ext, 'cy') / EMU];
  const own = placed(xfrm, alone ? 0 : num(off, 'x') / EMU, alone ? 0 : num(off, 'y') / EMU, w, h);
  const matrix = composeMatrix(outer, own);
  if (!group) {
    out.push({ matrix, width: w, height: h, el });
    return true;
  }
  const from = childNamed(xfrm, 'chOff');
  const size = childNamed(xfrm, 'chExt') ?? ext;
  const [sx, sy] = [(w * EMU) / num(size, 'cx'), (h * EMU) / num(size, 'cy')];
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return false;
  const inner = composeMatrix(matrix, [sx, 0, (-num(from, 'x') / EMU) * sx, 0, sy, (-num(from, 'y') / EMU) * sy]);
  return childElements(el)
    .filter((child) => !/^(cNv|grpSpPr|extLst)/.test(child.localName))
    .every((child) => collectShapes(child, inner, undefined, out, depth + 1));
}

const DASHES: Record<string, HwpLineType> = {
  dash: 'dash', sysDash: 'dash', dot: 'dot', sysDot: 'dot', lgDash: 'longDash',
  dashDot: 'dashDot', lgDashDot: 'dashDot', sysDashDot: 'dashDot', lgDashDotDot: 'dashDotDot', sysDashDotDot: 'dashDotDot',
};
const HEADS: Record<string, HwpArrowHead['style']> = {
  triangle: 'arrow', arrow: 'spear', stealth: 'concave', diamond: 'diamond', oval: 'circle',
};

function strokeOf(props: Element | null, style: Element | null, theme: Theme): HwpShapeStroke | undefined {
  const ln = childNamed(props, 'ln');
  const ref = childNamed(style, 'lnRef');
  const index = num(ref, 'idx');
  if (childNamed(ln, 'noFill')) return undefined;
  const color = theme.fill(ln) ?? (index > 0 ? theme.color(ref) : undefined);
  if (!color) return undefined;
  const width = (ln?.hasAttribute('w') ? num(ln, 'w') : theme.lineWidth(index)) / EMU;
  const stroke: HwpShapeStroke = { color, width, lineType: own(DASHES, childNamed(ln, 'prstDash')?.getAttribute('val')) ?? 'solid' };
  const head = (name: string): HwpArrowHead | undefined => {
    const kind = own(HEADS, childNamed(ln, name)?.getAttribute('type'));
    return kind && { style: kind, filled: true, size: 4 };
  };
  const [start, end] = [head('headEnd'), head('tailEnd')];
  if (start) stroke.startArrow = start;
  if (end) stroke.endArrow = end;
  return stroke;
}

// ── Text ───────────────────────────────────────────────────────────────

/** The text of a shape as lines broken by an estimate of its width. */
function textItems(shape: Shape, content: Element, styles: DocxStyles, color: string): { items: HwpDrawItem[]; text: string } {
  const body = childNamed(shape.el, 'bodyPr');
  const inset = (name: string, fallback: number) => (body?.hasAttribute(name) ? num(body, name) : fallback) / EMU;
  const [left, right] = [inset('lIns', 91_440), inset('rIns', 91_440)];
  const room = Math.max(shape.width - left - right, UNITS_PER_PX);
  const lines: { text: string; pitch: number; item: Omit<HwpDrawText, 'x' | 'y' | 'text'> }[] = [];
  const read: string[] = [];
  for (const p of childElements(content)) {
    if (p.localName !== 'p') continue;
    const { inlines, blockStyle } = parseParagraph(p, { styles });
    const own = (inlines.find((i) => i.text.trim()) ?? inlines[0]).style;
    const size = (own.fontSize ?? 11) * 100;
    const item = {
      size,
      bold: own.bold,
      italic: own.italic,
      color: typeof own.color === 'string' ? own.color : color,
      font: own.fontFamily,
      align: blockStyle.alignment === 'center' || blockStyle.alignment === 'right' ? blockStyle.alignment : 'left' as const,
    };
    const whole = inlines.filter((i) => !i.style.image).map((i) => i.text).join('').replace(/\t/g, '    ');
    if (whole.trim()) read.push(whole.trim());
    const pitch = size * 1.25;
    for (const part of whole.split('\n')) {
      let line = '';
      let used = 0;
      // Words stay whole; CJK text breaks anywhere.
      for (const piece of part.match(/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]|[^\s\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]+|\s+/g) ?? []) {
        const width = textEms(piece) * size;
        if (line.trim() && used + width > room && piece.trim()) {
          lines.push({ text: line.trimEnd(), pitch, item });
          line = '';
          used = 0;
        }
        line += piece;
        used += width;
      }
      lines.push({ text: line, pitch, item });
    }
  }
  const total = lines.reduce((sum, l) => sum + l.pitch, 0);
  const [top, bottom] = [inset('tIns', 45_720), shape.height - inset('bIns', 45_720)];
  const anchor = body?.getAttribute('anchor');
  let y = anchor === 'ctr' ? (top + bottom - total) / 2 : anchor === 'b' ? bottom - total : top;
  const items: HwpDrawItem[] = [];
  for (const { text, pitch, item } of lines) {
    // Word cuts off what does not fit.
    if (text.trim() && y + pitch * 0.8 <= shape.height) {
      const x = item.align === 'center' ? left + room / 2 : item.align === 'right' ? left + room : left;
      const [[, px, py]] = transformPath([['M', x, y + pitch * 0.8]], shape.matrix) as [readonly ['M', number, number]];
      // A word wider than its shape runs over the edge; the picture has room for it.
      const wide = textEms(text) * item.size * 1.3;
      const from = px - (item.align === 'center' ? wide / 2 : item.align === 'right' ? wide : 0);
      const path: HwpPathOp[] = wide > room ? [['M', from, py], ['L', from + wide, py]] : [];
      items.push({ path, text: { ...item, x: px, y: py, text } });
    }
    y += pitch;
  }
  return { items, text: read.join(' ') };
}

// ── Diagrams ───────────────────────────────────────────────────────────

/**
 * `wp:anchor`s of the paragraph's own runs, back to front; `undefined` when
 * the paragraph holds more than drawings, all on one side of its page breaks
 * or between two of them.
 */
function anchorsOf(pEl: Element, styles: DocxStyles): { anchors: Element[]; breaksBefore: number } | undefined {
  const anchors: Element[] = [];
  let breakAfter = false;
  let breaksBefore = 0;
  const { runBase } = styles.paragraph(childNamed(pEl, 'pPr'));
  let shown = true;
  const visit = (el: Element, depth: number): void => {
    if (!shown || depth > 64) return;
    const { localName: name } = el;
    if (['del', 'moveFrom', 'pPr', 'txbxContent'].includes(name)) return;
    if (name === 'AlternateContent') {
      // The shapes are in the newer copy; the older one repeats them as VML.
      const newer = childNamed(el, 'Choice');
      if (newer) visit(newer, depth + 1);
      return;
    }
    if (name === 'r' && el.namespaceURI === W && styles.isHidden(runBase, childNamed(el, 'rPr'))) return;
    if (name === 'anchor') {
      // Drawings on two pages are not one.
      if (breakAfter) shown = false;
      anchors.push(el);
    } else if (name === 'br' && wAttr(el, 'type') === 'page') {
      if (anchors.length > 0) breakAfter = true;
      else breaksBefore += 1;
    }
    else if (['inline', 'pict', 'object', 'br'].includes(name) || (name === 't' && (el.textContent ?? '').trim())) shown = false;
    else for (const child of childElements(el)) visit(child, depth + 1);
  };
  visit(pEl, 0);
  if (!shown || anchors.length === 0) return undefined;
  return { anchors: anchors.sort((a, b) => num(a, 'relativeHeight') - num(b, 'relativeHeight')), breaksBefore };
}

interface Drawing {
  items: HwpDrawItem[];
  text: string;
  /** Top left corner and size, in px. */
  x: number;
  y: number;
  /** All of it lies over the text. */
  over: boolean;
  breaksBefore: number;
}

/** What the shapes of a paragraph draw, if they are a diagram. */
function drawingOf(pEl: Element, styles: DocxStyles, theme: Theme, floats: DocxFloats): Drawing | undefined {
  // Cheap to rule out nearly every paragraph.
  if (pEl.getElementsByTagNameNS(WPS, 'wsp').length < 3) return undefined;
  const own = anchorsOf(pEl, styles);
  if (!own) return undefined;
  const shapes: Shape[] = [];
  let over = true;
  for (const anchor of own.anchors) {
    const place = floats.placeFor(pEl, anchor);
    const drawn = childElements(childNamed(childNamed(anchor, 'graphic'), 'graphicData'))[0];
    // Shapes behind the text frame or underline the text around them.
    if (!place || place.onPage || !drawn || ['1', 'true'].includes(anchor.getAttribute('behindDoc') ?? '')) return undefined;
    if (place.wrap !== 'over') over = false;
    const at: Matrix = [1, 0, place.x * UNITS_PER_PX, 0, 1, place.y * UNITS_PER_PX];
    const size = { w: place.width * UNITS_PER_PX, h: place.height * UNITS_PER_PX };
    if (!collectShapes(drawn, at, size, shapes)) return undefined;
  }
  if (shapes.length < 3 || shapes.length > MAX_SHAPES) return undefined;

  const items: HwpDrawItem[] = [];
  const texts: string[] = [];
  let bare = 0;
  let length = 0;
  for (const shape of shapes) {
    const props = childNamed(shape.el, 'spPr');
    const style = childNamed(shape.el, 'style');
    const geometry = childNamed(props, 'prstGeom');
    const outline = geometry && presetPath(geometry, shape.width, shape.height);
    const content = childNamed(childNamed(shape.el, 'txbx'), 'txbxContent');
    if (!outline || childNamed(props, 'blipFill')) return undefined;
    if (content && (['tbl', 'pict', 'object'].some((name) => content.getElementsByTagNameNS(W, name).length > 0)
      || content.getElementsByTagNameNS(A, 'blip').length > 0)) return undefined;
    const path = transformPath(outline, shape.matrix);
    const open = !path.some((op) => op[0] === 'Z');
    const ref = childNamed(style, 'fillRef');
    const painted = childElements(props).some((c) => /Fill$/.test(c.localName));
    const fill = open ? undefined : painted ? theme.fill(props) : num(ref, 'idx') > 0 ? theme.color(ref) : undefined;
    const stroke = strokeOf(props, style, theme);
    if (fill || stroke) items.push({ path, ...(fill && { fill }), ...(stroke && { stroke }) });
    length += content?.textContent?.length ?? 0;
    if (length > MAX_TEXT) return undefined;
    const text = content && textItems(shape, content, styles, theme.color(childNamed(style, 'fontRef')) ?? '#000000');
    if (text?.text) {
      // Text is only ever drawn level.
      const [xx, xy, , yx, yy] = shape.matrix;
      if (xx <= 0 || yy <= 0 || Math.abs(xy) > xx * 0.01 || Math.abs(yx) > yy * 0.01) return undefined;
      // The picture has room for the whole shape, painted or not.
      items.push(...text.items.map((item) => ({ ...item, path: [...path, ...item.path] })));
      texts.push(text.text);
    } else if (fill || stroke) bare++;
  }
  // Boxes of text are read as text; it takes shapes around them to make a drawing.
  if (bare < 2) return undefined;

  const xs: number[] = [];
  const ys: number[] = [];
  for (const { path } of items) {
    for (const op of path) for (let i = 1; i + 1 < op.length; i += 2) { xs.push(op[i] as number); ys.push(op[i + 1] as number); }
  }
  const low = (values: number[]) => values.reduce((a, b) => Math.min(a, b), Infinity) / UNITS_PER_PX;
  return { items, text: texts.join('\n'), x: low(xs), y: low(ys), over, breaksBefore: own.breaksBefore };
}

/** Draw and upload every diagram among the block elements of the body. */
export async function loadDiagrams(
  body: Iterable<Element>,
  parts: { styles: DocxStyles; theme: string | undefined; floats: DocxFloats },
  io: {
    convertImage: ImageConverter | undefined;
    upload: (blob: Blob, filename: string) => Promise<string>;
    onSkipped: (() => void) | undefined;
  },
): Promise<Map<Element, Diagram>> {
  const out = new Map<Element, Diagram>();
  const theme = new Theme(parts.theme);
  const limits = DEFAULT_HWP_LIMITS;
  let [count, bytes, pixels] = [0, 0, 0];
  for (const el of body) {
    if (el.localName !== 'p') continue;
    const drawing = drawingOf(el, parts.styles, theme, parts.floats);
    if (!drawing) continue;
    // Every attempt counts, so that building them is bounded too; bytes and
    // pixels only where the diagram is drawn.
    count += 1;
    const emf = count <= limits.maxDrawings && countPoints(drawing.items) <= limits.maxDrawingPoints
      ? drawingToEmf(drawing.items) : undefined;
    const [width, height] = [hwpUnitToPx(emf?.width ?? 0), hwpUnitToPx(emf?.height ?? 0)];
    const affordable = !!emf && bytes + emf.bytes.byteLength <= limits.maxDrawingBytes
      && pixels + width * height <= limits.maxDrawingPixels;
    if (affordable) {
      bytes += emf.bytes.byteLength;
      pixels += width * height;
    }
    const image = affordable ? await toDisplayable(emf.bytes, io.convertImage).catch(() => undefined) : undefined;
    if (!image) {
      io.onSkipped?.();
      continue;
    }
    const blob = new Blob([image.bytes as BlobPart], { type: DISPLAYABLE_MIME[image.kind]! });
    const src = await io.upload(blob, `diagram-${out.size + 1}.${image.kind}`);
    const scale = parts.floats.fit(el, width, height);
    const shown = { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
    out.set(el, {
      breaksBefore: drawing.breaksBefore,
      image: { src, ...shown, ...(drawing.text && { alt: drawing.text }) },
      place: { x: drawing.x, y: drawing.y, onPage: false, wrap: 'over', floats: drawing.over && scale === 1, ...shown },
    });
  }
  return out;
}
