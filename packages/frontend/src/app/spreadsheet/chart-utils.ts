import {
  chartPointKey,
  formatValue,
  getWorksheetCell,
  parseRef,
  resolveWorksheetCellStyle,
  sparseAxes,
  toSref,
  type CellStyle,
  type Spreadsheet,
  type WorksheetAxes,
} from "@wafflebase/sheets";
import type { SheetChart, SpreadsheetDocument } from "@/types/worksheet";
export { COLOR_PALETTES, getSeriesColor } from "./chart-colors";
import { getSeriesColor } from "./chart-colors";
import { chartMessages } from "./chart.messages";

/** What says which cells a chart plots. */
type ChartBinding = Pick<
  SheetChart,
  | "sourceTabId"
  | "sourceRange"
  | "xAxisColumn"
  | "seriesColumns"
  | "headerRow"
  | "seriesInRows"
  | "excludeHidden"
>;

type ParsedRange = readonly [
  { r: number; c: number },
  { r: number; c: number },
];

type ChartSourceSheet = SpreadsheetDocument["sheets"][string];

export type ChartSeries = {
  key: string;
  /**
   * Its key in `SheetChart.seriesStyles`: the letter of its column, or the
   * number of its row with `seriesInRows`.
   */
  source: string;
  label: string;
};

/**
 * The number format of the charted values, when it is one the value axis
 * should repeat (a currency or percent column ticks as `$1,200` / `12%`).
 */
export type ChartValueFormat = {
  nf: NonNullable<CellStyle["nf"]>;
  dp?: number;
  cu?: string;
};

export type ChartDataset = {
  xKey: string;
  rows: Array<Record<string, string | number>>;
  series: ChartSeries[];
  config: Record<string, { label: string; color: string }>;
  /** Of every series that has one, by its key. */
  valueFormats?: Record<string, ChartValueFormat>;
  /** Scatter: the x of each row, whose category is text as the cell shows it. */
  xValues?: Array<number | null>;
};

/** The key of the series a source column or row makes. */
export const seriesKey = (source: string): string => `series_${source}`;

/** Rows are not picked one by one as columns are, so a long range is cut. */
const MAX_ROW_SERIES = 50;

/**
 * `xAxisColumn` value meaning "no label column": every column is a series
 * and categories are row positions. Distinct from `undefined`, which means
 * "decide from the data" (`detectChartSourceLayout`). An empty string can
 * never name a column, so it cannot collide with one.
 */
export const NO_X_AXIS_COLUMN = "";

/**
 * How a chart's source range is laid out, as Google Sheets guesses it:
 * whether the first row names the series and whether the first column
 * labels the categories.
 */
export type ChartSourceLayout = {
  headerRow: boolean;
  labelColumn: boolean;
};

export type PieDatasetEntry = {
  name: string;
  /** Its key among the `points` of the series. */
  pointKey: string;
  value: number;
  color: string;
};
export type PieDataset = {
  entries: PieDatasetEntry[];
  /** `ChartSeries.source` of the values. */
  source?: string;
  valueFormat?: ChartValueFormat;
};

export type ChartColumnOption = {
  column: string;
  index: number;
  label: string;
};

export type ChartColumnSelection = {
  columns: ChartColumnOption[];
  xAxisColumn: string | null;
  seriesColumns: string[];
};

const CELL_REF = /^[A-Z]{1,3}[1-9]\d{0,6}$/;

/**
 * Parses a1 range.
 */
export function parseA1Range(input: unknown): ParsedRange | null {
  if (typeof input !== "string") {
    return null;
  }

  const tokens = input
    .toUpperCase()
    .replace(/\$/g, "")
    .split(":")
    .map((token) => token.trim())
    .filter(Boolean);
  // `parseRef` reads any text before the digits as a column, so `Sheet1!A1`
  // would be one of billions.
  if (tokens.length !== 2 || !tokens.every((token) => CELL_REF.test(token))) {
    return null;
  }

  try {
    const a = parseRef(tokens[0]);
    const b = parseRef(tokens[1]);
    return [
      { r: Math.min(a.r, b.r), c: Math.min(a.c, b.c) },
      { r: Math.max(a.r, b.r), c: Math.max(a.c, b.c) },
    ] as const;
  } catch {
    return null;
  }
}

/**
 * Formats a1 range.
 */
