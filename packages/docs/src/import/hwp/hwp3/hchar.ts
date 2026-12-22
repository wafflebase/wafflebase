/**
 * HWP 3.x character codes → Unicode.
 *
 * HWP 3.x stores body text as 16-bit `hchar` codes:
 * - `< 0x80`: ASCII.
 * - `0x8000+`: KSSM 상용조합형 (johab). Hangul syllables and jamo are
 *   decoded algorithmically from the 5-bit 초성/중성/종성 fields; the symbol
 *   (lead 0xD9–0xDE) and Hanja (lead 0xE0–0xF9) areas map algorithmically
 *   onto KS X 1001 row/cell, which the platform `TextDecoder('euc-kr')`
 *   resolves — so no 6,000-entry table ships in the bundle.
 * - `0x0080–0x7FFF`: Hancom-private codes: Latin-1 passthrough, KS X 1001
 *   symbol rows (stride 96 from 0x3401), KS X 1001 Hanja rows (stride 94
 *   from 0x4000), box-drawing pieces and a measured list of one-off codes.
 *
 * Mapping rules and the measured private-code list are ported from rhwp
 * (MIT), `src/parser/hwp3/johab.rs`. Where rhwp keeps a Hancom plane-15 PUA
 * code point (rendered by its own PUA font table), we substitute the
 * displayable Unicode character the PUA glyph depicts, since the Docs editor
 * has no Hancom PUA fonts.
 */

// 5-bit field → index tables (ported from rhwp (MIT)). -1 = invalid / fill.
const CHO_MAP = [
  -1, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, -1, -1, -1, -1, -1, -1, -1, -1,
  -1, -1, -1,
];
const JUNG_MAP = [
  -1, -1, -1, 0, 1, 2, 3, 4, -1, -1, 5, 6, 7, 8, 9, 10, -1, -1, 11, 12, 13, 14, 15, 16, -1, -1, 17, 18, 19,
  20, -1, -1,
];
const JONG_MAP = [
  -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, -1, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26,
  27, -1, -1,
];
const CHO_FILL = 1;
const JUNG_FILL = 2;
const JONG_FILL = 1;
/** 중성 index 30 = 아래아 (old Hangul), outside modern composition. */
const JUNG_ARAEA = 30;

const CHO_COMPAT = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const JONG_COMPAT = 'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';

/**
 * Box-drawing pieces 0x3013–0x305F: 7 line styles × 11 pieces in the order
 * ┌┬┐├┼┤└┴┘─│ (consistent with every code rhwp measured against Hancom's
 * conversions: 0x3013 ┌, 0x3019 └, 0x301B ┘, 0x301D │, 0x301C/0x3027
 * horizontals). Styles past thin/thick/double fall back to thin.
 */
const BOX_STYLES = ['┌┬┐├┼┤└┴┘─│', '┏┳┓┣╋┫┗┻┛━┃', '╔╦╗╠╬╣╚╩╝═║'];

/** Measured one-off private codes (ported from rhwp (MIT) `decode_hwp3_extra`). */
const PRIVATE: Record<number, string> = {
  0x2051: '±',
  0x2053: '×',
  0x048a: '˚',
  0x223c: '∼',
  0x3151: '‧',
  0x2f66: '▶',
  0x2191: '↑',
  0x0081: '\u201c',
  0x0082: '\u201d',
  0x0083: '\u2018',
  0x0084: '\u2019',
  0x3404: '\u2024',
  0x3446: '→',
  0x35e1: '─',
  0x3479: '▷',
  0x347a: '▶',
  0x3441: '■',
  0x2f67: '▸',
  0x2f00: '□',
  0x3366: '□',
  0x203b: '※',
  0x2015: '―',
  0x3062: '\u201c',
  0x3063: '\u201d',
  0x3066: '‧',
  0x30bb: '『',
  0x30bd: '』',
  0x2014: '—',
  0x2223: '∣',
  0x21b3: '↳',
  0x2010: '‐',
  0x2013: '–',
  0x2103: '℃',
  0x2113: 'ℓ',
  0x2190: '←',
  0x2192: '→',
  0x2193: '↓',
  0x2219: '∙',
  0x22c5: '⋅',
  0x2024: '・',
  0x2058: '△',
  0x205a: '○',
  0x2f08: '▪',
  0x2f11: '◦',
  0x2f14: '◦',
  0x3157: '‧',
  0x0480: 'ː',
  0x1f2e: 'の',
  0x32b0: 'ｰ',
  0x3067: '\u2018',
  0x3068: '\u2019',
  0x309b: '｢',
  0x309d: '｣',
  0x37ed: '═',
  0x2e00: '⓪',
  0x2c40: '㉠',
  0x2c41: '㉡',
  0x2c42: '㉢',
  0x2022: '•',
  0x2f17: '•',
  0x2f06: '■',
  0x2bce: '㊞',
};

