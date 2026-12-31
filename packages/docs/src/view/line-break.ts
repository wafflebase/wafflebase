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

const OPENING = /[([{〔［｛〈《「『【]/;

const HANGUL = /[\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uAC00-\uD7FF]/;

/**
 * Where CJK text breaks besides spaces: nowhere, between any characters as
 * PowerPoint does, the same but for Hangul words (`'hanja'`), by Word's rules
 * (`'word'`), or by those and Hangul's own (`'hangul'`; with `'hangul-numbers'`
 * a number is not broken at its hyphens unless it is longer than a phone
 * number, and one may start a line after `~`).
 */
export type CjkBreaks = boolean | 'hanja' | 'word' | 'hangul' | 'hangul-numbers';

/** A letter or digit that is no East-Asian one. */
const isLatin = (char: string) => LETTER_OR_DIGIT.test(char) && !CJK.test(char) && !HANGUL.test(char);

const LETTER = /\p{L}/u;
const LETTER_OR_DIGIT = /[\p{L}\p{Nd}]/u;

/**
 * Marks that may hang past the end of a line (`BlockStyle.hangPunct`). In
 * PowerPoint `)`, `.`, `,` and `;` do and `%` does not.
 */
export const HANGING = /[).,;）．，；。、]$/;

/** Where the last opening bracket of `text[from, to]` is, or -1. */
export function lastOpening(text: string, from: number, to: number): number {
  for (let i = to; i >= from; i--) if (OPENING.test(text[i])) return i;
  return -1;
}

/** Whether a word too long for its line may be cut before `text[index]`. */
export function canSplitWord(text: string, index: number): boolean {
  return !NO_LINE_START.test(codePointAt(text, index)) && !NO_LINE_END.test(codePointBefore(text, index))
    && !/[\udc00-\udfff]/.test(text[index]) && !insideBoxedNumber(text, index);
}

/** Between the two digits of a number in a circle or square (`12` and U+20DE, see `boxedNumber`). */
function insideBoxedNumber(text: string, index: number): boolean {
  return /[\u20DD\u20DE]/.test(text[index + 1] ?? '') && /^[0-9]{2}$/.test(text.slice(index - 1, index + 1));
}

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

/** More digits than a phone number with its country code has. */
const LONG_NUMBER = 13;

/** Whether `index` is inside a number of digits and hyphens that is longer than a phone number, as that of a property. */
export function insideLongNumber(text: string, index: number): boolean {
  // One character at a time: this is asked at every hyphen of a text.
  let digits = 0;
  const count = (from: number, step: 1 | -1): boolean => {
    let i = from;
    for (; digits < LONG_NUMBER && /^[0-9-]$/.test(text[i] ?? ''); i += step) if (text[i] !== '-') digits++;
    return i !== from || digits >= LONG_NUMBER;
  };
  return /^[0-9-]$/.test(text[index] ?? '') && count(index - 1, -1) && count(index, 1) && digits >= LONG_NUMBER;
}

/**
 * Whether a line may break between `text[index - 1]` and `text[index]`: after
 * whitespace, after a hyphen between letters (with `hyphenDigits` also beside
 * a digit, as PowerPoint does), around a `\n`, and — with
 * `breakCjk` — between CJK characters (see
 * `LayoutOptions.breakCjkBySyllable`); `'word'` does so by Word's rules
 * (`BlockStyle.breakCjk`), `'hangul'` also between a blank to fill in (`____`)
 * and an opening bracket, after a fixed-width space, after a hyphen between
 * digits and between `∼` and a digit, but never before `·`. `breakLatin` is `BlockStyle.breakLatin`.
 */
export function canBreakBefore(
  text: string,
  index: number,
  breakCjk: CjkBreaks = false,
  hyphenDigits = false,
  breakLatin = false,
): boolean {
  const prev = text[index - 1];
  const next = text[index];
  if (prev === undefined || next === undefined) return true;
  if (prev === '\n' || next === '\n') return true;
  // Spaces stay with the word before them, Hangul's fixed-width one too.
  if (next === ' ' || next === '\u2007') return false;
  if (prev === ' ' || prev === '\t') return true;
  // Inside a surrogate pair.
  const nextCode = next.charCodeAt(0);
  if (nextCode >= 0xdc00 && nextCode <= 0xdfff) return false;
  if (insideBoxedNumber(text, index)) return false;

  const hangul = breakCjk === 'hangul' || breakCjk === 'hangul-numbers';
  if (hangul) {
    if (prev === '\u2007') return true;
    if (next === '·') return false;
    const around = text.slice(Math.max(0, index - 2), index + 1);
    if ((breakCjk === 'hangul' ? /∼[0-9]$/ : /[~∼][0-9]$/).test(around)) return true;
    // Between digits first: a rule of hyphens would be read whole at each of them.
    if (/[0-9]-[0-9]/.test(around) && (breakCjk === 'hangul' || insideLongNumber(text, index))) return true;
  }
  if (prev === '-') {
    const joined = hyphenDigits ? LETTER_OR_DIGIT : LETTER;
    if (joined.test(codePointBefore(text, index - 1)) && joined.test(codePointAt(text, index))) {
      return true;
    }
  }
  if (!breakCjk && !breakLatin) return false;
  const a = codePointBefore(text, index);
  const b = codePointAt(text, index);
  if (breakLatin && (isLatin(a) || isLatin(b))) {
    return !NO_LINE_END.test(a) && !NO_LINE_START.test(b) && !NO_LINE_START_WORD.test(b);
  }
  if (!breakCjk) return false;
  if ((breakCjk === 'word' || hangul) && NO_LINE_START_WORD.test(b)) return false;
  if (hangul && a === '_' && OPENING.test(b)) return true;
  const cjk = (char: string) => CJK.test(char) && !(breakCjk === 'hanja' && HANGUL.test(char));
  return (cjk(a) || cjk(b)) && !NO_LINE_END.test(a) && !NO_LINE_START.test(b);
}
