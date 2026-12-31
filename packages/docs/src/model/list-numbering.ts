/**
 * The numbering schemes of a presentation's lists: ECMA-376
 * `ST_TextAutonumberScheme`, kept by name in `BlockMarker.numbering`.
 */

/** `n` in letters, `a`…`z`, `aa`, `ab`… for an alphabet of any length. */
function letters(n: number, alphabet: readonly string[]): string {
  let out = '';
  for (let rest = n; rest > 0; rest = Math.floor((rest - 1) / alphabet.length)) {
    out = alphabet[(rest - 1) % alphabet.length] + out;
  }
  return out;
}

/** `n` in lowercase roman numerals. */
export function toRoman(num: number): string {
  const vals = [1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1];
  const syms = ['m', 'cm', 'd', 'cd', 'c', 'xc', 'l', 'xl', 'x', 'ix', 'v', 'iv', 'i'];
  let result = '';
  for (let i = 0; i < vals.length; i++) {
    while (num >= vals[i]) {
      result += syms[i];
      num -= vals[i];
    }
  }
  return result;
}

/** The decimal digits of `n`, moved to the ten code points from `zero`. */
function digits(n: number, zero: number): string {
  return [...String(n)].map((d) => String.fromCodePoint(zero + Number(d))).join('');
}

/** A circled digit up to 10, then plain numbers (ECMA-376's own wording). */
function circled(n: number, one: number): string {
  return n <= 10 ? String.fromCodePoint(one + n - 1) : String(n);
}

/** `n` in Han numerals. Chinese writes the 一 of 一百一十; Japanese does not. */
function han(n: number, chinese: boolean): string {
  if (n >= 10000) return han(Math.floor(n / 10000), chinese) + '万' + (n % 10000 ? han(n % 10000, chinese) : '');
  const units = ['', '十', '百', '千'];
  const text = String(n);
  let out = '';
  let gap = false;
  [...text].forEach((d, i) => {
    const place = text.length - 1 - i;
    if (d === '0') {
      gap = out !== '';
      return;
    }
    if (gap && chinese) out += '零';
    gap = false;
    // 十一, never 一十一, at the head of a number.
    const silentOne = d === '1' && place > 0 && (!chinese || (place === 1 && out === ''));
    out += (silentOne ? '' : '〇一二三四五六七八九'[Number(d)]) + units[place];
  });
  return out;
}

const LATIN = [...'abcdefghijklmnopqrstuvwxyz'];
const ARABIC_ALPHA = [...'أبتثجحخدذرزسشصضطظعغفقكلمنهوي'];
const ARABIC_ABJAD = [...'أبجدهوزحطيكلمنسعفصقرشتثخذضظغ'];
const HEBREW = [...'אבגדהוזחטיכלמנסעפצקרשת'];
const THAI = [...'กขคงจฉชซฌญฎฏฐฑฒณดตถทธนบปผฝพฟภมยรลวศษสหฬอฮ'];
const HINDI_CONSONANTS = [...'कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसह'];
const HINDI_VOWELS = [...'अआइईउऊऋएऐओऔ'];

type Format = (n: number) => string;
const plain: Format = (n) => String(n);
const lower: Format = (n) => letters(n, LATIN);
const upper: Format = (n) => letters(n, LATIN).toUpperCase();
const romanUpper: Format = (n) => toRoman(n).toUpperCase();
const fullWidth: Format = (n) => digits(n, 0xff10);
const hanChinese: Format = (n) => han(n, true);
const hanJapanese: Format = (n) => han(n, false);
const thai: Format = (n) => letters(n, THAI);
const thaiDigits: Format = (n) => digits(n, 0x0e50);
const hindiDigits: Format = (n) => digits(n, 0x0966);

const both = (f: Format): Format => (n) => `(${f(n)})`;
const paren = (f: Format): Format => (n) => `${f(n)})`;
const period = (f: Format): Format => (n) => `${f(n)}.`;
const widePeriod = (f: Format): Format => (n) => `${f(n)}．`;
const minus = (f: Format): Format => (n) => `${f(n)}-`;

