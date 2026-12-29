import type { BlockStyle, Inline, InlineStyle } from '../model/types.js';
import { HANGUL_DOT_FACE } from './drawn-text.js';
import { hangulWidth, isSerifFamily } from './fonts.js';
import { Theme } from './theme.js';

const SYLLABLE = /[\uAC00-\uD7A3]/g;
const SPACES = ' \u00A0\t\n';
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
  ...['돋움', 'Dotum'].map((face) => [face, 0.333] as const),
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
 * Advances in em that Hangul gives the marks and digits of two proportional
 * faces, read from the glyph widths of PDF files it wrote. Web faces differ by
 * up to half an em (`√` of 돋움: 0.5, of Gothic A1: 0.77), which moves the end
 * of a line by a syllable or more. A character left out keeps its own advance.
 */
const widths = (groups: Record<string, number>) =>
  new Map(Object.entries(groups).flatMap(([chars, em]) => Array.from(chars, (c) => [c, em] as const)));
const DOTUM_EM = widths({
  '0123456789*+a': 0.583, '(),.': 0.375, '"/': 0.416, '%m': 0.916, '-': 0.589, ':': 0.339, '<>': 0.625,
  '[]√': 0.5, '_': 0.502, '~': 0.791, '·': 0.332, '×': 0.833, '‘’': 0.291, '“”': 0.458, '•': 0.353, '■□': 0.889,
  'bo': 0.599, 'ce': 0.558, 'g': 0.597, 'h': 0.56, 'k': 0.509, 'l': 0.23, 'n': 0.568, 'p': 0.601, 'r': 0.32,
  's': 0.515, 't': 0.312, 'w': 0.724,
});
const MALGUN_EM = widths({
  '0123456789': 0.55, '()[]': 0.304, ',.:·': 0.218, '/': 0.395, '<>=×√': 0.7, '“”': 0.378, '※': 0.8,
  '「」': 0.57, 'g': 0.602, 'm': 0.879,
});
/** 한양견고딕 of most form titles, which the import maps to Gothic A1: regular, bold. */
const HEADING_EM = [widths({ '()': 0.367, '[]': 0.338 }), widths({ '()': 0.4, '[]': 0.368 })];

/** The advance of `char` in em in the face `family` names, where it is known. */
function namedEm(char: string, family: string | undefined, bold: boolean): number | undefined {
  // The bullet of many forms, which Hangul takes from its own font: under half an em in web faces.
  if (char === '▪') return 1;
  switch (family) {
    case 'Gothic A1':
      return HEADING_EM[bold ? 1 : 0].get(char);
    case '돋움':
    case 'Dotum':
      return DOTUM_EM.get(char);
    case '맑은 고딕':
    case 'Malgun Gothic':
      // Its bold is another font.
      return bold ? undefined : MALGUN_EM.get(char);
    case '돋움체':
    case 'DotumChe':
    case '굴림체':
    case 'GulimChe':
      return char > ' ' && char <= '~' ? 0.5 : undefined;
    default:
      return undefined;
  }
}

const BRACKET = '\\u3008-\\u3011\\u3014-\\u301B';
/** The middle dot of Korean text. */
const DOT = '\u318D';
/**
 * What takes 1 em in Hangul's faces and less or more in web ones: brackets,
 * the middle dot and squared units (`㎡`, up to 1.7 em).
 */
const WIDE = new RegExp(`[${BRACKET}${DOT}\\u3380-\\u33DF]`);
/** Hangul's fixed-width space (고정폭 빈칸, control 31), and its width in em. */
const FIXED_SPACE = '\u2007';
const FIXED_SPACE_EM = 0.25;
/** With the spaces after a wide one, as justifying stretches between runs. */
const PIECE = new RegExp(`(${WIDE.source} *|${FIXED_SPACE}+)`);
/** The one family the import keeps by name whose own brackets are half an em too. */
const NARROW_BRACKETS = /^(?:맑은|malgun)/i;
/** What a syllable lacks of 1 em in a real face; more means there were no metrics. */
const MAX_LACK = 0.2;

/** `word` cut around what `withHangulWidth` gives a face or a spacing of its own. */
export function hangulPieces(word: string): string[] {
  return PIECE.test(word) ? word.split(PIECE).filter((piece) => piece !== '') : [word];
}

/** Whether `text` is a piece that must keep its own spacing. */
export const isFixedSpace = (text: string) => text.startsWith(FIXED_SPACE);

/**
 * `inline` as a piece of it (`hangulPieces`) is painted in a paragraph with
 * `BlockStyle.hangulWidths`:
 * - Syllables take 1 em whatever the face, and marks and digits what they have
 *   in the face the text names (`namedEm`). What the painted face lacks is
 *   spread over the characters of the piece, since a run has one letter
 *   spacing, and kept off its spaces.
 * - Letter spacing is a percent of each glyph's own advance in Hangul, and the
 *   import solved it for syllables; narrower characters give the rest back.
 * - Spaces take the width the import solved, also where the reader's face has
 *   another one than it assumed.
 * - Brackets, middle dots and units come from a face that has them 1 em wide:
 *   the room beside an opening bracket is before it, where no spacing could
 *   put it.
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
  const { fontFamily } = style;
  const em = (style.fontSize ?? Theme.defaultFontSize) * (style.charScale ?? 1);
  const wide = WIDE.exec(text)?.[0];
  let face: string | undefined;
  if (wide === DOT) face = HANGUL_DOT_FACE;
  // Units also not where the painted face has them 1 em wide.
  else if (wide && (wide >= '\u3380' ? Math.abs(advance(wide, style) - 1) > 0.01 : !NARROW_BRACKETS.test(fontFamily ?? ''))) {
    face = isSerifFamily(fontFamily ?? '') ? 'Noto Serif KR' : 'Noto Sans KR';
  }

  let lack = 0;
  let letters = 0;
  if (Math.abs(1 - advance('가', style)) < MAX_LACK) {
    const spacing = (style.letterSpacing ?? 0) / em;
    for (const char of text) {
      if (!SPACES.includes(char)) letters += 1;
      const isSyllable = char >= '\uAC00' && char <= '\uD7A3';
      const target = isSyllable || (face && WIDE.test(char)) ? 1
        : char === FIXED_SPACE ? FIXED_SPACE_EM : namedEm(char, fontFamily, style.bold === true);
      if (target === undefined && (spacing === 0 || SPACES.includes(char))) continue;
      const own = isSyllable ? advance('가', style) : advance(char, face ? { ...style, eaFontFamily: face } : style);
      const width = target ?? own;
      lack += width - own - (1 - width) * spacing;
    }
  }
  const spaces = count(text, SPACE);
  const letter = (lack * em) / Math.max(1, letters);
  // An unknown face keeps its own space unless the import gave it another.
  const solved = !!style.wordSpacing || knowsSpace(fontFamily);
  const space = solved && spaces > 0
    ? (webSpaceEm(fontFamily, style.bold === true) - advance(' ', style)) * em
    : 0;
  if (!face && Math.abs(letter) < 0.001 && Math.abs(space) < 0.001) return inline;
  return {
    ...inline,
    style: {
      ...style,
      ...(face && { eaFontFamily: face }),
      letterSpacing: (style.letterSpacing ?? 0) + letter,
      wordSpacing: (style.wordSpacing ?? 0) + space - letter,
    },
  };
}
