/**
 * Numbers and dates as an Excel format code shows them, for chart axes, data
 * labels and category labels (ECMA-376 Part 1, 18.8.31). Covers what charts
 * use: sections and their conditions, digit placeholders, thousands and
 * scaling commas, percent, exponents, literals, currency tags and dates.
 * Fractions and elapsed times fall back to the plain number.
 */

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December',
];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Excel's own limit on the length of a format code. */
const MAX_CODE_LENGTH = 255;
/** Excel's most decimal places; `toFixed` throws past 100. */
const MAX_DECIMALS = 30;

type Token = { literal: string } | { code: string };

interface Section {
  condition?: { op: string; than: number };
  tokens: Token[];
}

/** `code` split into sections, with literals told apart from placeholders. */
function parseSections(code: string): Section[] {
  const sections: Section[] = [{ tokens: [] }];
  for (let i = 0; i < code.length; i++) {
    const section = sections[sections.length - 1];
    const c = code[i];
    if (c === ';') sections.push({ tokens: [] });
    else if (c === '"') {
      const end = code.indexOf('"', i + 1);
      section.tokens.push({ literal: code.slice(i + 1, end < 0 ? undefined : end) });
      i = end < 0 ? code.length : end;
    } else if (c === '\\') section.tokens.push({ literal: code[++i] ?? '' });
    else if (c === '_') {
      // The width of the next character, which we approximate by a space.
      i++;
      section.tokens.push({ literal: ' ' });
    } else if (c === '*') i++;
    else if (c === '[') {
      const end = code.indexOf(']', i);
      const tag = code.slice(i + 1, end < 0 ? undefined : end);
      i = end < 0 ? code.length : end;
      const condition = /^(<=|>=|<>|<|>|=)(-?[\d.]+)$/.exec(tag);
      if (condition) section.condition = { op: condition[1], than: Number(condition[2]) };
      else if (tag[0] === '$') section.tokens.push({ literal: tag.slice(1).split('-')[0] });
      else if (/^(h+|m+|s+)$/i.test(tag)) section.tokens.push({ code: tag });
    } else section.tokens.push({ code: c });
  }
  return sections;
}

function meets(value: number, { op, than }: { op: string; than: number }): boolean {
  switch (op) {
    case '<': return value < than;
    case '>': return value > than;
    case '<=': return value <= than;
    case '>=': return value >= than;
    case '<>': return value !== than;
    default: return value === than;
  }
}

/** The section for `value`, and whether its sign is still to be written. */
function pickSection(sections: Section[], value: number): { section: Section; signed: boolean } {
  if (sections.some((s) => s.condition)) {
    const section =
      sections.find((s) => s.condition && meets(value, s.condition)) ??
      sections.find((s) => !s.condition) ??
      sections[sections.length - 1];
    return { section, signed: true };
  }
  if (value < 0 && sections.length > 1) return { section: sections[1], signed: false };
  if (value === 0 && sections.length > 2) return { section: sections[2], signed: false };
  return { section: sections[0], signed: true };
}

const codeOf = (tokens: Token[]): string =>
  tokens.map((t) => ('code' in t ? t.code : '')).join('');

const isGeneral = (code: string): boolean => /^\s*general\s*$/i.test(code);

