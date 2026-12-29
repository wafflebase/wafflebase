import type { InlineStyle } from '../model/types.js';
import { advanceWidth, type ResolvedFont, type TextMeasurer } from './measurer.js';
import { isUprightInVertical, verticalPunctuationShift } from './vertical-orientation.js';

/**
 * Which glyphs stand upright in a text body whose lines run down the page
 * (the host turns the whole body 90° clockwise):
 * - `'mixed'`: East-Asian ones; Latin stays turned (OOXML `eaVert`).
 * - `'upright'`: all of them, one per row (OOXML `wordArtVert`).
 */
export type VerticalGlyphs = 'mixed' | 'upright';

/**
 * `eaFontFamily` of the middle dot (`ㆍ`, U+318D) of a Hangul import. Web faces
 * draw it as a speck or a slanted drop; `・` of Noto Serif KR has the size and
 * place of the dot in Hangul's faces, so that is drawn instead. A chain, so
 * that no font a document can name is mistaken for it; the piece names the
 * family alone, by which hosts without CSS look a face up.
 */
export const HANGUL_DOT_FACE = "'Noto Serif KR', serif";
const HANGUL_DOT_FAMILY = 'Noto Serif KR';

/** Small capitals are drawn at this share of the font size, as in Office. */
export const SMALL_CAPS_SCALE = 0.8;

/**
 * A stretch of a run painted with one font size and one orientation. `text`
 * is what is drawn, which capitals make differ from what is stored;
 * `start` is where it begins in the stored text.
 */
export interface DrawnPiece {
  text: string;
  start: number;
  /** Share of the run's font size. */
  scale: number;
  /** One glyph that stands upright in a one-em cell along the line. */
  upright: boolean;
  /** Face to draw it in where that is not the run's own. */
  family?: string;
  /** The number to draw in a square of one em (`boxedNumber`) in place of `text`. */
  boxed?: string;
  /** The square is a circle. */
  circled?: boolean;
}

/** A number of up to two digits in a combining enclosing circle or square. */
const BOXED = /([0-9]{1,2})([\u20DD\u20DE])/;

/** Where the boxed numbers of `text` start and end. */
export function boxedSpans(text: string): [number, number][] {
  if (!BOXED.test(text)) return [];
  return [...text.matchAll(new RegExp(BOXED, 'g'))].map((m) => [m.index, m.index + m[0].length]);
}

/**
 * How Hangul puts together a number in a box, in em: the square (`left` and
 * `bottom` from the pen on the baseline), its line, and the digits' size and
 * rise. A circle fills the square. No font we serve joins U+20DD or U+20DE to a
 * digit.
 */
export function boxedNumber(digits: string, circled = false) {
  if (circled) return { left: 0.05, bottom: -0.09, side: 0.9, line: 0.04, scale: 0.62, rise: 0.36 - 0.62 * 0.36 };
  const scale = digits.length > 1 ? 0.55 : 0.7;
  return { left: 0.11, bottom: -0.03, side: 0.78, line: 0.05, scale, rise: 0.36 - scale * 0.36 };
}

/** What makes a run draw differently from how it is stored. */
export type DrawnTextStyle = Pick<InlineStyle, 'caps' | 'eaFontFamily' | 'csFontFamily'>;

/**
 * Which of a run's faces a character takes. DrawingML names the faces but not
 * the characters, so the ranges are WordprocessingML's for `<w:rFonts>`
 * (ECMA-376 17.3.2.26), without what it settles by language or by a hint.
 * Private-use and surrogate code points stay with the Latin face, except the
 * supplementary ideographs. Hebrew through Tai Tham are `<a:cs>` in full.
 */
export const EAST_ASIAN =
  /[\u1100-\u11FF\u2E80-\u2FDF\u2FF0-\uA4CF\uA960-\uA97F\uAC00-\uD7FF\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFFEF\u{20000}-\u{3FFFF}]/u;
const COMPLEX_SCRIPT =
  /[\u0590-\u109F\u1780-\u17FF\u1980-\u19FF\u1A20-\u1AAF\uA9E0-\uA9FF\uAA60-\uAADF\uFB1D-\uFDFF\uFE70-\uFEFE]/;

function hasScriptFace(text: string, { eaFontFamily, csFontFamily }: DrawnTextStyle): boolean {
  return (!!eaFontFamily && EAST_ASIAN.test(text)) || (!!csFontFamily && COMPLEX_SCRIPT.test(text));
}

/** The face `cluster` takes when that is not the run's own. */
function scriptFace(cluster: string, style: DrawnTextStyle): string | undefined {
  if (EAST_ASIAN.test(cluster)) return style.eaFontFamily || undefined;
  return COMPLEX_SCRIPT.test(cluster) ? style.csFontFamily || undefined : undefined;
}