/** Hancom logo glyphs 0x37C0–0x37C5 spell 한글과컴퓨터. */
const LOGO = '한글과컴퓨터';

let eucKr: TextDecoder | null | undefined;
const ksCache = new Map<number, string>();

/** Decode one KS X 1001 (EUC-KR) row/cell pair; '' when unassigned. */
function ksc5601(row: number, cell: number): string {
  if (row < 0xa1 || row > 0xfe || cell < 0xa1 || cell > 0xfe) return '';
  const key = (row << 8) | cell;
  const hit = ksCache.get(key);
  if (hit !== undefined) return hit;
  if (eucKr === undefined) {
    try {
      eucKr = new TextDecoder('euc-kr', { fatal: true });
    } catch {
      eucKr = null; // Runtime without legacy encodings (small-icu Node).
    }
  }
  let out = '';
  if (eucKr) {
    try {
      out = eucKr.decode(new Uint8Array([row, cell]));
    } catch {
      out = '';
    }
  }
  if (out.length !== 1) out = '';
  // Hancom uses the full-width tilde / fisheye where the standard index differs.
  if (out === '\u223c') out = '\uff5e';
  else if (out === '\u2299') out = '\u25c9';
  ksCache.set(key, out);
  return out;
}

/** KSSM johab symbol/Hanja area → KS X 1001 (libiconv `johab.h` algorithm). */
function johabSymbol(code: number): string {
  const c1 = code >> 8;
  const c2 = code & 0xff;
  if (!((c1 >= 0xd9 && c1 <= 0xde) || (c1 >= 0xe0 && c1 <= 0xf9))) return '';
  if (!((c2 >= 0x31 && c2 <= 0x7e) || (c2 >= 0x91 && c2 <= 0xfe))) return '';
  const t1 = c1 < 0xe0 ? 2 * (c1 - 0xd9) : 2 * c1 - 0x197;
  const t2 = c2 < 0x91 ? c2 - 0x31 : c2 - 0x43;
  const row = t1 + (t2 < 0x5e ? 0 : 1) + 0x21;
  const cell = (t2 < 0x5e ? t2 : t2 - 0x5e) + 0x21;
  return ksc5601(row | 0x80, cell | 0x80);
}

function johab(code: number): string {
  const choIdx = (code >> 10) & 0x1f;
  const jungIdx = (code >> 5) & 0x1f;
  const jongIdx = code & 0x1f;
  const cho = CHO_MAP[choIdx];
  const jung = JUNG_MAP[jungIdx];
  const jong = JONG_MAP[jongIdx];

  if (cho >= 0 && jung >= 0 && jong >= 0) {
    return String.fromCharCode(0xac00 + cho * 588 + jung * 28 + jong);
  }
  // Lone jamo (the other fields are fill codes) → compatibility jamo.
  if (choIdx === CHO_FILL && jungIdx === JUNG_FILL) {
    if (jongIdx === JONG_FILL) return '\u3000';
    if (jong > 0) return JONG_COMPAT[jong - 1];
  }
  if (choIdx === CHO_FILL && jung >= 0 && jongIdx === JONG_FILL) {
    return String.fromCharCode(0x314f + jung);
  }
  if (cho >= 0 && jungIdx === JUNG_FILL && jongIdx === JONG_FILL) {
    return CHO_COMPAT[cho];
  }
  // 아래아 syllable → conjoining jamo sequence (Hancom's HWP5 conversion does the same).
  if (jungIdx === JUNG_ARAEA && jong >= 0 && (cho >= 0 || choIdx === CHO_FILL)) {
    let s = cho >= 0 ? String.fromCharCode(0x1100 + cho) : '';
    s += '\u119e';
    if (jong > 0) s += String.fromCharCode(0x11a7 + jong);
    return s;
  }
  return johabSymbol(code);
}