const SCHEMES: ReadonlyMap<string, Format> = new Map<string, Format>([
  ['alphaLcParenBoth', both(lower)],
  ['alphaUcParenBoth', both(upper)],
  ['alphaLcParenR', paren(lower)],
  ['alphaUcParenR', paren(upper)],
  ['alphaLcPeriod', period(lower)],
  ['alphaUcPeriod', period(upper)],
  ['arabicParenBoth', both(plain)],
  ['arabicParenR', paren(plain)],
  ['arabicPeriod', period(plain)],
  ['arabicPlain', plain],
  ['romanLcParenBoth', both(toRoman)],
  ['romanUcParenBoth', both(romanUpper)],
  ['romanLcParenR', paren(toRoman)],
  ['romanUcParenR', paren(romanUpper)],
  ['romanLcPeriod', period(toRoman)],
  ['romanUcPeriod', period(romanUpper)],
  ['circleNumDbPlain', (n) => circled(n, 0x2460)],
  ['circleNumWdBlackPlain', (n) => circled(n, 0x2776)],
  ['circleNumWdWhitePlain', (n) => circled(n, 0x2460)],
  ['arabicDbPeriod', widePeriod(fullWidth)],
  ['arabicDbPlain', fullWidth],
  ['ea1ChsPeriod', period(hanChinese)],
  ['ea1ChsPlain', hanChinese],
  ['ea1ChtPeriod', period(hanChinese)],
  ['ea1ChtPlain', hanChinese],
  ['ea1JpnChsDbPeriod', widePeriod(hanJapanese)],
  ['ea1JpnKorPlain', hanJapanese],
  ['ea1JpnKorPeriod', period(hanJapanese)],
  ['arabic1Minus', minus((n) => letters(n, ARABIC_ALPHA))],
  ['arabic2Minus', minus((n) => letters(n, ARABIC_ABJAD))],
  ['hebrew2Minus', minus((n) => letters(n, HEBREW))],
  ['thaiAlphaPeriod', period(thai)],
  ['thaiAlphaParenR', paren(thai)],
  ['thaiAlphaParenBoth', both(thai)],
  ['thaiNumPeriod', period(thaiDigits)],
  ['thaiNumParenR', paren(thaiDigits)],
  ['thaiNumParenBoth', both(thaiDigits)],
  ['hindiAlphaPeriod', period((n) => letters(n, HINDI_CONSONANTS))],
  ['hindiAlpha1Period', period((n) => letters(n, HINDI_VOWELS))],
  ['hindiNumPeriod', period(hindiDigits)],
  ['hindiNumParenR', paren(hindiDigits)],
]);

/** What a scheme writes around its number. */
const AFFIXES = new Map<string, (n: string) => string>([
  ['ParenBoth', (n) => `(${n})`],
  ['ParenR', (n) => `${n})`],
  ['Period', (n) => `${n}.`],
  ['Minus', (n) => `${n}-`],
  ['Plain', (n) => n],
]);

/**
 * A scheme's name taken apart, for formats that name the number and write the
 * text around it themselves: `romanUcPeriod` is `romanUc` in `${n}.`.
 */
export function splitListNumbering(scheme: string): { format: string; affix: string; wrap: (n: string) => string } {
  const [, format = '', affix = 'Period'] = /^(.*?)(ParenBoth|ParenR|Period|Plain|Minus)$/.exec(scheme) ?? [];
  const wide = affix === 'Period' && format.endsWith('Db');
  return { format, affix, wrap: wide ? (n) => `${n}．` : AFFIXES.get(affix)! };
}

/** Largest `startAt` (`ST_TextBulletStartAtNum`). */
export const MAX_LIST_START = 32767;

/** Whether `value` names a scheme. Peers and API callers write it. */
export function isListNumbering(value: unknown): value is string {
  return typeof value === 'string' && SCHEMES.has(value);
}

/** A stored `startAt` as a number every reader can trust; 1 when unusable. */
export function normalizeListStart(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 1;
  return Math.min(MAX_LIST_START, Math.max(1, Math.floor(raw)));
}

/**
 * Whether an ordered item of a table cell counts by its own numbering, as one
 * outside a table does. The others are `1.` at every level, whatever they say.
 */
export function countsInCell(marker: { numbering?: string; startAt?: number } | undefined): boolean {
  return marker?.startAt !== undefined && isListNumbering(marker.numbering);
}

/** The label of the `n`-th number under `scheme`; `1.` style when unknown. */
export function formatListNumber(scheme: string, n: number): string {
  return (SCHEMES.get(scheme) ?? period(plain))(n);
}
