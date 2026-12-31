/**
 * HWP 5.0 DocInfo stream → IR reference tables (fonts, border fills, char
 * and para shapes, styles, numberings, bullets) plus the BinData catalogue.
 *
 * Every field that later HWP versions appended is read through
 * `ByteReader`, which yields 0 past the end of a record, and guarded by
 * `remaining` where 0 would be a wrong default.
 *
 * Reference: Hancom "한글 문서 파일 구조 5.0" rev 1.3, §4.2.
 * Field layouts ported from rhwp (MIT) `src/parser/doc_info.rs` (which
 * corrects several spec errata against real files: interleaved border
 * lines, border line type 0 = none, numbering format bits).
 */
import {
  colorRefToHex,
  emptyFontFaces,
  hwpTabStop,
  type HwpTabDef,
  perLang,
  type HwpAlign,
  type HwpBorder,
  type HwpBorderFill,
  type HwpBullet,
  type HwpCharShape,
  type HwpFontFace,
  type HwpLineType,
  type HwpNumberFormat,
  type HwpNumbering,
  type HwpNumberingLevel,
  type HwpParaShape,
  type HwpStyle,
  type PerLang,
} from '../ir.js';
import { MAX_TAB_STOPS, type TabStop } from '../../../model/tab-stops.js';
import { ByteReader, TAG, type HwpRecord } from './records.js';

export interface Hwp5BinEntry {
  /** 1-based position among BIN_DATA records (key into `HwpDocument.binData`). */
  id: number;
  kind: 'link' | 'embedding' | 'storage';
  /** Storage id naming the stream `BinData/BIN%04X.<ext>`. */
  storageId: number;
  /** Extension as declared (original case). */
  ext: string;
  /** 'default' follows the FileHeader compress flag. */
  compression: 'default' | 'compress' | 'none';
  linkPath?: string;
}

export interface Hwp5DocInfo {
  fontFaces: PerLang<HwpFontFace[]>;
  borderFills: HwpBorderFill[];
  charShapes: HwpCharShape[];
  paraShapes: HwpParaShape[];
  styles: HwpStyle[];
  numberings: HwpNumbering[];
  bullets: HwpBullet[];
  binEntries: Hwp5BinEntry[];
}

/** Border width enum → millimetres (spec table "테두리선 굵기"). */
export const BORDER_WIDTH_MM = [
  0.1, 0.12, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 1.0, 1.5, 2.0, 3.0, 4.0, 5.0,
];

/** BORDER_FILL line types as stored in real files (0 = none). */
const BORDER_LINE_TYPES: HwpLineType[] = [
  'none', 'solid', 'dash', 'dot', 'dashDot', 'dashDotDot', 'longDash', 'circle',
  'double', 'thinThick', 'thickThin', 'thinThickThin', 'wave', 'doubleWave',
];

/** CHAR_SHAPE underline/strike shapes (spec table "선 종류", 0 = solid). */
const CHAR_LINE_TYPES: HwpLineType[] = [
  'solid', 'dash', 'dot', 'dashDot', 'dashDotDot', 'longDash', 'circle',
  'double', 'thinThick', 'thickThin', 'thinThickThin', 'wave', 'doubleWave',
];

const ALIGNS: HwpAlign[] = ['justify', 'left', 'right', 'center', 'distribute', 'divide'];

const NUMBER_FORMATS: HwpNumberFormat[] = [
  'digit', 'circledDigit', 'romanUpper', 'romanLower', 'latinUpper', 'latinLower',
  'circledLatinUpper', 'circledLatinLower', 'hangulSyllable', 'circledHangulSyllable',
  'hangulJamo', 'circledHangulJamo', 'hangulPhonetic', 'ideograph', 'circledIdeograph',
];

const LINE_SPACING_TYPES: HwpParaShape['lineSpacingType'][] = ['percent', 'fixed', 'betweenLines', 'atLeast'];

/** COLORREF → `#rrggbb`; a set high byte (0xFFFFFFFF etc.) means "none". */
export function hwpColor(c: number): string | undefined {
  return c >>> 24 !== 0 ? undefined : colorRefToHex(c);
}

/** 1-based reference id (0 = none) → 0-based index. */
function oneBased(id: number): number | undefined {
  return id > 0 ? id - 1 : undefined;
}