export function formatA1Range(range: ParsedRange): string {
  return `${toSref(range[0])}:${toSref(range[1])}`;
}

/**
 * `detectChartSourceLayout` guesses whether `range` carries a header row and
 * a label column, the way Google Sheets does when a chart is inserted:
 *
 * - The first row is a header when some column has non-numeric text there
 *   over numeric data below. A range of numbers only has no header, so its
 *   first row is charted instead of becoming series names like "1200". A
 *   range with no numbers below row 1 at all keeps the header assumption,
 *   since nothing in it could chart anyway.
 * - The first column labels the categories when its data cells hold text,
 *   or when there is a header row (a "Year" column of 2024, 2025 is labels).
 *   Numbers-only data with no header has no label column: every column is a
 *   series.
 *
 * `chosenHeaderRow` (`SheetChart.headerRow`) takes the place of the first
 * guess.
 */
export function detectChartSourceLayout(
  sheet: ChartSourceSheet | undefined,
  range: ParsedRange,
  chosenHeaderRow?: boolean,
  axes: WorksheetAxes | undefined = sparseAxes(sheet),
): ChartSourceLayout {
  const [from, to] = range;
  if (!sheet || to.r <= from.r) {
    return { headerRow: chosenHeaderRow ?? true, labelColumn: true };
  }

  let textOverNumbers = false;
  let anyNumberBelow = false;
  for (let c = from.c; c <= to.c; c++) {
    let numberBelow = false;
    for (let r = from.r + 1; r <= to.r; r++) {
      if (toNumeric(getCellRawValue(sheet, r, c, axes)) !== null) {
        numberBelow = true;
        break;
      }
    }
    anyNumberBelow ||= numberBelow;
    const head = getCellRawValue(sheet, from.r, c, axes).trim();
    if (numberBelow && head !== "" && toNumeric(head) === null) {
      textOverNumbers = true;
    }
  }
  const headerRow = chosenHeaderRow ?? (textOverNumbers || !anyNumberBelow);

  let textLabels = false;
  for (let r = headerRow ? from.r + 1 : from.r; r <= to.r; r++) {
    const value = getCellRawValue(sheet, r, from.c, axes).trim();
    if (value !== "" && toNumeric(value) === null) {
      textLabels = true;
      break;
    }
  }

  return { headerRow, labelColumn: headerRow || textLabels };
}

/**
 * Returns default chart columns: the first column as the X-axis and the rest
 * as series, or — when `layout` says there is no label column — every
 * column as a series and `NO_X_AXIS_COLUMN`.
 */
export function getDefaultChartColumns(
  range: ParsedRange,
  layout?: ChartSourceLayout,
): {
  xAxisColumn: string | null;
  seriesColumns: string[];
} {
  const [from, to] = range;
  const columns: string[] = [];
  for (let c = from.c; c <= to.c; c++) {
    columns.push(toColumnName(c));
  }

  if (columns.length === 0) {
    return { xAxisColumn: null, seriesColumns: [] };
  }

  if (layout && !layout.labelColumn) {
    return { xAxisColumn: NO_X_AXIS_COLUMN, seriesColumns: columns };
  }

  return {
    xAxisColumn: columns[0],
    seriesColumns: columns.slice(1),
  };
}

/**
 * `getDefaultChartTitle` names a new chart after what it plots, as Google
 * Sheets does: the series header ("Revenue"), two joined ("Revenue and
 * Cost"), and the X-axis header when there is one ("… by Month"). A range
 * without headers has nothing to name it by, so it stays "Chart".
 */
export function getDefaultChartTitle(
  root: SpreadsheetDocument,
  chart: ChartBinding,
): string {
  const t = chartMessages();
  const sheet = root.sheets[chart.sourceTabId];
  const parsed = parseA1Range(chart.sourceRange);
  if (!sheet || !parsed) return t.untitled;
  const axes = sparseAxes(sheet);
  const { headerRow } = detectChartSourceLayout(
    sheet,
    parsed,
    chart.headerRow,
    axes,
  );
  // The headers of series in rows name categories.
  if (!headerRow || chart.seriesInRows) {
    return t.untitled;
  }

  const selection = resolveChartColumns(root, chart);
  const headerOf = (column: string | null) => {
    const index = column ? toColumnIndex(column) : null;
    return index
      ? getCellRawValue(sheet, parsed[0].r, index, axes).trim()
      : "";
  };

  const names = selection.seriesColumns.map(headerOf).filter(Boolean);
  if (names.length === 0) return t.untitled;
  const series =
    names.length === 1
      ? names[0]
      : names.length === 2
        ? t.titleTwo(names[0], names[1])
        : t.titleMany(names.slice(0, -1).join(", "), names[names.length - 1]);
  if (names.length === 1) return series;
  const axis = headerOf(selection.xAxisColumn);
  return axis ? t.titleBy(series, axis) : series;
}

