/**
 * HWP 3.x fixed-size records: document info, summary, char shape, para
 * shape, style. Layouts ported from rhwp (MIT), `src/parser/hwp3/records.rs`.
 *
 * Units: HWP 3.x lengths are `hunit` = 1/1800 inch; HWPUNIT = 1/7200 inch,
 * so every length is multiplied by 4. Font sizes are hunits too
 * (250 = 10 pt → ×4 = 1000 in 1/100 pt).
 */
import {
  perLang,
  type HwpAlign,
  type HwpBorderFill,
  type HwpCharShape,
  type HwpParaShape,
  type PerLang,
} from '../ir.js';
import { decodeKchar } from './hchar.js';
import type { Hwp3Reader } from './reader.js';

export const HWP3_UNIT = 4;

export const DOC_INFO_SIZE = 128;
export const DOC_SUMMARY_SIZE = 1008;
export const CHAR_SHAPE_SIZE = 31;
export const PARA_SHAPE_SIZE = 187;
export const STYLE_SIZE = 20 + CHAR_SHAPE_SIZE + PARA_SHAPE_SIZE;
export const LINE_INFO_SIZE = 14;
export const FONT_NAME_SIZE = 40;

export interface Hwp3DocInfo {
  paperDirection: number;
  paperLength: number;
  paperWidth: number;
  topMargin: number;
  bottomMargin: number;
  leftMargin: number;
  rightMargin: number;
  headerLength: number;
  footerLength: number;
  bindingMargin: number;
  encrypted: number;
  compressed: number;
  infoBlockLength: number;
}

export function readDocInfo(r: Hwp3Reader): Hwp3DocInfo {
  r.skip(4); // cursor paragraph / position
  r.u8(); // paper kind
  const paperDirection = r.u8();
  const paperLength = r.u16();
  const paperWidth = r.u16();
  const topMargin = r.u16();
  const bottomMargin = r.u16();
  const leftMargin = r.u16();
  const rightMargin = r.u16();
  const headerLength = r.u16();
  const footerLength = r.u16();
  const bindingMargin = r.u16();
  r.skip(4 + 2 + 2); // doc protected, reserved flags, link page/footnote numbers
  r.skip(40 + 24); // linked print file, description
  const encrypted = r.u16();
  r.skip(2 + 2 + 2 + 2 + 2 + 2 + 1 + 1); // page/footnote numbering & footnote layout
  r.skip(2 * 4 + 2); // page border margins, border type
  r.skip(2); // hide empty line, move frame
  const compressed = r.u8();
  r.u8(); // sub revision
  const infoBlockLength = r.u16();
  return {
    paperDirection,
    paperLength,
    paperWidth,
    topMargin,
    bottomMargin,
    leftMargin,
    rightMargin,
    headerLength,
    footerLength,
    bindingMargin,
    encrypted,
    compressed,
    infoBlockLength,
  };
}

export interface Hwp3DocSummary {
  title: string;
  subject: string;
  author: string;
  date: string;
  keywords: string[];
  etc: string[];
}

export function readDocSummary(r: Hwp3Reader): Hwp3DocSummary {
  const field = () => decodeKchar(r.bytesN(112));
  const title = field();
  const subject = field();
  const author = field();
  const date = field();
  const keywords = [field(), field()];
  const etc = [field(), field(), field()];
  return { title, subject, author, date, keywords, etc };
}

export interface Hwp3CharShapeRaw {
  size: number;
  fontIndices: number[];
  ratios: number[];
  spacings: number[];
  shadeColor: number;
  textColor: number;
  shadeRatio: number;
  attr: number;
}

export function readCharShape(r: Hwp3Reader): Hwp3CharShapeRaw {
  const size = r.u16();
  const fontIndices = Array.from(r.bytesN(7));
  const ratios = Array.from(r.bytesN(7));
  const spacings = Array.from(r.bytesN(7), (b) => (b >= 0x80 ? b - 0x100 : b));
  const shadeColor = r.u8();
  const textColor = r.u8();
  const shadeRatio = r.u8();
  const attr = r.u8();
  r.skip(4);
  return { size, fontIndices, ratios, spacings, shadeColor, textColor, shadeRatio, attr };
}

export interface Hwp3ParaShapeRaw {
  leftMargin: number;
  rightMargin: number;
  indent: number;
  lineSpacing: number;
  marginBottom: number;
  align: number;
  shadeRatio: number;
  border: number;
  marginTop: number;
}

export function readParaShape(r: Hwp3Reader): Hwp3ParaShapeRaw {
  const leftMargin = r.u16();
  const rightMargin = r.u16();
  const indent = r.i16();
  const lineSpacing = r.u16();
  const marginBottom = r.u16();
  r.u8(); // word spacing
  const align = r.u8();
  r.skip(40 * 4); // tab stops (type, leader, position)
  r.skip(8); // column definition
  const shadeRatio = r.u8();
  const border = r.u8();
  r.u8(); // border connection
  const marginTop = r.u16();
  r.skip(2);
  return { leftMargin, rightMargin, indent, lineSpacing, marginBottom, align, shadeRatio, border, marginTop };
}

/** HWP 3.x 8-colour palette (char colour, cell colour). */
const PALETTE: [number, number, number][] = [
  [0, 0, 0],
  [0, 0, 255],
  [0, 255, 0],
  [0, 255, 255],
  [255, 0, 0],
  [255, 0, 255],
  [255, 255, 0],
  [255, 255, 255],
];