function i8(r: ByteReader): number {
  const v = r.u8();
  return v > 127 ? v - 256 : v;
}

function perLangOf<T>(read: () => T): PerLang<T> {
  return [read(), read(), read(), read(), read(), read(), read()];
}

function parseFaceName(data: Uint8Array): HwpFontFace {
  const r = new ByteReader(data);
  const attr = r.u8();
  const face: HwpFontFace = { name: r.hwpString() };
  if ((attr & 3) === 2) face.hft = true;
  if (attr & 0x80) {
    r.u8(); // alternate font type
    const alt = r.hwpString();
    if (alt) face.altName = alt;
  }
  return face;
}

function parseBorder(r: ByteReader): HwpBorder {
  const type = r.u8();
  const width = r.u8();
  const color = r.u32();
  return {
    type: BORDER_LINE_TYPES[type] ?? 'solid',
    widthMm: BORDER_WIDTH_MM[width] ?? BORDER_WIDTH_MM[BORDER_WIDTH_MM.length - 1],
    color: hwpColor(color),
  };
}

/** How a picture fills a box: 0-4 tiled, 5 stretched to its size, 6 and up placed at one side. */
const STRETCHED = 5;

export function parseBorderFill(data: Uint8Array): HwpBorderFill {
  const r = new ByteReader(data);
  // Bits 0–1 3D and shadow, 2–4 the shape of `/`, 5–7 of `\`, 8–12 bent and
  // turned ones, 13 center line. In a shape bit 1 is the corner-to-corner
  // line; the others add lines Hangul itself does not draw (rhwp).
  const attr = r.u16();
  // Real files interleave (type, width, color) per side: left, right, top, bottom.
  const left = parseBorder(r);
  const right = parseBorder(r);
  const top = parseBorder(r);
  const bottom = parseBorder(r);
  const line = parseBorder(r);
  const bf: HwpBorderFill = { left, right, top, bottom };
  const slash = ((attr >>> 2) & 0b010) !== 0;
  const backSlash = ((attr >>> 5) & 0b010) !== 0;
  // Files keep the shape of a diagonal that was turned off: its type is none.
  if (line.type !== 'none') {
    if (slash || backSlash) bf.diagonal = { line, slash, backSlash };
    if (attr & (1 << 13)) bf.centerLine = true;
  }
  const fillType = r.u32();
  if (fillType & 0x01) {
    bf.fillColor = hwpColor(r.u32()); // face (background) color
    r.skip(8); // pattern color and type
  }
  if (fillType & 0x04) {
    r.skip(1 + 16); // gradient type; angle, center x/y, blur
    const count = Math.min(r.u32(), 64);
    r.skip((count > 2 ? count * 4 : 0) + count * 4); // positions, colors
  }
  if (fillType & 0x02) {
    const mode = r.u8();
    r.skip(3); // brightness, contrast, effect
    const binId = r.u16();
    if (mode === STRETCHED && binId > 0) bf.fillPicture = String(binId);
  }
  return bf;
}

