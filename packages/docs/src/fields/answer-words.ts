import { insideLongNumber } from '../view/line-break.js';

/** A piece of an answer that reads as something else, or badly, when a line ends inside it. */
export interface AnswerWord {
  start: number;
  end: number;
  /**
   * It has spaces of its own, as "2026. 12. 31." does. Then it is kept on one
   * line where a smaller size can do that, but an answer is not refused for it.
   */
  spaced: boolean;
}

/** Numbers, dates, amounts, phone numbers, Latin words and addresses of mail and web. Not `~`: a line may end after one. */
const WORD = /[A-Za-z\u00C0-\u024F0-9](?:[.,:/@_+%#?=&'\u2019-]{0,3}[A-Za-z\u00C0-\u024F0-9])*%?/g;

/** A date or phone number written with spaces. */
const SPACED = /(?<!\d)(?:\d{4}\. ?\d{1,2}\. ?\d{1,2}(?:\.|(?!\d))|\d{4}년 ?\d{1,2}월 ?\d{1,2}일|\d{2,3} \d{3,4} \d{4}(?!\d))/g;

/** A longer one, such as the address of a web page, may be cut: few blanks could hold it. */
const MAX_WORD = 40;

export function answerWords(text: string): AnswerWord[] {
  const found = (pattern: RegExp, spaced: boolean): AnswerWord[] =>
    [...text.matchAll(pattern)]
      .filter(([word]) => word.length > 1 && word.length <= MAX_WORD)
      .map(({ 0: word, index }) => ({ start: index, end: index + word.length, spaced }));
  return [...found(WORD, false), ...found(SPACED, true).filter(({ start, end }) => text.slice(start, end).includes(' '))];
}

export type Cut = 'inside' | 'at a space' | 'at a hyphen';

/** Whether a line that starts at `at` cuts one of `words`, and how. A double name may be parted at its hyphen. */
export function cutAt(text: string, words: AnswerWord[], at: number): Cut | undefined {
  if (/\p{L}-$/u.test(text.slice(0, at)) && /^\p{L}/u.test(text.slice(at))) return undefined;
  const cut = words.filter(({ start, end }) => start < at && at < end);
  if (cut.length === 0) return undefined;
  if (text[at - 1] === '-' && insideLongNumber(text, at)) return 'at a hyphen';
  return cut.some(({ spaced }) => !spaced) ? 'inside' : 'at a space';
}