type Box = { left: number; top: number; right: number; bottom: number };

/**
 * `placeNewChart` picks where a new chart goes, in one screen coordinate
 * system for `source` (the charted range), `visible` (the scrollable grid
 * area) and the result. Google Sheets never drops a new chart onto its own
 * data: it goes to the right of the range, else below it, kept inside the
 * visible area when it fits; with no room either way it still goes to the
 * right, off screen, rather than over the cells.
 */
export function placeNewChart({
  source,
  visible,
  size,
  gap,
}: {
  source: Box;
  visible: Box;
  size: { width: number; height: number };
  gap: number;
}): { side: "right" | "below"; left: number; top: number } {
  // Beside the range, aligned with its top row — but never above the
  // visible area, and pulled up when the bottom would run off screen. A
  // range scrolled entirely out to the left still gets a chart that starts
  // inside the viewport: past its right edge either way, so never over it.
  const right = {
    side: "right" as const,
    left: Math.max(source.right + gap, visible.left + gap),
    top: Math.max(
      visible.top + gap,
      Math.min(source.top, visible.bottom - size.height - gap),
    ),
  };
  if (right.left + size.width <= visible.right) {
    return right;
  }

  // Likewise a range scrolled entirely out above starts the chart inside.
  const belowTop = Math.max(source.bottom + gap, visible.top + gap);
  if (belowTop + size.height <= visible.bottom) {
    const left = Math.max(
      visible.left + gap,
      Math.min(source.left, visible.right - size.width - gap),
    );
    return { side: "below", left, top: belowTop };
  }

  return right;
}

/** Logical-pixel gap between a new chart and its source range. */
const NEW_CHART_GAP = 8;

type PlacementGeometry = Pick<
  Spreadsheet,
  | "getCellRectInScrollableViewport"
  | "getGridViewportRect"
  | "getScrollableGridViewportRect"
  | "getZoom"
>;

/**
 * `computeNewChartPlacement` turns `placeNewChart` into what a chart stores:
 * an anchor cell beside (or below) the source range plus a logical-pixel
 * offset from it, so the chart keeps its place beside the data as rows and
 * columns change.
 */
export function computeNewChartPlacement(
  geometry: PlacementGeometry,
  range: ParsedRange,
  size: { width: number; height: number },
): { anchor: string; offsetX: number; offsetY: number } {
  const [from, to] = range;
  const besideRef = { r: from.r, c: to.c + 1 };
  try {
    const zoom = geometry.getZoom() || 1;
    const first = geometry.getCellRectInScrollableViewport(from);
    const last = geometry.getCellRectInScrollableViewport(to);
    // Object layers are positioned in grid-viewport coordinates; the
    // scrollable quadrant is the part not covered by headers or a freeze.
    const grid = geometry.getGridViewportRect();
    const scrollable = geometry.getScrollableGridViewportRect();
    const visibleLeft = scrollable.left - grid.left;
    const visibleTop = scrollable.top - grid.top;

    const placed = placeNewChart({
      source: {
        left: first.left,
        top: first.top,
        right: last.left + last.width,
        bottom: last.top + last.height,
      },
      visible: {
        left: visibleLeft,
        top: visibleTop,
        right: visibleLeft + scrollable.width,
        bottom: visibleTop + scrollable.height,
      },
      size: { width: size.width * zoom, height: size.height * zoom },
      gap: NEW_CHART_GAP * zoom,
    });

    const anchorRef =
      placed.side === "right" ? besideRef : { r: to.r + 1, c: from.c };
    const anchorRect = geometry.getCellRectInScrollableViewport(anchorRef);
    return {
      anchor: toSref(anchorRef),
      offsetX: Math.round((placed.left - anchorRect.left) / zoom),
      offsetY: Math.round((placed.top - anchorRect.top) / zoom),
    };
  } catch {
    return { anchor: toSref(besideRef), offsetX: NEW_CHART_GAP, offsetY: 0 };
  }
}

