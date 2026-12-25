import type {
  ChartAxes,
  ChartElement,
  ChartFormat,
  ChartLabels,
  ChartPlot,
  ChartSeriesFormat,
} from "@wafflebase/slides";
import type { SheetChart, SpreadsheetDocument } from "@/types/worksheet";
import {
  buildChartDataset,
  buildPieDataset,
  normalizeColumnName,
  resolveChartColumns,
  seriesKey,
  type ChartDataset,
  type ChartValueFormat,
  type PieDataset,
} from "../chart-utils";

/**
 * A sheet chart as the slides chart engine takes it: the charted cells are its
 * `data`, the chart's options its `format`. No DOM here; what depends on the
 * page (colors, fonts) comes in as `ChartColors`.
 */

/** Everything a chart is drawn from, as plain JSON, so it can key a repaint. */
export type ChartScene = {
  type: SheetChart["type"];
  legendPosition: NonNullable<SheetChart["legendPosition"]>;
  showGridlines: boolean;
  stacking: NonNullable<SheetChart["stacking"]>;
  horizontal: boolean;
  donut: boolean;
  showDataLabels: boolean;
  /** Keys of the series drawn as lines, and of those on the right axis. */
  lines: string[];
  rightAxis: string[];
  dataset: ChartDataset;
  pie: PieDataset;
};

/** Colors as `#rrggbb`, which is what the engine mixes and measures. */
export type ChartColors = {
  text: string;
  muted: string;
  grid: string;
  background: string;
  /** Any CSS color, such as `var(--chart-1)`. */
  resolve: (css: string) => string;
};

/** The variants of a type that apply to `chart` as it is now. */
export function chartVariants(chart: SheetChart): {
  stacking: NonNullable<SheetChart["stacking"]>;
  horizontal: boolean;
  donut: boolean;
  /** Its series can be drawn as lines over the bars. */
  canMixLines: boolean;
} {
  const horizontal = chart.type === "bar" && chart.horizontal === true;
  return {
    stacking:
      chart.type === "bar" || chart.type === "area"
        ? (chart.stacking ?? "none")
        : "none",
    horizontal,
    donut: chart.type === "pie" && chart.donut === true,
    // Lines run along an upright category axis only.
    canMixLines: chart.type === "bar" && !horizontal,
  };
}

/**
 * Which of the plotted columns are lines, and which of those are measured on
 * the right axis.
 */
export function chartLines(
  chart: SheetChart,
  plotted: readonly string[],
): { lines: string[]; rightAxis: string[]; isRightForced: boolean } {
  const { canMixLines, stacking } = chartVariants(chart);
  const listed = (columns: readonly string[] | undefined) => {
    const names = new Set(columns?.map(normalizeColumnName));
    return plotted.filter((column) => names.has(column));
  };
  const lines =
    chart.type === "line"
      ? [...plotted]
      : canMixLines
        ? listed(chart.lineColumns)
        : [];
  // Bars of 100% have an axis of shares, which no other value fits.
  const isRightForced = stacking === "percent" && lines.length < plotted.length;
  if (isRightForced) return { lines, rightAxis: lines, isRightForced };
  const onRight = listed(chart.rightAxisColumns);
  const rightAxis = lines.filter((column) => onRight.includes(column));
  return {
    lines,
    // With nothing left of it, the right axis is the only one: use the left.
    rightAxis: rightAxis.length === plotted.length ? [] : rightAxis,
    isRightForced,
  };
}

const EMPTY_DATASET: ChartDataset = {
  xKey: "category",
  rows: [],
  series: [],
  config: {},
};

export function buildChartScene(
  root: SpreadsheetDocument,
  chart: SheetChart,
): ChartScene {
  const isPie = chart.type === "pie";
  const { stacking, horizontal, donut } = chartVariants(chart);
  const dataset = isPie
    ? EMPTY_DATASET
    : buildChartDataset(root, chart, chart.colorPalette);
  const { lines, rightAxis } = chartLines(
    chart,
    dataset.series.length > 0 ? resolveChartColumns(root, chart).seriesColumns : [],
  );

  return {
    type: chart.type,
    legendPosition: chart.legendPosition ?? (isPie ? "right" : "bottom"),
    showGridlines: chart.showGridlines ?? true,
    showDataLabels: chart.showDataLabels ?? false,
    stacking,
    horizontal,
    donut,
    lines: lines.map(seriesKey),
    rightAxis: rightAxis.map(seriesKey),
    dataset,
    pie: isPie
      ? buildPieDataset(root, chart, chart.colorPalette)
      : { entries: [] },
  };
}

export function isSceneEmpty(scene: ChartScene): boolean {
  return scene.type === "pie"
    ? scene.pie.entries.length === 0
    : scene.dataset.rows.length === 0 || scene.dataset.series.length === 0;
}

