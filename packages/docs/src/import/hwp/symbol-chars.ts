/**
 * Private-use symbol characters → Unicode.
 *
 * Hangul stores characters picked from a symbol font (Symbol, Wingdings)
 * as `U+F000 + code`, the private-use convention Windows uses for symbol
 * fonts, and a few of its own symbols in plane 15 (`U+F0000…`). No web
 * font has glyphs there, so the editor would paint tofu. The char shape
 * often names an ordinary Korean face for these (a "·" in "신고·신청서"
 * stored as U+F09E under 한양중고딕), so the face only picks the table
 * when it names a symbol font:
 * - `Symbol` → the Adobe Symbol table (Greek, math operators);
 * - `Wingdings 2/3`, `Webdings` → no table; characters are kept as-is;
 * - anything else (Wingdings, Korean faces) → the Wingdings table.
 *
 * The Wingdings and plane-15 entries are ported from rhwp (MIT)
 * `src/renderer/layout/paragraph_layout.rs` (`map_pua_bullet_char`),
 * whose mappings were checked against Hancom's own PDF output, the boxed
 * numbers from its `boxed_pua_number`. Unknown
 * codes are kept as-is rather than guessed.
 */
import type { HwpCharShape, HwpDocument } from './ir.js';

/** Wingdings code (0x20–0xFF) → Unicode. rhwp's verified subset. */
const WINGDINGS: Record<number, string> = {
  0x22: '\u2702', // ✂
  0x36: '\u231B', // ⌛
  0x45: '\u261C', // ☜
  0x46: '\u261E', // ☞
  0x47: '\u261D', // ☝
  0x48: '\u261F', // ☟
  0x4a: '\u263A', // ☺
  0x4e: '\u2620', // ☠
  0x52: '\u263C', // ☼
  0x54: '\u2744', // ❄
  0x58: '\u2720', // ✠
  0x59: '\u2721', // ✡
  0x6c: '\u25CF', // ●
  0x6d: '\u{1F53E}', // white circle with lower-right shadow
  0x6e: '\u25A0', // ■
  0x6f: '\u25A1', // □
  0x70: '\u25A1', // bold white square (approximation)
  0x71: '\u25A1', // lower-right shadowed square (approximation)
  0x72: '\u25A1', // upper-right shadowed square (approximation)
  0x73: '\u2B27', // ⬧
  0x74: '\u29EB', // ⧫
  0x75: '\u25C6', // ◆
  0x76: '\u2756', // ❖
  0x77: '\u2B25', // ⬥
  0x80: '\u24EA', // ⓪
  0x8b: '\u24FF', // ⓿
  0x9e: '\u00B7', // ·
  0x9f: '\u2022', // •
  0xa0: '\u00B7', // · (Hancom draws a middle dot, not ▪)
  0xa1: '\u25CB', // ○
  0xa2: '\u25CB', // heavy large circle (approximation)
  0xa3: '\u25CB', // very heavy white circle (approximation)
  0xa4: '\u25C9', // ◉
  0xa5: '\u25CE', // ◎
  0xa7: '\u25AA', // ▪
  0xa8: '\u25FB', // ◻
  0xaa: '\u2726', // ✦
  0xab: '\u2605', // ★
  0xac: '\u2736', // ✶
  0xad: '\u2734', // ✴
  0xae: '\u2739', // ✹
  0xe0: '\u{1F86A}', // wide-headed rightwards light barb arrow
  0xe1: '\u{1F869}', // the same upwards
  0xe2: '\u{1F86B}', // the same downwards
  0xe7: '\u{1F878}', // wide-headed leftwards arrow
  0xe8: '\u2794', // ➔
  0xe9: '\u{1F879}', // wide-headed upwards arrow
  0xea: '\u{1F87B}', // wide-headed downwards arrow
  0xef: '\u21E6', // ⇦
  0xf0: '\u21E8', // ⇨
  0xf1: '\u21E7', // ⇧
  0xf2: '\u21E9', // ⇩
  0xfa: '\u{1F8AD}', // white arrow shaft
  0xfb: '\u2717', // ✗
  0xfc: '\u2714', // ✔
  0xfd: '\u2612', // ☒
  0xfe: '\u2611', // ☑
};
// ①–⑩ and ❶–❿.
for (let i = 0; i < 10; i++) {
  WINGDINGS[0x81 + i] = String.fromCodePoint(0x2460 + i);
  WINGDINGS[0x8c + i] = String.fromCodePoint(0x2776 + i);
}