/**
 * The columns a chart is set to use. With `seriesInRows`, `xAxisColumn` names
 * the series and `seriesColumns` are the categories. Hidden columns are listed
 * too, since this is what the editor picks from.
 */
export function resolveChartColumns(
  root: SpreadsheetDocument,
  chart: ChartBinding,
): ChartColumnSelection {
  const sourceSheet = root.sheets[chart.sourceTabId];
  if (!sourceSheet) {
    return { columns: [], xAxisColumn: null, seriesColumns: [] };
  }

  const parsed = parseA1Range(chart.sourceRange);
  if (!parsed) {
    return { columns: [], xAxisColumn: null, seriesColumns: [] };
  }

  const [from, to] = parsed;
  const axes = sparseAxes(sourceSheet);
  const layout = detectChartSourceLayout(
    sourceSheet,
    parsed,
    chart.headerRow,
    axes,
  );
  const columns: ChartColumnOption[] = [];
  for (let c = from.c; c <= to.c; c++) {
    const column = toColumnName(c);
    columns.push({
      column,
      index: c,
      label: getColumnLabel(sourceSheet, from.r, c, layout.headerRow, axes),
    });
  }

  if (columns.length === 0) {
    return { columns: [], xAxisColumn: null, seriesColumns: [] };
  }

  // An explicit column wins; NO_X_AXIS_COLUMN means none; anything else
  // (unset, or a column no longer in the range) follows the data.
  const requestedXAxis = normalizeColumnName(chart.xAxisColumn);
  const xAxisColumn = columns.some((column) => column.column === requestedXAxis)
    ? requestedXAxis
    : chart.xAxisColumn === NO_X_AXIS_COLUMN || !layout.labelColumn
      ? null
      : columns[0].column;

  const seen = new Set<string>();
  const seriesColumns: string[] = [];

  const configuredSeries = chart.seriesColumns ?? [];
  for (const rawColumn of configuredSeries) {
    const column = normalizeColumnName(rawColumn);
    if (
      column &&
      column !== xAxisColumn &&
      !seen.has(column) &&
      columns.some((candidate) => candidate.column === column)
    ) {
      seen.add(column);
      seriesColumns.push(column);
    }
  }

  if (chart.seriesColumns === undefined) {
    for (const column of columns) {
      if (column.column !== xAxisColumn) {
        seriesColumns.push(column.column);
      }
    }
  }

  return { columns, xAxisColumn, seriesColumns };
}

type SourceSeries = {
  source: string;
  /** Column of the sheet, or its row with `seriesInRows`. */
  index: number;
  /** Place among the series before hidden ones are left out. */
  place: number;
  label: string;
};

type SourcePoint = {
  /** Row of the sheet, or its column with `seriesInRows`. */
  index: number;
  /** 1-based place among the categories, also of those left out. */
  position: number;
  /** The category as the cells show it, `""` when there is none. */
  name: string;
  /** The category as a number, for scatter charts. */
  x: number | null;
};

/** The cells of a chart as series and points, whichever way they lie. */
type ChartSource = {
  sheet: ChartSourceSheet;
  axes: WorksheetAxes | undefined;
  series: SourceSeries[];
  points: SourcePoint[];
  /** Points have no names, only positions. */
  isUnnamed: boolean;
  refAt: (series: SourceSeries, point: SourcePoint) => { r: number; c: number };
};

