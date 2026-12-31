import type { Field, FieldSlot, FillError, FillErrorCode } from '../model/fields.js';
import { isBlank } from './line-reader.js';
import type { FieldReader } from './field-states.js';

const MAX_LINE = 500;
const MAX_MULTILINE = 4000;
/** Short enough that no pattern of ours takes noticeable time. */
const MAX_PATTERN_VALUE = 100;
/** All values of one call together. */
export const MAX_TOTAL = 20_000;

const CHECK_MARK = '\u221A';

/**
 * Characters that are not text: control characters (the editor's page and
 * column breaks are two of them), the stand-in for a picture, other line
 * separators, lone surrogates, and marks that make text show in another order
 * than it is stored.
 */
const NOT_TEXT = /[\p{Cc}\p{Cs}\u2028\u2029\u202A-\u202E\u2066-\u2069\uFFF9-\uFFFC]/u;

/** What one gap is to hold. */
export interface SlotWrite {
  slot: FieldSlot;
  /** Null puts the blank document's own text back. */
  text: string | null;
  /** Strike the gap's words, or not, and leave the text alone. */
  strike?: boolean;
  /** Which of several answers of the field this is, for messages. */
  part?: string;
}

/** One copy of an answer, or one cell of a table: written or kept as a whole. */
export interface Copy {
  /** It already has this answer. */
  same: boolean;
  /** It has no answer yet. */
  blank: boolean;
  /** Not part of the answer given; emptied only when overwriting. */
  extra?: boolean;
  writes: SlotWrite[];
}

export type Checked = { copies: Copy[] } | { error: FillError };

