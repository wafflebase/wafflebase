/**
 * Where a line of text may break. Works on the block's whole text rather than
 * run by run, so a word whose formatting changes half way is still one word.
 */

const CJK = new RegExp(
  '[\\u1100-\\u11FF\\u2E80-\\u2FDF\\u3000-\\u30FF\\u3105-\\u4DBF\\u4E00-\\u9FFF'
  + '\\uA960-\\uA97F\\uAC00-\\uD7FF\\uF900-\\uFAFF\\uFE30-\\uFE4F\\uFF00-\\uFFEF'
  + '\\u{20000}-\\u{3FFFF}]',
  'u',
);

/**
 * Characters that never start a line: closing punctuation, small kana, and
 * anything that combines with the character before it (marks, the vowels and
 * finals of decomposed Hangul). ASCII `.` and `,` are left out on purpose —
 * PowerPoint lets them start a line after Hangul.
 */
const NO_LINE_START = new RegExp(
  '[\\p{M}\\u1160-\\u11FF\\uD7B0-\\uD7FF\\u200D\\u2060\\u00A0'
  + ')\\]}’”、。，．・：；？！゛゜ヽヾゝゞ々ー）〕］｝〉》」』】〟％'
  + 'ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ]',
  'u',
);

/** What Word also keeps off a line start in Korean text. */
const NO_LINE_START_WORD = /[!%,.:;?¢°]/;

/** Characters that never end a line: opening punctuation and joiners. */
const NO_LINE_END = /[([{‘“（〔［｛〈《「『【〝\u200D\u2060\u00A0]/u;

const HANGUL = /[\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uAC00-\uD7FF]/;

/**
 * Where CJK text breaks besides spaces: nowhere, between any characters as
 * PowerPoint does, the same but for Hangul words (`'hanja'`), or by Word's
 * rules (`'word'`).
 */
export type CjkBreaks = boolean | 'hanja' | 'word';

const LETTER = /\p{L}/u;
const LETTER_OR_DIGIT = /[\p{L}\p{Nd}]/u;

/**
 * Marks that may hang past the end of a line (`BlockStyle.hangPunct`). In
 * PowerPoint `)`, `.`, `,` and `;` do and `%` does not.
 */
export const HANGING = /[).,;）．，；。、]$/;

function codePointBefore(text: string, index: number): string {
  if (index <= 0) return '';
  const low = text.charCodeAt(index - 1);
  if (low >= 0xdc00 && low <= 0xdfff && index >= 2) return text.slice(index - 2, index);
  return text[index - 1];
}

function codePointAt(text: string, index: number): string {
  const code = text.codePointAt(index);
  return code === undefined ? '' : String.fromCodePoint(code);
}

/**
 * Whether a line may break between `text[index - 1]` and `text[index]`: after
 * whitespace, after a hyphen between letters (with `hyphenDigits` also beside
 * a digit, as PowerPoint does), around a `\n`, and — with
 * `breakCjk` — between CJK characters (see
 * `LayoutOptions.breakCjkBySyllable`); `'word'` does so by Word's rules
 * (`BlockStyle.breakCjk`).
 */
export function canBreakBefore(
  text: string,
  index: number,
  breakCjk: CjkBreaks = false,
  hyphenDigits = false,
): boolean {
  const prev = text[index - 1];
  const next = text[index];
  if (prev === undefined || next === undefined) return true;
  if (prev === '\n' || next === '\n') return true;
  // Spaces stay with the word before them.
  if (next === ' ') return false;
  if (prev === ' ' || prev === '\t') return true;
  // Inside a surrogate pair.
  const nextCode = next.charCodeAt(0);
  if (nextCode >= 0xdc00 && nextCode <= 0xdfff) return false;

  if (prev === '-') {
    const joined = hyphenDigits ? LETTER_OR_DIGIT : LETTER;
    if (joined.test(codePointBefore(text, index - 1)) && joined.test(codePointAt(text, index))) {
      return true;
    }
  }
  if (!breakCjk) return false;
  const a = codePointBefore(text, index);
  const b = codePointAt(text, index);
  if (breakCjk === 'word' && NO_LINE_START_WORD.test(b)) return false;
  const cjk = (char: string) => CJK.test(char) && !(breakCjk === 'hanja' && HANGUL.test(char));
  return (cjk(a) || cjk(b)) && !NO_LINE_END.test(a) && !NO_LINE_START.test(b);
}
