import { toSref } from '../model/core/coordinates';
import {
  CHART_ERROR_BARS,
  chartPointKey,
  parseChartOptions,
  type ChartAxisOptions,
  type ChartDataLabelOptions,
  type ChartOptions,
  type ChartPointStyle,
  type ChartSeriesStyle,
} from '../model/workbook/chart-options';
import type { SheetChart, Worksheet } from '../model/workbook/worksheet-document';
import {
  getWorksheetCell,
  resolveWorksheetCellStyle,
} from '../model/workbook/worksheet-grid';
import { formatValue } from '../model/worksheet/format';
import { importedSheetTabId } from './imported-sheet';
import { mapNumberFormat } from './xlsx-styles';
import { readText, tryParseXml } from './xlsx-xml';

// DrawingML chart part (`xl/charts/chartN.xml`) reader. A `SheetChart` plots
// one rectangle of one tab, so a chart is imported only when its formulas come
// down to that; its cached values are never used in their place. What does not
// fit is skipped with a reason rather than drawn from the wrong cells.

export type ChartSkipReason =
  /** A type, or a mix of types, that sheets cannot draw. */
  | 'type'
  /** Values that are not a plain range of a sheet of this workbook. */
  | 'data'
  /** Ranges that do not line up in one rectangle. */
  | 'layout'
  /** Series names that are not in the cells next to the values. */
  | 'names'
  /** Part of a group of shapes. */
  | 'grouped'
  /** The part is missing, malformed or too large. */
  | 'unreadable'
  /** Past the number of charts, or of categories, an import takes. */
  | 'limit';

export type SkippedChart = { name: string; reason: ChartSkipReason };

/** A sheet of the workbook, in tab order, for formulas to point into. */
export type ChartSourceSheet = {
  name: string;
  worksheet: Worksheet;
  rowCount: number;
};

export type ParsedChart = Omit<
  SheetChart,
  'id' | 'anchor' | 'offsetX' | 'offsetY' | 'width' | 'height'
>;

const MAX_PART_CHARS = 20_000_000;
/** `seriesColumns` lists the categories of a chart whose series are rows. */
const MAX_LISTED_COLUMNS = 1000;
const MAX_SERIES = 255;
/** Rows a chart draws as series; it leaves out the ones after. */
const MAX_ROW_SERIES = 50;
/** The most entries `parseChartOptions` takes. */
const MAX_STYLED_SERIES = 100;
const MAX_STYLED_POINTS = 1000;
const MAX_FORMULA_CHARS = 1000;
/** Blank rows kept under the data, for more of it. */
const SPARE_ROWS = 1000;
const MAX_COLUMN = 16384;
const MAX_ROW = 1048576;
const EMU_PER_PX = 9525;

class ChartSkipped extends Error {
  constructor(readonly reason: ChartSkipReason) {
    super(reason);
  }
}

const skip = (reason: ChartSkipReason): never => {
  throw new ChartSkipped(reason);
};

// Parts carry long value caches, so only direct children are ever walked.
const kids = (el: Element | undefined, name: string): Element[] =>
  el ? Array.from(el.children).filter((child) => child.localName === name) : [];

function kid(el: Element | undefined, ...path: string[]): Element | undefined {
  let at = el;
  for (const name of path) {
    if (!at) return undefined;
    at = Array.from(at.children).find((child) => child.localName === name);
  }
  return at;
}

const val = (el: Element | undefined, ...path: string[]): string | undefined =>
  kid(el, ...path)?.getAttribute('val') ?? undefined;

function numberVal(el: Element | undefined, ...path: string[]): number | undefined {
  const raw = val(el, ...path);
  if (raw === undefined || raw.trim() === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

/** `undefined` when the element is absent; without a `val` it is on. */
function flagVal(el: Element | undefined, ...path: string[]): boolean | undefined {
  const at = kid(el, ...path);
  if (!at) return undefined;
  const raw = at.getAttribute('val');
  return raw === null || raw === '1' || raw === 'true';
}

const clamp = (n: number | undefined, min: number, max: number) =>
  n === undefined ? undefined : Math.min(max, Math.max(min, n));
const clampWhole = (n: number | undefined, min: number, max: number) =>
  clamp(n === undefined ? undefined : Math.round(n), min, max);

function lookup<T>(table: Record<string, T>, key: string | undefined): T | undefined {
  return key !== undefined && Object.prototype.hasOwnProperty.call(table, key)
    ? table[key]
    : undefined;
}

/** `value` without its `undefined` fields, or `undefined` when that is all. */
function compact<T extends object>(value: T): T | undefined {
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  return entries.length > 0 ? (Object.fromEntries(entries) as T) : undefined;
}

// --- References ---------------------------------------------------------

/** 1-based and inclusive; `sheet` indexes the sheets of the workbook. */
type CellRange = { sheet: number; r0: number; c0: number; r1: number; c1: number };

const REFERENCE =
  /^=?(?:'((?:[^']|'')+)'|([^'!()]+))!\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?$/i;

function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n;
}

