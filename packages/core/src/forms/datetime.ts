import type { FormDateTimeRange, FormDateTimeStep } from './types';

/**
 * The `datetime` question's rules, shared by the respondent page (which
 * greys out days and lists slots) and the server (which re-checks a
 * submission). Every date is a `YYYY-MM-DD` string and every time a count of
 * minutes after midnight, both read in the form's time zone, so the two
 * sides agree without passing `Date` objects around.
 */

export const DATETIME_STEPS: readonly FormDateTimeStep[] = [15, 30, 60];

/** What a new `datetime` question starts with: from today, 09:00–18:00. */
export function createDateTimeRange(): FormDateTimeRange {
  return { start: 'today', from: '09:00', to: '18:00', step: 30 };
}

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Whether `value` is a real calendar date written `YYYY-MM-DD`. */
export function isFormDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

/** `HH:MM` as minutes after midnight; `24:00` is 1440. Null when malformed. */
export function parseFormTime(value: string): number | null {
  if (value === '24:00') return 1440;
  if (!TIME_PATTERN.test(value)) return null;
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
}

/** Minutes after midnight as `HH:MM`. */
export function formatFormTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** The weekday of a `YYYY-MM-DD` date, 0 (Sunday) to 6. */
export function formDateWeekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** `date` moved by `days`, as `YYYY-MM-DD`. */
export function addFormDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * "Now" as the form sees it: the date and the minute of the day in
 * `timeZone`, or in UTC when the zone is absent or unknown.
 */
export type FormClock = { today: string; minutes: number };

export function formClock(now: Date, timeZone?: string): FormClock {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
  } catch {
    return formClock(now, 'UTC');
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return {
    today: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

/** The range's first allowed date, with `today` resolved. */
export function dateTimeRangeStart(
  range: FormDateTimeRange,
  clock: FormClock,
): string | undefined {
  return range.start === 'today' ? clock.today : range.start;
}

/**
 * Whether a fixed start–end span holds at least one allowed weekday. A span
 * of a week or more always does; an open or `today`-anchored range is not
 * judged here, since what it offers depends on the day it is read. Publish
 * refuses a range that fails this, and the builder warns before that.
 */
export function dateTimeSpanHasWeekday(range: FormDateTimeRange): boolean {
  const { start, end, weekdays } = range;
  if (start === undefined || start === 'today' || end === undefined) return true;
  if (!weekdays) return start <= end;
  let day = start;
  for (let i = 0; i < 7 && day <= end; i++) {
    if (weekdays.includes(formDateWeekday(day))) return true;
    day = addFormDays(day, 1);
  }
  return false;
}

/** Whether `date` offers at least one slot. */
export function isDateTimeDateAllowed(
  range: FormDateTimeRange,
  date: string,
  clock: FormClock,
): boolean {
  return isFormDate(date) && dateTimeSlots(range, date, clock).length > 0;
}

/**
 * The slot start times offered on `date`, in minutes after midnight. Empty
 * when the date is outside the range, or, for a range starting `today`,
 * when every slot on today has passed.
 */
export function dateTimeSlots(
  range: FormDateTimeRange,
  date: string,
  clock: FormClock,
): number[] {
  const from = parseFormTime(range.from);
  const to = parseFormTime(range.to);
  if (from === null || to === null || !DATETIME_STEPS.includes(range.step)) {
    return [];
  }
  const start = dateTimeRangeStart(range, clock);
  if (start !== undefined && date < start) return [];
  if (range.end !== undefined && date > range.end) return [];
  if (range.weekdays && !range.weekdays.includes(formDateWeekday(date))) {
    return [];
  }
  const skipPast = range.start === 'today' && date === clock.today;
  const slots: number[] = [];
  for (let m = from; m < to; m += range.step) {
    if (skipPast && m <= clock.minutes) continue;
    slots.push(m);
  }
  return slots;
}

/** `YYYY-MM-DD HH:MM`, the stored answer. */
export function formatDateTimeAnswer(date: string, minutes: number): string {
  return `${date} ${formatFormTime(minutes)}`;
}

/** A stored answer split back into its date and minutes; null when malformed. */
export function parseDateTimeAnswer(
  value: string,
): { date: string; minutes: number } | null {
  const [date, time, extra] = value.split(' ');
  if (extra !== undefined || !date || !time || !isFormDate(date)) return null;
  const minutes = parseFormTime(time);
  if (minutes === null || minutes === 1440) return null;
  return { date, minutes };
}

/** Null when `value` is an offered slot; otherwise why it is not. */
export function checkDateTimeAnswer(
  range: FormDateTimeRange | undefined,
  value: string,
  clock: FormClock,
): 'invalid-value' | 'out-of-range' | null {
  const parsed = parseDateTimeAnswer(value);
  if (!parsed) return 'invalid-value';
  if (!range) return null;
  return dateTimeSlots(range, parsed.date, clock).includes(parsed.minutes)
    ? null
    : 'out-of-range';
}
