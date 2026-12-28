import { ErrValues } from '../formula/formula';
import type { CellStyle } from '../model/core/types';
import { formatValue } from '../model/worksheet/format';
import { inferInput } from '../model/worksheet/input';
import type { XlsxValueKind } from './xlsx-style-sheet';

export type XlsxValue = {
  type: 'number' | 'boolean' | 'error' | 'text';
  text: string;
  kind: XlsxValueKind;
};

/** `#ERROR!` is the sheet's own; Excel knows the others. */
const ExcelErrors: ReadonlySet<string> = new Set(
  ErrValues.filter((value) => value !== '#ERROR!'),
);

const DateText = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?$/;
const TimeText = /^([01]\d|2[0-3]):([0-5]\d):([0-5]\d)$/;
const SecondsPerDay = 86400;
/** Serial 25569 is 1970-01-01. */
const UnixEpochSerial = 25569;
/** Excel counts a February 29, 1900 that did not exist. */
const PhantomLeapDay = 60;
/** Excel keeps 15 digits of a number. */
const LongInteger = /^[+-]?\d{16,}$/;

/** The serial of a stored date, or undefined for one Excel cannot count. */
export function toXlsxSerial(text: string): number | undefined {
  const match = DateText.exec(text);
  if (!match || inferInput(text).type !== 'date') return undefined;
  const [year, month, day, hour, minute, second] = match
    .slice(1)
    .map((part) => Number(part ?? 0));
  const utc = new Date(0);
  utc.setUTCFullYear(year, month - 1, day);
  let days = Math.round(utc.getTime() / 1000 / SecondsPerDay) + UnixEpochSerial;
  if (days <= PhantomLeapDay) days -= 1;
  if (days < 1) return undefined;
  return days + (hour * 3600 + minute * 60 + second) / SecondsPerDay;
}

function dateValue(text: string): XlsxValue | undefined {
  const serial = toXlsxSerial(text);
  if (serial === undefined) return undefined;
  return {
    type: 'number',
    text: String(serial),
    kind: text.length > 10 ? 'datetime' : 'date',
  };
}

function timeValue(text: string): XlsxValue | undefined {
  const match = TimeText.exec(text);
  if (!match) return undefined;
  const [hour, minute, second] = match.slice(1).map(Number);
  return {
    type: 'number',
    text: String((hour * 3600 + minute * 60 + second) / SecondsPerDay),
    kind: 'time',
  };
}

/**
 * The typed value of a stored string. The model stores text only, and the
 * sheet decides from the text what it is (`inferInput`), so this does too.
 *
 * Unlike typed input, a stored `3/4`, `$5` or `50%` is text: input like that
 * is normalized before it is stored, and the sheet computes with what remains
 * through `Number`.
 */
export function toXlsxValue(
  value: string,
  style: CellStyle,
  computed: boolean,
): XlsxValue {
  const text: XlsxValue = { type: 'text', text: value, kind: 'text' };
  if (ExcelErrors.has(value)) {
    return { type: 'error', text: value, kind: 'blank' };
  }

  const date = dateValue(value);
  if (date) return date;
  const showsDate =
    style.nf === 'date' || style.nf === 'time' || style.nf === 'datetime';
  if (showsDate || computed) {
    // A formula such as TIME() answers a time without a format of its own.
    const time = timeValue(value);
    if (time) return time;
  }

  const inferred = inferInput(value);
  if (inferred.type === 'boolean') {
    return {
      type: 'boolean',
      text: inferred.value ? '1' : '0',
      kind: 'blank',
    };
  }
  if (inferred.type === 'number' && !inferred.format) {
    const number = Number(value);
    const formatted = !!style.nf && style.nf !== 'plain';
    if (
      Number.isFinite(number) &&
      (computed || formatted || !LongInteger.test(value.trim()))
    ) {
      return { type: 'number', text: String(number), kind: 'number' };
    }
    return text;
  }
  // The grid shows other spellings of a date in the ISO form.
  if (showsDate) return dateValue(formatValue(value, style.nf)) ?? text;
  return text;
}
