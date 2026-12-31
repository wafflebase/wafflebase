import {
  parseColumnLabel,
  parseRef,
  quoteSheetName,
  toColumnLabel,
} from '../model/core/coordinates';
import type { CellStyle, Ref } from '../model/core/types';
import { sparseAxes, type WorksheetAxes } from '../model/workbook/axis-index';
import type { SheetChart, Worksheet } from '../model/workbook/worksheet-document';
import {
  getWorksheetCell,
  lastStoredIndex,
  resolveWorksheetCellStyle,
} from '../model/workbook/worksheet-grid';
import { formatValue } from '../model/worksheet/format';
import { XlsxMaxColumn, XlsxMaxRow } from './xlsx-formula';
import { numberFormatCode } from './xlsx-style-sheet';
import { toXlsxValue } from './xlsx-value';

/**
 * The cells of a chart as series and points. The editor's dataset builder
 * (`chart-utils.ts` of the frontend) decides what a chart plots; this answers
 * the same, as references to the cells rather than as values alone.
 */

/** A category or a name, as a reader that does not recalculate shows it. */
type CachedCell = { text: string; code?: string } | null;

export type ChartCells = {
  formula: string;
  /** Whether all of them are numbers or dates. */
  isNumeric: boolean;
  /** Absent when there are too many to write down. */
  cache?: CachedCell[];
};

export type ChartDataSeries = {
  /** Its key in `seriesStyles`. */
  source: string;
  /** Place among the series, which says its automatic color. */
  place: number;
  name?: ChartCells;
  formula: string;
  /** By point; only the first ones when not cached, none of a hidden series. */
  values: Array<number | null>;
  /** Whether every value shown is above zero, also past those in `values`. */
  isPositive(): boolean;
  isHidden: boolean;
  /** Format of its first number. */
  style: CellStyle;
  code?: string;
};

export type ChartData = {
  series: ChartDataSeries[];
  categories?: ChartCells;
  /** What the editor may call each point, and keeps its style by. */
  names: string[][];
  isCached: boolean;
};

/** Rows are not picked one by one as columns are, so a long range is cut. */
const MaxRowSeries = 50;
/** Excel takes no more in one chart. */
const MaxSeries = 255;
/** Excel fills the values in itself, so past this they are left to it. */
const MaxCachedCells = 200_000;
/** Points of such a chart that still get a color of their own. */
const MaxStyledPoints = 5000;
const MaxFormulaLength = 8192;
const CellRef = /^[A-Z]{1,3}[1-9]\d{0,6}$/;

type Range = { from: Ref; to: Ref };

function parseRange(input: unknown): Range | undefined {
  if (typeof input !== 'string') return undefined;
  const ends = input
    .toUpperCase()
    .replace(/\$/g, '')
    .split(':')
    .map((end) => end.trim());
  if (ends.length !== 2 || !ends.every((end) => CellRef.test(end))) {
    return undefined;
  }
  const [a, b] = ends.map((end) => parseRef(end));
  return {
    from: { r: Math.min(a.r, b.r), c: Math.min(a.c, b.c) },
    to: { r: Math.max(a.r, b.r), c: Math.max(a.c, b.c) },
  };
}

function toNumeric(text: string): number | null {
  const plain = text.trim().replace(/,/g, '');
  const number = plain ? Number(plain) : NaN;
  return Number.isFinite(number) ? number : null;
}

export function columnName(value: unknown): string | undefined {
  const name = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return /^[A-Z]{1,3}$/.test(name) ? name : undefined;
}

/** A list of the document can be iterated but is not always an `Array`. */
export function listOf(value: unknown): unknown[] {
  return typeof value === 'object' && value !== null && Symbol.iterator in value
    ? [...(value as Iterable<unknown>)]
    : [];
}

class SourceReader {
  private readonly axes: WorksheetAxes | undefined;

  constructor(
    private readonly ws: Worksheet,
    private readonly locale: string | undefined,
  ) {
    this.axes = sparseAxes(ws);
  }