/**
 * Format code of the ticks and labels of a series, `series:2` for the third,
 * for `formatOf` to map to the number format of its cells.
 */
const formatCode = (series: number) => `series:${series}`;

/** What a code of this scene stands for; `undefined` for any other code. */
export function formatOf(
  scene: ChartScene,
  code: string | undefined,
): { format?: ChartValueFormat } | undefined {
  const index = /^series:(\d+)$/.exec(code ?? "")?.[1];
  if (index === undefined) return undefined;
  // One formatter serves both numeric axes of a scatter chart.
  if (scene.type === "scatter") return {};
  return { format: seriesFormat(scene, Number(index)) };
}

export function seriesFormat(
  scene: ChartScene,
  series: number,
): ChartValueFormat | undefined {
  return scene.type === "pie"
    ? scene.pie.valueFormat
    : scene.dataset.valueFormats?.[scene.dataset.series[series]?.key];
}

const solid = (value: string) => ({ kind: "srgb" as const, value });

/** Black or white, whichever is easier to read on `hex`. */
export function readableOn(hex: string): string {
  const channel = (at: number) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  // Where the contrast with black and with white is the same.
  return luminance > 0.179 ? "#000000" : "#ffffff";
}

/** Text of the charts: 12px, at the engine's 4/3 px per point. */
const TEXT_PT = 9;
const LINE_PX = 2;
const DOT_PT = 5;
/** Percent of a bar's width between two groups of bars. */
const GAP_WIDTH = 50;
const DONUT_HOLE = 55;
const AREA_ALPHA = 0.2;
const LABEL_ALPHA = 0.7;

export function chartSceneToElement(
  scene: ChartScene,
  colors: ChartColors,
): { data: ChartElement["data"]; format: ChartFormat } {
  const base = {
    text: { size: TEXT_PT, color: solid(colors.muted) },
    legend: { text: { color: solid(colors.text) } },
  };
  return scene.type === "pie"
    ? pieElement(scene, colors, base)
    : cartesianElement(scene, colors, base);
}

function pieElement(
  { pie, donut, legendPosition, showDataLabels }: ChartScene,
  colors: ChartColors,
  base: Pick<ChartFormat, "text" | "legend">,
): { data: ChartElement["data"]; format: ChartFormat } {
  const points = pie.entries.map((entry, index) => {
    const fill = colors.resolve(entry.color);
    return {
      index,
      fill: solid(fill),
      // Labels stand on the ring of a donut, and outside a pie.
      ...(donut && {
        labels: { text: { color: solid(readableOn(fill)) } },
      }),
    };
  });
  return {
    data: {
      kind: "pie",
      legend: legendPosition,
      categories: pie.entries.map((entry) => entry.name),
      series: [{ values: pie.entries.map((entry) => entry.value) }],
    },
    format: {
      ...base,
      axes: [],
      plots: [
        {
          type: donut ? "doughnut" : "pie",
          varyColors: true,
          ...(donut && { holeSize: DONUT_HOLE }),
          ...(showDataLabels && {
            labels: { percent: true, position: "outEnd" as const },
          }),
          series: [
            {
              index: 0,
              line: { color: solid(colors.background), width: 1 },
              points,
            },
          ],
        },
      ],
    },
  };
}

