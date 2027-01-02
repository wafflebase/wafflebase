import type { BlockStyle, Inline, InlineStyle } from '../model/types.js';
import { boxedSpans, HANGUL_DOT_FACE } from './drawn-text.js';
import { hangulFaceEm, parseHangulFaces, syllableEm, type HangulFaces } from './hangul-faces.js';
import { hangulWidth, isSerifFamily } from './fonts.js';
import { pdfFaceEm } from './pdf-face-widths.js';
import { Theme } from './theme.js';

const SYLLABLE = /[\uAC00-\uD7A3]/g;
const SYLLABLE_ONLY = /^[\uAC00-\uD7A3]$/;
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

/** 한양견고딕 of most form titles, which the import maps to Gothic A1: regular, bold. */
const HEADING_EM = [
  new Map([['(', 0.367], [')', 0.367], ['[', 0.338], [']', 0.338]]),
  new Map([['(', 0.4], [')', 0.4], ['[', 0.368], [']', 0.368]]),
];

/** Faces the import keeps by name, for syllables, Latin and symbols alike. */
const KEPT_BY_NAME = /^(?:바탕체?|돋움체?|굴림체|맑은 고딕|Batang|BatangChe|Dotum|DotumChe|GulimChe|Malgun Gothic)$/;

/** Whether `family` says by itself in which faces Hangul laid a run out. */
export const keepsHangulFaces = (family: string) => KEPT_BY_NAME.test(family);

/** The faces a run was laid out in by Hangul, where the document says so. */
function facesOf({ hangulFaces, fontFamily, bold }: InlineStyle): HangulFaces | undefined {
  const faces = parseHangulFaces(hangulFaces, fontFamily);
  if (faces) return { ...faces, boldRun: bold === true };
  if (!fontFamily || !KEPT_BY_NAME.test(fontFamily)) return undefined;
  return { hangul: fontFamily, latin: fontFamily, symbol: fontFamily, bold: false };
}

/** Hangul counts letter spacing in steps of 4 of its units, 1/100 pt each. */
const TRACKING_STEP_PT = 0.04;
/** The import stores spacing in 1/100 pt, half of which it can be off. */
const STORED_ERROR_PT = 0.006;

/**
 * What letter spacing adds to a glyph of `width` em in a run whose glyphs of
 * 1 em advance `share` em. The author gives a percent of the glyph, and Hangul
 * rounds what comes of it, for each glyph: -1 % of 14 pt is -0.16 pt and not
 * -0.14, which over a line is the syllable that just fits. Of 4,425 lines that
 * 177 public documents record, 14 contradict this step and 87 no rounding.
 */
function trackingEm(width: number, share: number, { fontSize = Theme.defaultFontSize, charScale = 1 }: InlineStyle): number {
  let percent = (share - 1) * charScale * 100;
  const whole = Math.round(percent);
  if (Math.abs(percent - whole) * fontSize < STORED_ERROR_PT * 100) percent = whole;
  const steps = (width * fontSize * percent) / 100 / TRACKING_STEP_PT;
  const rounded = Math.sign(steps) * Math.floor(Math.abs(steps) + 0.5 + 1e-6);
  return (rounded * TRACKING_STEP_PT) / (fontSize * charScale);
}

/**
 * The letter spacing (pt) the author gave a run of an HWP import: without what
 * the import added for syllables that are not 1 em wide in the face it names.
 */
export function authoredSpacing(style: InlineStyle, char = '가'): number {
  const faces = facesOf(style);
  const syllable = faces ? syllableEm(faces.hangul, faces.bold) : 1;
  const em = (style.fontSize ?? Theme.defaultFontSize) * (style.charScale ?? 1);
  const width = SYLLABLE_ONLY.test(char) ? syllable : faces ? hangulFaceEm(char, faces) ?? 1 : namedEm(char, style.fontFamily, style.bold === true) ?? 1;
  return trackingEm(width, (1 + (style.letterSpacing ?? 0) / em) / syllable, style) * em;
}