export function parseCharShape(data: Uint8Array, versionNumber = 0): HwpCharShape {
  const r = new ByteReader(data);
  const fontIds = perLangOf(() => r.u16());
  const ratios = perLangOf(() => r.u8());
  const spacings = perLangOf(() => i8(r));
  const relSizes = perLangOf(() => r.u8());
  r.skip(7); // char offsets
  const height = r.i32();
  const attr = r.u32();
  r.skip(2); // shadow offsets x/y
  const textColor = r.u32();
  const underlineColor = r.u32();
  const shadeColor = r.u32();
  r.u32(); // shadow color
  const borderFillId = r.remaining >= 2 ? r.u16() : 0; // 5.0.2.1+

  const position = (attr >>> 2) & 0x03;
  const underlineShapeId = (attr >>> 4) & 0x0f;
  const strikeShapeId = (attr >>> 26) & 0x0f;
  const strikeBits = (attr >>> 18) & 0x07;
  // Shape ids above 12 (e.g. 15) mean "no line".
  let strike = strikeBits !== 0 && strikeShapeId <= 12;
  // Hangul 2007 (5.0.2.4) writes strike bits = 1 without a visible strike.
  if (versionNumber === 0x05000204 && strikeBits === 1) strike = false;
  let strikeShape = CHAR_LINE_TYPES[strikeShapeId] ?? 'solid';

  let underline: HwpCharShape['underline'] = 'none';
  if (position === 1) underline = 'bottom';
  else if (position === 3) underline = 'top';
  else if (position === 2 && underlineShapeId <= 12 && !strike) {
    // "Center" underline (Hangul 2024) is a strike-through in all but name.
    strike = true;
    strikeShape = CHAR_LINE_TYPES[underlineShapeId] ?? 'solid';
  }

  const shade = hwpColor(shadeColor);
  const cs: HwpCharShape = {
    fontIds,
    ratios,
    spacings,
    relSizes,
    height,
    bold: (attr & 0x02) !== 0,
    italic: (attr & 0x01) !== 0,
    underline,
    underlineShape: CHAR_LINE_TYPES[underlineShapeId] ?? 'solid',
    underlineColor: hwpColor(underlineColor),
    strike,
    strikeShape,
    superscript: (attr & (1 << 15)) !== 0,
    subscript: (attr & (1 << 16)) !== 0,
    outline: ((attr >>> 8) & 0x07) !== 0,
    shadow: ((attr >>> 11) & 0x03) !== 0,
    emboss: (attr & (1 << 13)) !== 0,
    engrave: (attr & (1 << 14)) !== 0,
    useFontSpace: (attr & (1 << 25)) !== 0,
    color: hwpColor(textColor),
    // White shade is Hangul's "no shade" in practice.
    shadeColor: shade === '#ffffff' ? undefined : shade,
  };
  const bf = oneBased(borderFillId);
  if (bf !== undefined) cs.borderFillId = bf;
  return cs;
}

/** TAB_DEF: a flag word, a count, then 8 bytes a stop, at twice its place like the margins. */
function parseTabDef(data: Uint8Array): HwpTabDef {
  const r = new ByteReader(data);
  if (r.remaining < 8) return {};
  const autoTabRight = (r.u32() & 2) !== 0;
  const count = Math.min(r.u32(), MAX_TAB_STOPS);
  const stops: TabStop[] = [];
  while (stops.length < count && r.remaining >= 8) {
    const pos = r.u32() / 2;
    const type = r.u8();
    stops.push(hwpTabStop(pos, type, BORDER_LINE_TYPES[r.u8()]));
    r.u16();
  }
  return { ...(stops.length > 0 && { tabStops: stops }), ...(autoTabRight && { autoTabRight }) };
}

export function parseParaShape(data: Uint8Array, tabDefs: readonly HwpTabDef[] = []): HwpParaShape {
  const r = new ByteReader(data);
  const attr1 = r.u32();
  const marginLeft = r.i32();
  const marginRight = r.i32();
  const indent = r.i32();
  const spacingBefore = r.i32();
  const spacingAfter = r.i32();
  let lineSpacing = r.i32(); // pre-5.0.2.5 field
  let lineSpacingType = LINE_SPACING_TYPES[attr1 & 0x03];
  const tabId = r.u16();
  const numberingId = r.u16();
  const borderFillId = r.u16();
  r.skip(8); // border spacing l/r/t/b
  const attr2 = r.remaining >= 4 ? r.u32() : 0; // 5.0.1.7+
  let hasV2 = false;
  if (r.remaining >= 8) {
    hasV2 = true;
    // 5.0.2.5+: attr3 (line spacing type) + line spacing.
    const attr3 = r.u32();
    const v2 = r.u32();
    const type2 = attr3 & 0x1f;
    if (type2 < LINE_SPACING_TYPES.length && (v2 > 0 || type2 === 3)) {
      lineSpacingType = LINE_SPACING_TYPES[type2];
      lineSpacing = v2 | 0;
    }
  }
  // Trailing outline level (0..9); attr1 bits 25–27 saturate at 6.
  const tailLevel = hasV2 && r.remaining >= 4 ? Math.min(r.u32(), 9) : 0;

  const headingType = (['none', 'outline', 'number', 'bullet'] as const)[(attr1 >>> 23) & 0x03];
  const ps: HwpParaShape = {
    align: ALIGNS[(attr1 >>> 2) & 0x07] ?? 'justify',
    marginLeft,
    marginRight,
    indent,
    spacingBefore,
    spacingAfter,
    lineSpacingType,
    lineSpacing,
    headingType,
    headingLevel: Math.max((attr1 >>> 25) & 0x07, tailLevel),
  };
  if ((attr1 >>> 22) & 1) ps.fontLineHeight = true;
  Object.assign(ps, tabDefs[tabId]);
  const ref = oneBased(numberingId);
  if (ref !== undefined && headingType !== 'none') ps.headingRefId = ref;
  const bf = oneBased(borderFillId);
  if (bf !== undefined) ps.borderFillId = bf;
  if (((attr1 >>> 5) & 3) === 2) ps.breakLatin = true;
  if (attr1 & (1 << 7)) ps.breakHangul = true;
  if ((attr2 & 3) === 1) ps.oneLine = true;
  const condense = (attr1 >>> 9) & 0x7f;
  if (condense > 0) ps.condense = condense;
  if (attr1 & (1 << 16)) ps.widowOrphan = true;
  if (attr1 & (1 << 17)) ps.keepWithNext = true;
  if (attr1 & (1 << 18)) ps.keepLines = true;
  if (attr1 & (1 << 19)) ps.pageBreakBefore = true;
  return ps;
}