function readChartSource(
  root: SpreadsheetDocument,
  chart: ChartBinding,
): ChartSource | null {
  const sheet = root.sheets[chart.sourceTabId];
  const parsed = parseA1Range(chart.sourceRange);
  if (!sheet || !parsed) return null;

  const [from, to] = parsed;
  const selection = resolveChartColumns(root, chart);
  const labelIndex = selection.xAxisColumn
    ? toColumnIndex(selection.xAxisColumn)
    : null;
  const axes = sparseAxes(sheet);
  const { headerRow } = detectChartSourceLayout(
    sheet,
    parsed,
    chart.headerRow,
    axes,
  );
  const firstRow = headerRow ? from.r + 1 : from.r;

  const isRowHidden = hiddenIn(
    chart.excludeHidden,
    sheet.hiddenRows,
    sheet.filter?.hiddenRows,
  );
  const isColumnHidden = hiddenIn(chart.excludeHidden, sheet.hiddenColumns);

  // A hidden label column or header row still names what is shown.
  const rows: Array<{ index: number; place: number }> = [];
  for (let r = firstRow; r <= to.r; r++) {
    if (!isRowHidden(r)) rows.push({ index: r, place: r - firstRow });
  }
  const labels = new Map(selection.columns.map((c) => [c.column, c.label]));
  const columns = selection.seriesColumns
    .map((column, place) => ({
      column,
      index: toColumnIndex(column) ?? 0,
      place,
      label: labels.get(column) ?? column,
    }))
    .filter(({ index }) => index > 0 && !isColumnHidden(index));

  if (chart.seriesInRows) {
    return {
      sheet,
      axes,
      series: rows.slice(0, MAX_ROW_SERIES).map(({ index, place }) => ({
        source: String(index),
        index,
        place,
        label:
          (labelIndex &&
            getCellDisplayValue(sheet, index, labelIndex, axes)) ||
          chartMessages().rowLabel(place + 1),
      })),
      points: columns.map(({ index, place, label }) => ({
        index,
        position: place + 1,
        name: label,
        x: headerRow
          ? toNumeric(getCellRawValue(sheet, from.r, index, axes))
          : place + 1,
      })),
      isUnnamed: false,
      refAt: (series, point) => ({ r: series.index, c: point.index }),
    };
  }

  return {
    sheet,
    axes,
    series: columns.map(({ column, index, place, label }) => ({
      source: column,
      index,
      place,
      label,
    })),
    points: rows.map(({ index, place }) => ({
      index,
      position: place + 1,
      name: labelIndex
        ? getCellDisplayValue(sheet, index, labelIndex, axes)
        : "",
      x: labelIndex
        ? toNumeric(getCellRawValue(sheet, index, labelIndex, axes))
        : place + 1,
    })),
    isUnnamed: labelIndex === null,
    refAt: (series, point) => ({ r: point.index, c: series.index }),
  };
}

/** Tells the hidden rows or columns, by their numbers from 1. */
function hiddenIn(
  isExcluded: boolean | undefined,
  ...lists: Array<Iterable<number> | undefined>
): (index: number) => boolean {
  if (!isExcluded) return () => false;
  const hidden = new Set(lists.flatMap((list) => [...(list ?? [])]));
  return (index) => hidden.has(index);
}

/**
 * The color of a series: its own, or that of the palette at its place. Its
 * place counts hidden series, so a filter does not recolor the others.
 */
function seriesColor(
  chart: Pick<SheetChart, "seriesStyles">,
  { source, place }: SourceSeries,
  palette?: string,
): string {
  const style = chart.seriesStyles?.[source];
  return style?.color ?? getSeriesColor(style?.colorIndex ?? place, palette);
}

const emptyDataset = (): ChartDataset => ({
  xKey: "category",
  rows: [],
  series: [],
  config: {},
});

/**
 * The series and values of a chart with axes.
 *
 * A scatter chart takes x from the categories: the cells of the label column,
 * or the headers when series are in rows. One that is not a number is `null`
 * in `xValues`, and with none that is, dots stand at 1, 2, 3 ….
 */
