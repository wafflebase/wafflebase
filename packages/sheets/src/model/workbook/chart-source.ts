import { parseColumnLabel, parseRef, toColumnLabel } from '../core/coordinates';
import type { Axis } from '../core/types';
import {
  moveA1Range,
  remapIndex,
  shiftA1Range,
} from '../worksheet/shifting';
import { pinSeriesColors, type ChartSeriesStyle } from './chart-options';
import { toPlainValue } from './plain-value';
import type { SheetChart } from './worksheet-document';
import { safeWorksheetRecordKeys } from './worksheet-record';

/**
 * How the source of a chart follows its cells when rows or columns are
 * inserted, deleted or moved. `chart` is usually one of the document, so only
 * what differs is written.
 */

/**
 * `sourceRange` of a chart whose cells are all deleted. It is no range, so the
 * chart has no data, and no later edit can turn it into one.
 */
const DELETED_RANGE = '#REF!';

/** Chart fields that list source columns by letter. */
const COLUMN_LISTS = ['seriesColumns', 'lineColumns', 'rightAxisColumns'] as const;

/** How many series get their color written down. More of them repeat colors. */
const MAX_PINNED = 50;

/** Where a row or column goes; `null` when it is deleted. */
type MapIndex = (index: number) => number | null;

export function shiftChartSource(
  chart: SheetChart,
  axis: Axis,
  index: number,
  count: number,
): void {
  const mapIndex: MapIndex = (at) =>
    at < index ? at : at < index - count ? null : at + count;

  const before = parseSource(chart.sourceRange);
  const plotted = before && count < 0 ? plottedSeries(chart) : [];
  const range = before && shiftA1Range(chart.sourceRange, axis, index, count);

  if (before && !range) {
    chart.sourceRange = DELETED_RANGE;
    if (axis === 'column') {
      // Their letters are gone too. Left as "none", they would keep a new
      // range from being plotted.
      if (chart.xAxisColumn !== undefined) delete chart.xAxisColumn;
      if (chart.seriesColumns !== undefined) delete chart.seriesColumns;
    }
  } else if (range && range !== chart.sourceRange) {
    chart.sourceRange = range;
  }

  if (axis === 'column') {
    if (before && range) shiftLabelColumn(chart, before, mapIndex);
    mapColumnLists(chart, mapIndex);
  } else if (before && chart.headerRow && mapIndex(before.top) === null) {
    // The row that takes its place is data.
    chart.headerRow = false;
  }

  mapSeriesStyles(chart, axis, mapIndex);
  if (plotted.length > 0 && range) {
    keepColors(chart, plotted.map((key) => mapKey(key, axis, mapIndex)));
  }
}

export function moveChartSource(
  chart: SheetChart,
  axis: Axis,
  srcIndex: number,
  count: number,
  dstIndex: number,
): void {
  const mapIndex: MapIndex = (at) => remapIndex(at, srcIndex, count, dstIndex);
  if (parseSource(chart.sourceRange)) {
    const range = moveA1Range(chart.sourceRange, axis, srcIndex, count, dstIndex);
    if (range !== chart.sourceRange) chart.sourceRange = range;
  }
  if (axis === 'column') {
    if (chart.xAxisColumn) {
      const moved = mapKey(chart.xAxisColumn, axis, mapIndex);
      if (moved && moved !== chart.xAxisColumn) chart.xAxisColumn = moved;
    }
    mapColumnLists(chart, mapIndex);
  }
  mapSeriesStyles(chart, axis, mapIndex);
}

type Source = { top: number; bottom: number; left: number; right: number };

function parseSource(range: string | undefined): Source | null {
  const parts = range?.split(':') ?? [];
  if (parts.length !== 2) return null;
  try {
    const [a, b] = parts.map((part) => parseRef(part));
    return {
      top: Math.min(a.r, b.r),
      bottom: Math.max(a.r, b.r),
      left: Math.min(a.c, b.c),
      right: Math.max(a.c, b.c),
    };
  } catch {
    return null;
  }
}

/** The label column as it is drawn; `null` when there is none. */
function labelColumn(chart: SheetChart, source: Source): number | null {
  if (chart.xAxisColumn === '') return null;
  const chosen = chart.xAxisColumn ? parseColumnLabel(chart.xAxisColumn) : 0;
  // The editor decides from the cells whether an unset one is the first
  // column. Those may be gone by now, and it nearly always is.
  return chosen >= source.left && chosen <= source.right ? chosen : source.left;
}