const columnName = (c: number): string => toSref({ r: 1, c }).slice(0, -1);

/** `undefined` for a union, a name, another workbook, and anything else. */
function parseReference(
  formula: string,
  sheets: readonly ChartSourceSheet[],
): CellRange | undefined {
  const source = formula.trim();
  const match = source.length <= MAX_FORMULA_CHARS ? REFERENCE.exec(source) : null;
  if (!match) return undefined;
  const [, quoted, bare, fromCol, fromRow, toCol = fromCol, toRow = fromRow] = match;
  const name = (quoted?.replace(/''/g, "'") ?? bare).trim().toLowerCase();
  const sheet = sheets.findIndex((s) => s.name.trim().toLowerCase() === name);
  if (sheet < 0) return undefined;
  const columns = [columnIndex(fromCol), columnIndex(toCol)];
  const rows = [Number(fromRow), Number(toRow)];
  const range = {
    sheet,
    r0: Math.min(...rows),
    c0: Math.min(...columns),
    r1: Math.max(...rows),
    c1: Math.max(...columns),
  };
  return range.r0 >= 1 && range.r1 <= MAX_ROW && range.c1 <= MAX_COLUMN
    ? range
    : undefined;
}

const isColumn = (range: CellRange) => range.c0 === range.c1;
const isRow = (range: CellRange) => range.r0 === range.r1;
const isSameRange = (a: CellRange, b: CellRange) =>
  a.sheet === b.sheet &&
  a.r0 === b.r0 && a.r1 === b.r1 && a.c0 === b.c0 && a.c1 === b.c1;

function rawCell(worksheet: Worksheet, r: number, c: number): string {
  return String(getWorksheetCell(worksheet, { r, c })?.v ?? '');
}

/** A cell as a chart labels a category with it. */
function displayCell(worksheet: Worksheet, r: number, c: number): string {
  const cell = getWorksheetCell(worksheet, { r, c });
  const raw = String(cell?.v ?? '');
  if (raw === '') return '';
  const style = resolveWorksheetCellStyle(worksheet, { r, c }, cell?.s);
  return formatValue(raw, style?.nf, style?.dp, { currency: style?.cu });
}

// --- Series -------------------------------------------------------------

type SeriesName = { range?: CellRange; text: string };

type Series = {
  el: Element;
  plot: Element;
  values: CellRange;
  categories?: CellRange;
  name?: SeriesName;
};

function readData(
  parent: Element | undefined,
  sheets: readonly ChartSourceSheet[],
): CellRange | undefined {
  // `<c:cat/>` with nothing in it, as some writers leave it.
  const source = parent?.firstElementChild;
  if (!source) return undefined;
  const formula = readText(kid(source, 'f'));
  // A literal list has no formula.
  return parseReference(formula, sheets) ?? skip('data');
}

function cachedText(ref: Element | undefined): string {
  return kids(kid(ref, 'strCache'), 'pt').map((pt) => readText(kid(pt, 'v'))).join(' ');
}

function readName(
  tx: Element | undefined,
  sheets: readonly ChartSourceSheet[],
): SeriesName | undefined {
  if (!tx) return undefined;
  const ref = kid(tx, 'strRef');
  if (!ref) {
    const text = readText(kid(tx, 'v')).trim();
    return text ? { text } : undefined;
  }
  const range = parseReference(readText(kid(ref, 'f')), sheets);
  const text = range
    ? rawCell(sheets[range.sheet].worksheet, range.r0, range.c0)
    : cachedText(ref);
  return { range, text: text.trim() };
}

function readSeries(
  plots: readonly Element[],
  sheets: readonly ChartSourceSheet[],
): Series[] {
  const all = plots.flatMap((plot) => kids(plot, 'ser').map((el) => ({ el, plot })));
  if (all.length === 0) skip('data');
  if (all.length > MAX_SERIES) skip('limit');
  const orderOf = (el: Element) => numberVal(el, 'order') ?? Infinity;
  all.sort((a, b) => {
    const [x, y] = [orderOf(a.el), orderOf(b.el)];
    return x === y ? 0 : x - y;
  });
  // Excel draws the first series of a pie and none of the others.
  const drawn = plots[0].localName.startsWith('pie') ? all.slice(0, 1) : all;
  return drawn.map(({ el, plot }) => {
    const isScatter = plot.localName === 'scatterChart';
    return {
      el,
      plot,
      values: readData(kid(el, isScatter ? 'yVal' : 'val'), sheets) ?? skip('data'),
      categories: readData(kid(el, isScatter ? 'xVal' : 'cat'), sheets),
      name: readName(kid(el, 'tx'), sheets),
    };
  });
}

// --- Layout -------------------------------------------------------------

/** Where the series are, in the terms of `SheetChart`. */
type Layout = {
  range: CellRange;
  headerRow: boolean;
  seriesInRows: boolean;
  xAxisColumn: string;
  seriesColumns: string[];
  /** Of each series, its key in `seriesStyles`. */
  keys: string[];
  /** The categories as the chart shows them. Empty without category cells. */
  categoryNames: string[];
};

