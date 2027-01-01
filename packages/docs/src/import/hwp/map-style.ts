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
import { normalizeCharScale, normalizeFontSize, normalizeLineHeight, normalizeSpaceSqueeze } from '../../model/numeric-attrs.js';
import { docsSingleLineMetrics } from '../../view/font-metrics.js';
import { formatHangulFaces, syllableEm } from '../../view/hangul-faces.js';
import { keepsHangulFaces, webSpaceEm } from '../../view/word-widths.js';
import { hwpHeightToPt, hwpUnitToPx } from '../units.js';
import { isHeavyHwpFont, isWesternFont, mapHwpFontName } from './fonts.js';
import type { HwpCharShape, HwpDocument, HwpLineType, HwpParaShape } from './ir.js';

const HANGUL = 0;
const LATIN = 1;
const SYMBOL = 5;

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
}

/**
 * Map one char shape onto an inline style. A run has one family, that of its
 * syllables; `western` is of a paragraph without any, whose letters Hangul
 * draws in the Latin face.
 */
export function mapCharShape(ir: HwpDocument, cs: HwpCharShape, western = false): MappedCharShape {
  const style: InlineStyle = {};
  const sizePt = charShapeFontSizePt(cs);
  const fontSize = normalizeFontSize(round2(sizePt));
  if (fontSize !== undefined) style.fontSize = fontSize;

  const latin = western ? ir.fontFaces[LATIN]?.[cs.fontIds[LATIN]]?.name : undefined;
  const faceName = isWesternFont(latin) ? latin : charShapeFontName(ir, cs);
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

  const faces = family && hangulFacesOf(ir, cs, family);
  if (faces) style.hangulFaces = faces;

  if (fontSize !== undefined) {
    Object.assign(style, hangulAdvanceSpacing(ir, cs, fontSize, family, !!style.bold));
  }

  return { style };
}

/** Hangul's own fonts by name, for files that do not say which are. */
export const HFT_NAME = /^(?:한양|신명 )/;

/**
 * Whether Hangul widens the syllables of a run to embolden them: it does so in
 * its own fonts only. 휴먼명조 exists as one of them and as a TrueType font, and
 * files often call it the latter; the Latin face of the former gives it away,
 * unless the lines of the file say otherwise (`plainBoldFaces`).
 */
function isBoldHft(ir: HwpDocument, cs: HwpCharShape): boolean {
  const face = ir.fontFaces[HANGUL]?.[cs.fontIds[HANGUL]];
  if (!cs.bold || !face) return false;
  const name = face.name.trim();
  if (ir.plainBoldFaces?.has(name)) return false;
  if (face.hft || HFT_NAME.test(name)) return true;
  return name === '휴먼명조' && ir.fontFaces[LATIN]?.[cs.fontIds[LATIN]]?.name?.trim() === 'HCI Poppy';
}

/** `InlineStyle.hangulFaces` of a run painted in `family`; none where that names the same faces. */
function hangulFacesOf(ir: HwpDocument, cs: HwpCharShape, family: string): string | undefined {
  const hangulFace = ir.fontFaces[HANGUL]?.[cs.fontIds[HANGUL]];
  const hangul = hangulFace?.name?.trim();
  if (!hangul) return undefined;
  const latin = ir.fontFaces[LATIN]?.[cs.fontIds[LATIN]]?.name?.trim() || hangul;
  const symbol = ir.fontFaces[SYMBOL]?.[cs.fontIds[SYMBOL]]?.name?.trim() || hangul;
  if (hangul === family && latin === family && symbol === family && keepsHangulFaces(family)) return undefined;
  return formatHangulFaces(family, { hangul, latin, symbol, bold: isBoldHft(ir, cs) });
}

/** Space advance Hangul uses for every face unless 글꼴에 어울리는 빈칸 is on. */
export const HALF_EM_SPACE = 0.5;

/**
 * Own space, in em, of source faces a `useFontSpace` run names in its Latin
 * slot (rhwp, measured on Hangul's output). A web substitute's space is
 * about half as wide, so falling back to it runs lines short.
 */
const SOURCE_SPACE_EM = new Map<string, number>([
  ['휴먼명조', 0.5],
  ['바탕', 0.333],
  ['Batang', 0.333],
]);