/**
 * Without its label column a chart has none (`''`). An unset one would make
 * the first series the labels, and so would the letter of the deleted column,
 * which is that of a series now.
 */
function shiftLabelColumn(
  chart: SheetChart,
  source: Source,
  mapIndex: MapIndex,
): void {
  const label = labelColumn(chart, source);
  if (label !== null && mapIndex(label) === null) {
    chart.xAxisColumn = '';
    return;
  }
  if (!chart.xAxisColumn) return;
  const shifted = mapKey(chart.xAxisColumn, 'column', mapIndex);
  if (shifted === null) delete chart.xAxisColumn;
  else if (shifted !== chart.xAxisColumn) chart.xAxisColumn = shifted;
}

function mapColumnLists(chart: SheetChart, mapIndex: MapIndex): void {
  for (const field of COLUMN_LISTS) {
    const columns = chart[field];
    if (!columns) continue;
    const now = [...columns];
    const next = now
      .map((column) => mapKey(column, 'column', mapIndex))
      .filter((column) => column !== null);
    if (next.length !== now.length || next.some((c, i) => c !== now[i])) {
      chart[field] = next;
    }
  }
}

/**
 * Where the column letter or row number `key` goes. One of the other axis
 * stays; `null` when it is deleted.
 */
function mapKey(key: string, axis: Axis, mapIndex: MapIndex): string | null {
  const isRow = /^\d+$/.test(key);
  if (isRow !== (axis === 'row')) return key;
  const next = mapIndex(isRow ? Number(key) : parseColumnLabel(key));
  if (next === null) return null;
  return isRow ? String(next) : toColumnLabel(next);
}

function mapSeriesStyles(chart: SheetChart, axis: Axis, mapIndex: MapIndex): void {
  const styles = chart.seriesStyles;
  if (!styles) return;
  const moved = safeWorksheetRecordKeys(styles)
    .map((key) => ({ key, next: mapKey(key, axis, mapIndex) }))
    .filter(({ key, next }) => key !== next)
    // Read all before the first write: one may go where another was.
    .map(({ key, next }) => ({ key, next, style: toPlainValue(styles[key]) }));
  for (const { key } of moved) delete styles[key];
  for (const { next, style } of moved) {
    if (next !== null) styles[next] = style;
  }
}

/**
 * The keys of the plotted series, in order, as far as the chart alone tells:
 * with no `headerRow`, series in rows are taken to have one.
 */
function plottedSeries(chart: SheetChart): string[] {
  const source = parseSource(chart.sourceRange);
  // Slices have the colors in a pie, by their place among the slices.
  if (!source || chart.type === 'pie') return [];
  const keys: string[] = [];
  if (chart.seriesInRows) {
    const first = source.top + (chart.headerRow === false ? 0 : 1);
    for (let r = first; r <= source.bottom && keys.length < MAX_PINNED; r++) {
      keys.push(String(r));
    }
    return keys;
  }
  const label = labelColumn(chart, source);
  const isSeries = (c: number) =>
    c >= source.left && c <= source.right && c !== label;
  if (chart.seriesColumns) {
    const listed = [...chart.seriesColumns].map(parseColumnLabel).filter(isSeries);
    return [...new Set(listed)].slice(0, MAX_PINNED).map(toColumnLabel);
  }
  for (let c = source.left; c <= source.right && keys.length < MAX_PINNED; c++) {
    if (isSeries(c)) keys.push(toColumnLabel(c));
  }
  return keys;
}

/**
 * Writes down the colors that the series still plotted had. `was` are those
 * plotted before, by their keys of now, with `null` for a deleted one.
 */
function keepColors(chart: SheetChart, was: Array<string | null>): void {
  if (!was.includes(null)) return;
  const next = plottedSeries(chart);
  const pins = pinSeriesColors(chart, was.map((key) => key ?? ''), next);
  next.forEach((key, place) => {
    const { colorIndex } = pins[key];
    const style = chart.seriesStyles?.[key];
    if ((style?.colorIndex ?? place) === colorIndex) return;
    if (style) {
      style.colorIndex = colorIndex;
      return;
    }
    const fresh: ChartSeriesStyle = { colorIndex };
    if (chart.seriesStyles) chart.seriesStyles[key] = fresh;
    else chart.seriesStyles = { [key]: fresh };
  });
}
