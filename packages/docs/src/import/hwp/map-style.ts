/**
 * HWP char/para shapes → Docs `InlineStyle` / `BlockStyle`.
 *
 * Conventions follow `docx-style-map.ts` so an imported HWP paragraph
 * behaves like an imported DOCX one: values enter through the same bands
 * (`normalizeFontSize`, `normalizeLineHeight`) and the three style-owned
 * spacing fields carry `authored*` markers (every HWP para shape states
 * them explicitly, so they are always authored).
 */
import type { BlockStyle, InlineStyle } from '../../model/types.js';
import { DEFAULT_BLOCK_STYLE } from '../../model/types.js';
import { normalizeFontSize, normalizeLineHeight } from '../../model/numeric-attrs.js';
import { docsSingleLineMetrics } from '../../view/font-metrics.js';
import { hwpHeightToPt, hwpUnitToPx } from '../units.js';
import { isHeavyHwpFont, mapHwpFontName } from './fonts.js';
import type { HwpCharShape, HwpDocument, HwpLineType, HwpParaShape } from './ir.js';

const HANGUL = 0;
const LATIN = 1;

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/** Resolve the face name for a char shape: Hangul slot first, then Latin. */
export function charShapeFontName(ir: HwpDocument, cs: HwpCharShape): string | undefined {
  for (const slot of [HANGUL, LATIN]) {
    const face = ir.fontFaces[slot]?.[cs.fontIds[slot]];
    if (face?.name) return face.name;
  }
  return undefined;
}

/** Effective font size in pt: base height × Hangul relative size. */
export function charShapeFontSizePt(cs: HwpCharShape): number {
  const rel = cs.relSizes[HANGUL] || 100;
  return hwpHeightToPt(cs.height) * rel / 100;
}

function underlineStyleOf(shape: HwpLineType): InlineStyle['underlineStyle'] {
  switch (shape) {
    case 'double':
    case 'thinThick':
    case 'thickThin':
    case 'thinThickThin':
      return 'double';
    case 'dot':
    case 'circle':
      return 'dotted';
    case 'dash':
    case 'longDash':
    case 'dashDot':
    case 'dashDotDot':
      return 'dashed';
    case 'wave':
    case 'doubleWave':
      return 'wavy';
    default:
      return undefined;
  }
}

function isDoubleLine(shape: HwpLineType): boolean {
  return (
    shape === 'double' ||
    shape === 'thinThick' ||
    shape === 'thickThin' ||
    shape === 'thinThickThin' ||
    shape === 'doubleWave'
  );
}

export interface MappedCharShape {
  style: InlineStyle;
  /** 장평 ≠ 100 % — the model has no horizontal scale, so it is dropped. */
  ratioDropped: boolean;
}

/** Map one char shape onto an inline style. */
export function mapCharShape(ir: HwpDocument, cs: HwpCharShape): MappedCharShape {
  const style: InlineStyle = {};
  const sizePt = charShapeFontSizePt(cs);
  const fontSize = normalizeFontSize(round2(sizePt));
  if (fontSize !== undefined) style.fontSize = fontSize;

  const faceName = charShapeFontName(ir, cs);
  const family = mapHwpFontName(faceName);
  if (family) style.fontFamily = family;

  // A heavy display face maps to a regular family; keep its weight as bold.
  if (cs.bold || isHeavyHwpFont(faceName)) style.bold = true;
  if (cs.italic) style.italic = true;
  // Only a bottom underline has a model equivalent; HWP's "top" is an overline.
  if (cs.underline === 'bottom' && cs.underlineShape !== 'none') {
    style.underline = true;
    const variant = underlineStyleOf(cs.underlineShape);
    if (variant) style.underlineStyle = variant;
    if (cs.underlineColor) style.underlineColor = cs.underlineColor;
  }
  if (cs.strike && cs.strikeShape !== 'none') {
    style.strikethrough = true;
    if (isDoubleLine(cs.strikeShape)) style.strikeStyle = 'double';
  }
  if (cs.superscript) style.superscript = true;
  else if (cs.subscript) style.subscript = true;
  if (cs.color) style.color = cs.color;
  // HWP5 writers often store "no shade" as white rather than a none flag.
  if (cs.shadeColor && cs.shadeColor !== '#ffffff') style.backgroundColor = cs.shadeColor;

  // 자간 is a percent of the font size; the model's letterSpacing is points.
  const spacing = cs.spacings[HANGUL] ?? 0;
  if (spacing && Number.isFinite(spacing) && fontSize !== undefined) {
    const pt = round2(spacing * fontSize / 100);
    if (pt !== 0) style.letterSpacing = pt;
  }

  const ratio = cs.ratios[HANGUL] ?? 100;
  return { style, ratioDropped: Number.isFinite(ratio) && ratio !== 100 };
}

