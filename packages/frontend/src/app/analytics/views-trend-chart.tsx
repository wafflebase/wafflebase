import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { MetricSeriesPoint } from "@/api/analytics";
import { densifyDaily, densifyDailyWith } from "./series";
import { analyticsMessages } from "./messages";

/** One day of `viewsByDayBySource`. */
export type SourcePoint = { date: string; members: number; shareLinks: number };


/** Show MM-DD; the full YYYY-MM-DD is in the tooltip label. */
const shortDate = (d: string) => String(d).slice(5);

function EmptyChart({ text }: { text: string }) {
  return (
    <div className="flex h-48 items-center justify-center rounded-lg border text-sm text-muted-foreground">
      {text}
    </div>
  );
}

/**
 * A daily count trend, shared by the document and workspace dashboards:
 * views by default, or another per-day count (`label`) such as documents
 * created.
 */
export function ViewsTrendChart({
  data,
  label,
  emptyText,
}: {
  data: MetricSeriesPoint[];
  label?: string;
  emptyText?: string;
}) {
  const t = analyticsMessages();
  if (data.length === 0) {
    return <EmptyChart text={emptyText ?? t.noViewsInRange} />;
  }

  // Fill zero days so quiet gaps render as troughs, not a smooth slope.
  const series = densifyDaily(data);
  const config = {
    value: { label: label ?? t.chart.views, color: "var(--chart-1)" },
  } satisfies ChartConfig;

  return (
    <ChartContainer config={config} className="!aspect-auto h-64 w-full">
      <AreaChart data={series} margin={{ left: 4, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="date"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          tickFormatter={shortDate}
        />
        <YAxis
          width={32}
          tickLine={false}
          axisLine={false}
          allowDecimals={false}
        />
        <ChartTooltip content={<ChartTooltipContent />} />
        <Area
          dataKey="value"
          type="monotone"
          stroke="var(--color-value)"
          fill="var(--color-value)"
          fillOpacity={0.15}
        />
      </AreaChart>
    </ChartContainer>
  );
}

/**
 * Daily views split by who opened the document: members in the editor and
 * visitors through a share link, stacked so the top edge is the total.
 */
export function SourceTrendChart({ data }: { data: SourcePoint[] }) {
  const t = analyticsMessages();
  if (data.length === 0) {
    return <EmptyChart text={t.noViewsInRange} />;
  }
  const sourceConfig = {
    members: { label: t.chart.members, color: "var(--chart-1)" },
    shareLinks: { label: t.chart.shareLinks, color: "var(--chart-2)" },
  } satisfies ChartConfig;
  const series = densifyDailyWith(data, (date) => ({
    date,
    members: 0,
    shareLinks: 0,
  }));

  return (
    <ChartContainer config={sourceConfig} className="!aspect-auto h-64 w-full">
      <AreaChart data={series} margin={{ left: 4, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="date"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          tickFormatter={shortDate}
        />
        <YAxis
          width={32}
          tickLine={false}
          axisLine={false}
          allowDecimals={false}
        />
        <ChartTooltip content={<ChartTooltipContent />} />
        <ChartLegend content={<ChartLegendContent />} />
        <Area
          dataKey="members"
          stackId="views"
          type="monotone"
          stroke="var(--color-members)"
          fill="var(--color-members)"
          fillOpacity={0.15}
        />
        <Area
          dataKey="shareLinks"
          stackId="views"
          type="monotone"
          stroke="var(--color-shareLinks)"
          fill="var(--color-shareLinks)"
          fillOpacity={0.15}
        />
      </AreaChart>
    </ChartContainer>
  );
}