export function buildChartDataset(
  root: SpreadsheetDocument,
  chart: ChartBinding & Partial<Pick<SheetChart, "type" | "seriesStyles">>,
  palette?: string,
): ChartDataset {
  const parsed = parseA1Range(chart.sourceRange);
  if (!parsed) return emptyDataset();
  const [from, to] = parsed;
  // One column or row is plotted only by a chart that says it holds no labels,
  // as when the label column is deleted from beside a single series.
  if (from.c === to.c && chart.xAxisColumn !== NO_X_AXIS_COLUMN) {
    return emptyDataset();
  }
  if (from.r === to.r && chart.headerRow !== false) return emptyDataset();

  const source = readChartSource(root, chart);
  if (!source || source.series.length === 0) return emptyDataset();
  const { sheet, axes, points, refAt } = source;

  const series: ChartSeries[] = [];
  const config: ChartDataset["config"] = {};
  const valueFormats: Record<string, ChartValueFormat> = {};
  for (const own of source.series) {
    const key = seriesKey(own.source);
    series.push({ key, source: own.source, label: own.label });
    config[key] = { label: own.label, color: seriesColor(chart, own, palette) };
    const format = getValueFormat(source, own);
    if (format) valueFormats[key] = format;
  }

  const xKey = "category";
  const rows: ChartDataset["rows"] = [];
  const xValues: Array<number | null> = [];
  for (const point of points) {
    const row: ChartDataset["rows"][number] = {
      // No label column: categories are row positions (1, 2, 3 …).
      [xKey]: source.isUnnamed
        ? point.position
        : point.name || chartMessages().rowLabel(point.position),
    };
    let hasNumericSeries = false;
    for (const own of source.series) {
      const { r, c } = refAt(own, point);
      const numeric = toNumeric(getCellRawValue(sheet, r, c, axes));
      if (numeric !== null) {
        row[seriesKey(own.source)] = numeric;
        hasNumericSeries = true;
      }
    }
    if (hasNumericSeries) {
      rows.push(row);
      xValues.push(point.x);
    }
  }

  return {
    xKey,
    rows,
    series,
    config,
    ...(chart.type === "scatter" && { xValues }),
    ...(Object.keys(valueFormats).length > 0 && { valueFormats }),
  };
}

/**
 * The slices of a pie: the values above zero of its first series, which is the
 * first data row when series are in rows.
 */
export function buildPieDataset(
  root: SpreadsheetDocument,
  chart: ChartBinding & Pick<SheetChart, "seriesStyles">,
  palette?: string,
): PieDataset {
  const source = readChartSource(root, chart);
  const own = source?.series[0];
  if (!source || !own) return { entries: [] };
  const { sheet, axes, points, refAt } = source;

  const styles = chart.seriesStyles?.[own.source]?.points;
  const entries: PieDatasetEntry[] = [];
  for (const point of points) {
    const { r, c } = refAt(own, point);
    const value = toNumeric(getCellRawValue(sheet, r, c, axes));
    if (value === null || value <= 0) continue;
    const name = point.name || chartMessages().rowLabel(point.position);
    const pointKey = chartPointKey(name);
    entries.push({
      name,
      pointKey,
      value,
      color: styles?.[pointKey]?.color ?? getSeriesColor(entries.length, palette),
    });
  }

  const valueFormat = getValueFormat(source, own);
  return { entries, source: own.source, ...(valueFormat && { valueFormat }) };
}

/** A chart for the lists below: what it plots, and how it is colored. */
type StyledChart = ChartBinding &
  Pick<SheetChart, "type" | "seriesStyles" | "colorPalette">;

/**
 * The series a chart plots, in order, for the editor to style: columns, rows
 * with `seriesInRows`, or the one a pie takes its values from. `source` is
 * the key in `seriesStyles`.
 */
export function chartPlottedSeries(
  root: SpreadsheetDocument,
  chart: StyledChart,
): Array<{ source: string; label: string; color: string }> {
  const series = readChartSource(root, chart)?.series ?? [];
  return (chart.type === "pie" ? series.slice(0, 1) : series).map((own) => ({
    source: own.source,
    label: own.label,
    color: seriesColor(chart, own, chart.colorPalette),
  }));
}

/**
 * The categories the series `source` has points at, each name once. `key` is
 * the one in its `points`. `color` is what a slice of a pie is drawn in; in
 * other charts, what the point was given, if anything.
 */
export function chartPlottedPoints(
  root: SpreadsheetDocument,
  chart: StyledChart,
  source: string,
): Array<{ key: string; label: string; color?: string }> {
  const styles = chart.seriesStyles?.[source]?.points;
  const points =
    chart.type === "pie"
      ? buildPieDataset(root, chart, chart.colorPalette).entries.map(
          ({ pointKey, name, color }) => ({ key: pointKey, label: name, color }),
        )
      : buildChartDataset(root, chart).rows.map((row) => {
          const label = String(row.category);
          const key = chartPointKey(label);
          return { key, label, color: styles?.[key]?.color };
        });
  const seen = new Set<string>();
  return points.filter(({ key }) => !seen.has(key) && seen.add(key));
}

/**
 * The name a column goes by in the legend and the editor's pickers: its
 * header cell, kept raw so a numeric-looking header in a formatted column
 * is not reformatted, or "Column C" when the range has no header row (a data
 * value is never presented as a header).
 */