/**
 * `letterSpacing` / `wordSpacing` (points) and `charScale` that advance the substituted face
 * the way Hangul lays the Hancom face out.
 *
 * Hangul sets a syllable 1 em wide and a space half an em, and applies 자간
 * as a percent of *each glyph's own advance* before 장평 (measured in the
 * official PDFs of statutory forms; rhwp takes it after): at −14 % a 1 em
 * syllable advances 0.86 em and a 0.5 em space 0.43 em. The model's spacing is one
 * constant per character, so it is solved for the two glyphs that carry a
 * Hangul line: syllables get `letterSpacing` (percent × size for a 1 em
 * syllable, see `syllableEm` for others), and spaces get `wordSpacing` on top so a space lands on
 * Hangul's width as well. Without the second term every web space (~0.25
 * em) also lost the full syllable spacing and a −14 % line rendered 11 %
 * short; with it, the sample's lines wrap where Hangul wraps them.
 *
 * What the glyphs of the web face lack is made up by layout, a glyph at a
 * time (`withHangulWidth`): it is not the same for syllables and digits.
 *
 * The half em is Hangul's layout rule, not a metric of Hancom faces: it
 * holds for Arial too. A run with 글꼴에 어울리는 빈칸 (`useFontSpace`)
 * takes its Latin-slot face's own space instead (`SOURCE_SPACE_EM`).
 */
function hangulAdvanceSpacing(
  ir: HwpDocument,
  cs: HwpCharShape,
  fontSizePt: number,
  family: string | undefined,
  bold: boolean,
): Pick<InlineStyle, 'letterSpacing' | 'wordSpacing' | 'charScale'> {
  const spacing = cs.spacings[HANGUL] ?? 0;
  const tracking = (Number.isFinite(spacing) ? spacing : 0) / 100;
  const spaceEm = webSpaceEm(family, bold);
  const targetEm = targetSpaceEm(ir, cs, spaceEm);
  // 장평 scales every glyph, spaces included, but not the 자간 between them.
  const ratio = normalizeCharScale((cs.ratios[HANGUL] ?? 100) / 100) ?? 1;
  const face = ir.fontFaces[HANGUL]?.[cs.fontIds[HANGUL]];
  const syllable = syllableEm(face?.name?.trim() ?? '', isBoldHft(ir, cs));
  const letter = round2(fontSizePt * (syllable * (ratio + tracking) - ratio));
  const word = round2(fontSizePt * (targetEm * (ratio + tracking) - ratio * spaceEm) - letter);
  const out: Pick<InlineStyle, 'letterSpacing' | 'wordSpacing' | 'charScale'> = {};
  if (ratio !== 1) out.charScale = ratio;
  if (letter !== 0) out.letterSpacing = letter;
  if (word !== 0) out.wordSpacing = word;
  return out;
}

/** Hangul's space in em, given that of the web face. */
function targetSpaceEm(ir: HwpDocument, cs: HwpCharShape, webEm: number): number {
  if (!cs.useFontSpace) return HALF_EM_SPACE;
  return SOURCE_SPACE_EM.get(ir.fontFaces[LATIN]?.[cs.fontIds[LATIN]]?.name?.trim() ?? '') ?? webEm;
}

/** How wide Hangul sets a space of `cs` and a fixed-width one (고정폭 빈칸), in points. */
export function hangulSpacePt(ir: HwpDocument, cs: HwpCharShape): { space: number; fixed: number } {
  const percent = (cs.ratios[HANGUL] ?? 100) + (cs.spacings[HANGUL] ?? 0);
  const em = (charShapeFontSizePt(cs) * (Number.isFinite(percent) ? percent : 100)) / 100;
  const { style } = mapCharShape(ir, cs);
  return { space: targetSpaceEm(ir, cs, webSpaceEm(style.fontFamily, !!style.bold)) * em, fixed: (HALF_EM_SPACE / 2) * em };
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
      // distribute (배분) and divide (나눔) also get a `justifyKind`.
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
  const pitchPt = linePitchPt(ps, font);
  if (pitchPt === undefined) return undefined;
  return normalizeLineHeight(Math.round((pitchPt / (fontSizePt(font) * singleLineEm(font.family))) * 1e4) / 1e4);
}