/** Adobe Symbol code → Unicode (Unicode's SYMBOL.TXT, text-safe subset). */
const SYMBOL: Record<number, string> = {
  0x22: '\u2200', 0x24: '\u2203', 0x27: '\u220B', 0x2a: '\u2217', 0x2d: '\u2212',
  0x40: '\u2245', 0x5c: '\u2234', 0x5e: '\u22A5', 0x7e: '\u223C',
  0xa1: '\u03D2', 0xa2: '\u2032', 0xa3: '\u2264', 0xa4: '\u2044', 0xa5: '\u221E',
  0xa6: '\u0192', 0xa7: '\u2663', 0xa8: '\u2666', 0xa9: '\u2665', 0xaa: '\u2660',
  0xab: '\u2194', 0xac: '\u2190', 0xad: '\u2191', 0xae: '\u2192', 0xaf: '\u2193',
  0xb0: '\u00B0', 0xb1: '\u00B1', 0xb2: '\u2033', 0xb3: '\u2265', 0xb4: '\u00D7',
  0xb5: '\u221D', 0xb6: '\u2202', 0xb7: '\u2022', 0xb8: '\u00F7', 0xb9: '\u2260',
  0xba: '\u2261', 0xbb: '\u2248', 0xbc: '\u2026', 0xbf: '\u21B5',
  0xc0: '\u2135', 0xc1: '\u2111', 0xc2: '\u211C', 0xc3: '\u2118', 0xc4: '\u2297',
  0xc5: '\u2295', 0xc6: '\u2205', 0xc7: '\u2229', 0xc8: '\u222A', 0xc9: '\u2283',
  0xca: '\u2287', 0xcb: '\u2284', 0xcc: '\u2282', 0xcd: '\u2286', 0xce: '\u2208',
  0xcf: '\u2209', 0xd0: '\u2220', 0xd1: '\u2207', 0xd2: '\u00AE', 0xd3: '\u00A9',
  0xd4: '\u2122', 0xd5: '\u220F', 0xd6: '\u221A', 0xd7: '\u22C5', 0xd8: '\u00AC',
  0xd9: '\u2227', 0xda: '\u2228', 0xdb: '\u21D4', 0xdc: '\u21D0', 0xdd: '\u21D1',
  0xde: '\u21D2', 0xdf: '\u21D3', 0xe0: '\u25CA', 0xe1: '\u2329', 0xe2: '\u00AE',
  0xe3: '\u00A9', 0xe4: '\u2122', 0xe5: '\u2211', 0xf1: '\u232A', 0xf2: '\u222B',
  0x60: '\u203E', 0xa0: '\u20AC',
  // Pieces that tall arrows, brackets and integrals are stacked from.
  0xbd: '\u23D0', 0xbe: '\u23AF', 0xe6: '\u239B', 0xe7: '\u239C', 0xe8: '\u239D',
  0xe9: '\u23A1', 0xea: '\u23A2', 0xeb: '\u23A3', 0xec: '\u23A7', 0xed: '\u23A8',
  0xee: '\u23A9', 0xef: '\u23AA', 0xf3: '\u2320', 0xf4: '\u23AE', 0xf5: '\u2321',
  0xf6: '\u239E', 0xf7: '\u239F', 0xf8: '\u23A0', 0xf9: '\u23A4', 0xfa: '\u23A5',
  0xfb: '\u23A6', 0xfc: '\u23AB', 0xfd: '\u23AC', 0xfe: '\u23AD',
};
// Printable ASCII that Symbol keeps (digits, brackets, punctuation).
for (const ch of ' !#%&()+,./0123456789:;<=>?[]_{|}') SYMBOL[ch.charCodeAt(0)] = ch;
// Greek: Symbol's A–Z / a–z order.
const GREEK_UPPER = 'ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ';
const GREEK_LOWER = 'αβχδεφγηιϕκλμνοπθρστυϖωξψζ';
for (let i = 0; i < 26; i++) {
  SYMBOL[0x41 + i] = GREEK_UPPER[i];
  SYMBOL[0x61 + i] = GREEK_LOWER[i];
}