function layOut(
  series: readonly Series[],
  sheets: readonly ChartSourceSheet[],
  isPie: boolean,
): Layout {
  const [first] = series;
  const categories = series.find((s) => s.categories)?.categories;
  for (const { values, categories: own } of series) {
    if (values.sheet !== first.values.sheet) skip('layout');
    if (own && categories && !isSameRange(own, categories)) skip('layout');
  }
  if (categories && categories.sheet !== first.values.sheet) skip('layout');

  const inColumns = series.every((s) => isColumn(s.values));
  const inRows = series.every((s) => isRow(s.values));
  const { worksheet, rowCount } = sheets[first.values.sheet];
  if (inColumns && inRows) {
    // One point each: the names and categories say which way they run.
    try {
      return layOutColumns(series, categories, worksheet, rowCount, isPie);
    } catch {
      return layOutRows(series, categories, worksheet, isPie);
    }
  }
  if (inColumns) return layOutColumns(series, categories, worksheet, rowCount, isPie);
  return inRows
    ? layOutRows(series, categories, worksheet, isPie)
    : skip('layout');
}

function layOutColumns(
  series: readonly Series[],
  categories: CellRange | undefined,
  worksheet: Worksheet,
  rowCount: number,
  isPie: boolean,
): Layout {
  const { sheet, r0, r1 } = series[0].values;
  const columns = series.map((s) => s.values.c0);
  if (series.some((s) => s.values.r0 !== r0 || s.values.r1 !== r1)) skip('layout');
  if (new Set(columns).size < columns.length) skip('layout');
  if (
    categories &&
    (!isColumn(categories) ||
      categories.r0 !== r0 ||
      categories.r1 !== r1 ||
      columns.includes(categories.c0))
  ) {
    skip('layout');
  }

  // A name is right when the cell above the values says it, whether the chart
  // points at that cell or not.
  const above = r0 - 1;
  const textAbove = (c: number) => (above > 0 ? rawCell(worksheet, above, c).trim() : '');
  const isNamedAbove = series.map(({ name, values }) => {
    if (!name || above < 1) return false;
    const { range } = name;
    return (
      (range !== undefined &&
        range.sheet === sheet &&
        range.r0 === above && range.r1 === above &&
        range.c0 === values.c0 && range.c1 === values.c0) ||
      (name.text !== '' && name.text === textAbove(values.c0))
    );
  });
  const headerRow = isNamedAbove.includes(true);
  // A pie does not show the name of its series.
  if (!isPie) {
    series.forEach(({ name, values }, i) => {
      if (isNamedAbove[i]) return;
      if (name?.text || (headerRow && textAbove(values.c0) !== '')) skip('names');
    });
  }

  const used = categories ? [...columns, categories.c0] : columns;
  const last = r1 > rowCount + SPARE_ROWS ? Math.max(rowCount, r0) : r1;
  const top = headerRow ? above : r0;
  const categoryColumn = categories?.c0;
  return {
    range: { sheet, r0: top, c0: Math.min(...used), r1: last, c1: Math.max(...used) },
    headerRow,
    seriesInRows: false,
    xAxisColumn: categoryColumn === undefined ? '' : columnName(categoryColumn),
    seriesColumns: columns.map(columnName),
    keys: columns.map(columnName),
    categoryNames:
      categoryColumn === undefined
        ? []
        : Array.from({ length: Math.min(last - r0 + 1, MAX_STYLED_POINTS) }, (_, i) =>
            displayCell(worksheet, r0 + i, categoryColumn),
          ),
  };
}

function layOutRows(
  series: readonly Series[],
  categories: CellRange | undefined,
  worksheet: Worksheet,
  isPie: boolean,
): Layout {
  const { sheet, r0, c0, c1 } = series[0].values;
  // Every row of the range is a series, in the order of the sheet.
  series.forEach(({ values }, i) => {
    if (values.r0 !== r0 + i || values.c0 !== c0 || values.c1 !== c1) skip('layout');
  });
  if (
    categories &&
    (!isRow(categories) ||
      categories.r0 !== r0 - 1 ||
      categories.c0 !== c0 ||
      categories.c1 !== c1)
  ) {
    skip('layout');
  }
  if (c1 - c0 + 1 > MAX_LISTED_COLUMNS || series.length > MAX_ROW_SERIES) skip('limit');

  const nameColumn = series.find((s) => s.name?.range)?.name?.range?.c0;
  const isNamedInCell = ({ name, values }: Series) =>
    name?.range !== undefined &&
    name.range.sheet === sheet &&
    name.range.r0 === values.r0 && name.range.r1 === values.r0 &&
    name.range.c0 === nameColumn && name.range.c1 === nameColumn;
  const areNamed =
    nameColumn !== undefined &&
    (nameColumn < c0 || nameColumn > c1) &&
    series.every(
      (s) =>
        isNamedInCell(s) ||
        (!s.name?.text && rawCell(worksheet, s.values.r0, nameColumn).trim() === ''),
    );
  if (!areNamed && !isPie && series.some((s) => s.name?.text)) skip('names');

  const headerRow = categories !== undefined;
  const top = headerRow ? r0 - 1 : r0;
  const last = r0 + series.length - 1;
  const used = areNamed ? [c0, c1, nameColumn] : [c0, c1];
  const columns = Array.from({ length: c1 - c0 + 1 }, (_, i) => c0 + i);
  return {
    range: { sheet, r0: top, c0: Math.min(...used), r1: last, c1: Math.max(...used) },
    headerRow,
    seriesInRows: true,
    xAxisColumn: areNamed ? columnName(nameColumn) : '',
    seriesColumns: columns.map(columnName),
    keys: series.map((s) => String(s.values.r0)),
    // Headers are shown as they are stored.
    categoryNames: headerRow ? columns.map((c) => rawCell(worksheet, r0 - 1, c)) : [],
  };
}