  raw(r: number, c: number): string {
    return String(getWorksheetCell(this.ws, { r, c }, this.axes)?.v ?? '');
  }

  number(r: number, c: number): number | null {
    return toNumeric(this.raw(r, c));
  }

  /** Whether Excel may plot the cell: a formula can still be uncalculated. */
  isPlotted(r: number, c: number): boolean {
    const cell = getWorksheetCell(this.ws, { r, c }, this.axes);
    const text = String(cell?.v ?? '');
    return toNumeric(text) !== null || (text === '' && !!cell?.f);
  }

  style(r: number, c: number): CellStyle {
    const own = getWorksheetCell(this.ws, { r, c }, this.axes)?.s;
    return resolveWorksheetCellStyle(this.ws, { r, c }, own, this.axes) ?? {};
  }

  /** A cell as a category shows it. */
  display(r: number, c: number): string {
    const raw = this.raw(r, c);
    if (raw === '') return '';
    const { nf, dp, cu } = this.style(r, c);
    return formatValue(raw, nf, dp, { currency: cu });
  }

  numberCode(style: CellStyle): string | undefined {
    return numberFormatCode(style, 'number', this.locale);
  }

  /** Cells that are read as text unless every one of them is a number. */
  cells(formula: string, refs: readonly Ref[], isHeader: boolean): ChartCells {
    const typed = refs.map(({ r, c }) => {
      const cell = getWorksheetCell(this.ws, { r, c }, this.axes);
      const raw = String(cell?.v ?? '');
      if (raw === '') return undefined;
      const style = this.style(r, c);
      const value = toXlsxValue(raw, style, !!cell?.f);
      return {
        isNumber: value.type === 'number',
        text: value.text,
        code: numberFormatCode(style, value.kind, this.locale),
      };
    });
    const filled = typed.filter((cell) => cell !== undefined);
    const isNumeric = filled.length > 0 && filled.every((cell) => cell.isNumber);
    const cache = refs.map(({ r, c }, i): CachedCell => {
      const cell = typed[i];
      if (!cell) return null;
      return isNumeric
        ? { text: cell.text, code: cell.code }
        : { text: isHeader ? this.raw(r, c) : this.display(r, c) };
    });
    return { formula, isNumeric, cache };
  }

  /**
   * Whether the first row names the series and the first column the
   * categories, as `detectChartSourceLayout` guesses it. `last` is the last
   * row with anything in it.
   */
  layout(
    { from, to }: Range,
    last: number,
    chosenHeaderRow: boolean | undefined,
  ): { headerRow: boolean; labelColumn: boolean } {
    if (to.r <= from.r) {
      return { headerRow: chosenHeaderRow ?? true, labelColumn: true };
    }
    let headerRow = chosenHeaderRow;
    if (headerRow === undefined) {
      let isTextOverNumbers = false;
      let isAnyNumberBelow = false;
      for (let c = from.c; c <= to.c && !isTextOverNumbers; c++) {
        let r = from.r + 1;
        while (r <= last && this.number(r, c) === null) r++;
        if (r > last) continue;
        isAnyNumberBelow = true;
        const head = this.raw(from.r, c).trim();
        isTextOverNumbers = head !== '' && toNumeric(head) === null;
      }
      headerRow = isTextOverNumbers || !isAnyNumberBelow;
    }
    let labelColumn = headerRow;
    for (let r = from.r; r <= last && !labelColumn; r++) {
      const text = this.raw(r, from.c).trim();
      labelColumn = text !== '' && toNumeric(text) === null;
    }
    return { headerRow, labelColumn };
  }
}

/** The label column, if any, and the series columns, as the editor resolves them. */
function resolveColumns(
  chart: SheetChart,
  { from, to }: Range,
  hasLabels: boolean,
): { label?: number; series: number[] } {
  const inRange = (c: number) => c >= from.c && c <= to.c;
  const chosen = columnName(chart.xAxisColumn);
  const chosenIndex = chosen ? parseColumnLabel(chosen) : 0;
  const label = inRange(chosenIndex)
    ? chosenIndex
    : chart.xAxisColumn === '' || !hasLabels
      ? undefined
      : from.c;
  const candidates = chart.seriesColumns
    ? listOf(chart.seriesColumns).map((value) => {
        const name = columnName(value);
        return name ? parseColumnLabel(name) : 0;
      })
    : Array.from({ length: to.c - from.c + 1 }, (_, i) => from.c + i);
  return {
    label,
    series: [...new Set(candidates)].filter((c) => inRange(c) && c !== label),
  };
}

