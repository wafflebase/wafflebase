import {
  CHART_STYLE_FIELDS,
  type ChartAxisOptions,
  type ChartPatch,
  type ChartSeriesStyle,
} from "@wafflebase/sheets";
import type { SheetChart } from "@/types/worksheet";
import { yorkiePlain } from "@/app/board/rituals/yorkie-plain";

/** Copies how one chart looks, and nothing about its data, onto another. */

const AXES = ["categoryAxis", "valueAxis", "rightAxis"] as const;
const AXIS_FIELDS = [
  "text", "gridlines", "minorGridlines", "hideLabels",
] as const satisfies readonly (keyof ChartAxisOptions)[];
const SERIES_FIELDS = [
  "color", "lineWidth", "dash", "marker", "markerSize", "smooth",
] as const satisfies readonly (keyof ChartSeriesStyle)[];

type Fields = Record<string, unknown>;
export type ChartStyle = {
  chart: Fields;
  axes: Record<(typeof AXES)[number], Fields>;
  /** By place among the plotted series. */
  series: Fields[];
};

let copied: ChartStyle | null = null;
/** The style copied last, on any sheet of this page. */
export const copiedChartStyle = () => copied;
export const setCopiedChartStyle = (style: ChartStyle | null) => {
  copied = style;
};

/** `series` are the keys in `seriesStyles` of what is plotted, in order. */
export function readChartStyle(
  source: SheetChart,
  series: readonly string[],
): ChartStyle {
  // One of the document would go on changing after it was copied.
  const chart = yorkiePlain<SheetChart>(source)!;
  return {
    chart: pick(chart, CHART_STYLE_FIELDS),
    axes: {
      categoryAxis: pick(chart.categoryAxis, AXIS_FIELDS),
      valueAxis: pick(chart.valueAxis, AXIS_FIELDS),
      rightAxis: pick(chart.rightAxis, AXIS_FIELDS),
    },
    series: series.map((key) => pick(chart.seriesStyles?.[key], SERIES_FIELDS)),
  };
}

/** What to write so that `target` looks like `style`; absent goes to automatic. */
export function chartStylePatch(
  style: ChartStyle,
  target: SheetChart,
  series: readonly string[],
): ChartPatch {
  const now = readChartStyle(target, series);
  const patch: Fields = replacing(now.chart, style.chart);
  for (const axis of AXES) {
    const change = replacing(now.axes[axis], style.axes[axis]);
    if (Object.keys(change).length > 0) patch[axis] = change;
  }
  const seriesStyles = series.flatMap((key, i) => {
    const change = replacing(now.series[i], style.series[i] ?? {});
    return Object.keys(change).length > 0 ? [[key, change] as const] : [];
  });
  if (seriesStyles.length > 0) patch.seriesStyles = Object.fromEntries(seriesStyles);
  return patch as ChartPatch;
}

function pick(source: object | undefined, fields: readonly string[]): Fields {
  const from = (source ?? {}) as Fields;
  return Object.fromEntries(
    fields.filter((f) => from[f] !== undefined).map((f) => [f, from[f]]),
  );
}

const isObject = (v: unknown): v is Fields =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A patch merges objects, so what `next` lacks is taken out by name. */
function replacing(now: Fields, next: Fields): Fields {
  const out: Fields = {};
  for (const field of Object.keys(now)) {
    if (next[field] === undefined) out[field] = null;
  }
  for (const [field, value] of Object.entries(next)) {
    const old = now[field];
    out[field] = isObject(value) && isObject(old) ? replacing(old, value) : value;
  }
  return out;
}