// --- Colors and text ----------------------------------------------------

/** Scheme color names to `#rrggbb`. */
export type ChartTheme = Map<string, string>;

const HEX = /^[0-9a-f]{6}$/i;
const SCHEME_ALIASES: Record<string, string> = {
  bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2',
};

export function parseChartTheme(themeXml: string | undefined): ChartTheme {
  const theme: ChartTheme = new Map();
  const doc = themeXml ? tryParseXml(themeXml) : undefined;
  const scheme = kid(doc?.documentElement, 'themeElements', 'clrScheme');
  for (const slot of Array.from(scheme?.children ?? [])) {
    const color = slot.firstElementChild;
    const hex = color?.getAttribute(color.localName === 'sysClr' ? 'lastClr' : 'val');
    if (hex && HEX.test(hex)) theme.set(slot.localName, `#${hex.toLowerCase()}`);
  }
  return theme;
}

function rgbToHsl([r, g, b]: number[]): number[] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h =
    max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h, s, l];
}

function hslToRgb([h, s, l]: number[]): number[] {
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const channel = (n: number) => {
    const k = (n + h) % 6;
    return l + chroma / 2 - chroma * Math.max(0, Math.min(1, k, 4 - k));
  };
  return [channel(5), channel(3), channel(1)];
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const unit = (n: number) => Math.min(1, Math.max(0, n));

/** The color of a solid fill, or `undefined` for automatic and other fills. */
function solidColor(parent: Element | undefined, theme: ChartTheme): string | undefined {
  const color = kid(parent, 'solidFill')?.firstElementChild;
  if (!color) return undefined;
  const name = color.getAttribute('val') ?? '';
  let hex: string | undefined;
  if (color.localName === 'srgbClr') hex = HEX.test(name) ? `#${name}` : undefined;
  else if (color.localName === 'schemeClr') {
    hex = theme.get(lookup(SCHEME_ALIASES, name) ?? name);
  } else if (color.localName === 'sysClr') {
    const last = color.getAttribute('lastClr') ?? '';
    hex = HEX.test(last) ? `#${last}` : undefined;
  }
  if (!hex) return undefined;

  let rgb = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  for (const change of Array.from(color.children).slice(0, 10)) {
    const amount = Number(change.getAttribute('val')) / 100_000;
    if (!Number.isFinite(amount)) continue;
    const hsl = (at: number, to: (now: number) => number) => {
      const next = rgbToHsl(rgb);
      next[at] = unit(to(next[at]));
      rgb = hslToRgb(next);
    };
    switch (change.localName) {
      case 'lumMod': hsl(2, (l) => l * amount); break;
      case 'lumOff': hsl(2, (l) => l + amount); break;
      case 'satMod': hsl(1, (s) => s * amount); break;
      case 'shade':
        rgb = rgb.map((c) => fromLinear(unit(toLinear(c) * amount)));
        break;
      case 'tint':
        rgb = rgb.map((c) => fromLinear(unit(toLinear(c) * amount + 1 - amount)));
        break;
    }
  }
  return `#${rgb
    .map((c) => Math.round(unit(c) * 255).toString(16).padStart(2, '0'))
    .join('')}`;
}

function richText(rich: Element | undefined): string {
  return kids(rich, 'p')
    .map((p) =>
      Array.from(p.children)
        .map((run) => (run.localName === 'br' ? ' ' : readText(kid(run, 't'))))
        .join(''),
    )
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The text of a `<c:title>`: its own, or that of the cell it points at. */
function titleText(
  title: Element | undefined,
  sheets: readonly ChartSourceSheet[],
  max: number,
): string | undefined {
  const tx = kid(title, 'tx');
  const ref = kid(tx, 'strRef');
  const range = ref && parseReference(readText(kid(ref, 'f')), sheets);
  const text = ref
    ? cachedText(ref) ||
      (range ? displayCell(sheets[range.sheet].worksheet, range.r0, range.c0) : '')
    : richText(kid(tx, 'rich'));
  return text.slice(0, max) || undefined;
}

// --- Options ------------------------------------------------------------

type NumberFormatOptions = Pick<
  ChartAxisOptions,
  'numberFormat' | 'decimals' | 'currency'
>;

function numberFormat(parent: Element | undefined): NumberFormatOptions {
  const el = kid(parent, 'numFmt');
  const linked = el?.getAttribute('sourceLinked');
  const code = el?.getAttribute('formatCode')?.split(';')[0];
  if (!code || linked === '1' || linked === 'true' || code.length > 200) return {};
  const bare = code.replace(/"[^"]*"/g, '').replace(/\\./g, '');
  // A comma after the digits divides by a thousand, which no format here does.
  if (/[0#],+(?:\.|[^0#?,]*$)/.test(bare)) return {};
  const decimals = Math.min(10, /\.(0+)/.exec(bare)?.[1].length ?? 0);
  if (/[0#]E[+-]0/i.test(bare)) return { numberFormat: 'scientific', decimals };
  const format = mapNumberFormat(-1, code);
  switch (format?.nf) {
    case 'number':
    case 'percent':
      return { numberFormat: format.nf, decimals };
    case 'currency':
      return { numberFormat: 'currency', decimals, currency: format.cu };
    default:
      return {};
  }
}

function axisOptions(
  axis: Element | undefined,
  sheets: readonly ChartSourceSheet[],
  { isHorizontal, isShares }: { isHorizontal: boolean; isShares: boolean },
): ChartAxisOptions | undefined {
  if (!axis) return undefined;
  const isNumeric = axis.localName === 'valAx';
  const scaling = kid(axis, 'scaling');
  let min = isNumeric ? numberVal(scaling, 'min') : undefined;
  let max = isNumeric ? numberVal(scaling, 'max') : undefined;
  if (min !== undefined && max !== undefined && min >= max) min = max = undefined;
  const step = isNumeric ? numberVal(axis, 'majorUnit') : undefined;
  const turn = Number(kid(axis, 'txPr', 'bodyPr')?.getAttribute('rot') ?? 0) / 60_000;
  return compact<ChartAxisOptions>({
    title: titleText(kid(axis, 'title'), sheets, 200),
    min,
    max,
    majorUnit: step !== undefined && step > 0 ? step : undefined,
    log: (isNumeric && kid(scaling, 'logBase') !== undefined) || undefined,
    reversed: val(scaling, 'orientation') === 'maxMin' || undefined,
    minorGridlines: kid(axis, 'minorGridlines') ? true : undefined,
    hideLabels:
      flagVal(axis, 'delete') || val(axis, 'tickLblPos') === 'none' || undefined,
    // Past a right angle it is Office's marker for "automatic".
    labelRotation:
      isHorizontal && turn !== 0 && Math.abs(turn) <= 90 ? turn : undefined,
    ...(isNumeric && !isShares && numberFormat(axis)),
  });
}

const LABEL_POSITIONS: Record<string, ChartDataLabelOptions['position']> = {
  ctr: 'center', inEnd: 'insideEnd', inBase: 'insideBase', outEnd: 'outsideEnd',
  t: 'above', b: 'below', l: 'left', r: 'right',
};

/** `undefined` when the labels are off, or hold nothing sheets can write. */
function labelOptions(
  labels: Element | undefined,
  isPie: boolean,
): ChartDataLabelOptions | undefined {
  if (!labels || flagVal(labels, 'delete')) return undefined;
  const content: NonNullable<ChartDataLabelOptions['content']> = [];
  if (flagVal(labels, 'showSerName')) content.push('series');
  if (flagVal(labels, 'showCatName')) content.push('category');
  if (flagVal(labels, 'showVal')) content.push('value');
  if (isPie && flagVal(labels, 'showPercent')) content.push('percent');
  if (content.length === 0) return undefined;
  const isDefault = content.length === 1 && content[0] === (isPie ? 'percent' : 'value');
  return (
    compact<ChartDataLabelOptions>({
      position: lookup(LABEL_POSITIONS, val(labels, 'dLblPos')),
      content: isDefault ? undefined : content,
      ...numberFormat(labels),
    }) ?? {}
  );
}

const DASHES: Record<string, ChartSeriesStyle['dash']> = {
  solid: 'solid', dot: 'dot', sysDot: 'dot', dash: 'dash', sysDash: 'dash',
  lgDash: 'lgDash', dashDot: 'dashDot', sysDashDot: 'dashDot',
  sysDashDotDot: 'dashDot', lgDashDot: 'dashDot', lgDashDotDot: 'dashDot',
};
const MARKERS: Record<string, ChartSeriesStyle['marker']> = {
  none: 'none', circle: 'circle', square: 'square', diamond: 'diamond',
  triangle: 'triangle', x: 'x', plus: 'plus', star: 'star',
  auto: 'circle', dot: 'circle', dash: 'circle',
};
const TRENDLINES: Record<string, ChartSeriesStyle['trendline']> = {
  linear: 'linear', exp: 'exp', log: 'log', power: 'power', poly: 'poly',
  movingAvg: 'movingAvg',
};
const ERROR_BARS: Record<string, (typeof CHART_ERROR_BARS)[number]> = {
  fixedVal: 'fixed', percentage: 'percent', stdDev: 'stdDev', stdErr: 'stdErr',
};

function lineStyle(ln: Element | undefined): ChartSeriesStyle {
  if (!ln || kid(ln, 'noFill')) return {};
  const width = Number(ln.getAttribute('w') ?? NaN) / EMU_PER_PX;
  return {
    lineWidth: Number.isFinite(width)
      ? clamp(Math.round(width * 100) / 100, 0.5, 20)
      : undefined,
    dash: lookup(DASHES, val(ln, 'prstDash')),
  };
}

function markerStyle({ el, plot }: Series): ChartSeriesStyle {
  const marker = kid(el, 'marker');
  // With no marker of its own, a line takes the automatic one of its chart.
  const symbol =
    val(marker, 'symbol') ?? (flagVal(plot, 'marker') ? 'auto' : undefined);
  // A scatter chart is drawn as dots, so it cannot go without them.
  if (symbol === 'none' && !isLinePlot(plot)) return {};
  return {
    marker: lookup(MARKERS, symbol),
    markerSize:
      symbol === 'none' ? undefined : clamp(numberVal(marker, 'size'), 2, 72),
  };
}

function trendStyle(el: Element): ChartSeriesStyle {
  const line = kid(el, 'trendline');
  const trendline = lookup(TRENDLINES, val(line, 'trendlineType'));
  return trendline
    ? {
        trendline,
        trendlineOrder:
          trendline === 'poly' ? clampWhole(numberVal(line, 'order'), 2, 6) : undefined,
        trendlinePeriod:
          trendline === 'movingAvg'
            ? clampWhole(numberVal(line, 'period'), 2, 255)
            : undefined,
        trendlineEquation: flagVal(line, 'dispEq') || undefined,
        trendlineRSquared: flagVal(line, 'dispRSqr') || undefined,
      }
    : {};
}

function errorStyle(el: Element): ChartSeriesStyle {
  const bars = kids(el, 'errBars').find((bar) => val(bar, 'errDir') !== 'x');
  const errorBars = lookup(ERROR_BARS, val(bars, 'errValType'));
  // One-sided bars and amounts from cells have no counterpart.
  if (!errorBars || (val(bars, 'errBarType') ?? 'both') !== 'both') return {};
  const amount = numberVal(bars, 'val');
  return {
    errorBars,
    errorValue:
      errorBars !== 'stdErr' && amount !== undefined && amount >= 0 ? amount : undefined,
  };
}

/** Where the color of a mark is: its line, the fill of its marker, or its fill. */
function markColor(
  el: Element,
  plot: Element,
  theme: ChartTheme,
): string | undefined {
  const line = solidColor(kid(el, 'spPr', 'ln'), theme);
  const dot = solidColor(kid(el, 'marker', 'spPr'), theme);
  if (isLinePlot(plot)) return line ?? dot;
  if (plot.localName === 'scatterChart') return dot ?? line;
  return solidColor(kid(el, 'spPr'), theme);
}

function pointStyles(
  { el, plot }: Series,
  /** By position; `undefined` where a key would not name one point. */
  keys: ReadonlyArray<string | undefined>,
  isPie: boolean,
  theme: ChartTheme,
): Record<string, ChartPointStyle> | undefined {
  const styles = new Map<string, ChartPointStyle>();
  for (const point of kids(el, 'dPt')) {
    const key = keys[numberVal(point, 'idx') ?? -1];
    const explode = isPie ? clamp(numberVal(point, 'explosion'), 0, 100) : undefined;
    const style = compact<ChartPointStyle>({
      color: markColor(point, plot, theme),
      explode: explode || undefined,
    });
    if (key && style) styles.set(key, style);
  }
  return styles.size > 0 ? Object.fromEntries(styles) : undefined;
}

/** What a color of each category is kept under. */
function pointKeys(names: readonly string[]): Array<string | undefined> {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  // Points of one name would all take the color of the last one.
  return names.map((name) =>
    name !== '' && counts.get(name) === 1 ? chartPointKey(name) : undefined,
  );
}

// --- The chart ----------------------------------------------------------

const PLOT_TYPES: Record<string, SheetChart['type']> = {
  barChart: 'bar', bar3DChart: 'bar',
  lineChart: 'line', line3DChart: 'line',
  areaChart: 'area', area3DChart: 'area',
  pieChart: 'pie', pie3DChart: 'pie', doughnutChart: 'pie',
  scatterChart: 'scatter',
};

const isLinePlot = (plot: Element) => lookup(PLOT_TYPES, plot.localName) === 'line';

const LEGEND_POSITIONS: Record<string, SheetChart['legendPosition']> = {
  t: 'top', b: 'bottom', l: 'left', r: 'right', tr: 'right',
};

type AxisPair = { value?: Element; category?: Element };

/** The axes a plot is measured on, looked up by its `<c:axId>`s. */
function plotAxes(plot: Element, plotArea: Element): AxisPair {
  const ids = kids(plot, 'axId').map((id) => id.getAttribute('val'));
  const own = Array.from(plotArea.children).filter(
    (el) =>
      /^(?:cat|date|val)Ax$/.test(el.localName) &&
      ids.includes(val(el, 'axId') ?? ''),
  );
  const isUpright = (el: Element) => /^[lr]$/.test(val(el, 'axPos') ?? '');
  if (plot.localName === 'scatterChart') {
    const value = own.find(isUpright) ?? own[1];
    return { value, category: own.find((el) => el !== value) };
  }
  return {
    value: own.find((el) => el.localName === 'valAx'),
    category: own.find((el) => el.localName !== 'valAx'),
  };
}

type Plots = {
  type: SheetChart['type'];
  /** The plot the kind and its options are read from. */
  main: Element;
  left: AxisPair;
  right?: AxisPair;
  isRight: (plot: Element) => boolean;
};

function readPlots(plots: readonly Element[], plotArea: Element): Plots {
  const lines = plots.filter(isLinePlot);
  const others = plots.filter((plot) => !isLinePlot(plot));
  if (others.length > 1 || plots.length > MAX_SERIES) skip('type');
  // The values of stacked lines are not those they are drawn at.
  if (lines.some((plot) => (val(plot, 'grouping') ?? 'standard') !== 'standard')) {
    skip('type');
  }
  const main = others[0] ?? lines[0];
  const type = lookup(PLOT_TYPES, main.localName) ?? skip('type');
  if (others.length > 0 && lines.length > 0) {
    if (type !== 'bar' || val(main, 'barDir') === 'bar') skip('type');
  }

  const axes = new Map(plots.map((plot) => [plot, plotAxes(plot, plotArea)]));
  const pairs: AxisPair[] = [];
  for (const pair of axes.values()) {
    if (!pairs.some((known) => known.value === pair.value)) pairs.push(pair);
  }
  if (pairs.length > 2) skip('type');
  // Bars are always measured on the left, so it is lines that go right.
  const left =
    others.length > 0
      ? axes.get(main)!
      : (pairs.find((pair) => val(pair.value, 'axPos') !== 'r') ?? pairs[0]);
  return {
    type,
    main,
    left,
    right: pairs.find((pair) => pair.value !== left.value),
    isRight: (plot) => axes.get(plot)!.value !== left.value,
  };
}

function readChart(
  chartSpace: Element,
  sheets: readonly ChartSourceSheet[],
  theme: ChartTheme,
): ParsedChart {
  const chart = kid(chartSpace, 'chart') ?? skip('unreadable');
  const plotArea = kid(chart, 'plotArea') ?? skip('unreadable');
  const drawn = Array.from(plotArea.children).filter((el) =>
    el.localName.endsWith('Chart'),
  );
  if (drawn.length === 0) skip('data');
  if (drawn.some((el) => !lookup(PLOT_TYPES, el.localName))) skip('type');
  const withSeries = drawn.filter((el) => kid(el, 'ser'));
  if (withSeries.length === 0) skip('data');

  const { type, main, left, right, isRight } = readPlots(withSeries, plotArea);
  const isPie = type === 'pie';
  const series = readSeries(withSeries, sheets);
  // Rings after the first.
  if (isPie && series.length > 1) skip('layout');
  const layout = layOut(series, sheets, isPie);
  const isMixed = withSeries.length > 1;
  const onRight = series.map((s) => isMixed && isRight(s.plot));
  // Rows cannot be told apart in a mix: its fields list columns.
  if (
    layout.seriesInRows &&
    (onRight.includes(true) || (type === 'bar' && series.some((s) => isLinePlot(s.plot))))
  ) {
    skip('layout');
  }

  const isHorizontal = type === 'bar' && val(main, 'barDir') === 'bar';
  const grouping = val(main, 'grouping');
  const isShares = grouping === 'percentStacked';
  const keys = pointKeys(layout.categoryNames);

  const seriesLabels = series.map(({ el, plot }) => {
    const own = kid(el, 'dLbls');
    return labelOptions(own ?? kid(plot, 'dLbls'), isPie);
  });
  const areAllLabelled = !seriesLabels.includes(undefined);
  const seriesStyles = new Map<string, ChartSeriesStyle>();
  series.slice(0, MAX_STYLED_SERIES).forEach((s, i) => {
    const isLine = isLinePlot(s.plot);
    const style = compact<ChartSeriesStyle>({
      color: isPie ? undefined : markColor(s.el, s.plot, theme),
      ...(isLine && {
        ...lineStyle(kid(s.el, 'spPr', 'ln')),
        smooth: flagVal(s.el, 'smooth') || undefined,
      }),
      ...((isLine || type === 'scatter') && markerStyle(s)),
      ...(!isPie && { ...trendStyle(s.el), ...errorStyle(s.el) }),
      showDataLabels: seriesLabels[i] && !areAllLabelled ? true : undefined,
      points: pointStyles(s, keys, isPie, theme),
    });
    if (style) seriesStyles.set(layout.keys[i], style);
  });

  const hasGrid = (axis: Element | undefined) => kid(axis, 'majorGridlines') !== undefined;
  const axis = (el: Element | undefined, options: { isHorizontal: boolean }) =>
    axisOptions(el, sheets, { isShares, ...options });
  const categoryAxis = axis(left.category, { isHorizontal: !isHorizontal });
  const options: ChartOptions = {
    headerRow: layout.headerRow,
    seriesInRows: layout.seriesInRows || undefined,
    excludeHidden: (flagVal(chart, 'plotVisOnly') ?? true) || undefined,
    blanks: lookup({ zero: 'zero', span: 'span' } as const, val(chart, 'dispBlanksAs')),
    ...(!isPie && {
      categoryAxis: compact<ChartAxisOptions>({
        ...categoryAxis,
        // Excel lists lying bars upwards and sheets downwards, unless reversed.
        reversed: isHorizontal
          ? val(left.category, 'scaling', 'orientation') !== 'maxMin' || undefined
          : categoryAxis?.reversed,
        gridlines: hasGrid(left.category) || (type === 'scatter' ? false : undefined),
      }),
      valueAxis: compact<ChartAxisOptions>({
        ...axis(left.value, { isHorizontal }),
        gridlines: hasGrid(left.value),
      }),
      rightAxis:
        right &&
        compact<ChartAxisOptions>({
          ...axisOptions(right.value, sheets, { isHorizontal: false, isShares: false }),
          gridlines: hasGrid(right.value) || undefined,
        }),
    }),
    dataLabels: compact(seriesLabels.find((labels) => labels) ?? {}),
    seriesStyles:
      seriesStyles.size > 0 ? Object.fromEntries(seriesStyles) : undefined,
    gapWidth: type === 'bar' ? clamp(numberVal(main, 'gapWidth'), 0, 500) : undefined,
    holeSize:
      main.localName === 'doughnutChart'
        ? clamp(numberVal(main, 'holeSize'), 10, 90)
        : undefined,
    firstAngle: isPie ? clamp(numberVal(main, 'firstSliceAng'), 0, 360) : undefined,
  };

  const title = kid(chart, 'title');
  const legend = kid(chart, 'legend');
  const listed = (keep: (s: Series, i: number) => boolean) => {
    const columns = layout.keys.filter((_, i) => keep(series[i], i));
    return columns.length > 0 ? columns : undefined;
  };
  const { range } = layout;
  return compact<ParsedChart>({
    type,
    title:
      titleText(title, sheets, 500) ??
      // An automatic title is the name of the only series.
      (title && !kid(title, 'tx') && series.length === 1
        ? series[0].name?.text || undefined
        : undefined),
    sourceTabId: importedSheetTabId(range.sheet),
    sourceRange: `${toSref({ r: range.r0, c: range.c0 })}:${toSref({ r: range.r1, c: range.c1 })}`,
    xAxisColumn: layout.xAxisColumn,
    seriesColumns: layout.seriesColumns,
    legendPosition: legend
      ? (lookup(LEGEND_POSITIONS, val(legend, 'legendPos')) ?? 'right')
      : 'none',
    // For clients that know of no gridlines by axis.
    showGridlines:
      !isPie && !hasGrid(left.value) && !hasGrid(left.category) ? false : undefined,
    stacking:
      type === 'bar' || type === 'area'
        ? lookup({ stacked: 'stacked', percentStacked: 'percent' } as const, grouping)
        : undefined,
    horizontal: isHorizontal || undefined,
    donut: main.localName === 'doughnutChart' || undefined,
    lineColumns: type === 'bar' ? listed((s) => isLinePlot(s.plot)) : undefined,
    rightAxisColumns: listed((_, i) => onRight[i]),
    showDataLabels: areAllLabelled || undefined,
    ...checkedOptions(options),
  })!;
}

/** Drops an option the document would not take, rather than the chart. */
function checkedOptions(options: ChartOptions): ChartOptions {
  const checked: ChartOptions = {};
  for (const [field, value] of Object.entries(options)) {
    if (value === undefined) continue;
    try {
      Object.assign(checked, parseChartOptions({ [field]: value }));
    } catch {
      // Left automatic.
    }
  }
  return checked;
}

/**
 * Reads a chart part into the data and look of a `SheetChart`; the caller adds
 * its id and place. Never throws.
 */
export function parseXlsxChart(
  chartXml: string | undefined,
  sheets: readonly ChartSourceSheet[],
  theme: ChartTheme,
): ParsedChart | ChartSkipReason {
  if (!chartXml || chartXml.length > MAX_PART_CHARS) return 'unreadable';
  const doc = tryParseXml(chartXml);
  if (doc?.documentElement?.localName !== 'chartSpace') return 'unreadable';
  try {
    return readChart(doc.documentElement, sheets, theme);
  } catch (error) {
    return error instanceof ChartSkipped ? error.reason : 'unreadable';
  }
}