function cartesianElement(
  scene: ChartScene,
  colors: ChartColors,
  base: Pick<ChartFormat, "text" | "legend">,
): { data: ChartElement["data"]; format: ChartFormat } {
  const { dataset, type, stacking, horizontal } = scene;
  const { rows, series } = dataset;
  const numberAt = (row: ChartDataset["rows"][number], key: string) => {
    const value = row[key];
    return typeof value === "number" ? value : null;
  };
  const values = series.map((s) => rows.map((row) => numberAt(row, s.key)));
  const paints = series.map((s) => colors.resolve(dataset.config[s.key].color));
  const grouping =
    stacking === "stacked"
      ? "stacked"
      : stacking === "percent"
        ? "percentStacked"
        : undefined;

  // Labels beside their point can lie over bars and lines of other series.
  const beside = {
    fill: { ...solid(colors.background), alpha: LABEL_ALPHA },
    text: { color: solid(colors.text) },
  };
  const labels = (index: number, own: ChartLabels): ChartSeriesFormat["labels"] =>
    scene.showDataLabels
      ? { value: true, numberFormat: formatCode(index), ...own }
      : undefined;
  const drawnAs = (index: number, own: Partial<ChartSeriesFormat>) => ({
    index,
    ...own,
  });

  const xs = type === "scatter" ? (dataset.xValues ?? []) : [];
  const barSeries = (index: number) =>
    drawnAs(index, {
      labels: labels(
        index,
        grouping
          ? {
              position: "ctr",
              text: { color: solid(readableOn(paints[index])) },
            }
          : { position: "outEnd", ...beside },
      ),
    });
  const dot = (index: number) => ({
    symbol: "circle" as const,
    size: DOT_PT,
    fill: solid(paints[index]),
    line: null,
  });
  const lineSeries = (index: number, labelled = true) =>
    drawnAs(index, {
      line: { color: solid(paints[index]), width: LINE_PX },
      points: loneValues(values[index]).map((point) => ({
        index: point,
        marker: dot(index),
      })),
      labels: labelled ? labels(index, { position: "t", ...beside }) : undefined,
    });

  const all = series.map((_, index) => index);
  const isLine = (index: number) => scene.lines.includes(series[index].key);
  const isRight = (index: number) => scene.rightAxis.includes(series[index].key);
  const plots: ChartPlot[] = [];
  let hidden: number[] = [];
  if (type === "scatter") {
    plots.push({
      type: "scatter",
      series: all.map((index) =>
        drawnAs(index, {
          x: xs,
          line: null,
          marker: dot(index),
          labels: labels(index, { position: "t", ...beside }),
        }),
      ),
    });
  } else if (type === "area") {
    plots.push(
      {
        type: "area",
        grouping,
        series: all.map((index) =>
          drawnAs(index, {
            fill: { ...solid(paints[index]), alpha: AREA_ALPHA },
            labels: grouping ? labels(index, { position: "ctr", ...beside }) : undefined,
          }),
        ),
      },
      // The upper edge alone is outlined, so it is a line of its own.
      {
        type: "line",
        grouping,
        series: all.map((index) => lineSeries(index, !grouping)),
      },
    );
    // Listed once in the legend, by its line.
    hidden = all;
  } else {
    const bars = all.filter((index) => type === "bar" && !isLine(index));
    if (bars.length > 0) {
      plots.push({
        type: "bar",
        horizontal,
        grouping,
        gapWidth: GAP_WIDTH,
        ...(grouping && { overlap: 100 }),
        series: bars.map(barSeries),
      });
    }
    for (const right of [false, true]) {
      const lines = all.filter((i) => isLine(i) && isRight(i) === right);
      if (lines.length === 0) continue;
      plots.push({
        type: "line",
        axes: right ? 1 : 0,
        series: lines.map((index) => lineSeries(index)),
      });
    }
  }

  const grid = { color: solid(colors.grid), width: 1 };
  const axesOf = (right: boolean): ChartAxes => {
    const own = all.filter((index) => isRight(index) === right);
    const shares =
      !right &&
      plots.some((p) => p.grouping === "percentStacked" && !p.axes);
    return {
      category: {
        type: type === "scatter" ? "value" : "category",
        hidden: right,
        // At the edge of the plot, also where values are negative.
        tickLabels: "low",
        tickMarks: "none",
        line: grid,
        // Bars that lie down are read from the top.
        reversed: horizontal,
        ...(type === "scatter" && {
          ...fromZero(xs),
          numberFormat: formatCode(0),
          ...(scene.showGridlines && { gridlines: grid }),
        }),
      },
      value: {
        type: "value",
        tickMarks: "none",
        line: null,
        ...fromZero(own.flatMap((index) => values[index])),
        ...(!shares && { numberFormat: formatCode(own[0] ?? 0) }),
        // The right axis; and the lower edge when categories run downwards.
        ...((right || horizontal) && { crosses: "max" as const }),
        // Areas reach the edges, unless a label would then lie on the axis.
        ...(type === "area" && { between: scene.showDataLabels }),
        ...(scene.showGridlines && !right && { gridlines: grid }),
      },
    };
  };

  return {
    data: {
      kind: type === "bar" ? "column" : type === "area" ? "area" : "line",
      legend: scene.legendPosition,
      categories:
        type === "scatter" ? [] : rows.map((row) => String(row[dataset.xKey])),
      series: series.map((s, index) => ({
        name: s.label,
        values: values[index],
        color: solid(paints[index]),
      })),
    },
    format: {
      ...base,
      ...(hidden.length > 0 && { legend: { ...base.legend, hidden } }),
      plots,
      axes: [axesOf(false), ...(scene.rightAxis.length > 0 ? [axesOf(true)] : [])],
    },
  };
}

/** Axes start at zero unless values lie on both sides of it. */
function fromZero(values: readonly (number | null)[]): {
  min?: number;
  max?: number;
} {
  let [low, high] = [Infinity, -Infinity];
  for (const v of values) {
    if (v === null) continue;
    low = Math.min(low, v);
    high = Math.max(high, v);
  }
  if (low >= 0 && low !== Infinity) return { min: 0 };
  return high <= 0 && high !== -Infinity ? { max: 0 } : {};
}

/** Values with none on either side: no line leads to them, so they get a dot. */
function loneValues(values: readonly (number | null)[]): number[] {
  return values.flatMap((value, i) =>
    value !== null && values[i - 1] == null && values[i + 1] == null ? [i] : [],
  );
}
