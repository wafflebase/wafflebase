import { useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getDocumentAnalytics } from "@/api/analytics";
import { HttpError } from "@/api/http-error";
import { Loader } from "@/components/loader";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DateRangePicker } from "./date-range";
import { DEFAULT_PRESET, rangeForPreset, type RangePreset } from "./presets";
import { formatDwell, returningRate } from "./format";
import { Stat } from "./stat";
import { ViewsTrendChart } from "./views-trend-chart";
import { analyticsMessages } from "./messages";

type ShareLinkRow = {
  shareLinkId: string;
  views: number;
  uniqueVisitors: number;
  role?: string;
  createdAt?: string;
  creator?: string;
};

/**
 * Human label for a share-link row. `ShareLink` has no name column, so enriched
 * rows read as `role · creator · date`; the short id is always kept so two
 * links of the same role/creator/day remain distinguishable.
 */
function shareLinkLabel(r: ShareLinkRow): string {
  const id = r.shareLinkId.slice(0, 8);
  if (!r.role) return id;
  const parts = [r.role];
  if (r.creator) parts.push(r.creator);
  if (r.createdAt) parts.push(r.createdAt.slice(0, 10));
  return `${parts.join(" · ")} · #${id}`;
}

export function DocumentAnalyticsPage() {
  const { id } = useParams<{ id: string }>();
  const [preset, setPreset] = useState<RangePreset>(DEFAULT_PRESET);
  const { data, isLoading, error } = useQuery({
    queryKey: ["analytics", id, preset],
    queryFn: () => getDocumentAnalytics(id!, rangeForPreset(preset)),
    enabled: Boolean(id),
    retry: false,
  });
  const t = analyticsMessages();

  if (isLoading) return <Loader />;
  // This dashboard is manager-gated (workspace owner or document author). The
  // workspace ranking already hides the link for other members, but a shared
  // URL or a stale tab can still land here — say why rather than showing the
  // generic failure text.
  if (error) {
    if (error instanceof HttpError && error.status === 403) {
      return (
        <div className="p-4 text-muted-foreground lg:p-6">
          {t.document.noPermission}
        </div>
      );
    }
    return <div className="p-4 lg:p-6">{t.document.loadFailed}</div>;
  }
  if (!data) return null;
  if (!data.enabled) {
    return (
      <div className="p-4 text-muted-foreground lg:p-6">
        {t.document.disabled}
      </div>
    );
  }

  return (
    // The workspace pages' gutter (p-4, p-6 from lg), and a measure: a
    // chart stretched across a wide monitor flattens every trend.
    <div className="max-w-5xl space-y-6 p-4 lg:p-6">
      {/* The range picker heads what it filters, rather than floating on
          its own above the chart. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{t.document.views}</h2>
        <DateRangePicker value={preset} onChange={setPreset} />
      </div>

      <ViewsTrendChart data={data.viewsByDay} />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        <Stat label={t.stats.totalViews} value={data.totalViews} />
        <Stat label={t.stats.uniqueVisitors} value={data.uniqueVisitors} />
        <Stat label={t.stats.memberViews} value={data.memberViews ?? 0} />
        <Stat label={t.stats.members} value={data.memberUniqueViewers ?? 0} />
        <Stat
          label={t.stats.returningVisitors}
          value={data.returningVisitors}
          hint={returningRate(data.returningVisitors, data.uniqueVisitors)}
        />
        <Stat
          label={t.stats.avgDwell}
          value={formatDwell(data.avgDwellSeconds)}
        />
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t.document.byShareLink}</h2>
        {data.byShareLink.length === 0 ? (
          <p className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            {t.noViews}
          </p>
        ) : (
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.columns.shareLink}</TableHead>
                  <TableHead className="text-right">{t.columns.views}</TableHead>
                  <TableHead className="text-right">{t.columns.unique}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.byShareLink.map((r) => (
                  <TableRow key={r.shareLinkId}>
                    <TableCell>{shareLinkLabel(r)}</TableCell>
                    <TableCell className="text-right">{r.views}</TableCell>
                    <TableCell className="text-right">
                      {r.uniqueVisitors}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      {data.byTarget.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{t.document.byTarget}</h2>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.columns.target}</TableHead>
                  <TableHead className="text-right">{t.columns.views}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.byTarget.map((r) => (
                  <TableRow key={r.target}>
                    <TableCell className="font-mono">{r.target}</TableCell>
                    <TableCell className="text-right">{r.views}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}
    </div>
  );
}

export default DocumentAnalyticsPage;
