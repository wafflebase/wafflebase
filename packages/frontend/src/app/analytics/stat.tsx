import { formatCount } from "./format";

/**
 * Shared stat card for the analytics dashboards. A number is
 * locale-formatted; a string (`2.0 KB`, `2m 03s`) is already formatted and
 * shown as given.
 */
export function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: number | string;
  hint?: string;
}) {
  return (
    <div className="rounded-lg border p-4">
      <div className="text-2xl font-semibold tabular-nums">
        {typeof value === "number" ? formatCount(value) : value}
        {hint && (
          <span className="ml-1 text-sm font-normal text-muted-foreground">
            {hint}
          </span>
        )}
      </div>
      <div className="text-sm text-muted-foreground">{label}</div>
    </div>
  );
}
