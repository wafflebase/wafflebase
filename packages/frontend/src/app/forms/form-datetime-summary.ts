import type { FormDateTimeRange } from "@wafflebase/core/forms";
import { intlLocale } from "@/lib/i18n/format";
import { formsMessages } from "./messages";

/** Weekdays Monday first, as `Date#getUTCDay` numbers. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;

/** A `YYYY-MM-DD` date as a UTC `Date`, so `Intl` never shifts the day. */
function utcDate(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatDate(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(intlLocale(), { ...options, timeZone: "UTC" }).format(
    utcDate(date),
  );
}

/** The name of weekday `day` (0 = Sunday); 2026-01-04 is a Sunday. */
export function weekdayName(day: number, width: "short" | "long"): string {
  return new Intl.DateTimeFormat(intlLocale(), { weekday: width, timeZone: "UTC" }).format(
    new Date(Date.UTC(2026, 0, 4 + day)),
  );
}

/**
 * "Dec 21 – Jan 15 · Mon, Tue, Wed, Thu, Fri · 09:00–18:00 · every 30 min",
 * in the UI language.
 */
export function describeDateTimeRange(range: FormDateTimeRange): string {
  const t = formsMessages().inspector.dateTime;
  const day = (date: string) => formatDate(date, { month: "short", day: "numeric" });
  const start =
    range.start === "today"
      ? t.summaryToday
      : range.start
        ? day(range.start)
        : t.summaryNoStart;
  const end = range.end ? day(range.end) : t.summaryNoEnd;
  const days = range.weekdays
    ? WEEK.filter((d) => range.weekdays!.includes(d))
        .map((d) => weekdayName(d, "short"))
        .join(t.weekdayJoin)
    : t.summaryEveryDay;
  return [
    t.summaryRange(start, end),
    days,
    `${range.from}–${range.to}`,
    t.summaryStep[range.step] ?? "",
  ].join(" · ");
}