function privateCode(code: number): string {
  if (code >= 0x00a0 && code <= 0x00ff) return String.fromCharCode(code);
  if (code >= 0x3590 && code <= 0x3599) return String.fromCharCode(0x2160 + code - 0x3590); // Ⅰ–Ⅹ
  if (code >= 0x36e7 && code <= 0x36f0) return String.fromCharCode(0x2460 + code - 0x36e7); // ①–⑩
  if (code >= 0x2e01 && code <= 0x2e07) return String.fromCharCode(0x2460 + code - 0x2e01); // ①–⑦
  if (code >= 0x2e0a && code <= 0x2e12) return String.fromCharCode(0x2460 + code - 0x2e0a); // ①–⑨ (alt glyphs)
  if (code >= 0x2c21 && code <= 0x2c26) return String.fromCharCode(0x24d0 + code - 0x2c21); // ⓐ–ⓕ
  if (code >= 0x37c0 && code <= 0x37c5) return LOGO[code - 0x37c0];
  const fixed = PRIVATE[code];
  if (fixed !== undefined) return fixed;
  if (code >= 0x3013 && code <= 0x305f) {
    const idx = code - 0x3013;
    const style = BOX_STYLES[Math.floor(idx / 11)] ?? BOX_STYLES[0];
    return style[idx % 11];
  }
  // KS X 1001 symbol rows 0xA1–0xAC, stride 96 from 0x3401.
  if (code >= 0x3401) {
    const idx = code - 0x3401;
    const row = 0xa1 + Math.floor(idx / 96);
    if (row <= 0xac) {
      const s = ksc5601(row, 0xa1 + (idx % 96));
      if (s) return s;
    }
  }
  // KS X 1001 Hanja rows 0xCA–0xFD, stride 94 from 0x4000.
  if (code >= 0x4000) {
    const idx = code - 0x4000;
    const row = 0xca + Math.floor(idx / 94);
    if (row <= 0xfd) return ksc5601(row, 0xa1 + (idx % 94));
  }
  return '';
}

/**
 * Decode one body `hchar`. Returns '' for unmapped codes (callers drop them
 * rather than print '?'); may return 2–3 code units for 아래아 syllables.
 * Control codes (< 32) are the caller's business.
 */
export function decodeHchar(code: number): string {
  if (code < 0x80) return String.fromCharCode(code);
  if (code >= 0x8000) return johab(code);
  return privateCode(code);
}

/**
 * Decode a `kchar` byte string (font names, summary fields, picture names):
 * ASCII bytes are single, bytes ≥ 0x80 start a big-endian johab pair.
 * Stops at NUL.
 */
export function decodeKchar(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b1 = bytes[i];
    if (b1 === 0) break;
    if (b1 < 0x80) {
      out += String.fromCharCode(b1);
      i += 1;
    } else if (i + 1 < bytes.length) {
      out += decodeHchar((b1 << 8) | bytes[i + 1]);
      i += 2;
    } else {
      break;
    }
  }
  return out;
}

/** Decode a little-endian `hchar` array (stops at NUL). */
export function decodeHcharArray(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const code = bytes[i] | (bytes[i + 1] << 8);
    if (code === 0) break;
    if (code < 32) continue;
    out += decodeHchar(code);
  }
  return out;
}
