import type { InlineStyle, BlockStyle, BorderStyle } from '../model/types.js';
import { isOn } from './docx-xml.js';
import { DEFAULT_BLOCK_STYLE } from '../model/types.js';
import { twipsToPx, halfPointsToPoints } from './units.js';
// The bands every reader of a stored docs document applies to these two
// fields. The importer is a *producer* of them, so it has to agree: a value it
// writes but a reader bands renders one way on import and another on the next
// read of the same document.
import { clampSpacing, normalizeCharScale, normalizeFontSize, normalizeLineHeight, normalizeLineHeightPt } from '../model/numeric-attrs.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function getW(el: Element, localName: string): Element | null {
  return el.getElementsByTagNameNS(W, localName)[0] ?? null;
}

function getWAttr(el: Element, attr: string): string | null {
  return el.getAttributeNS(W, attr) || el.getAttribute(`w:${attr}`);
}

/**
 * Map <w:rPr> element to InlineStyle.
 */
export function mapRunProperties(rPr: Element): InlineStyle {
  const style: InlineStyle = {};

  if (isOn(getW(rPr, 'b'))) style.bold = true;
  if (isOn(getW(rPr, 'i'))) style.italic = true;
  if (isOn(getW(rPr, 'strike'))) style.strikethrough = true;

  const u = getW(rPr, 'u');
  if (u) {
    // A bare <w:u/> without a w:val attribute is valid OOXML and means
    // "underline enabled" (defaults to single). Only the explicit "none"
    // value should suppress the underline.
    const val = getWAttr(u, 'val');
    if (val !== 'none') style.underline = true;
  }

  const sz = getW(rPr, 'sz');
  if (sz) {
    const val = getWAttr(sz, 'val');
    // Banded at the boundary the value *enters* the model, with the same band
    // every reader of the stored document applies (`normalizeFontSize`). A
    // producer that writes past a reader's band is the same divergence the
    // bands exist to close, arriving from the other side: the import would
    // render at one size and every later read of the same CRDT at another,
    // silently. `MAX_FONT_SIZE` is at Word's own ceiling or above it, so no
    // size Word can author is altered — what this drops is a malformed `w:sz`,
    // whose `parseInt` is `NaN` and which used to be written as a `NaN` font
    // size.
    if (val) {
      const fontSize = normalizeFontSize(halfPointsToPoints(parseInt(val, 10)));
      if (fontSize !== undefined) style.fontSize = fontSize;
    }
  }

  const spacing = getW(rPr, 'spacing');
  if (spacing) {
    // Character spacing, in twips.
    const pt = parseInt(getWAttr(spacing, 'val') ?? '', 10) / 20;
    if (Number.isFinite(pt) && pt !== 0) style.letterSpacing = clampSpacing(pt);
  }

  const textScale = getW(rPr, 'w');
  if (textScale) {
    // `w:val` is a percent, with an optional `%` in the strict form.
    const charScale = normalizeCharScale(parseFloat(getWAttr(textScale, 'val') ?? '') / 100);
    if (charScale !== undefined) style.charScale = charScale;
  }

  // `w:caps` wins when both are on.
  if (isOn(getW(rPr, 'caps'))) style.caps = 'all';
  else if (isOn(getW(rPr, 'smallCaps'))) style.caps = 'small';

  const rFonts = getW(rPr, 'rFonts');
  if (rFonts) {
    const font = getWAttr(rFonts, 'ascii') || getWAttr(rFonts, 'eastAsia') || getWAttr(rFonts, 'hAnsi');
    if (font) style.fontFamily = font;
  }

  const color = getW(rPr, 'color');
  if (color) {
    const val = getWAttr(color, 'val');
    if (val && val !== 'auto') style.color = `#${val}`;
  }

  const highlight = getW(rPr, 'highlight');
  if (highlight) {
    const val = getWAttr(highlight, 'val');
    // Skip "none" so that the mapHighlightColor fallback does not
    // incorrectly apply yellow to explicitly cleared highlights.
    if (val && val !== 'none') style.backgroundColor = mapHighlightColor(val);
  }

  const shd = getW(rPr, 'shd');
  // Word writes invisible marks as shaded runs of no size.
  const sizeless = sz !== null && parseInt(getWAttr(sz, 'val') ?? '', 10) === 0;
  if (shd && !style.backgroundColor && !sizeless) {
    const fill = shadeColor(shd);
    if (fill) style.backgroundColor = fill;
  }

  const vertAlign = getW(rPr, 'vertAlign');
  if (vertAlign) {
    const val = getWAttr(vertAlign, 'val');
    if (val === 'superscript') style.superscript = true;
    if (val === 'subscript') style.subscript = true;
  }

  return style;
}

