const DAY_MS = 24 * 60 * 60 * 1000;

/** No analytics predate this; also keeps extreme years out of date math. */
const MIN_DATE_MS = Date.UTC(2000, 0, 1);

/**
 * Parse one `from`/`to` bound, clamped to 2000-01-01 .. now + 1 day. An
 * extreme but valid date (`+275760-09-13`) would otherwise make the
 * warehouse's `to + 1 day` an Invalid Date and fail the request.
 */
function parseBound(value: string | undefined, now: number): Date | null {
  if (!value) return null;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return null;
  return new Date(Math.min(Math.max(ms, MIN_DATE_MS), now + DAY_MS));
}

/**
 * The `?from&to` window shared by the analytics dashboards. Default: the
 * last 30 days. Unparsable `from`/`to` fall back to the defaults (an Invalid
 * Date would otherwise blow up downstream), out-of-range ones are clamped
 * to 2000-01-01 .. now + 1 day, and a reversed range is swapped.
 */
export function resolveWindow(from?: string, to?: string): [Date, Date] {
  const now = Date.now();
  const toDate = parseBound(to, now) ?? new Date(now);
  const fromDate =
    parseBound(from, now) ?? new Date(toDate.getTime() - 30 * DAY_MS);
  return fromDate <= toDate ? [fromDate, toDate] : [toDate, fromDate];
}