function mapAlign(align: HwpParaShape['align']): BlockStyle['alignment'] {
  switch (align) {
    case 'left':
      return 'left';
    case 'right':
      return 'right';
    case 'center':
      return 'center';
    default:
      // justify, distribute (배분), divide (나눔) all spread the line.
      return 'justify';
  }
}

/** The font a paragraph's line height is measured against. */
export interface ParagraphFont {
  family?: string;
  sizePt: number;
}

/** The em height of one single line of `family` in the docs layout. */
function singleLineEm(family: string | undefined): number {
  const m = docsSingleLineMetrics(family ?? '');
  const em = m.above + m.below;
  return Number.isFinite(em) && em > 0 ? em : 1.2;
}

/**
 * HWP line spacing → the model's multiplier.
 *
 * HWP measures line pitch against the font *size*: 160 % of a 10 pt font is
 * a 16 pt baseline-to-baseline pitch (the `LineSeg` records HWP itself
 * writes confirm this, and rhwp lays out the same way). The docs layout
 * multiplies the font's *single line* instead (Word/Google semantics:
 * ascent + descent, ~1.87 em for Noto KR, ~1.15 em for Arial). Copying the
 * percentage verbatim would therefore open Korean documents ~17 % looser
 * than Hangul shows them (LibreOffice has exactly this drift). So the
 * multiplier is solved for the same pitch: `pitch / (size × singleLineEm)`,
 * using the paragraph's dominant font.
 *
 * - `percent`: pitch = size × value/100.
 * - `fixed`: pitch = value (HWPUNIT → pt).
 * - `atLeast`: as fixed, but never tighter than HWP's 100 %.
 * - `betweenLines`: pitch = size + value (the gap only).
 */
export function hwpLineHeight(ps: HwpParaShape, font: ParagraphFont): number | undefined {
  const sizePt = font.sizePt > 0 ? font.sizePt : 10;
  const single = sizePt * singleLineEm(font.family);
  const valuePt = ps.lineSpacing / 100; // HWPUNIT: 100 per point
  let pitchPt: number;
  switch (ps.lineSpacingType) {
    case 'percent':
      pitchPt = sizePt * ps.lineSpacing / 100;
      break;
    case 'fixed':
      pitchPt = valuePt;
      break;
    case 'atLeast':
      pitchPt = Math.max(valuePt, sizePt);
      break;
    case 'betweenLines':
      pitchPt = sizePt + valuePt;
      break;
    default:
      return undefined;
  }
  if (!Number.isFinite(pitchPt) || pitchPt <= 0) return undefined;
  return normalizeLineHeight(round2(pitchPt / single));
}

export interface ParaStyleOptions {
  /** List items: the renderer already indents by `LIST_INDENT_PX × (level+1)`. */
  listIndentPx?: number;
}

/** Map one para shape onto a block style. */
export function mapParaShape(
  ps: HwpParaShape,
  font: ParagraphFont,
  options: ParaStyleOptions = {},
): BlockStyle {
  const style: BlockStyle = { ...DEFAULT_BLOCK_STYLE };
  style.alignment = mapAlign(ps.align);

  const marginLeft = finitePx(ps.marginLeft);
  const indent = finitePx(ps.indent);
  if (options.listIndentPx !== undefined) {
    // The marker owns the hanging part of a numbered/bulleted paragraph.
    style.marginLeft = Math.max(0, round2(marginLeft - options.listIndentPx));
    style.textIndent = 0;
  } else if (indent < 0) {
    // 내어쓰기: HWP keeps the first line at the left margin and pushes the
    // following lines in by |indent|. In CSS terms that is a wider left
    // margin with a negative first-line indent.
    style.marginLeft = Math.max(0, round2(marginLeft - indent));
    style.textIndent = round2(indent);
  } else {
    style.marginLeft = Math.max(0, round2(marginLeft));
    style.textIndent = round2(indent);
  }

  style.marginTop = Math.max(0, round2(finitePx(ps.spacingBefore)));
  style.authoredMarginTop = true;
  style.marginBottom = Math.max(0, round2(finitePx(ps.spacingAfter)));
  style.authoredMarginBottom = true;

  const lineHeight = hwpLineHeight(ps, font);
  if (lineHeight !== undefined) {
    style.lineHeight = lineHeight;
    style.authoredLineHeight = true;
  }
  return style;
}

function finitePx(hwpUnit: number): number {
  const px = hwpUnitToPx(hwpUnit);
  return Number.isFinite(px) ? px : 0;
}
