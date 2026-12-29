import type { BlockStyle, Inline, InlineStyle } from '../model/types.js';
import { hangulWidth, isSerifFamily } from './fonts.js';
import { Theme } from './theme.js';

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

/**
 * Space advance in em of the faces HWP text is painted in, `[regular, bold]`:
 * Chromium canvas with the Google Fonts files. The HWP import solves
 * `wordSpacing` against it; `withHangulWidth` makes up for a reader whose face
 * differs.
 */
const FACE_SPACE_EM = new Map<string, readonly [number, number]>([
  ['Noto Serif KR', [0.256, 0.25]],
  ['Gothic A1', [0.244, 0.244]],
  ['Noto Sans KR', [0.224, 0.227]],
  ['Nanum Gothic', [0.28, 0.28]],
  ['Nanum Myeongjo', [0.273, 0.273]],
  ['Gowun Dodum', [0.31, 0.31]],
  ['Gowun Batang', [0.31, 0.31]],
]);

/** The same of faces kept by name: they themselves and those that stand in for them. */
const NAMED_SPACE_EM = new Map<string, number>([
  ...['돋움체', 'DotumChe', '굴림체', 'GulimChe'].map((face) => [face, 0.5] as const),
  ...['맑은 고딕', 'Malgun Gothic'].map((face) => [face, 0.352] as const),
]);

const knowsSpace = (family = '') => FACE_SPACE_EM.has(family) || NAMED_SPACE_EM.has(family);

/** Space advance assumed for a face outside the table (web faces: 0.22–0.31). */
const DEFAULT_SPACE_EM = 0.25;

/**
 * Space advance in em that `wordSpacing` was solved against for `family`.
 * `named` is false for a paragraph without `BlockStyle.hangulWidths`: it was
 * imported before the faces kept by name were known.
 */
export function webSpaceEm(family: string | undefined, bold: boolean, named = true): number {
  const own = named ? NAMED_SPACE_EM.get(family ?? '') : undefined;
  return own ?? FACE_SPACE_EM.get(family ?? '')?.[bold ? 1 : 0] ?? DEFAULT_SPACE_EM;
}

/**
 * Brackets of Korean text: 1 em in Hangul's faces, about half that in web
 * ones. With the spaces after one, as justifying stretches between runs.
 */
const WIDE_BRACKET = /([\u3008-\u3011\u3014-\u301B] *)/;
/** The one family the import keeps by name whose own brackets are that narrow too. */
const NARROW_BRACKETS = /^(?:맑은|malgun)/i;
/** What a syllable lacks of 1 em in a real face; more means there were no metrics. */
const MAX_LACK = 0.2;

/** `word` cut around the brackets that `withHangulWidth` gives a face of their own. */
export function hangulPieces(word: string, { fontFamily }: InlineStyle): string[] {
  if (!WIDE_BRACKET.test(word) || NARROW_BRACKETS.test(fontFamily ?? '')) return [word];
  return word.split(WIDE_BRACKET).filter((piece) => piece !== '');
}

/**
 * `inline` as a piece of it (`hangulPieces`) is painted in a paragraph with
 * `BlockStyle.hangulWidths`:
 * - Syllables take 1 em whatever the face. What they lack is spread over the
 *   characters of the piece, since a run has one letter spacing, and kept off
 *   its spaces.
 * - Spaces take the width the import solved, also where the reader's face has
 *   another one than it assumed.
 * - Brackets come from a face that has them 1 em wide: the room beside an
 *   opening one is before it, where no spacing could put it.
 *
 * `advance` is as in `withWordWidths`, so all of it comes to nothing where the
 * reader has the font. Returns `inline` itself when nothing changes.
 */
export function withHangulWidth(
  inline: Inline,
  text: string,
  advance: (text: string, style: InlineStyle) => number,
): Inline {
  const { style } = inline;
  const bracket = WIDE_BRACKET.test(text) && !NARROW_BRACKETS.test(style.fontFamily ?? '');
  const face = isSerifFamily(style.fontFamily ?? '') ? 'Noto Serif KR' : 'Noto Sans KR';
  const em = (style.fontSize ?? Theme.defaultFontSize) * (style.charScale ?? 1);
  const syllables = count(text, SYLLABLE);
  const lack = syllables > 0 ? 1 - advance('가', style) : 0;
  // Spaces alone have no characters to spread it over.
  const letter = syllables > 0 && Math.abs(lack) < MAX_LACK ? (lack * syllables * em) / text.trim().length : 0;
  // An unknown face keeps its own space unless the import gave it another.
  const solved = !!style.wordSpacing || knowsSpace(style.fontFamily);
  const space = solved && count(text, SPACE) > 0
    ? (webSpaceEm(style.fontFamily, style.bold === true) - advance(' ', style)) * em
    : 0;
  if (!bracket && Math.abs(letter) < 0.001 && Math.abs(space) < 0.001) return inline;
  return {
    ...inline,
    style: {
      ...style,
      ...(bracket && { eaFontFamily: face }),
      letterSpacing: (style.letterSpacing ?? 0) + letter,
      wordSpacing: (style.wordSpacing ?? 0) + space - letter,
    },
  };
}
