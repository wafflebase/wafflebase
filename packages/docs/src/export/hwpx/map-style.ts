/** Docs run, paragraph and cell formatting → the shapes of the HWPX header. */
import type { Block, BlockStyle, BorderStyle, CellStyle, InlineStyle } from '../../model/types.js';
import { DEFAULT_BORDER_STYLE, DEFAULT_INLINE_STYLE, LIST_INDENT_PX } from '../../model/types.js';
import { automaticColor, defaultColorResolver, resolveStoredColor, toRgbHexColor, type StoredColor } from '../../model/color.js';
import { normalizeCharScale, normalizeFontSize, normalizeLineHeightPt, normalizeSpaceSqueeze } from '../../model/numeric-attrs.js';
import { listMarkerRoom } from '../../import/hwp/hwp-to-document.js';
import { authoredMarginLeft, blockTextIndents, listMarkerText } from '../../model/list-geometry.js';
import { normalizeListLevel } from '../../model/list-level.js';
import { readTabStops, type TabLeader } from '../../model/tab-stops.js';
import type { BlockSpacing } from '../../model/named-styles.js';
import { docsSingleLineMetrics } from '../../view/font-metrics.js';
import { pointsToHwpUnit, pxToHwpUnit } from '../../import/units.js';
import { SYMBOL_FONT } from '../../model/symbol-font.js';
import { HALF_EM_SPACE, HFT_NAME } from '../../import/hwp/map-style.js';
import { isHeavyHwpFont, KOREAN_SANS_FAMILY, KOREAN_SERIF_FAMILY } from '../../import/hwp/fonts.js';
import { parseHangulFaces, syllableEm } from '../../view/hangul-faces.js';
import { webSpaceEm } from '../../view/word-widths.js';
import { NO_EDGE, TEXT_BORDER_ID, type BorderFill, type CharShape, type Edge, type ParaShape, type TabStopEntry } from './tables.js';

const LINK_COLOR = '#1155CC';

/**
 * Hangul's names for the two broken lines are the reverse of what it draws:
 * `DASH` is the dotted line, `DOT` the dashed one (rhwp checked both against
 * Hangul 2024; the importer reads them so).
 */
const DOTTED = 'DASH';
const DASHED = 'DOT';

const UNDERLINE_SHAPES: Record<NonNullable<InlineStyle['underlineStyle']>, string> = {
  single: 'SOLID',
  heavy: 'SOLID',
  double: 'DOUBLE_SLIM',
  dotted: DOTTED,
  dashed: DASHED,
  wavy: 'WAVE',
};

const BORDER_SHAPES: Record<BorderStyle['style'], string> = {
  none: 'NONE',
  solid: 'SOLID',
  double: 'DOUBLE_SLIM',
  dotted: DOTTED,
  dashed: DASHED,
};

const LEADERS: Record<TabLeader, string> = { dot: DOTTED, hyphen: DASHED, underscore: 'SOLID' };

/** Every line width Hangul has, in mm, as it writes them. */
const LINE_WIDTHS = ['0.1', '0.12', '0.15', '0.2', '0.25', '0.3', '0.4', '0.5', '0.6', '0.7', '1.0', '1.5', '2.0', '3.0', '4.0', '5.0'];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function hex(color: StoredColor | undefined): string | undefined {
  const rgb = toRgbHexColor(resolveStoredColor(defaultColorResolver, color));
  return rgb && `#${rgb}`;
}