function getColumnLabel(
  sheet: ChartSourceSheet,
  headerRow: number,
  col: number,
  hasHeaderRow: boolean,
  axes: WorksheetAxes | undefined,
): string {
  const header = hasHeaderRow
    ? getCellRawValue(sheet, headerRow, col, axes)
    : "";
  return header || chartMessages().columnLabel(toColumnName(col));
}

/** Number formats the value axis repeats from its source cells. */
const AXIS_FORMATS = new Set(["currency", "percent"]);

/**
 * `getValueFormat` reads the effective number format of the first numeric
 * cell of a series, so a currency column's axis ticks as currency.
 */
function getValueFormat(
  { sheet, axes, points, refAt }: ChartSource,
  series: SourceSeries,
): ChartValueFormat | undefined {
  for (const point of points) {
    const ref = refAt(series, point);
    const cell = getWorksheetCell(sheet, ref, axes);
    if (toNumeric(getCellRawValue(sheet, ref.r, ref.c, axes)) === null) continue;
    const style = resolveWorksheetCellStyle(sheet, ref, cell?.s, axes);
    if (!style?.nf || !AXIS_FORMATS.has(style.nf)) return undefined;
    // A percent preset merges onto the style without clearing `cu`, so a
    // column switched from currency to percent still carries one; only a
    // currency format may hand its currency to the axis.
    return style.nf === "currency" || style.nf === "accounting"
      ? { nf: style.nf, dp: style.dp, cu: style.cu }
      : { nf: style.nf, dp: style.dp };
  }
  return undefined;
}

/**
 * Returns the raw stored cell value as a string. Use this for values fed into
 * `toNumeric` (series data), which must stay numeric-parseable — a formatted
 * string like "$300.00" or "1,234" would break parsing in unexpected ways.
 */
function getCellRawValue(
  sheet: ChartSourceSheet,
  row: number,
  col: number,
  axes: WorksheetAxes | undefined,
): string {
  const value = getWorksheetCell(sheet, { r: row, c: col }, axes)?.v;
  if (typeof value === "string") {
    return value;
  }
  if (value === undefined || value === null) {
    return "";
  }

  return String(value);
}

/**
 * Returns the formatted display value of a cell, applying the resolved
 * effective number/date format (sheet/col/row/range/cell layers). Use this for
 * data labels — axis/category values and pie slice names — so a date column
 * with a Locale Date format shows the formatted date rather than the raw value.
 * Non-numeric values (e.g. text labels) pass through `formatValue` unchanged.
 * (Header cells — series/column titles — use `getCellRawValue` instead.)
 */
function getCellDisplayValue(
  sheet: ChartSourceSheet,
  row: number,
  col: number,
  axes: WorksheetAxes | undefined,
): string {
  const cell = getWorksheetCell(sheet, { r: row, c: col }, axes);
  const value = cell?.v;
  if (value === undefined || value === null || value === "") {
    return "";
  }

  const raw = typeof value === "string" ? value : String(value);
  const style = resolveWorksheetCellStyle(
    sheet,
    { r: row, c: col },
    cell?.s,
    axes,
  );
  return formatValue(raw, style?.nf, style?.dp, { currency: style?.cu });
}

function toNumeric(value: unknown): number | null {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim().replace(/,/g, "");
  if (!normalized) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function toColumnName(col: number): string {
  return toSref({ r: 1, c: col }).replace(/[0-9]+$/, "");
}

function toColumnIndex(column: string): number | null {
  const normalized = normalizeColumnName(column);
  if (!normalized) {
    return null;
  }

  try {
    return parseRef(`${normalized}1`).c;
  } catch {
    return null;
  }
}

export function normalizeColumnName(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z]+$/.test(normalized)) {
    return null;
  }

  return normalized;
}

/** The chart after the selected one, around the end, and the cell it is at. */
export function chartAfter(
  charts: readonly Pick<SheetChart, "id" | "anchor">[],
  selectedId: string | null,
): { id: string; cell?: ParsedRange[0] } {
  const at = charts.findIndex((chart) => chart.id === selectedId);
  const { id, anchor } = charts[(at + 1) % charts.length];
  // An anchor that is no cell leaves the view where it is.
  return { id, cell: parseA1Range(`${anchor}:${anchor}`)?.[0] };
}