/**
 * Map <w:pPr> element to block style + block type metadata.
 */
export function mapParagraphProperties(pPr: Element): {
  blockStyle: BlockStyle;
  headingLevel?: number;
  blockType?: string;
} {
  const blockStyle: BlockStyle = { ...DEFAULT_BLOCK_STYLE };
  let headingLevel: number | undefined;
  let blockType: string | undefined;

  const jc = getW(pPr, 'jc');
  if (jc) {
    const val = getWAttr(jc, 'val');
    if (val === 'center') blockStyle.alignment = 'center';
    else if (val === 'right' || val === 'end') blockStyle.alignment = 'right';
    else if (val === 'both' || val === 'distribute') blockStyle.alignment = 'justify';
    else blockStyle.alignment = 'left';
    if (val === 'distribute') blockStyle.justifyKind = 'distribute';
  }

  const spacing = getW(pPr, 'spacing');
  if (spacing) {
    // `w:before="0"` is a *value*, not an absence: it is what Word's one-click
    // "Remove Space Before Paragraph" writes, and in the OOXML formatting
    // hierarchy direct paragraph formatting outranks the paragraph style. So
    // the guard is finiteness, not truthiness — `if (before)` rejected the
    // string `"0"`… except it did not, since `Boolean("0") === true` in
    // JavaScript, so the zero was in fact imported and then silently replaced
    // by the named style's space-before because nothing recorded that the
    // author had chosen it. Both halves are fixed here: parse first, then
    // stamp `authoredMarginTop` so `effectiveBlockSpacing` honours the zero.
    // `parseInt('')` is `NaN`, so this is also robust to a DOM that returns
    // `''` rather than `null` for a missing attribute.
    const before = parseInt(getWAttr(spacing, 'before') ?? '', 10);
    if (Number.isFinite(before)) {
      blockStyle.marginTop = twipsToPx(before);
      blockStyle.authoredMarginTop = true;
    }
    const after = parseInt(getWAttr(spacing, 'after') ?? '', 10);
    if (Number.isFinite(after)) {
      blockStyle.marginBottom = twipsToPx(after);
      blockStyle.authoredMarginBottom = true;
    }
    const lineVal = parseInt(getWAttr(spacing, 'line') ?? '', 10);
    const lineRule = getWAttr(spacing, 'lineRule');
    // `w:line` is a multiple of 240 only under `lineRule="auto"` (the default
    // when the attribute is absent). Under `exact` / `atLeast` it is an
    // absolute twips measurement with a field of its own below
    // (`w:line="240" w:lineRule="exact"` is 12 pt of leading, not 1.0×).
    //
    // The multiple is still imported for those rules, as an approximation for
    // readers that do not know those fields, but it is deliberately NOT marked
    // authored: it is not what the author chose.
    const lineIsMultiplier = lineRule == null || lineRule === 'auto';
    // Banded for the reason `w:sz` is above: the reader bands `lineHeight` on
    // every read, so an import past the band would be altered silently on the
    // next reload. `MAX_LINE_HEIGHT` is `w:line`'s own ceiling read as 240ths,
    // so no spacing Word can author is altered.
    // "At least" never goes under single spacing, so neither does its multiple.
    const atLeast = lineRule === 'atLeast' && lineVal >= 0;
    const lineHeight = normalizeLineHeight(
      Number.isFinite(lineVal) ? Math.max(lineVal / 240, atLeast ? 1 : 0) : undefined,
    );
    if (lineHeight !== undefined) {
      blockStyle.lineHeight = lineHeight;
      // `w:line="360"` is Word's "1.5 line spacing" preset and lands on
      // exactly the multiplier that reads back as "inherit"; the marker is
      // what makes a deliberate 1.5 survive.
      // At least nothing (`w:line="0"`, common) is plain single spacing.
      if (lineIsMultiplier || (atLeast && lineVal === 0)) blockStyle.authoredLineHeight = true;
    }
    // A pitch in points replaces the multiplier in layout.
    const pitch = lineIsMultiplier ? undefined : normalizeLineHeightPt(lineVal / 20);
    if (pitch !== undefined && lineRule === 'exact') blockStyle.lineHeightPt = pitch;
    if (pitch !== undefined && lineRule === 'atLeast') blockStyle.minLineHeightPt = pitch;
  }

  const ind = getW(pPr, 'ind');
  if (ind) {
    const twips = (attr: string) => parseInt(getWAttr(ind, attr) ?? '', 10);
    const firstLine = twips('firstLine');
    if (Number.isFinite(firstLine)) blockStyle.textIndent = twipsToPx(firstLine);
    // A hanging indent wins over a first-line one, unless it is 0 (ECMA-376 §17.3.1.12).
    const hanging = twips('hanging');
    if (hanging > 0) blockStyle.textIndent = 0 - twipsToPx(hanging);
    const left = getWAttr(ind, 'left') ? twips('left') : twips('start');
    if (Number.isFinite(left)) blockStyle.marginLeft = twipsToPx(left);
    const right = getWAttr(ind, 'right') ? twips('right') : twips('end');
    if (Number.isFinite(right) && right !== 0) blockStyle.marginRight = twipsToPx(right);
  }

  const wordWrap = getW(pPr, 'wordWrap');
  if (wordWrap && !isOn(wordWrap)) blockStyle.breakCjk = true;
  for (const flag of ['widowControl', 'keepNext', 'keepLines'] as const) {
    if (isOn(getW(pPr, flag))) blockStyle[flag] = true;
  }

  const pStyle = getW(pPr, 'pStyle');
  if (pStyle) {
    const val = getWAttr(pStyle, 'val');
    if (val) {
      // Common heading style IDs
      const headingMatch = val.match(/^(?:Heading|heading)(\d)$/);
      if (headingMatch) {
        headingLevel = parseInt(headingMatch[1], 10);
        blockType = 'heading';
      }
      // Korean style IDs are sometimes just numbers
      if (/^\d$/.test(val)) {
        headingLevel = parseInt(val, 10);
        blockType = 'heading';
      }
    }
  }

  return { blockStyle, headingLevel, blockType };
}

