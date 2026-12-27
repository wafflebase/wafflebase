import type { BlockStyle, Inline, InlineStyle } from '../model/types.js';
import { hangulWidth } from './fonts.js';

const SYLLABLE = /[\uAC00-\uD7A3]/g;
const SPACE = /[ \u00A0]/g;
/** A space with Hangul on both sides, the only kind Word balances. */
export const SPACE_IN_HANGUL = /(?<=[\uAC00-\uD7A3])[ \u00A0](?=[\uAC00-\uD7A3])/g;

/** Space of the Korean faces of Windows and Hancom, in em. */
const KOREAN_SPACE = 1 / 3;
/** What a space takes over at most for the syllables around it, in em. */
const MAX_SHARE = 0.4;

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

/**
 * Widen the spaces of a Word import so that its Korean lines hold what they
 * hold in Word, whichever face is painted. Per space:
 * - what it lacks of the space in the font the text names, or of the half em
 *   it has between Hangul where the file balances it (`halfEmSpaces`);
 * - its share of what the syllables lack of the em they take in that font.
 *   Painters have no spacing for Hangul alone.
 *
 * Measured (`advance`, in em, without the style's own spacing), not looked up,
 * so that it comes to nothing where the reader has the font. A run has one
 * spacing, the average of its spaces. Returns `inlines` itself when nothing
 * changes.
 */
export function withWordWidths(
  inlines: Inline[],
  { halfEmSpaces, namedFontLines }: BlockStyle,
  advance: (text: string, style: InlineStyle) => number,
): Inline[] {
  if (!halfEmSpaces && !namedFontLines) return inlines;
  const text = inlines.map((inline) => inline.text).join('');
  const syllables = count(text, SYLLABLE);
  if (syllables === 0) return inlines;
  const perSpace = syllables / Math.max(1, count(text, SPACE));
  const balanced = new Set(halfEmSpaces ? Array.from(text.matchAll(SPACE_IN_HANGUL), (m) => m.index) : []);
  let start = 0;
  return inlines.map((inline) => {
    const { style } = inline;
    const from = start;
    start += inline.text.length;
    const hangul = hangulWidth(style.fontFamily);
    const spaces = Array.from(inline.text.matchAll(SPACE), (m) => balanced.has(from + m.index));
    if (!hangul || style.fontSize === undefined || spaces.length === 0) return inline;
    const own = advance(' ', style);
    const named = namedFontLines && hangul === 'em';
    const plain = named ? Math.max(own, KOREAN_SPACE) : own;
    const share = spaces.filter(Boolean).length / spaces.length;
    let add = share * 0.5 + (1 - share) * plain - own;
    if (named) add += Math.min(MAX_SHARE, Math.max(0, 1 - advance('가', style)) * perSpace);
    const points = add * style.fontSize * (style.charScale ?? 1);
    if (Math.abs(points) < 0.01) return inline;
    return { ...inline, style: { ...style, wordSpacing: (style.wordSpacing ?? 0) + points } };
  });
}
