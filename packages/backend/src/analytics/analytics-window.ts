/**
 * The `?from&to` window shared by the analytics dashboards. Default: the
 * last 30 days. Unparsable `from`/`to` fall back to the defaults (an Invalid
 * Date would otherwise blow up downstream); a reversed range is swapped.
 */
export function resolveWindow(from?: string, to?: string): [Date, Date] {
  const toDate =
    to && !Number.isNaN(Date.parse(to)) ? new Date(to) : new Date();
  const fromDate =
    from && !Number.isNaN(Date.parse(from))
      ? new Date(from)
      : new Date(toDate.getTime() - 30 * 24 * 60 * 60 * 1000);
  return fromDate <= toDate ? [fromDate, toDate] : [toDate, fromDate];
}