/** Hancom's own plane-15 symbols (face-independent). */
const HANCOM_PLANE15: Record<number, string> = {
  0xf0035: '\u2191', // ↑
  0xf0036: '\u2193', // ↓
  // Two of a heavier set.
  0xf0039: '\u2B05', // ⬅
  0xf003b: '\u2B07', // ⬇
  0xf00da: '\u25B8', // ▸
  // "인" in a circle in Hangul's own PDFs (rhwp issue 8201); its nearest is the ideograph.
  0xf012b: '\u329E', // ㊞
  0xf0099: '\u329E', // ㊞
  0xf02fc: '\u25BA', // ►
  // The same in a square with round corners.
  0xf00e1: '\u329E', // ㊞
  // "우" in a circle, before a postal code.
  0xf0095: '\u327E', // ㉾
  0xf02ef: '\u00B7', // ·
  0xf080f: '\u2500', // ─
  0xf0811: '\u250C', // ┌
  0xf0812: '\u252C', // ┬
  0xf0813: '\u2510', // ┐
  0xf0814: '\u251C', // ├
  0xf0815: '\u253C', // ┼
  0xf0816: '\u2524', // ┤
  0xf0817: '\u2514', // └
  0xf0818: '\u2534', // ┴
  0xf0819: '\u2518', // ┘
  0xf081a: '\u2500', // ─
  0xf081b: '\u2502', // │
  0xf0827: '\u2550', // ═
  0xf0852: '\u201C', // “
  0xf0853: '\u201D', // ”
  0xf0854: '\u300E', // 『
  0xf0855: '\u300F', // 』
};
// 1–9 in white on a black square; Unicode has white digits only in black circles.
for (let i = 0; i < 9; i++) HANCOM_PLANE15[0xf02ce + i] = String.fromCharCode(0x2776 + i);

// Numbers 0–20 in a square, U+F02B0 on (rhwp `boxed_pua_number`). Unicode has
// them only as digits with an enclosing square, which the painters draw.
for (let i = 0; i <= 20; i++) HANCOM_PLANE15[0xf02b0 + i] = `${i}\u20DE`;

// Numbers in a circle: 0–9 alone (rhwp `hancom_pua.rs`).
for (let i = 0; i <= 9; i++) HANCOM_PLANE15[0xf0288 + i] = circled(i);

/**
 * Two digits of a number in a circle, which Hangul's character overlap stores
 * as a tens character (U+F0289–U+F0291) and a units one (U+F0292–U+F029B)
 * (rhwp `pua_overlap_digit`). Some files have U+A289–U+A29B for them. The tens
 * have the shape: a file of the corpus has the units of a square (see below)
 * behind them, where its PDF has ㉓.
 */
const CIRCLED_PAIR = /([\u{f0289}-\u{f0291}])([\u{f0292}-\u{f029b}\u{f02c3}-\u{f02cc}])|([\uA289-\uA291])([\uA292-\uA29B])/gu;

/**
 * The same for a square: tens U+F02BA–U+F02C2 and units U+F02C3–U+F02CC. A
 * file of the corpus has U+F02BA U+F02C3 where its PDF has one square 10, and
 * the units first in U+F02CC U+F02BF, a square 69: they are drawn over each
 * other, so their order does not show. Not with a unit of 0 or 1, which alone is
 * the number 19 or 20.
 */