/**
 * One character with everything that attaches to it: combining marks,
 * variation selectors, joined emoji, a Hangul syllable written in jamo.
 */
const CLUSTER =
  /\p{RI}{2}|.(?:[\p{M}\u200C\u1160-\u11FF\u{1F3FB}-\u{1F3FF}]|\u200D.)*/gsu;
const BOXED_OR_CLUSTER = new RegExp(`${BOXED.source}|${CLUSTER.source}`, CLUSTER.flags);

/**
 * How a run's stored text is drawn, or `undefined` when it is drawn as stored
 * in one go — the ordinary case, which every caller keeps on its old path.
 */
export function drawnPieces(
  text: string,
  style: DrawnTextStyle,
  vertical?: VerticalGlyphs,
): DrawnPiece[] | undefined {
  const { caps } = style;
  const scripts = hasScriptFace(text, style);
  const boxes = BOXED.test(text);
  if (!caps && !vertical && !scripts && !boxes) return undefined;
  if (caps === 'all' && !vertical && !scripts && !boxes) {
    return [{ text: text.toUpperCase(), start: 0, scale: 1, upright: false }];
  }
  const pieces: DrawnPiece[] = [];
  for (const match of text.matchAll(boxes ? BOXED_OR_CLUSTER : CLUSTER)) {
    const cluster = match[0];
    if (boxes && match[1]) {
      pieces.push({ text: cluster, start: match.index!, scale: 1, upright: false, boxed: match[1], ...(match[2] === '\u20DD' && { circled: true }) });
      continue;
    }
    const dot = cluster === '\u318D' && style.eaFontFamily === HANGUL_DOT_FACE;
    const drawn = dot ? '\u30FB' : caps ? cluster.toUpperCase() : cluster;
    const scale = caps === 'small' && !dot && drawn !== cluster ? SMALL_CAPS_SCALE : 1;
    const upright =
      vertical === 'upright' ? /\S/.test(cluster) : vertical === 'mixed' && isUprightInVertical(cluster);
    const face = scripts ? scriptFace(cluster, style) : undefined;
    const family = face === HANGUL_DOT_FACE ? HANGUL_DOT_FAMILY : face;
    const last = pieces[pieces.length - 1];
    if (last && !upright && !last.upright && !last.boxed && last.scale === scale && last.family === family) {
      last.text += drawn;
    } else {
      pieces.push({ text: drawn, start: match.index!, scale, upright, ...(family && { family }) });
    }
  }
  return pieces;
}

/** Advance of one piece along its line, in px. */
function pieceAdvance(piece: DrawnPiece, font: ResolvedFont, measurer: TextMeasurer): number {
  const { caps: _caps, vertical: _vertical, eaFontFamily: _ea, csFontFamily: _cs, ...own } = font;
  const plain = piece.family ? { ...own, family: piece.family } : own;
  const size = font.size * piece.scale;
  return piece.upright || piece.boxed
    ? uprightAdvance(size, font)
    : measurer.measureWidth(piece.text, piece.scale === 1 ? plain : { ...plain, size });
}

/** An upright glyph or a boxed number takes one em of the line, whatever its own width. */
export function uprightAdvance(
  size: number,
  font: Pick<ResolvedFont, 'letterSpacing' | 'charScale'>,
): number {
  return advanceWidth(size, 'x', font);
}

/**
 * Width of stored `text` as it is drawn. Every measurement of a run goes
 * through here rather than straight to the measurer, so a prefix of the stored
 * text gives the caret's position even where the drawn text is longer (`ß` is
 * drawn `SS`).
 */
export function measureDrawnText(
  measurer: TextMeasurer,
  text: string,
  font: ResolvedFont,
): number {
  const pieces = drawnPieces(text, font, font.vertical);
  if (!pieces) return measurer.measureWidth(text, font);
  let width = 0;
  for (const piece of pieces) width += pieceAdvance(piece, font, measurer);
  return width;
}

/** Baseline of an em box below its centre, in em. */
const EM_CENTER_TO_BASELINE = 0.38;

/**
 * Where an upright glyph goes: turn the page back 90° about (`cx`, `cy`) and
 * draw it horizontally centred there with its baseline `dy` below, after moving
 * it by `dx`. `x` / `baselineY` are the pen position in the turned line, and
 * `size` the glyph's font size. The em box of East-Asian and Latin text shares
 * a centre line, as PowerPoint draws them.
 */
export function uprightPlacement(
  text: string,
  x: number,
  baselineY: number,
  size: number,
  charScale = 1,
): { cx: number; cy: number; dx: number; dy: number } {
  const shift = verticalPunctuationShift(text);
  return {
    cx: x + (size * charScale) / 2,
    cy: baselineY - size * EM_CENTER_TO_BASELINE,
    dx: shift * size,
    dy: size * (EM_CENTER_TO_BASELINE - shift),
  };
}
