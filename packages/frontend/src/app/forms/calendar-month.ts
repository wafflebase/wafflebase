import { addFormDays, formDateWeekday } from '@wafflebase/core/forms';

/**
 * Month-calendar logic shared by the respondent's datetime picker and the
 * builder's range editor, so both lay out the same week. Rendering stays
 * with each component; this is only the date math.
 */

/**
 * Weekdays in calendar order, as `Date#getUTCDay` numbers: Sunday first,
 * like Korean and US calendars.
 */
export const WEEK_ORDER = [0, 1, 2, 3, 4, 5, 6] as const;

/** `YYYY-MM`, the month a `YYYY-MM-DD` date falls in. */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

/** The first and last months a form date can name. */
export const FIRST_MONTH = '0001-01';
export const LAST_MONTH = '9999-12';

/**
 * `YYYY-MM` moved by `delta` months, held to 0001-01 … 9999-12 so the
 * year always fits four digits.
 */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const index = Math.min(
    Math.max(y * 12 + (m - 1) + delta, 1 * 12),
    9999 * 12 + 11,
  );
  const year = Math.floor(index / 12);
  return `${String(year).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** How many days `YYYY-MM` has. */
function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  if (m === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

/**
 * The month's `YYYY-MM-DD` dates, preceded by `null` padding up to the
 * first day's column in `WEEK_ORDER`.
 */
export function monthCells(month: string): (string | null)[] {
  const first = `${month}-01`;
  const lead = (WEEK_ORDER as readonly number[]).indexOf(
    formDateWeekday(first),
  );
  const cells: (string | null)[] = Array(lead).fill(null);
  // Count the days rather than compare with next month's 1st, which does
  // not exist after 9999-12.
  const count = daysInMonth(month);
  for (let i = 0; i < count; i++) cells.push(addFormDays(first, i));
  return cells;
}

const ARROW_DELTAS = new Map<string, number>([
  ['ArrowLeft', -1],
  ['ArrowRight', 1],
  ['ArrowUp', -7],
  ['ArrowDown', 7],
]);

/** How many days an arrow key moves the calendar focus, if it is one. */
export function arrowDayDelta(key: string): number | undefined {
  return ARROW_DELTAS.get(key);
}