function fontSizePt(font: ParagraphFont): number {
  return font.sizePt > 0 ? font.sizePt : 10;
}

/**
 * How high a font is, in em, for paragraphs with 글꼴에 어울리는 줄 높이; others
 * and the other faces of Korean forms are 1 em (the `LineSeg` records of Hangul).
 */
const FONT_HEIGHT_EM = new Map([['맑은 고딕', 1.332], ['Malgun Gothic', 1.332]]);

/**
 * Hangul's pitch at a line spacing in percent. The gap under the text is a
 * whole multiple of 4 HWPUNIT, halves going away from zero (every one of the
 * 19,120 line records measured).
 */
export function percentPitchPt(sizePt: number, percent: number): number {
  const steps = (sizePt * (percent - 100)) / 4;
  return sizePt + (Math.sign(steps) * Math.round(round2(Math.abs(steps))) * 4) / 100;
}

/** How high Hangul has a line of `family` in a paragraph of shape `ps`, in em. */
export function fontHeightEm(ps: HwpParaShape, family: string | undefined): number {
  return ps.fontLineHeight ? FONT_HEIGHT_EM.get(family ?? '') ?? 1 : 1;
}

/** Hangul's pitch of a line in points, or `undefined` for none it can have. */
function linePitchPt(ps: HwpParaShape, font: ParagraphFont): number | undefined {
  const sizePt = fontSizePt(font) * fontHeightEm(ps, font.family);
  const valuePt = ps.lineSpacing / 100; // HWPUNIT: 100 per point
  let pitchPt: number;
  switch (ps.lineSpacingType) {
    case 'percent':
      pitchPt = percentPitchPt(sizePt, ps.lineSpacing);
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
  // 0 % sets the next line on top of this one; the model has no pitch of 0.
  return Number.isFinite(pitchPt) && pitchPt >= 0 ? Math.max(pitchPt, 0.01) : undefined;
}

/** Map one para shape onto a block style. */
export function mapParaShape(
  ps: HwpParaShape,
  font: ParagraphFont,
): BlockStyle {
  const style: BlockStyle = { ...DEFAULT_BLOCK_STYLE };
  style.alignment = mapAlign(ps.align);
  if (ps.align === 'distribute' || ps.align === 'divide') style.justifyKind = ps.align;
  if (ps.breakHangul) style.breakCjk = true;
  if (ps.breakLatin) style.breakLatin = true;
  if (ps.oneLine) style.oneLine = true;
  style.hangulWidths = true;
  style.spacingOverflow = true;
  const squeeze = normalizeSpaceSqueeze(ps.condense);
  if (squeeze !== undefined) style.spaceSqueeze = squeeze;

  const marginLeft = finitePx(ps.marginLeft);
  const indent = finitePx(ps.indent);
  if (indent < 0) {
    // 내어쓰기: HWP keeps the first line at the left margin and pushes the
    // following lines in by |indent|. In CSS terms that is a wider left
    // margin with a negative first-line indent.
    style.marginLeft = round2(marginLeft - indent);
    style.textIndent = round2(indent);
  } else {
    style.marginLeft = round2(marginLeft);
    style.textIndent = round2(indent);
  }

  const marginRight = round2(finitePx(ps.marginRight));
  // Below 0 the text runs into the padding of its cell, or the margin of the page.
  if (marginRight !== 0) style.marginRight = marginRight;

  style.marginTop = Math.max(0, round2(finitePx(ps.spacingBefore)));
  style.authoredMarginTop = true;
  style.marginBottom = Math.max(0, round2(finitePx(ps.spacingAfter)));
  style.authoredMarginBottom = true;

  const lineHeight = hwpLineHeight(ps, font);
  if (lineHeight !== undefined) {
    style.lineHeight = lineHeight;
    style.authoredLineHeight = true;
  }
  // By a multiple the layout never sets lines closer than their font is high.
  const pitchPt = linePitchPt(ps, font);
  if (pitchPt !== undefined && pitchPt < fontSizePt(font)) style.lineHeightPt = round2(pitchPt);
  return style;
}

function finitePx(hwpUnit: number): number {
  const px = hwpUnitToPx(hwpUnit);
  return Number.isFinite(px) ? px : 0;
}
