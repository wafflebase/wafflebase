import type { FormDateTimeRange } from '@wafflebase/core/forms';
import { intlLocale } from '@/lib/i18n/format';
import { WEEK_ORDER } from './calendar-month';
import { formsMessages } from './messages';

/** A `YYYY-MM-DD` date as a UTC `Date`, so `Intl` never shifts the day. */
function utcDate(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatDate(
  date: string,
  options: Intl.DateTimeFormatOptions,
): string {
  return new Intl.DateTimeFormat(intlLocale(), {
    ...options,
    timeZone: 'UTC',
  }).format(utcDate(date));
}

/** The name of weekday `day` (0 = Sunday); 2026-01-04 is a Sunday. */
export function weekdayName(day: number, width: 'short' | 'long'): string {
  return new Intl.DateTimeFormat(intlLocale(), {
    weekday: width,
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(2026, 0, 4 + day)));
}

/**
 * "Dec 21 – Jan 15 · Mon, Tue, Wed, Thu, Fri · 09:00–18:00 · every 30 min",
 * then "· 10 per slot · waitlist" for a capped range, in the UI language.
 */
export function describeDateTimeRange(range: FormDateTimeRange): string {
  const t = formsMessages().inspector.dateTime;
  const day = (date: string) =>
    formatDate(date, { month: 'short', day: 'numeric' });
  const start =
    range.start === 'today'
      ? t.summaryToday
      : range.start
        ? day(range.start)
        : t.summaryNoStart;
  const end = range.end ? day(range.end) : t.summaryNoEnd;
  const days = range.weekdays
    ? WEEK_ORDER.filter((d) => range.weekdays!.includes(d))
        .map((d) => weekdayName(d, 'short'))
        .join(t.weekdayJoin)
    : t.summaryEveryDay;
  const parts = [
    t.summaryRange(start, end),
    days,
    `${range.from}–${range.to}`,
    t.summaryStep[range.step] ?? '',
  ];
  if (range.capacity !== undefined) {
    parts.push(
      t.summarySeats(
        new Intl.NumberFormat(intlLocale()).format(range.capacity),
      ),
    );
    if (range.waitlist) parts.push(t.summaryWaitlist);
  }
  return parts.join(' · ');
}