/** The advance of `char` in em in a run without `hangulFaces`, where it is known. */
function namedEm(char: string, family: string | undefined, bold: boolean): number | undefined {
  // The bullet of many forms, which Hangul takes from its own font: under half an em in web faces.
  if (char === '▪') return 1;
  return family === 'Gothic A1' ? HEADING_EM[bold ? 1 : 0].get(char) : undefined;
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
/**
 * The unit of a paper size (`210mm×297mm`), on the last line of most forms. Its
 * letters have half an em in 돋움체 and 0.9 em in web faces: spread over the
 * whole word, the difference leaves them on top of each other.
 */
const UNIT = '(?<=\\d)mm(?![A-Za-z])';
/** With the spaces after a wide one, as justifying stretches between runs. */
const PIECE = new RegExp(`(${WIDE.source} *|${FIXED_SPACE}+|${UNIT})`);
/** The one family the import keeps by name whose own brackets are half an em too. */
const MALGUN = /^(?:맑은|malgun)/i;
/** What a syllable lacks of 1 em in a real face; more means there were no metrics. */
const MAX_LACK = 0.2;

/** A word of Latin letters, digits and marks alone, with the spaces after it. */
const LATIN_WORD = /^[!-~\u00A1-\u024F]+[ \u00A0]*$/;
/**
 * Below this share of its own width a Latin word gets narrower glyphs instead
 * of closer ones, which would run into each other. Half-width digits are above
 * it (0.90 in Noto Sans KR, 0.85 in its bold cut), and so are small letters in
 * the regular cut (0.87). `NGUYEN` has 0.76.
 */
const NARROW = 0.84;
/** A tick alone, as in a box to check: `√` has half an em in 돋움. */
const TICK = /^√[ \u00A0]*$/;
/** The least width of a tick, as a share of its own. */
const NARROWEST_TICK = 0.4;
/** The same of words in capitals: `THI`, at 0.93, is to look like the rest of a name. */
const NARROW_CAPITALS = 0.95;

export const isMalgun = (family: string | undefined) => MALGUN.test(family ?? '');

/** `word` cut around what `withHangulWidth` gives a face or a spacing of its own. */
export function hangulPieces(word: string): string[] {
  return PIECE.test(word) ? word.split(PIECE).filter((piece) => piece !== '') : [word];
}

/** Whether `text` is a piece that must keep its own spacing. */
export const isFixedSpace = (text: string) => text.startsWith(FIXED_SPACE);

const UNIT_AT = new RegExp(UNIT, 'y');

/** Whether the unit of a size, which has glyphs of its own width, starts or ends at `at` in `text`. */
export const isSizeUnitEdge = (text: string, at: number) => [at, at - 2].some((start) => {
  UNIT_AT.lastIndex = start;
  return start > 0 && UNIT_AT.test(text);
});

/**
 * `inline` as a piece of it (`hangulPieces`) is painted in a paragraph with
 * `BlockStyle.hangulWidths`:
 * - Syllables take 1 em whatever the face, and marks and digits what they have
 *   in the face the text names (`namedEm`). What the painted face lacks is
 *   spread over the characters of the piece, since a run has one letter
 *   spacing, and kept off its spaces.
 * - Letter spacing is a percent of each glyph's own advance in Hangul, and the
 *   import solved it for syllables; narrower characters give the rest back.
 * - A Latin word whose painted glyphs are much wider than those of the face the
 *   text names, such as capitals in 굴림체 with half an em each, gets a narrower
 *   `charScale`, and the letter spacing of the author alone. It is as wide
 *   either way.
 * - Spaces take the width the import solved, also where the reader's face has
 *   another one than it assumed.
 * - Brackets, middle dots and units come from a face that has them 1 em wide:
 *   the room beside an opening bracket is before it, where no spacing could
 *   put it.
 *
 * A character or space whose width in the face of the text is not known is as
 * wide as in the PDF (`pdfFaceEm`), so that lines end where they do there.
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
  const faces = facesOf(style);
  const known = (char: string) => (faces ? hangulFaceEm(char, faces) : namedEm(char, fontFamily, style.bold === true));
  const wide = WIDE.exec(text)?.[0];
  let face: string | undefined;
  if (wide && (known(wide) ?? 1) < 0.9) face = undefined;
  else if (wide === DOT) face = HANGUL_DOT_FACE;
  // Units also not where the painted face has them 1 em wide.
  else if (wide && (wide >= '\u3380' ? Math.abs(advance(wide, style) - 1) > 0.01 : !isMalgun(fontFamily))) {
    face = isSerifFamily(fontFamily ?? '') ? 'Noto Serif KR' : 'Noto Sans KR';
  }

  const painted = face ? { ...style, eaFontFamily: face } : style;
  let lack = 0;
  let letters = 0;
  /** What the characters measure one by one, and whether some are not syllables. */
  let alone = 0;
  /** What they have in the face the text names, and what the author's spacing adds. */
  let named = 0;
  let tracked = 0;
  let marks = false;
  const spacing = (style.letterSpacing ?? 0) / em;
  // The import solved the spacing for this syllable, so that a glyph of
  // `width` advances `width * share` with it.
  const syllable = faces ? syllableEm(faces.hangul, faces.bold) : 1;
  const share = (1 + spacing) / syllable;
  if (Math.abs(1 - advance('가', style)) < MAX_LACK) {
    const boxes = boxedSpans(text);
    // A number in a box is drawn as one character, 1 em wide.
    lack += boxes.length * (trackingEm(1, share, style) - spacing);
    letters += boxes.length;
    let at = 0;
    let box = 0;
    for (const char of text) {
      const from = at;
      at += char.length;
      // The boxes are in the order of the text.
      while (box < boxes.length && boxes[box][1] <= from) box++;
      if (box < boxes.length && from >= boxes[box][0]) continue;
      if (SPACES.includes(char)) continue;
      letters += 1;
      const isSyllable = char >= '\uAC00' && char <= '\uD7A3';
      const target = isSyllable ? syllable
        : char === FIXED_SPACE ? FIXED_SPACE_EM
          : known(char) ?? (face && WIDE.test(char) ? 1 : pdfFaceEm(char, fontFamily, style.bold === true));
      const own = isSyllable ? advance('가', style) : advance(char, painted);
      if (!isSyllable) marks = true;
      alone += own;
      const width = target ?? own;
      const tracking = trackingEm(width, share, style);
      named += width;
      tracked += tracking;
      lack += width + tracking - own - spacing;
    }
    // Hangul does not kern, and the painted face does: `D.C.`, `(4.15.`.
    const ink = text.replace(/[ \u00A0\t\n]+$/, '');
    if (marks && letters > 1 && boxes.length === 0 && !/[ \u00A0\t\n]/.test(ink)) lack += alone - advance(ink, painted);
  }
  const spaces = count(text, SPACE);
  const letter = (lack * em) / Math.max(1, letters);
  // An unknown face has the space of the PDF unless the import gave it another.
  const solved = !!style.wordSpacing || knowsSpace(fontFamily);
  let space = 0;
  if (solved && spaces > 0) {
    const assumed = webSpaceEm(fontFamily, style.bold === true);
    space = (assumed - advance(' ', style)) * em;
    if (share !== 1) {
      const spaced = assumed + ((style.letterSpacing ?? 0) + (style.wordSpacing ?? 0)) / em;
      space += (spaced / share + trackingEm(spaced / share, share, style) - spaced) * em;
    }
  } else if (spaces > 0) {
    const assumed = pdfFaceEm(' ', fontFamily, style.bold === true);
    if (assumed !== undefined) space = (assumed - advance(' ', style)) * em;
  }
  const tick = letters === 1 && TICK.test(text);
  if (tick || (letters > 1 && LATIN_WORD.test(text))) {
    const ink = advance(text.trimEnd(), painted);
    // One character has no other to be spaced from: all it has is its room.
    const room = tick ? named + tracked : named;
    if (room < ink * (/[A-Z]{2}/.test(text) ? NARROW_CAPITALS : NARROW)) {
      const scale = tick ? Math.max(NARROWEST_TICK, room / ink) : room / ink;
      const letterSpacing = ((named + tracked - ink * scale) * em) / letters;
      // The spaces are not to be narrower.
      const wordSpacing = spaces === 0 ? style.wordSpacing
        : (style.wordSpacing ?? 0) + space + (style.letterSpacing ?? 0) - letterSpacing
          + ((advance(text, painted) - ink) * (1 - scale) * em) / spaces;
      return { ...inline, style: { ...style, charScale: (style.charScale ?? 1) * scale, letterSpacing, wordSpacing } };
    }
  }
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

/**
 * `inline` as a piece of it is painted in a paragraph of a Hangul document that
 * keeps the glyphs' own widths (`hangulWidths: false`): characters and spaces
 * are as wide as in the faces of the PDF, whatever face is painted. An editor
 * with a wider space in its 돋움체 otherwise wraps a line of blanks that the PDF
 * holds. What the painted face lacks becomes spacing, as in `withHangulWidth`;
 * measured with the faces of the PDF it comes to nothing.
 */
export function withPdfWidth(
  inline: Inline,
  text: string,
  advance: (text: string, style: InlineStyle) => number,
): Inline {
  const { style } = inline;
  // The widths here are those of the letters as typed.
  if (style.caps) return inline;
  // As in `withHangulWidth`: more means there were no metrics.
  if (Math.abs(1 - advance('가', style)) >= MAX_LACK) return inline;
  const lackOf = (char: string) => {
    const width = pdfFaceEm(char, style.fontFamily, style.bold === true);
    return width === undefined ? 0 : width - advance(char, style);
  };
  // A number in a box is one character, 1 em wide in either.
  const boxes = boxedSpans(text);
  let letters = boxes.length;
  let lack = 0;
  let at = 0;
  for (const char of text) {
    const from = at;
    at += char.length;
    if (char === ' ' || char === '\u00A0' || boxes.some(([start, end]) => from >= start && from < end)) continue;
    // Spacing counts an astral character twice.
    letters += char.length;
    lack += lackOf(char);
  }
  const em = (style.fontSize ?? Theme.defaultFontSize) * (style.charScale ?? 1);
  const letter = (lack * em) / Math.max(1, letters);
  const space = count(text, SPACE) > 0 ? lackOf(' ') * em : 0;
  if (Math.abs(letter) < 0.001 && Math.abs(space) < 0.001) return inline;
  return {
    ...inline,
    style: {
      ...style,
      letterSpacing: (style.letterSpacing ?? 0) + letter,
      wordSpacing: (style.wordSpacing ?? 0) + space - letter,
    },
  };
}
