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
}

/**
 * One character with everything that attaches to it: combining marks,
 * variation selectors, joined emoji, a Hangul syllable written in jamo.
 */
const CLUSTER =
  /\p{RI}{2}|.(?:[\p{M}\u200C\u1160-\u11FF\u{1F3FB}-\u{1F3FF}]|\u200D.)*/gsu;

/**
 * How a run's stored text is drawn, or `undefined` when it is drawn as stored
 * in one go — the ordinary case, which every caller keeps on its old path.
 */
export function drawnPieces(
  text: string,
  caps: InlineStyle['caps'],
  vertical?: VerticalGlyphs,
): DrawnPiece[] | undefined {
  if (!caps && !vertical) return undefined;
  if (caps === 'all' && !vertical) {
    return [{ text: text.toUpperCase(), start: 0, scale: 1, upright: false }];
  }
  const pieces: DrawnPiece[] = [];
  for (const match of text.matchAll(CLUSTER)) {
    const cluster = match[0];
    const drawn = caps ? cluster.toUpperCase() : cluster;
    const scale = caps === 'small' && drawn !== cluster ? SMALL_CAPS_SCALE : 1;
    const upright =
      vertical === 'upright' ? /\S/.test(cluster) : vertical === 'mixed' && isUprightInVertical(cluster);
    const last = pieces[pieces.length - 1];
    if (last && !upright && !last.upright && last.scale === scale) last.text += drawn;
    else pieces.push({ text: drawn, start: match.index!, scale, upright });
  }
  return pieces;
}

/** Advance of one piece along its line, in px. */
function pieceAdvance(piece: DrawnPiece, font: ResolvedFont, measurer: TextMeasurer): number {
  const { caps: _caps, vertical: _vertical, ...plain } = font;
  const size = font.size * piece.scale;
  return piece.upright
    ? uprightAdvance(size, font)
    : measurer.measureWidth(piece.text, piece.scale === 1 ? plain : { ...plain, size });
}

/** An upright glyph takes one em of the line, whatever its own width. */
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
  const pieces = drawnPieces(text, font.caps, font.vertical);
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