/** The face a run names, without the rest of a CSS list. */
function faceOf({ fontFamily }: Pick<InlineStyle, 'fontFamily'>): string {
  const face = (fontFamily ?? '').split(',')[0].trim().replace(/^['"]|['"]$/g, '');
  return face || DEFAULT_INLINE_STYLE.fontFamily!;
}

export function fontSizeOf(style: InlineStyle): number {
  return normalizeFontSize(style.fontSize) ?? DEFAULT_INLINE_STYLE.fontSize!;
}

/**
 * Hangul's own faces for the two web faces an import puts in their place, by
 * the advance of a syllable in em (`syllableEm` of the importer). Hangul has
 * neither web face, and would set one it does not know in 함초롬.
 */
const HANGUL_FACES = new Map<string, [syllable: number, face: string][]>([
  [KOREAN_SERIF_FAMILY, [[1, 'HY신명조'], [0.97, '함초롬바탕'], [1.05, '한양신명조']]],
  [KOREAN_SANS_FAMILY, [[1, 'HY중고딕'], [0.97, '함초롬돋움'], [1.05, '한양중고딕']]],
]);

interface Advance { face: string; spacing: number; fontSpaces: boolean }

/**
 * The face, 자간 and kind of space that `letterSpacing` and `wordSpacing` were
 * solved from: `hangulAdvanceSpacing` of the importer backwards. 자간 is a whole
 * percent, so only the right syllable gives both numbers back to the hundredth
 * they are kept in. `undefined` when none does, as after an edit.
 */
function sourceAdvance(style: InlineStyle, size: number, ratio: number): Advance | undefined {
  const face = faceOf(style);
  // Symbols are set apart after their widths were solved for the face around them.
  if (face === SYMBOL_FONT) {
    return sourceAdvance({ ...style, fontFamily: KOREAN_SERIF_FAMILY }, size, ratio)
      ?? sourceAdvance({ ...style, fontFamily: KOREAN_SANS_FAMILY }, size, ratio);
  }
  return HANGUL_FACES.has(face) ? solveAdvance(face, style, size, ratio) : undefined;
}

function solveAdvance(family: string, style: InlineStyle, size: number, ratio: number): Advance | undefined {
  const own = webSpaceEm(family, style.bold === true);
  const letter = style.letterSpacing || 0;
  const word = style.wordSpacing || 0;
  for (const [syllable, face] of HANGUL_FACES.get(family) ?? []) {
    if (syllable > 1 && !style.bold) continue;
    const spacing = clamp(Math.round(((letter / size + ratio) / syllable - ratio) * 100), -50, 50);
    const advance = ratio + spacing / 100;
    if (Math.abs(size * (syllable * advance - ratio) - letter) > 0.006) continue;
    for (const [em, fontSpaces] of [[HALF_EM_SPACE, false], [own, true]] as const) {
      if (Math.abs(size * (em * advance - ratio * own) - letter - word) <= 0.011) return { face, spacing, fontSpaces };
    }
  }
  return undefined;
}

/**
 * The font of a paragraph without text. An import keeps the pitch of one, as a
 * share of a font it does not keep: solved for the size, in the face most Korean
 * documents are set in or else the sans one.
 */
export function textlessFont(style: Partial<BlockStyle>, defaults: InlineStyle): InlineStyle {
  if (!style.hangulWidths) return defaults;
  const exact = normalizeLineHeightPt(style.lineHeightPt);
  for (const fontFamily of exact && style.lineHeight ? [KOREAN_SERIF_FAMILY, KOREAN_SANS_FAMILY] : []) {
    const { above, below } = docsSingleLineMetrics(fontFamily);
    const fontSize = normalizeFontSize(Math.round(exact! / (style.lineHeight! * (above + below))));
    // Such a pitch is only kept for a font higher than it.
    if (fontSize !== undefined && fontSize > exact!) return { ...defaults, fontFamily, fontSize };
  }
  return { ...defaults, fontFamily: KOREAN_SERIF_FAMILY, fontSize: 10 };
}

/**
 * Whether the spaces of `style` are nearer Hangul's half em than the font's
 * own: `hangulAdvanceSpacing` of the importer, solved for the space. That one
 * also sets `wordSpacing` to undo letter spacing on a font's own space, so its
 * presence alone says nothing.
 */
function hasHalfEmSpaces(
  style: InlineStyle, size: number, ratio: number, spacing: number, hangulWidths: boolean,
): boolean {
  if (!style.wordSpacing && !hangulWidths) return false;
  const own = webSpaceEm(faceOf(style), style.bold === true, hangulWidths);
  const added = ((style.wordSpacing || 0) + (style.letterSpacing || 0)) / size;
  // At 장평 50 % and 자간 -50 % nothing has a width.
  const space = (own * ratio + added) / Math.max(0.01, ratio + spacing);
  return Math.abs(space - HALF_EM_SPACE) < Math.abs(space - own);
}

/**
 * `style` with its named style's defaults under it, over `fills` (nearest
 * first), in a paragraph with or without `hangulWidths`.
 */
export function charShape(
  style: InlineStyle, fills: readonly (StoredColor | undefined)[], hangulWidths = false,
): CharShape {
  const size = fontSizeOf(style);
  const ratio = clamp(Math.round((normalizeCharScale(style.charScale) ?? 1) * 100), 50, 200);
  // Symbols keep the faces of the text around them, which is what Hangul names.
  const family = style.fontFamily === SYMBOL_FONT ? style.hangulFaces?.split('|')[0] : style.fontFamily;
  const faces = parseHangulFaces(style.hangulFaces, family);
  const syllable = faces ? syllableEm(faces.hangul, faces.bold) : 1;
  // The inverse of the importer's `hangulAdvanceSpacing` for a syllable.
  const letter = Number.isFinite(style.letterSpacing) ? style.letterSpacing! / size : 0;
  const spacing = clamp(Math.round(((letter + ratio / 100) / syllable) * 100 - ratio), -50, 50);
  // What was stored without its faces: they are worked out from the numbers.
  const source = hangulWidths && !faces ? sourceAdvance(style, size, ratio / 100) : undefined;
  const color = hex(style.color)
    ?? (style.href ? LINK_COLOR : automaticColor('#000000', style.backgroundColor, ...fills).toUpperCase());
  // The import paints 한양견고딕 bold for its weight; its `+` tells a bold one.
  const heavyOnly = !!faces && !faces.bold && HFT_NAME.test(faces.hangul) && isHeavyHwpFont(faces.hangul);
  const shape: CharShape = {
    font: faces?.latin ?? source?.face ?? faceOf(style),
    ...(faces && { eastAsianFont: faces.hangul, symbolFont: faces.symbol, ...(faces.bold && { hft: true }) }),
    ...(style.eaFontFamily && { eastAsianFont: faceOf({ fontFamily: style.eaFontFamily }), hft: false }),
    height: pointsToHwpUnit(size),
    color,
    shade: hex(style.backgroundColor) ?? 'none',
    ratio,
    spacing: source?.spacing ?? spacing,
    fontSpaces: source?.fontSpaces ?? !hasHalfEmSpaces(style, size, ratio / 100, spacing / 100, hangulWidths),
    bold: style.bold === true && !heavyOnly,
    italic: style.italic === true,
  };
  if (style.underline ?? style.href !== undefined) {
    shape.underline = {
      shape: UNDERLINE_SHAPES[style.underlineStyle ?? 'single'] ?? 'SOLID',
      color: hex(style.underlineColor) ?? color,
    };
  }
  if (style.strikethrough) shape.strikeout = style.strikeStyle === 'double' ? 'DOUBLE_SLIM' : 'SOLID';
  if (style.superscript) shape.script = 'supscript';
  else if (style.subscript) shape.script = 'subscript';
  return shape;
}

/** Whether `style` has something a character shape only approximates. */
export function losesTextEffects(style: InlineStyle): boolean {
  return Boolean(style.caps || style.textEffects || (style.underline && style.underlineStyle === 'heavy'));
}

const JUSTIFY_ALIGN = new Map<BlockStyle['justifyKind'], string>([
  ['distribute', 'DISTRIBUTE'],
  ['divide', 'DISTRIBUTE_SPACE'],
]);

const ALIGN: Record<BlockStyle['alignment'], string> = {
  left: 'LEFT', center: 'CENTER', right: 'RIGHT', justify: 'JUSTIFY',
};

/**
 * Line spacing. A percentage is of the font *size* in Hangul but of the font's
 * single line here, so it is solved for the same pitch — the inverse of
 * `hwpLineHeight` in the importer. `font` is the paragraph's tallest.
 */
function lineSpacing(style: BlockStyle, lineHeight: number, font: InlineStyle): ParaShape['lineSpacing'] {
  const exact = normalizeLineHeightPt(style.lineHeightPt);
  // Of an import from Hangul it is a pitch below the font size, which is a percentage there.
  if (exact !== undefined && style.hangulWidths) return { type: 'PERCENT', value: clamp(Math.round((exact / fontSizeOf(font)) * 100), 0, 500) };
  if (exact !== undefined) return { type: 'FIXED', value: pointsToHwpUnit(exact) };
  const least = normalizeLineHeightPt(style.minLineHeightPt);
  if (least !== undefined) return { type: 'AT_LEAST', value: pointsToHwpUnit(least) };
  const { above, below } = docsSingleLineMetrics(faceOf(font), style.namedFontLines);
  // The layout never sets lines closer than the font is high.
  return { type: 'PERCENT', value: clamp(Math.round(lineHeight * (above + below) * 100), 100, 500) };
}

/** Where a list item's marker starts, from the edge of its column. */
function markerLeft(block: Block): number {
  if (block.marker?.marginLevel !== undefined) return authoredMarginLeft(block) + (block.style.textIndent ?? 0);
  // Where `listMarkerX` draws it, moved by the item's own margin.
  return (block.style.marginLeft ?? 0) + LIST_INDENT_PX * normalizeListLevel(block.listLevel) + LIST_INDENT_PX / 2 - 4;
}

export function paraShape(
  block: Block,
  spacing: BlockSpacing,
  font: InlineStyle,
  tabPrId: number,
  heading: ParaShape['heading'] = { type: 'NONE', idRef: 0, level: 0 },
): ParaShape {
  const { style } = block;
  let { marginLeft: left, textIndent: indent } = blockTextIndents(block);
  if (heading.type === 'NUMBER' || heading.type === 'BULLET') {
    // Hangul puts the marker at the margin and hangs the text after it.
    left = markerLeft(block);
    // An indent of the file's own stays; the importer's room for the marker is none.
    const own = block.marker?.marginLevel === undefined ? 0 : Math.min(0, style.textIndent || 0);
    const bullet = heading.type === 'BULLET' ? listMarkerText(block) : undefined;
    indent = Math.abs(own + listMarkerRoom(fontSizeOf(font), bullet)) < 0.02 ? 0 : own;
  } else if (indent < 0) {
    // Its margin is that of the first line; the others go in by the indent.
    left += indent;
  }
  return {
    align: (style.alignment === 'justify' && JUSTIFY_ALIGN.get(style.justifyKind)) || (ALIGN[style.alignment] ?? 'LEFT'),
    heading,
    breakSyllables: style.breakCjk === true,
    breakLatin: style.breakLatin === true && !style.keepWords,
    oneLine: style.oneLine === true,
    condense: Math.round(normalizeSpaceSqueeze(style.spaceSqueeze) ?? 0),
    widowOrphan: style.widowControl === true,
    keepWithNext: style.keepNext === true,
    keepLines: style.keepLines === true,
    indent: pxToHwpUnit(indent || 0),
    left: pxToHwpUnit(left || 0),
    right: pxToHwpUnit(style.marginRight || 0),
    // Hangul has no spacing below 0: what the one below lacks comes off the one above.
    before: pxToHwpUnit(Math.max(0, spacing.marginTop + Math.min(0, spacing.marginBottom))),
    after: pxToHwpUnit(Math.max(0, spacing.marginBottom)),
    lineSpacing: lineSpacing(style, spacing.lineHeight, font),
    tabPrId,
    borderFillId: TEXT_BORDER_ID,
  };
}

export function tabStops(style: Partial<BlockStyle>): TabStopEntry[] {
  return (readTabStops(style.tabStops) ?? []).map(({ pos, align, leader }) => ({
    pos: pxToHwpUnit(pos),
    type: align.toUpperCase(),
    leader: leader ? LEADERS[leader] : 'NONE',
  }));
}

function edge(border: BorderStyle | undefined): Edge {
  const { width, color, style } = border ?? DEFAULT_BORDER_STYLE;
  if (style === 'none' || !(width > 0)) return NO_EDGE;
  // Hangul's width of a double line is that of both lines and the gap.
  const mm = (style === 'double' ? width * 3 : width) * 25.4 / 96;
  const nearest = LINE_WIDTHS.reduce((best, w) => (Math.abs(Number(w) - mm) < Math.abs(Number(best) - mm) ? w : best));
  return { type: BORDER_SHAPES[style] ?? 'SOLID', width: `${nearest} mm`, color: hex(color) ?? '#000000' };
}

/** Hangul has one line for both diagonals of a cell: the falling one's, when they differ. */
function diagonal({ borderDiagonalDown: down, borderDiagonalUp: up }: CellStyle): BorderFill['diagonal'] {
  const [falling, rising] = [down, up].map((border) => (border ? edge(border) : NO_EDGE));
  const [slash, backSlash] = [rising !== NO_EDGE, falling !== NO_EDGE];
  return slash || backSlash ? { line: backSlash ? falling : rising, slash, backSlash } : undefined;
}

/** A cell's lines and fill; an edge it does not name is drawn as the editor does. */
export function cellBorderFill(style: CellStyle): BorderFill {
  const fill = hex(style.backgroundColor);
  const crossed = diagonal(style);
  return {
    left: edge(style.borderLeft),
    right: edge(style.borderRight),
    top: edge(style.borderTop),
    bottom: edge(style.borderBottom),
    ...(crossed && { diagonal: crossed }),
    ...(fill && { fill }),
  };
}

/** The line a horizontal rule is, as the bottom border of an empty paragraph. */
export const RULE_BORDER: BorderFill = {
  left: NO_EDGE,
  right: NO_EDGE,
  top: NO_EDGE,
  bottom: { type: 'SOLID', width: '0.25 mm', color: '#000000' },
};