function hex(rgb: [number, number, number]): string {
  return `#${rgb.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Blend palette colour `index` over white by `ratio` percent (ported from
 * rhwp (MIT)). Char shading and table cells round differently in Hancom's
 * own conversions; `cell` selects the table-cell variant.
 */
export function paletteShade(index: number, ratio: number, cell = false): string {
  const base = PALETTE[index] ?? PALETTE[0];
  const r = Math.min(100, ratio);
  const blend = cell
    ? (c: number) => 255 - Math.floor(((255 - c) * r) / 100)
    : (c: number) => Math.floor((c * r + 255 * (100 - r)) / 100);
  return hex(base.map(blend) as [number, number, number]);
}

export function paletteColor(index: number): string | undefined {
  if (index <= 0 || index >= PALETTE.length) return undefined;
  return hex(PALETTE[index]);
}

function perLangOf(values: number[], fallback: number): PerLang<number> {
  const out = perLang(fallback);
  for (let i = 0; i < 7; i++) out[i] = values[i] ?? fallback;
  return out;
}

/** HWP 3.x char shape → IR (attr bits ported from rhwp (MIT)). */
export function toIrCharShape(raw: Hwp3CharShapeRaw, fontCounts: number[]): HwpCharShape {
  const fontIds = perLangOf(raw.fontIndices, 0);
  for (let i = 0; i < 7; i++) {
    if (fontIds[i] >= (fontCounts[i] ?? 0)) fontIds[i] = 0;
  }
  const ratios = perLangOf(raw.ratios, 100);
  for (let i = 0; i < 7; i++) if (ratios[i] === 0) ratios[i] = 100;
  return {
    fontIds,
    ratios,
    spacings: perLangOf(raw.spacings, 0),
    relSizes: perLang(100),
    height: raw.size * HWP3_UNIT,
    italic: (raw.attr & 0x01) !== 0,
    bold: (raw.attr & 0x02) !== 0,
    underline: (raw.attr & 0x04) !== 0 ? 'bottom' : 'none',
    underlineShape: 'solid',
    strike: false,
    strikeShape: 'solid',
    outline: (raw.attr & 0x08) !== 0,
    shadow: (raw.attr & 0x10) !== 0,
    superscript: (raw.attr & 0x20) !== 0,
    subscript: (raw.attr & 0x40) !== 0,
    emboss: false,
    engrave: false,
    color: paletteColor(raw.textColor),
    shadeColor: raw.shadeRatio > 0 ? paletteShade(raw.shadeColor, raw.shadeRatio) : undefined,
  };
}

const ALIGN: Record<number, HwpAlign> = {
  0: 'justify',
  1: 'left',
  2: 'right',
  3: 'center',
  4: 'distribute',
  5: 'divide',
  6: 'justify',
  7: 'divide',
};

/**
 * HWP 3.x para shape → IR. HWP 3.x keeps `leftMargin` as the body-line
 * position and a negative indent pulls the first line left; HWP 5.0 (and so
 * the IR, which follows it) puts the margin at the first line for hanging
 * indents — same normalisation as rhwp (MIT).
 */
export function toIrParaShape(raw: Hwp3ParaShapeRaw, borderFillId?: number): HwpParaShape {
  const firstLineMargin = raw.indent < 0 ? Math.max(0, raw.leftMargin + raw.indent) : raw.leftMargin;
  const fixed = (raw.lineSpacing & 0x8000) !== 0;
  const percent = raw.lineSpacing || 100;
  const shape: HwpParaShape = {
    align: ALIGN[raw.align] ?? 'justify',
    marginLeft: firstLineMargin * HWP3_UNIT,
    marginRight: raw.rightMargin * HWP3_UNIT,
    indent: raw.indent * HWP3_UNIT,
    spacingBefore: raw.marginTop * HWP3_UNIT,
    spacingAfter: raw.marginBottom * HWP3_UNIT,
    lineSpacingType: fixed ? 'fixed' : 'percent',
    lineSpacing: fixed ? (raw.lineSpacing & 0x7fff) * HWP3_UNIT : percent,
    headingType: 'none',
    headingLevel: 0,
  };
  // HWP 3.x has no field for it; Hangul's own conversion goes by the alignment
  // (rhwp, checked against files saved by Hangul 2022).
  if (shape.align === 'justify' || raw.align === 7) shape.breakHangul = true;
  if (borderFillId !== undefined) shape.borderFillId = borderFillId;
  return shape;
}

/** Paragraph shading → border fill (ported from rhwp (MIT)); undefined when none. */
export function paraShadeFill(raw: Hwp3ParaShapeRaw): HwpBorderFill | undefined {
  if (raw.shadeRatio === 0) return undefined;
  const gray = Math.floor((255 * (100 - Math.min(100, raw.shadeRatio))) / 100);
  const none = { type: 'none' as const, widthMm: 0.1 };
  return {
    left: none,
    right: none,
    top: none,
    bottom: none,
    fillColor: hex([gray, gray, gray]),
  };
}

/** Structural-equality interning for the IR shape tables. */
export class Interner<T> {
  readonly items: T[] = [];
  private readonly index = new Map<string, number>();

  intern(item: T): number {
    const key = JSON.stringify(item);
    const hit = this.index.get(key);
    if (hit !== undefined) return hit;
    const id = this.items.length;
    this.items.push(item);
    this.index.set(key, id);
    return id;
  }
}