/** Consecutive indexes as `[first, last]`. */
function runsOf(indexes: readonly number[]): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  for (const index of indexes) {
    const run = runs[runs.length - 1];
    if (run && index === run[1] + 1) run[1] = index;
    else runs.push([index, index]);
  }
  return runs;
}

/** What `chart` plots, or undefined when it plots nothing Excel can refer to. */
export function readChartData(
  chart: SheetChart,
  source: { sheetName: string; worksheet: Worksheet; locale?: string },
): ChartData | undefined {
  const { worksheet: ws } = source;
  const range = parseRange(chart.sourceRange);
  if (!range) return undefined;
  const { from, to } = range;
  const isPie = chart.type === 'pie';
  // One column or row is plotted only when it is said to hold no labels.
  if (!isPie && from.c === to.c && chart.xAxisColumn !== '') return undefined;
  if (!isPie && from.r === to.r && chart.headerRow !== false) return undefined;

  const reader = new SourceReader(ws, source.locale);
  const last = Math.min(to.r, lastStoredIndex(ws, 'row'));
  const chosenHeaderRow =
    typeof chart.headerRow === 'boolean' ? chart.headerRow : undefined;
  const layout = reader.layout(range, last, chosenHeaderRow);
  const { headerRow } = layout;
  const columns = resolveColumns(chart, range, layout.labelColumn);

  const excluded = chart.excludeHidden === true;
  const hiddenRows = new Set(
    excluded
      ? [...listOf(ws.hiddenRows), ...listOf(ws.filter?.hiddenRows)]
      : [],
  );
  const hiddenColumns = new Set(excluded ? listOf(ws.hiddenColumns) : []);

  const rows: number[] = [];
  for (let r = headerRow ? from.r + 1 : from.r; r <= last; r++) rows.push(r);
  const inRows = chart.seriesInRows === true;
  let seriesAt = inRows ? rows : columns.series;
  let pointsAt = inRows ? columns.series : rows;
  const [hiddenSeries, hiddenPoints] = inRows
    ? [hiddenRows, hiddenColumns]
    : [hiddenColumns, hiddenRows];
  const refAt = (series: number, point: number): Ref =>
    inRows ? { r: series, c: point } : { r: point, c: series };

  if (inRows) {
    let shown = 0;
    seriesAt = seriesAt.filter(
      (r) => shown < MaxRowSeries && (hiddenRows.has(r) || ++shown > 0),
    );
  }
  const places = new Map(seriesAt.map((index, place) => [index, place]));
  // Hidden series are no reason to lose the chart.
  if (seriesAt.length > MaxSeries) {
    seriesAt = seriesAt.filter((index) => !hiddenSeries.has(index));
  }
  if (isPie) {
    const first = seriesAt.find((index) => !hiddenSeries.has(index));
    seriesAt = first === undefined ? [] : [first];
  }
  if (seriesAt.length === 0 || seriesAt.length > MaxSeries) return undefined;

  // The editor leaves out points without a number. Between others Excel keeps
  // their place, but at the end they would only squeeze the chart.
  let end = pointsAt.length;
  const isPlotted = (point: number) =>
    seriesAt.some((series) => {
      const { r, c } = refAt(series, point);
      return reader.isPlotted(r, c);
    });
  while (end > 0 && !isPlotted(pointsAt[end - 1])) end--;
  if (end === 0) return undefined;
  pointsAt = pointsAt.slice(0, end);

  const used = [...seriesAt, columns.label ?? 0];
  const lastRow = inRows ? seriesAt[seriesAt.length - 1] : pointsAt[end - 1];
  const lastColumn = (inRows ? [...pointsAt, columns.label ?? 0] : used).reduce(
    (max, c) => Math.max(max, c),
    0,
  );
  if (lastRow > XlsxMaxRow || lastColumn > XlsxMaxColumn) return undefined;

  const sheet = quoteSheetName(source.sheetName);
  const runs = runsOf(pointsAt);
  /** The cells of all points in one column, or in one row. */
  const pointsFormula = (series: number): string => {
    const parts = runs.map(([start, stop]) => {
      const [a, b] = [refAt(series, start), refAt(series, stop)];
      const stopRef = start === stop ? '' : `:${absolute(b)}`;
      return `${sheet}!${absolute(a)}${stopRef}`;
    });
    return parts.length === 1 ? parts[0] : `(${parts.join(',')})`;
  };
  const categoriesAt = inRows
    ? headerRow
      ? from.r
      : undefined
    : columns.label;
  // A later row or column can have a longer name.
  if (
    [...seriesAt, categoriesAt ?? seriesAt[0]].some(
      (index) => pointsFormula(index).length > MaxFormulaLength,
    )
  ) {
    return undefined;
  }

  const isCached = pointsAt.length * (seriesAt.length + 1) <= MaxCachedCells;
  // Excel's own cache holds what is visible, too.
  const shownPoints = pointsAt.filter((point) => !hiddenPoints.has(point));
  if (!isCached) shownPoints.length = Math.min(shownPoints.length, MaxStyledPoints);
  const cellsOf = (series: number, isHeader: boolean): ChartCells => {
    const formula = pointsFormula(series);
    if (!isCached) return { formula, isNumeric: false };
    const refs = shownPoints.map((point) => refAt(series, point));
    return reader.cells(formula, refs, isHeader);
  };
  const nameOf = (series: number): ChartCells | undefined => {
    const ref = inRows
      ? columns.label !== undefined && { r: series, c: columns.label }
      : headerRow && { r: from.r, c: series };
    if (!ref) return undefined;
    const text = inRows ? reader.display(ref.r, ref.c) : reader.raw(ref.r, ref.c);
    return {
      formula: `${sheet}!${absolute(ref)}`,
      isNumeric: false,
      cache: [text === '' ? null : { text }],
    };
  };

  const position = new Map(pointsAt.map((point, i) => [point, i + 1]));
  return {
    series: seriesAt.map((index) => {
      const isHidden = hiddenSeries.has(index);
      const numberAt = (point: number) => {
        const { r, c } = refAt(index, point);
        return reader.number(r, c);
      };
      const first = pointsAt.find((point) => numberAt(point) !== null);
      const ref = first === undefined ? undefined : refAt(index, first);
      const style = ref ? reader.style(ref.r, ref.c) : {};
      return {
        source: inRows ? String(index) : toColumnLabel(index),
        place: places.get(index) ?? 0,
        name: nameOf(index),
        formula: pointsFormula(index),
        values: isHidden ? [] : shownPoints.map(numberAt),
        isPositive: () =>
          isHidden ||
          pointsAt.every(
            (point) => hiddenPoints.has(point) || (numberAt(point) ?? 1) > 0,
          ),
        isHidden,
        style,
        code: reader.numberCode(style),
      };
    }),
    categories:
      categoriesAt === undefined ? undefined : cellsOf(categoriesAt, inRows),
    names: shownPoints.map((point) => {
      // Without a name the editor makes one up, in its own language.
      if (inRows) {
        const header = headerRow ? reader.raw(from.r, point) : '';
        const label = toColumnLabel(point);
        return header ? [header] : [`Column ${label}`, `${label}열`];
      }
      const at = position.get(point);
      if (columns.label === undefined && !isPie) return [String(at)];
      const name =
        columns.label === undefined ? '' : reader.display(point, columns.label);
      return name ? [name] : [`Row ${at}`, `${at}행`];
    }),
    isCached,
  };
}

const absolute = ({ r, c }: Ref): string => `$${toColumnLabel(c)}$${r}`;
