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

/** `YYYY-MM` moved by `delta` months. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

/**
 * The month's `YYYY-MM-DD` dates, preceded by `null` padding up to the
 * first day's column in `WEEK_ORDER`.
 */
export function monthCells(month: string): (string | null)[] {
  const first = `${month}-01`;
  const next = `${shiftMonth(month, 1)}-01`;
  const lead = (WEEK_ORDER as readonly number[]).indexOf(
    formDateWeekday(first),
  );
  const cells: (string | null)[] = Array(lead).fill(null);
  for (let date = first; date < next; date = addFormDays(date, 1)) {
    cells.push(date);
  }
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