/** Whether `code` shows dates or times. */
export function isDateFormat(code: string | undefined): boolean {
  if (!code || code.length > MAX_CODE_LENGTH || isGeneral(code)) return false;
  const placeholders = codeOf(parseSections(code)[0].tokens);
  return /[ymdhs]/i.test(placeholders) && !/[0#?]/.test(placeholders);
}

/** The plain number, as the General format writes it. */
function general(value: number): string {
  const abs = Math.abs(value);
  if (abs !== 0 && (abs >= 1e11 || abs < 1e-9)) {
    return value.toExponential(5).replace(/\.?0+e/, 'e').replace('e', 'E').replace(/E([+-])(\d)$/, 'E$10$2');
  }
  // 11 significant digits also drop floating point noise.
  return String(Number(value.toPrecision(11)));
}

export function formatNumber(value: number, code: string | undefined): string {
  if (!Number.isFinite(value)) return '';
  if (!code || code.length > MAX_CODE_LENGTH || isGeneral(code)) return general(value);
  const { section, signed } = pickSection(parseSections(code), value);
  const placeholders = codeOf(section.tokens);
  if (isDateFormat(code)) return formatDate(value, section.tokens);
  if (/\?\s*\/|#\s*\//.test(placeholders)) return general(value);
  const sign = value < 0 && signed ? '-' : '';
  if (/general/i.test(placeholders)) {
    const text = section.tokens.map((t) => ('literal' in t ? t.literal : t.code)).join('');
    return sign + text.replace(/general/i, () => general(Math.abs(value)));
  }
  const body = formatDigits(Math.abs(value), section.tokens, placeholders);
  // A value that rounds to zero has no sign.
  return (/[1-9]/.test(body.digits) ? sign : '') + body.text;
}

/** Excel rounds the decimal value it shows, not its binary neighbor: 1.005 is 1.01. */
function toFixed(value: number, decimals: number): string {
  const [digits, exponent] = value.toExponential(14).split('e');
  const shifted = Number(`${digits}e${Number(exponent) + decimals}`);
  // Past 15 digits there is nothing left to round.
  if (!(shifted < 1e15)) return value.toFixed(decimals);
  return Number(`${Math.round(shifted)}e-${decimals}`).toFixed(decimals);
}

function formatDigits(
  value: number,
  tokens: Token[],
  placeholders: string,
): { text: string; digits: string } {
  const run = /[0#?][0#?,]*(?:\.[0#?]*,*)?|\.[0#?]+,*/.exec(placeholders)?.[0] ?? '';
  const [whole, decimals = ''] = run.split('.');
  const fraction = decimals.replace(/,/g, '');
  let scaled = value;
  for (const _ of placeholders.match(/%/g) ?? []) scaled *= 100;
  // Commas after the last digit, or before the point, each divide by 1000.
  const scale = /,*$/.exec(whole)![0].length + /,*$/.exec(decimals)![0].length;
  scaled /= 1000 ** scale;

  const exponent = /E([+-])(0+)/i.exec(placeholders);
  let suffix = '';
  if (exponent) {
    const e = scaled === 0 ? 0 : Math.floor(Math.log10(scaled));
    scaled /= 10 ** e;
    suffix = `E${e < 0 ? '-' : exponent[1] === '+' ? '+' : ''}${String(Math.abs(e)).padStart(exponent[2].length, '0')}`;
  }

  const [intPart, fracPart = ''] = toFixed(scaled, Math.min(fraction.length, MAX_DECIMALS)).split('.');
  const minInt = (whole.match(/0/g) ?? []).length;
  let int = intPart === '0' && minInt === 0 ? '' : intPart.padStart(minInt, '0');
  if (/[0#?],+[0#?]/.test(whole)) int = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  let frac = fracPart;
  while (frac && fraction[frac.length - 1] === '#' && frac.endsWith('0')) frac = frac.slice(0, -1);
  const digits = int + (fraction || run.endsWith('.') ? `.${frac}` : '') + suffix;

  let out = '';
  let written = false;
  let skip = 0;
  tokens.forEach((t, i) => {
    if (skip > 0) skip--;
    else if ('literal' in t) out += t.literal;
    else if (/[0#?.,]/.test(t.code)) {
      if (!written) out += digits;
      written = true;
    } else if (exponent && /e/i.test(t.code)) {
      // `E+00` was written with the digits.
      skip = tokens.slice(i + 1).findIndex((n) => !('code' in n) || !/[+\-0]/.test(n.code));
      if (skip < 0) skip = tokens.length;
    } else if (t.code !== '@') out += t.code;
  });
  return { text: out.trim(), digits };
}

function formatDate(serial: number, tokens: Token[]): string {
  // Excel counts a 29 February 1900 that never was.
  const days = serial < 60 ? serial + 1 : serial;
  const at = new Date(Math.round((days - 25569) * 86400) * 1000);
  if (Number.isNaN(at.getTime())) return general(serial);

  // Runs of one letter are one field: `yyyy`, `mmm`, `AM/PM`.
  const fields: Token[] = [];
  const text = tokens;
  for (let i = 0; i < text.length; i++) {
    const t = text[i];
    if ('literal' in t) {
      fields.push(t);
      continue;
    }
    const rest = codeOf(text.slice(i, i + 5));
    const half = /^(am\/pm|a\/p)/i.exec(rest)?.[0];
    if (half) {
      fields.push({ code: half });
      i += half.length - 1;
      continue;
    }
    const last = fields[fields.length - 1];
    if (last && 'code' in last && last.code[0].toLowerCase() === t.code.toLowerCase() && /[ymdhs]/i.test(t.code)) {
      last.code += t.code;
    } else fields.push({ code: t.code });
  }
  const isField = (t: Token | undefined, re: RegExp): boolean => !!t && 'code' in t && re.test(t.code);
  const named = fields.filter((t) => isField(t, /^([ymdhs]+|am\/pm|a\/p)$/i));
  const twelve = named.some((t) => isField(t, /^a/i));
  const pad = (n: number, field: string): string => (field.length > 1 ? String(n).padStart(2, '0') : String(n));

  return fields
    .map((t) => {
      if ('literal' in t) return t.literal;
      const f = t.code;
      switch (f[0].toLowerCase()) {
        case 'y':
          return f.length > 2 ? String(at.getUTCFullYear()) : String(at.getUTCFullYear() % 100).padStart(2, '0');
        case 'm': {
          const i = named.indexOf(t);
          // Minutes right after hours or before seconds.
          if (f.length < 3 && (isField(named[i - 1], /^h/i) || isField(named[i + 1], /^s/i))) {
            return pad(at.getUTCMinutes(), f);
          }
          const name = MONTHS[at.getUTCMonth()];
          if (f.length === 5) return name[0];
          return f.length > 3 ? name : f.length === 3 ? name.slice(0, 3) : pad(at.getUTCMonth() + 1, f);
        }
        case 'd': {
          const name = DAYS[at.getUTCDay()];
          return f.length > 3 ? name : f.length === 3 ? name.slice(0, 3) : pad(at.getUTCDate(), f);
        }
        case 'h': {
          const h = at.getUTCHours();
          return pad(twelve ? h % 12 || 12 : h, f);
        }
        case 's':
          return pad(at.getUTCSeconds(), f);
        case 'a': {
          const half = at.getUTCHours() < 12 ? 'AM' : 'PM';
          return f.length > 3 ? half : half[0];
        }
        default:
          return f === '@' ? '' : f;
      }
    })
    .join('')
    .trim();
}
