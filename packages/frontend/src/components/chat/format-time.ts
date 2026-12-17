import { intlLocale } from "@/lib/i18n/format";
import { chatMessages } from "./messages";

/** A message's clock time in the UI locale, e.g. "10:02 AM". */
export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(intlLocale(), {
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * One formatter for every gutter line; building one per call is costly. Made
 * on first use, not at load, so it takes the locale set at boot.
 * `formatShortTime` rebuilds it if the locale tag has changed since.
 */
let clock: { tag: string; format: Intl.DateTimeFormat } | null = null;

/**
 * The clock time without its AM/PM marker, e.g. "10:02", for the narrow
 * gutter beside a continuation message. The marker is what pushed "10:02 PM"
 * onto two lines there; the header above the group already carries it.
 */
export function formatShortTime(iso: string): string {
  const tag = intlLocale();
  if (clock?.tag !== tag) {
    clock = {
      tag,
      format: new Intl.DateTimeFormat(tag, { hour: "numeric", minute: "2-digit" }),
    };
  }
  return clock.format
    .formatToParts(new Date(iso))
    .filter((part) => part.type !== "dayPeriod")
    .map((part) => part.value)
    .join("")
    .trim();
}

/**
 * The date and the time, e.g. "Wednesday, November 25, 2026 at 4:02 PM":
 * a timestamp's tooltip, where the clock alone looks like today.
 */
export function formatFullTime(iso: string): string {
  return new Date(iso).toLocaleString(intlLocale(), {
    dateStyle: "full",
    timeStyle: "short",
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** How many calendar days `iso` lies before `now`: 0 today, 1 yesterday. */
function daysBefore(iso: string, now: Date): number {
  const midnight = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((midnight(now) - midnight(new Date(iso))) / DAY_MS);
}

/**
 * When a thread last moved, for its summary row ("Last reply …"): "today at
 * 4:02 PM", "yesterday at 4:02 PM", "3 days ago" within the week, then "on"
 * the divider's day label. A bare clock time read as today even when the
 * reply was days old.
 */
export function lastReplyLabel(iso: string, now: Date = new Date()): string {
  const t = chatMessages().time;
  const days = daysBefore(iso, now);
  if (days === 0) return t.todayAt(formatTime(iso));
  if (days === 1) return t.yesterdayAt(formatTime(iso));
  return days > 1 && days < 7 ? t.daysAgo(days) : t.onDay(dayLabel(iso, now));
}

/**
 * A day divider's label: "Today", "Yesterday", "Wed, Nov 25" within this
 * year, and "November 25, 2025" before it, where the weekday no longer helps
 * and the year has to be there.
 */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const t = chatMessages().time;
  const d = new Date(iso);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return t.today;
  if (d.toDateString() === yesterday.toDateString()) return t.yesterday;
  return d.getFullYear() === now.getFullYear()
    ? d.toLocaleDateString(intlLocale(), {
        weekday: "short",
        month: "short",
        day: "numeric",
      })
    : d.toLocaleDateString(intlLocale(), {
        month: "long",
        day: "numeric",
        year: "numeric",
      });
}