export function parseStyle(data: Uint8Array): HwpStyle {
  const r = new ByteReader(data);
  const name = r.hwpString();
  const engName = r.hwpString();
  const attr = r.u8();
  const nextStyleId = r.u8();
  r.i16(); // language id
  const paraShapeId = r.u16();
  const charShapeId = r.u16();
  const style: HwpStyle = {
    name,
    kind: (attr & 0x07) === 1 ? 'char' : 'para',
    paraShapeId,
    charShapeId,
    nextStyleId,
  };
  if (engName) style.engName = engName;
  return style;
}

function readNumberingLevel(r: ByteReader): HwpNumberingLevel {
  const attr = r.u32();
  r.skip(4); // width adjust, text distance
  const charShapeId = r.u32();
  const len = r.u16();
  const format = r.utf16(len).replace(/\0/g, '');
  const level: HwpNumberingLevel = {
    format,
    numberFormat: NUMBER_FORMATS[(attr >>> 5) & 0x1f] ?? 'other',
    start: 1,
  };
  if (charShapeId !== 0xffffffff) level.charShapeId = charShapeId;
  return level;
}

export function parseNumbering(data: Uint8Array): HwpNumbering {
  const r = new ByteReader(data);
  const levels: HwpNumberingLevel[] = [];
  for (let i = 0; i < 7; i++) levels.push(readNumberingLevel(r));
  const start = r.u16();
  if (r.remaining >= 28) {
    // 5.0.2.5+: per-level start numbers.
    for (let i = 0; i < 7; i++) levels[i].start = r.u32();
  } else if (start > 0) {
    levels[0].start = start;
  }
  if (!r.eof()) {
    // 5.1+: levels 8–10 (heads + formats, then start numbers).
    const extra: HwpNumberingLevel[] = [];
    for (let i = 0; i < 3; i++) extra.push(readNumberingLevel(r));
    for (const lvl of extra) lvl.start = r.remaining >= 4 ? r.u32() : 1;
    levels.push(...extra);
  }
  return { levels };
}

export function parseBullet(data: Uint8Array): HwpBullet {
  const r = new ByteReader(data);
  r.skip(8); // attr, width adjust, text distance
  const charShapeId = r.u32();
  const code = r.u16();
  const bullet: HwpBullet = { char: code ? String.fromCharCode(code) : '\u25cf' };
  if (charShapeId !== 0xffffffff) bullet.charShapeId = charShapeId;
  return bullet;
}

function extOf(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(dot + 1) : '';
}

export function parseBinData(data: Uint8Array, id: number): Hwp5BinEntry {
  const r = new ByteReader(data);
  const attr = r.u16();
  const type = attr & 0x0f;
  const comp = (attr >>> 4) & 0x03;
  const compression = comp === 1 ? 'compress' : comp === 2 ? 'none' : 'default';
  if (type === 1 || type === 2) {
    const storageId = r.u16();
    const ext = r.hwpString();
    return { id, kind: type === 1 ? 'embedding' : 'storage', storageId, ext, compression };
  }
  const absPath = r.hwpString();
  const relPath = r.hwpString();
  const linkPath = relPath || absPath;
  return { id, kind: 'link', storageId: 0, ext: extOf(linkPath), compression, linkPath };
}

