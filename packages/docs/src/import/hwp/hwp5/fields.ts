/**
 * HWP 5.0 field controls (`%hlk`, `%clk`, `%dte`, … — spec 표 154).
 *
 * CTRL_HEADER payload after the 4-byte id: attributes (u32), extra
 * attributes (u8), command (u16 length + UTF-16), instance id (u32).
 *
 * Hyperlink command parsing ported from rhwp (MIT) `src/model/hyperlink.rs`.
 */
import { ByteReader } from './records.js';

/** Field control ids start with `%`. */
export function isFieldCtrlId(ctrlId: string): boolean {
  return ctrlId.startsWith('%');
}

/** Read a field CTRL_HEADER's command string. */
export function readFieldCommand(data: Uint8Array): string {
  const r = new ByteReader(data);
  r.skip(4); // ctrl id
  r.u32(); // attributes
  r.u8(); // extra attributes
  const len = r.u16();
  if (len * 2 > r.remaining) return '';
  return r.utf16(len);
}

/**
 * The hint (안내문) of a `%clk` field nobody has filled: attribute bit 15 says
 * that someone has. Hangul shows it on the screen and does not print it. The
 * command is `Clickhere:set:N:Direction:wstring:<length>:<hint> HelpState:…`.
 */
export function unfilledHint(data: Uint8Array): string | undefined {
  const r = new ByteReader(data);
  r.skip(4); // ctrl id
  if (r.u32() & 0x8000) return undefined;
  const command = readFieldCommand(data);
  const at = /Direction:wstring:(\d{1,5}):/.exec(command);
  if (!at) return undefined;
  const from = at.index + at[0].length;
  return command.slice(from, from + Number(at[1])) || undefined;
}

/**
 * Hyperlink target from a `%hlk` command: the address before the first
 * unescaped `;` (`\x` escapes `x`). A `?name` address whose link kind is
 * not `1` is an in-document bookmark → `#name`. Empty or script-capable
 * (`javascript:`, `vbscript:`, `data:`) → undefined.
 */
export function hyperlinkHref(command: string): string | undefined {
  let address = '';
  let rest: string | undefined;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === '\\') {
      if (i + 1 < command.length) address += command[++i];
    } else if (c === ';') {
      rest = command.slice(i + 1);
      break;
    } else {
      address += c;
    }
  }
  const kind = rest?.split(';')[0];
  if (address.startsWith('?') && kind !== '1') {
    const name = address.slice(1);
    if (!name.trim()) return undefined;
    return name.startsWith('#') ? name : `#${name}`;
  }
  const href = address.trim();
  // Never carry script-capable targets into the document.
  if (!href || /^\s*(javascript|vbscript|data):/i.test(href)) return undefined;
  return href;
}