const SQUARED_PAIR = /([\u{f02ba}-\u{f02c2}])([\u{f02c3}-\u{f02cc}])|([\u{f02c5}-\u{f02cc}])([\u{f02ba}-\u{f02c2}])(?![\u{f02c3}-\u{f02cc}])/gu;

/** `n` in a circle; Unicode has 0–50, the others are digits the painters draw a circle around. */
function circled(n: number): string {
  if (n === 0) return '\u24EA';
  if (n <= 20) return String.fromCodePoint(0x2460 + n - 1);
  if (n <= 35) return String.fromCodePoint(0x3251 + n - 21);
  return n <= 50 ? String.fromCodePoint(0x32b1 + n - 36) : `${n}\u20DD`;
}

export type SymbolTable = 'wingdings' | 'symbol' | 'none';

const SYMBOL_FACES: Record<string, SymbolTable> = {
  symbol: 'symbol',
  wingdings: 'wingdings',
  'wingdings 2': 'none',
  'wingdings 3': 'none',
  webdings: 'none',
};

/** Language slots in the order a symbol face is looked for: symbol, Latin, Hangul, user. */
const FACE_SLOTS = [5, 1, 0, 6, 2, 3, 4];

/** The symbol table of a font, or `undefined` when it is no symbol font. */
export function symbolTableOf(font: string | undefined): SymbolTable | undefined {
  const name = font?.trim().toLowerCase();
  return name && Object.prototype.hasOwnProperty.call(SYMBOL_FACES, name) ? SYMBOL_FACES[name] : undefined;
}

/** The symbol table a char shape's private-use characters decode with. */
export function symbolTableFor(ir: HwpDocument, cs: HwpCharShape): SymbolTable {
  for (const slot of FACE_SLOTS) {
    const table = symbolTableOf(ir.fontFaces[slot]?.[cs.fontIds[slot]]?.name);
    if (table) return table;
  }
  return 'wingdings';
}

// U+F020–U+F0FF and plane 15.
const PUA_RE = /[\uf020-\uf0ff\u{f0000}-\u{fffff}]/u;
const PUA_GLOBAL_RE = /[\uf020-\uf0ff\u{f0000}-\u{fffff}]/gu;

/** Replace symbol-font private-use characters in `text` with Unicode. */
export function mapSymbolChars(text: string, table: SymbolTable): string {
  const joined = text.replace(CIRCLED_PAIR, (pair) => {
    const [tens, units] = Array.from(pair, (ch) => ch.codePointAt(0)! & 0xff);
    return circled((tens - 0x88) * 10 + units - (units < 0xc3 ? 0x92 : 0xc3));
  }).replace(SQUARED_PAIR, (pair) => {
    const [tens, units] = Array.from(pair, (ch) => ch.codePointAt(0)!).sort((a, b) => a - b);
    return `${(tens - 0xf02b9) * 10 + units - 0xf02c3}\u20DE`;
  });
  if (!PUA_RE.test(joined)) return joined;
  return joined.replace(PUA_GLOBAL_RE, (ch) => {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0xf0000) return HANCOM_PLANE15[cp] ?? ch;
    const code = cp - 0xf000;
    const mapped = table === 'symbol' ? SYMBOL[code] : table === 'wingdings' ? WINGDINGS[code] : undefined;
    return mapped ?? ch;
  });
}

/**
 * Dingbat, heavy and supplemental arrows. No Korean face has them, so Hangul draws
 * them from a symbol font, 1 em wide; web faces have none or half as wide.
 */
const SYMBOL_ARROWS = /([\u2794\u2798-\u27AF\u27B1-\u27BE\u2B05-\u2B07\u{1F800}-\u{1F8FF}]+)/u;

/** `text` cut into what the run's own face draws and what the symbol font does. */
export function symbolRuns(text: string): Array<{ text: string; symbol: boolean }> {
  return text.split(SYMBOL_ARROWS).map((part, i) => ({ text: part, symbol: i % 2 === 1 })).filter((run) => run.text !== '');
}