/** Decode the DocInfo record list. */
export function decodeDocInfo(records: HwpRecord[], versionNumber = 0): Hwp5DocInfo {
  const out: Hwp5DocInfo = {
    fontFaces: emptyFontFaces(),
    borderFills: [],
    charShapes: [],
    paraShapes: [],
    styles: [],
    numberings: [],
    bullets: [],
    binEntries: [],
  };
  const tabDefs: HwpTabDef[] = [];
  let fontCounts: number[] | undefined;
  let lang = 0;
  const consumed = perLang(0);

  for (const rec of records) {
    switch (rec.tag) {
      case TAG.ID_MAPPINGS: {
        const r = new ByteReader(rec.data);
        r.u32(); // bin data count
        fontCounts = [];
        for (let i = 0; i < 7; i++) fontCounts.push(r.u32());
        break;
      }
      case TAG.BIN_DATA:
        out.binEntries.push(parseBinData(rec.data, out.binEntries.length + 1));
        break;
      case TAG.FACE_NAME: {
        const face = parseFaceName(rec.data);
        if (!fontCounts) {
          out.fontFaces[0].push(face);
          break;
        }
        // FACE_NAME records come grouped by language, sized by ID_MAPPINGS.
        while (lang < 7 && consumed[lang] >= fontCounts[lang]) lang++;
        if (lang < 7) {
          out.fontFaces[lang].push(face);
          consumed[lang]++;
        }
        break;
      }
      case TAG.BORDER_FILL:
        out.borderFills.push(parseBorderFill(rec.data));
        break;
      case TAG.CHAR_SHAPE:
        out.charShapes.push(parseCharShape(rec.data, versionNumber));
        break;
      case TAG.TAB_DEF:
        tabDefs.push(parseTabDef(rec.data));
        break;
      case TAG.NUMBERING:
        out.numberings.push(parseNumbering(rec.data));
        break;
      case TAG.BULLET:
        out.bullets.push(parseBullet(rec.data));
        break;
      case TAG.PARA_SHAPE:
        out.paraShapes.push(parseParaShape(rec.data, tabDefs));
        break;
      case TAG.STYLE:
        out.styles.push(parseStyle(rec.data));
        break;
      default:
        break;
    }
  }
  normalizeParaShapeUnits(out);
  return out;
}

/**
 * HWP 5.0 stores ParaShape margins, indent and paragraph spacing — and the
 * non-percent line spacing — at twice HWPUNIT, with the lowest bit as a unit
 * flag: an odd value counts "characters" (`(v - 1) / 2` units of half the
 * default style's base size, in 1/100 pt → HWPUNIT, i.e. `height / 200` HU
 * per unit). HWPX writes the same quantities in plain HWPUNIT (`unit="CHAR"`
 * for the character form), so normalizing here keeps the IR's "lengths are
 * HWPUNIT" contract identical across readers. Ported from rhwp (MIT)
 * `para_margin_hwpunit` / `para_margin_char_unit_hu`.
 *
 * `rhwp dump` prints the *stored* (2×) values: its `indent=-6264` is a
 * −3132 HU (−41.76 px) hanging indent, which is what Hangul and rhwp's own
 * layout render. Compare against `dump-pages` / SVG output, not the dump.
 */
function normalizeParaShapeUnits(info: Hwp5DocInfo): void {
  const baseStyle = info.styles[0];
  const baseHeight =
    (baseStyle && info.charShapes[baseStyle.charShapeId]?.height) || 1000;
  const charUnitHu = baseHeight / 200;
  const toHu = (stored: number): number =>
    stored % 2 !== 0 ? ((stored - 1) / 2) * charUnitHu : stored / 2;
  for (const ps of info.paraShapes) {
    ps.marginLeft = toHu(ps.marginLeft);
    ps.marginRight = toHu(ps.marginRight);
    ps.indent = toHu(ps.indent);
    ps.spacingBefore = toHu(ps.spacingBefore);
    ps.spacingAfter = toHu(ps.spacingAfter);
    if (ps.lineSpacingType !== 'percent') ps.lineSpacing = ps.lineSpacing / 2;
  }
}
