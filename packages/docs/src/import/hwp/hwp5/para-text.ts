/**
 * HWP 5.0 `PARA_TEXT` decoding: UTF-16LE text interleaved with control
 * characters 0–31 (spec §4.3.2, 표 6 "제어 문자").
 *
 * - char controls take 1 code unit: 0 (unusable), 10 (line break),
 *   13 (paragraph end), 24 (hyphen), 30 (non-breaking space),
 *   31 (fixed-width space), 25–29 reserved.
 * - inline controls take 8 units and own no CTRL_HEADER: 4 (field end),
 *   5–8, 9 (tab), 19, 20.
 * - extended controls take 8 units and own the paragraph's next
 *   CTRL_HEADER child, in order: 1–3, 11, 12, 14–18, 21–23.
 *
 * Units 1–2 of an 8-unit control carry the control id (u32 LE), unit 7
 * repeats the code. Token positions are offsets in raw code units, the
 * coordinate system `PARA_CHAR_SHAPE` positions use.
 *
 * Partly ported from rhwp (MIT) `src/parser/body_text.rs` `parse_para_text`.
 */
import { ctrlIdToString } from './records.js';

export type ParaToken =
  /** Plain text; `text.length` equals the raw units it spans. */
  | { kind: 'text'; pos: number; text: string }
  | { kind: 'tab'; pos: number }
  | { kind: 'lineBreak'; pos: number }
  /** Extended control: owns the next CTRL_HEADER (field begin is code 3). */
  | { kind: 'ext'; pos: number; code: number; ctrlId: string }
  /** Field end (code 4). `ctrlId` names the field kind it closes. */
  | { kind: 'fieldEnd'; pos: number; ctrlId: string };

const EXTENDED = new Set([1, 2, 3, 11, 12, 14, 15, 16, 17, 18, 21, 22, 23]);
const INLINE = new Set([4, 5, 6, 7, 8, 9, 19, 20]);

/** Single-unit char controls that render as text. */
const CHAR_TEXT: Record<number, string> = {
  24: '-',
  30: '\u00a0',
  31: '\u2007',
};

export function isExtendedControlChar(code: number): boolean {
  return EXTENDED.has(code);
}

export function decodeParaText(data: Uint8Array): ParaToken[] {
  const units = Math.floor(data.byteLength / 2);
  const unit = (i: number) => data[i * 2] | (data[i * 2 + 1] << 8);
  const tokens: ParaToken[] = [];
  let textStart = -1;
  let text = '';

  const flush = () => {
    if (text.length > 0) tokens.push({ kind: 'text', pos: textStart, text });
    text = '';
    textStart = -1;
  };
  const push = (pos: number, s: string) => {
    if (textStart < 0) textStart = pos;
    text += s;
  };
  const ctrlIdAt = (i: number) =>
    i + 2 < units ? ctrlIdToString((unit(i + 1) | (unit(i + 2) << 16)) >>> 0) : '';

  let i = 0;
  while (i < units) {
    const ch = unit(i);
    if (ch >= 0x20) {
      if (ch >= 0xd800 && ch <= 0xdbff && i + 1 < units) {
        const lo = unit(i + 1);
        if (lo >= 0xdc00 && lo <= 0xdfff) {
          push(i, String.fromCharCode(ch, lo));
          i += 2;
          continue;
        }
      }
      // A lone surrogate cannot round-trip through the editor; keep its slot.
      push(i, ch >= 0xd800 && ch <= 0xdfff ? '\ufffd' : String.fromCharCode(ch));
      i += 1;
      continue;
    }
    if (ch === 13) break;
    if (EXTENDED.has(ch) || INLINE.has(ch)) {
      flush();
      if (ch === 9) tokens.push({ kind: 'tab', pos: i });
      else if (ch === 4) tokens.push({ kind: 'fieldEnd', pos: i, ctrlId: ctrlIdAt(i) });
      else if (EXTENDED.has(ch)) tokens.push({ kind: 'ext', pos: i, code: ch, ctrlId: ctrlIdAt(i) });
      i += 8;
      continue;
    }
    if (ch === 10) {
      flush();
      tokens.push({ kind: 'lineBreak', pos: i });
    } else if (CHAR_TEXT[ch] !== undefined) {
      push(i, CHAR_TEXT[ch]);
    } else {
      // 0 and reserved 25–29: no glyph. Break the run so positions stay exact.
      flush();
    }
    i += 1;
  }
  flush();
  return tokens;
}
