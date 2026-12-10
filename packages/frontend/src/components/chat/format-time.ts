/** A message's clock time in the reader's locale, e.g. "10:02 AM". */
export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** One formatter for every gutter line; building one per call is costly. */
const CLOCK = new Intl.DateTimeFormat([], {
  hour: "numeric",
  minute: "2-digit",
});

/**
 * The clock time without its AM/PM marker, e.g. "10:02", for the narrow
 * gutter beside a continuation message. The marker is what pushed "10:02 PM"
 * onto two lines there; the header above the group already carries it.
 */
export function formatShortTime(iso: string): string {
  return CLOCK.formatToParts(new Date(iso))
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
  return new Date(iso).toLocaleString([], {
    dateStyle: "full",
    timeStyle: "short",
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When a thread last moved, for its summary row ("Last reply …"): "today at
 * 4:02 PM", "yesterday at 4:02 PM", "3 days ago" within the week, then "on"
 * the divider's day label. A bare clock time read as today even when the
 * reply was days old.
 */
export function lastReplyLabel(iso: string, now: Date = new Date()): string {
  const day = dayLabel(iso, now);
  if (day === "Today") return `today at ${formatTime(iso)}`;
  if (day === "Yesterday") return `yesterday at ${formatTime(iso)}`;
  const midnight = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(new Date(iso))) / DAY_MS);
  return days > 1 && days < 7 ? `${days} days ago` : `on ${day}`;
}

/**
 * A day divider's label: "Today", "Yesterday", "Wed, Nov 25" within this
 * year, and "November 25, 2025" before it, where the weekday no longer helps
 * and the year has to be there.
 */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.getFullYear() === now.getFullYear()
    ? d.toLocaleDateString([], {
        weekday: "short",
        month: "short",
        day: "numeric",
      })
    : d.toLocaleDateString([], {
        month: "long",
        day: "numeric",
        year: "numeric",
      });
}