/** One side of a `<w:tcMar>` / `<w:tblCellMar>`, in twips. */
function marginTwips(margins: Element, side: string): number | undefined {
  const el = getW(margins, side);
  const type = el && getWAttr(el, 'type');
  if (type === 'nil') return 0;
  if (!el || (type && type !== 'dxa')) return undefined;
  const value = parseInt(getWAttr(el, 'w') ?? '', 10);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** The margins around a cell's content, in px. */
export interface CellMargins {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}

/** What a `<w:tcMar>` or `<w:tblCellMar>` says; a side it leaves out is absent. */
export function cellMargins(margins: Element | null | undefined): CellMargins {
  const out: CellMargins = {};
  if (!margins) return out;
  const sides = { top: marginTwips(margins, 'top'), bottom: marginTwips(margins, 'bottom'),
    left: marginTwips(margins, 'left') ?? marginTwips(margins, 'start'),
    right: marginTwips(margins, 'right') ?? marginTwips(margins, 'end') };
  for (const side of ['top', 'bottom', 'left', 'right'] as const) {
    const twips = sides[side];
    if (twips !== undefined) out[side] = twipsToPx(twips);
  }
  return out;
}

/**
 * Map <w:tcPr> to cell background and border styles.
 */
export function mapTableCellProperties(tcPr: Element): {
  backgroundColor?: string;
  borderTop?: BorderStyle;
  borderBottom?: BorderStyle;
  borderLeft?: BorderStyle;
  borderRight?: BorderStyle;
  borderDiagonalDown?: BorderStyle;
  borderDiagonalUp?: BorderStyle;
  verticalAlign?: 'top' | 'middle' | 'bottom';
  colSpan?: number;
  vMerge?: 'restart' | 'continue';
  /** Preferred cell width in twips, when <w:tcW> declares a dxa value. */
  widthTwips?: number;
} {
  const result: ReturnType<typeof mapTableCellProperties> = {};

  const shd = getW(tcPr, 'shd');
  if (shd) {
    const fill = shadeColor(shd);
    if (fill) result.backgroundColor = fill;
  }

  const gridSpan = getW(tcPr, 'gridSpan');
  if (gridSpan) {
    const val = getWAttr(gridSpan, 'val');
    const span = parseInt(val ?? '', 10);
    if (span >= 1) result.colSpan = span;
  }

  const vMerge = getW(tcPr, 'vMerge');
  if (vMerge) {
    const val = getWAttr(vMerge, 'val');
    result.vMerge = val === 'restart' ? 'restart' : 'continue';
  }

  const vAlign = getW(tcPr, 'vAlign');
  if (vAlign) {
    const val = getWAttr(vAlign, 'val');
    // OOXML uses "center"; the docs model uses "middle".
    if (val === 'top' || val === 'bottom') {
      result.verticalAlign = val;
    } else if (val === 'center') {
      result.verticalAlign = 'middle';
    }
  }

  // <w:tcW> preferred cell width. Only dxa (twips) is convertible without a
  // table total; pct/auto are left for the grid/even-share fallback. Used to
  // derive column widths when <w:tblGrid> is absent (see docx-importer).
  const tcW = getW(tcPr, 'tcW');
  if (tcW) {
    const type = getWAttr(tcW, 'type');
    const w = getWAttr(tcW, 'w');
    if ((!type || type === 'dxa') && w) {
      const parsed = parseInt(w, 10);
      if (Number.isFinite(parsed) && parsed > 0) result.widthTwips = parsed;
    }
  }

  const tcBorders = getW(tcPr, 'tcBorders');
  if (tcBorders) {
    const sides = [
      ['top', 'borderTop'],
      ['bottom', 'borderBottom'],
      ['left', 'borderLeft'],
      ['right', 'borderRight'],
      ['tl2br', 'borderDiagonalDown'],
      ['tr2bl', 'borderDiagonalUp'],
    ] as const;
    for (const [side, key] of sides) {
      const borderEl = getW(tcBorders, side);
      if (borderEl) result[key] = parseBorderElement(borderEl);
    }
  }

  return result;
}

/**
 * Parse a single <w:top>/<w:bottom>/.../<w:insideH>/<w:insideV> border
 * descriptor shared by <w:tcBorders> and <w:tblBorders>.
 */
function parseBorderElement(borderEl: Element): BorderStyle {
  const sz = getWAttr(borderEl, 'sz');
  const color = getWAttr(borderEl, 'color');
  const val = getWAttr(borderEl, 'val');
  return {
    width: sz ? parseInt(sz, 10) / 8 : 1, // eighths of a point → px approximation
    color: color && color !== 'auto' ? `#${color}` : '#000000',
    style: docxBorderKind(val),
  };
}

/**
 * `ST_Border` (`w:val`) → the closest model border kind. Dot-dash and the
 * other dash variants read as dashed, the thin/thick and triple stacks as
 * double; art borders and anything unknown stay solid.
 */
export function docxBorderKind(val: string | null | undefined): BorderStyle['style'] {
  switch (val) {
    case 'none':
    case 'nil':
      return 'none';
    case 'dotted':
      return 'dotted';
    case 'dashed':
    case 'dashSmallGap':
    case 'dotDash':
    case 'dotDotDash':
    case 'dashDotStroked':
      return 'dashed';
    case 'double':
    case 'triple':
    case 'thinThickSmallGap':
    case 'thickThinSmallGap':
    case 'thinThickThinSmallGap':
    case 'thinThickMediumGap':
    case 'thickThinMediumGap':
    case 'thinThickThinMediumGap':
    case 'thinThickLargeGap':
    case 'thickThinLargeGap':
    case 'thinThickThinLargeGap':
    case 'doubleWave':
      return 'double';
    default:
      return 'solid';
  }
}

export interface TableLevelBorders {
  top?: BorderStyle;
  bottom?: BorderStyle;
  left?: BorderStyle;
  right?: BorderStyle;
  insideH?: BorderStyle;
  insideV?: BorderStyle;
}

/**
 * Map <w:tblPr>/<w:tblBorders> to a table-level border set. Returns null
 * when no tblBorders is present or no recognized side is set. The four
 * outer sides apply to grid-edge cells; insideH/insideV apply to interior
 * cell sides — callers handle the inheritance fallback.
 */
export function mapTableLevelBorders(tblPr: Element): TableLevelBorders | null {
  return mapTableBorders(getW(tblPr, 'tblBorders'));
}

/** The sides a `<w:tblBorders>` or `<w:tcBorders>` sets, inside lines too. */
export function mapTableBorders(tblBorders: Element | null): TableLevelBorders | null {
  if (!tblBorders) return null;
  const result: TableLevelBorders = {};
  const sides = ['top', 'bottom', 'left', 'right', 'insideH', 'insideV'] as const;
  for (const side of sides) {
    const borderEl = getW(tblBorders, side);
    if (borderEl) result[side] = parseBorderElement(borderEl);
  }
  return Object.keys(result).length > 0 ? result : null;
}

/**
 * Color of a `w:shd`, or `undefined` for none. A percentage pattern sprinkles
 * `w:color` over the fill, which from reading distance is the mix of the two;
 * line patterns have no such reading and keep the plain fill.
 */
function shadeColor(shd: Element): string | undefined {
  const fill = getWAttr(shd, 'fill');
  const val = getWAttr(shd, 'val') ?? '';
  const share = val === 'solid' ? 1 : Number(/^pct(\d{1,2})$/.exec(val)?.[1] ?? 0) / 100;
  if (share > 0) {
    const channels = (raw: string | null, auto: string) =>
      (/^[0-9a-f]{6}$/i.test(raw ?? '') ? raw! : auto).match(/../g)!.map((c) => parseInt(c, 16));
    const over = channels(getWAttr(shd, 'color'), '000000');
    const mixed = channels(fill, 'FFFFFF').map((c, i) => Math.round(c + (over[i] - c) * share));
    return `#${mixed.map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  }
  return fill && fill !== 'auto' ? `#${fill}` : undefined;
}

const HIGHLIGHT_COLORS: Record<string, string> = {
  yellow: '#FFFF00',
  green: '#00FF00',
  cyan: '#00FFFF',
  magenta: '#FF00FF',
  blue: '#0000FF',
  red: '#FF0000',
  darkBlue: '#00008B',
  darkCyan: '#008B8B',
  darkGreen: '#006400',
  darkMagenta: '#8B008B',
  darkRed: '#8B0000',
  darkYellow: '#808000',
  darkGray: '#A9A9A9',
  lightGray: '#D3D3D3',
  black: '#000000',
  white: '#FFFFFF',
};

export function mapHighlightColor(name: string): string {
  return HIGHLIGHT_COLORS[name] ?? '#FFFF00';
}