/** Thrown inside this file only, to leave a nested check. */
class Refused extends Error {
  constructor(
    readonly code: FillErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** Turn a value into what its gaps are to hold, or say what is wrong with it. */
export function checkValue(field: Field, value: unknown, reader: FieldReader): Checked {
  try {
    return { copies: copiesOf(field, value, reader) };
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { error: { field: field.id, code: error.code, message: `"${field.label}" ${error.message}.` } };
  }
}

/** The writes that empty a field. */
export function blankCopies(field: Field): Copy[] {
  const clear = (slots: FieldSlot[], strike?: boolean): Copy => ({
    same: false,
    blank: false,
    writes: slots.map((slot) => ({ slot, text: null, ...(strike === undefined ? {} : { strike }) })),
  });
  switch (field.type) {
    case 'choice':
      return field.options.map(({ slots }) => clear(slots, field.mark === 'strike-others' ? false : undefined));
    case 'date':
      return field.slots.map(({ y, m, d }) => clear([y, m, d]));
    case 'rows':
      return field.rows.map((row) => clear(Object.values(row).flat()));
    case 'digits':
      return field.slots.map((copy) => clear(copy));
    case 'text':
      return field.slots.map((slot) => clear([slot]));
  }
}

function copiesOf(field: Field, value: unknown, reader: FieldReader): Copy[] {
  switch (field.type) {
    case 'text': {
      const text = readText(value, field.multiline === true);
      checkText(field, text);
      if (field.pattern !== undefined) {
        if (text.length > MAX_PATTERN_VALUE || !new RegExp(`^(?:${field.pattern})$`, 'u').test(text)) {
          throw new Refused('BAD_VALUE', `must match ${field.pattern}`);
        }
      }
      for (const slot of field.slots) {
        // It would read back as "not filled in".
        if (reader.slot(slot).blank.trim() === text) throw new Refused('BAD_VALUE', 'was given the words that mark its blank');
      }
      return field.slots.map((slot) => textCopy(slot, text, reader));
    }
    case 'date': {
      const [y, m, d] = readDate(value);
      const iso = [y, m, d].join('-');
      return field.slots.map((copy) => {
        const century = reader.century(copy.y);
        if (!y.startsWith(century)) throw new Refused('BAD_VALUE', `must be a year that starts with ${century}`);
        const now = reader.date(copy);
        return {
          same: now === iso,
          blank: now === '',
          writes: [
            { slot: copy.y, text: y.slice(century.length) },
            { slot: copy.m, text: String(Number(m)) },
            { slot: copy.d, text: String(Number(d)) },
          ],
        };
      });
    }
    case 'choice': {
      const chosen = readChoice(field, value);
      return field.options[0].slots.map((_, copy) => {
        const now = reader.choice(field, copy);
        return {
          same: now !== null && now.length === chosen.size && now.every((option) => chosen.has(option)),
          blank: now === null,
          writes: field.options.map(({ value: option, slots }) =>
            field.mark === 'check'
              ? { slot: slots[copy], text: chosen.has(option) ? (field.symbol ?? CHECK_MARK) : null }
              : { slot: slots[copy], text: null, strike: !chosen.has(option) },
          ),
        };
      });
    }
    case 'digits': {
      const digits = readDigits(field, value);
      return field.slots.map((copy) => {
        const now = reader.digits(copy);
        const skip = field.align === 'right' ? copy.length - digits.length : 0;
        return {
          same: now === digits,
          blank: now === '',
          writes: copy.map((slot, i) => ({ slot, text: digits[i - skip] ?? null })),
        };
      });
    }
    case 'rows': {
      const rows = readRows(field, value);
      return field.rows.flatMap((row, i) =>
        field.columns.flatMap(({ id, label }) =>
          row[id].map((slot) => ({
            ...textCopy(slot, rows[i]?.[id] ?? '', reader, `row ${i + 1}, ${label}`),
            extra: i >= rows.length,
          })),
        ),
      );
    }
  }
}

function textCopy(slot: FieldSlot, text: string, reader: FieldReader, part?: string): Copy {
  const now = reader.text(slot);
  return { same: now.normalize('NFC') === text, blank: now === '', writes: [{ slot, text: text === '' ? null : text, part }] };
}

function readText(value: unknown, multiline: boolean): string {
  if (typeof value !== 'string') throw new Refused('BAD_VALUE', 'takes text');
  const max = multiline ? MAX_MULTILINE : MAX_LINE;
  if (value.length > max) throw new Refused('BAD_VALUE', `takes at most ${max} characters`);
  // Hangul typed on a Mac can arrive as single letters, which fonts draw apart.
  const text = value.replace(/\r\n?/g, '\n').normalize('NFC').trim();
  if (text === '') throw new Refused('BAD_VALUE', 'was given no text; to empty it, clear it instead');
  if (!multiline && text.includes('\n')) throw new Refused('BAD_VALUE', 'takes one line of text');
  if (NOT_TEXT.test(text.replace(/\n/g, ''))) throw new Refused('BAD_VALUE', 'has characters that are not text');
  return text;
}

/** Six digits that are a date, then seven that start with 1-8. */
const RESIDENT_NUMBER = /(?<!\d)\d{2}(\d{2})(\d{2})\s{0,3}-?\s{0,3}[1-8]\d{6}(?!\d)/g;

export function hasResidentNumber(text: string): boolean {
  const plain = text.normalize('NFKC').replace(/[\u2010-\u2015\u2212]/g, '-');
  for (const [, month, day] of plain.matchAll(RESIDENT_NUMBER)) {
    // A leap year, as the century is not known.
    const last = new Date(Date.UTC(2000, Number(month), 0)).getUTCDate();
    if (Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= last) return true;
  }
  return false;
}

function checkText(field: Field, text: string): void {
  if (field.corporateNumber || !hasResidentNumber(text)) return;
  throw new Refused(
    'BAD_VALUE',
    'was given what reads as a resident registration number; only the person may write that, in the document or on paper',
  );
}

function readDate(value: unknown): [string, string, string] {
  const parts = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim()) : null;
  if (parts) {
    const [, y, m, d] = parts;
    const date = new Date(`${y}-${m}-${d}T00:00:00Z`);
    if (!Number.isNaN(date.getTime()) && date.toISOString().startsWith(`${y}-${m}-${d}`)) return [y, m, d];
  }
  throw new Refused('BAD_VALUE', 'takes a date as YYYY-MM-DD');
}

function readChoice(field: Extract<Field, { type: 'choice' }>, value: unknown): Set<string> {
  const given: unknown[] = Array.isArray(value) ? value : [value];
  const accepted = `takes ${field.multiple ? 'any' : 'one'} of: ${field.options.map((option) => option.value).join(', ')}`;
  if (given.length === 0 || !given.every((option) => typeof option === 'string')) throw new Refused('BAD_VALUE', accepted);
  const chosen = new Set(given as string[]);
  for (const option of chosen) {
    if (!field.options.some((known) => known.value === option)) throw new Refused('UNKNOWN_OPTION', accepted);
  }
  if (!field.multiple && chosen.size > 1) throw new Refused('BAD_VALUE', accepted);
  return chosen;
}

function readDigits(field: Extract<Field, { type: 'digits' }>, value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_LINE || !/^[\d ,-]*\d[\d ,-]*$/.test(value)) {
    throw new Refused('BAD_VALUE', 'takes digits');
  }
  checkText(field, value);
  const digits = value.replace(/\D/g, '');
  const cells = field.slots[0]?.length ?? 0;
  if (digits.length > cells || (field.exact && digits.length !== cells)) {
    throw new Refused('WRONG_LENGTH', `takes ${field.exact ? 'exactly' : 'at most'} ${cells} digits, not ${digits.length}`);
  }
  return digits;
}

function readRows(field: Extract<Field, { type: 'rows' }>, value: unknown): Record<string, string>[] {
  const columns = field.columns.map((column) => column.id);
  const shape = `takes a list of rows with the columns: ${columns.join(', ')}`;
  if (!Array.isArray(value)) throw new Refused('BAD_VALUE', shape);
  if (value.length > field.rows.length) {
    throw new Refused('TOO_MANY_ROWS', `has ${field.rows.length} rows, not ${value.length}`);
  }
  const rows = value.map((row: unknown) => {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) throw new Refused('BAD_VALUE', shape);
    const answers: Record<string, string> = {};
    for (const [column, answer] of Object.entries(row)) {
      if (!columns.includes(column)) throw new Refused('BAD_VALUE', shape);
      if (typeof answer === 'string' && isBlank(answer)) continue;
      answers[column] = readText(answer, false);
      checkText(field, answers[column]);
    }
    return answers;
  });
  if (rows.every((row) => Object.keys(row).length === 0)) {
    throw new Refused('BAD_VALUE', 'was given no text; to empty it, clear it instead');
  }
  return rows;
}

/** Characters in a value, whatever its shape; for the limit on a whole call. */
export function valueSize(value: unknown, depth = 0): number {
  if (typeof value === 'string') return value.length;
  if (typeof value !== 'object' || value === null) return 1;
  // No value is nested deeper than rows of cells.
  if (depth > 2) return MAX_TOTAL + 1;
  return Object.values(value).reduce<number>((sum, part) => sum + valueSize(part, depth + 1) + 1, 0);
}
