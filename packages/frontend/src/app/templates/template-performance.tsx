import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp } from "lucide-react";
import {
  listTemplatePerformance,
  type TemplatePerformance as Row,
} from "@/api/templates";
import { typeMeta } from "@/app/documents/document-type-meta";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { templateReviewMessages } from "./review.messages";

type SortKey = "viewCount" | "useCount" | "conversion";
type Sort = { key: SortKey; dir: "asc" | "desc" };

/** `null` conversion (no views) sorts below every real rate, either way. */
function compare(a: Row, b: Row, { key, dir }: Sort): number {
  const av = a[key];
  const bv = b[key];
  if (av === bv) return 0;
  if (av === null) return 1;
  if (bv === null) return -1;
  return dir === "asc" ? av - bv : bv - av;
}

function formatRate(rate: number | null): string {
  return rate === null ? "—" : `${(rate * 100).toFixed(1)}%`;
}

/**
 * The gallery funnel on `/admin/templates`: views, uses and conversion per
 * public listing (docs/design/template-gallery.md). Read-only numbers — what a
 * reviewer needs to tell which templates draw people in and which convert.
 *
 * Mounted only after the review queue loads, so a non-reviewer collects one
 * 403 rather than one per section (see the reports query for the same call).
 */
export function TemplatePerformance() {
  const m = templateReviewMessages();
  const [sort, setSort] = useState<Sort>({ key: "viewCount", dir: "desc" });

  const performance = useQuery({
    queryKey: ["template-performance"],
    queryFn: listTemplatePerformance,
    retry: false,
  });

  const rows = useMemo(
    () => [...(performance.data ?? [])].sort((a, b) => compare(a, b, sort)),
    [performance.data, sort],
  );

  const columns: Array<{ key: SortKey; label: string }> = [
    { key: "viewCount", label: m.colViews },
    { key: "useCount", label: m.colUses },
    { key: "conversion", label: m.colConversion },
  ];

  const toggle = (key: SortKey) =>
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "desc" ? "asc" : "desc" }
        : { key, dir: "desc" },
    );

  return (
    <section>
      <h2 className="mt-12 text-lg font-semibold">{m.performance}</h2>
      <p className="text-muted-foreground mt-1 text-sm">{m.performanceHint}</p>
      {performance.isError ? (
        <p className="text-muted-foreground mt-4 text-sm">
          {m.performanceFailed}
        </p>
      ) : performance.isLoading ? null : rows.length === 0 ? (
        <p className="text-muted-foreground mt-4 text-sm">{m.noPerformance}</p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{m.colTemplate}</TableHead>
                {columns.map(({ key, label }) => {
                  const active = sort.key === key;
                  return (
                    <TableHead
                      key={key}
                      className="text-right"
                      aria-sort={
                        active
                          ? sort.dir === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                      }
                    >
                      <button
                        type="button"
                        className="inline-flex items-center gap-1"
                        aria-label={m.sortBy(label)}
                        onClick={() => toggle(key)}
                      >
                        {label}
                        {active &&
                          (sort.dir === "asc" ? (
                            <ArrowUp className="size-3" />
                          ) : (
                            <ArrowDown className="size-3" />
                          ))}
                      </button>
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="max-w-xs">
                    <p className="truncate font-medium">{r.title}</p>
                    <p className="text-muted-foreground truncate text-xs">
                      {m.byAuthor(r.author)}
                      {typeMeta(r.documentType).label}
                      {r.status !== "listed" ? ` · ${r.status}` : ""}
                    </p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.viewCount.toLocaleString()}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.useCount.toLocaleString()}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatRate(r.conversion)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
