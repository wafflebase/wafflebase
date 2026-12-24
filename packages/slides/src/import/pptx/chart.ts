import type { SlideParseContext } from './shape';
import { parseShapeFill, parseShapeStroke } from './shape';
import { attr, attrBool, child, children, descendant, NS, parseXml } from './xml';
import { parseColorFromContainer } from './color';
import { emuToStrokePx, parseXfrm } from './geometry';
import { resolveRelsTarget } from './rels';
import { readAltText } from './effects';
import { generateId } from '../../model/element';
import {
  autoChartColor,
  compact,
  LABEL_POSITIONS,
  MARKER_SYMBOLS,
  MAX_CHART_POINTS,
  TICK_MARKS,
  writeChartFormat,
  type ChartAxis,
  type ChartFormat,
  type ChartLabels,
  type ChartLegend,
  type ChartMarker,
  type ChartPaint,
  type ChartPlot,
  type ChartPlotType,
  type ChartPoint,
  type ChartRect,
  type ChartSeriesFormat,
  type ChartText,
  type ChartTitle,
} from '../../model/chart';
import { formatNumber, isDateFormat } from '../../model/chart-number-format';
import type {
  ChartElement,
  ChartKind,
  ChartSeries,
  Element as SlideElement,
} from '../../model/element';
import { representativeColor, type ThemeColor } from '../../model/theme';

export const CHART_URI =
  'http://schemas.openxmlformats.org/drawingml/2006/chart';

/** What one `chartN.xml` is read with. */
interface ChartContext {
  ctx: SlideParseContext;
  /** Something in the chart is left out or drawn as something simpler. */
  simplified: boolean;
}

/** `val` of a child element, the form nearly every chart property has. */
const val = (parent: Element | undefined, name: string): string | undefined => {
  const el = parent && child(parent, name);
  return el ? attr(el, 'val') : undefined;
};

/** The same as a number; some percentages may be written with their sign. */
function numVal(parent: Element | undefined, name: string): number | undefined {
  const raw = val(parent, name)?.trim().replace(/%$/, '');
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/** `CT_Boolean`: a present element without `val` is true. */
function boolVal(parent: Element | undefined, name: string): boolean | undefined {
  const el = parent && child(parent, name);
  return el ? (attrBool(el, 'val') ?? true) : undefined;
}

const oneOf = <T extends string>(v: string | undefined, values: readonly T[]): T | undefined =>
  values.find((x) => x === v);

// -------------------------------------------------------------- cached data

interface Cache {
  values: string[];
  /** `<c:formatCode>`: present for numbers alone. */
  code?: string;
  isNumber: boolean;
}

/**
 * The cached points of a `<c:cat>`, `<c:val>`, `<c:tx>`, …: whichever of
 * `strCache`, `numCache`, `strLit`, `numLit` or a multi-level cache it holds,
 * as a dense array indexed by `<c:pt idx>`.
 *
 * `idx` comes straight from untrusted deck XML. A malformed/adversarial
 * `<c:pt idx="999999999">` must not become a raw array index — that would
 * allocate (and then hole-fill) an array with ~1e9 slots and hang the
 * tab. Any point whose idx is negative or exceeds a sane cap relative to
 * the number of points actually present is dropped instead of trusted;
 * the cap is `max(pts.length, 4096)`, generous headroom for legitimately
 * sparse caches while still bounding the allocation for hostile input.
 */
function readCache(ref: Element | undefined): Cache {
  let cache: Element | undefined;
  for (const name of ['strCache', 'numCache', 'strLit', 'numLit', 'multiLvlStrCache']) {
    cache ??= ref && descendant(ref, name);
  }
  if (!cache) return { values: [], isNumber: false };
  const isNumber = cache.localName.startsWith('num');
  // The innermost level of a multi-level axis comes first.
  const points = children(child(cache, 'lvl') ?? cache, 'pt');
  const max = Math.min(MAX_CHART_POINTS, Math.max(points.length, 4096));
  const values: string[] = [];
  const grow = (length: number) => {
    while (values.length < length) values.push('');
  };
  points.forEach((pt, i) => {
    const raw = attr(pt, 'idx');
    const idx = raw === undefined ? i : Number(raw);
    if (!Number.isInteger(idx) || idx < 0 || idx >= max) return;
    grow(idx + 1);
    values[idx] = child(pt, 'v')?.textContent ?? '';
  });
  const count = numVal(cache, 'ptCount') ?? 0;
  if (count <= max) grow(count);
  const code = child(cache, 'formatCode')?.textContent ?? undefined;
  return { values, isNumber, ...(code ? { code } : {}) };
}

const toNumbers = ({ values }: Cache): (number | null)[] =>
  values.map((s) => {
    const n = s.trim() === '' ? NaN : Number(s);
    return Number.isFinite(n) ? n : null;
  });

/**
 * Series name from `<c:tx>`. Usually a `<c:strRef>`/`<c:strCache>` (or
 * `<c:numCache>`) wrapper, but a series title can also be a literal
 * `<c:tx><c:v>Revenue</c:v></c:tx>` with no cache wrapper at all — fall
 * back to that direct `<c:v>` text so the legend doesn't show "Series 1".
 */
function seriesName(tx: Element | undefined): string | undefined {
  if (!tx) return undefined;
  return readCache(tx).values[0] || child(tx, 'v')?.textContent?.trim() || undefined;
}

// --------------------------------------------------------- paint and text

const AXIS_COLOR: ThemeColor = { kind: 'role', role: 'text', mods: 'tint 75000' };
/** EMU: 0.75 pt, and the 2.25 pt of a line series. */
const LINE_WIDTH = 9525;
const SERIES_LINE_WIDTH = 28575;

/** `<c:spPr>`: absent keys are automatic, `null` is none. */
function parsePaint(
  parent: Element | undefined,
  c: ChartContext,
  color: ThemeColor = AXIS_COLOR,
  widthEmu = LINE_WIDTH,
): ChartPaint {
  const spPr = parent && child(parent, 'spPr');
  if (!spPr) return {};
  const ln = child(spPr, 'ln');
  if (child(spPr, 'blipFill')) c.simplified = true;
  const stroke =
    ln && (child(ln, 'noFill') ? null : parseShapeStroke(spPr, c.ctx, { line: { color, widthEmu } }));
  if (stroke && ln && attr(ln, 'w') === undefined) stroke.width = emuToStrokePx(widthEmu, c.ctx.scale);
  return compact<ChartPaint>({
    fill: child(spPr, 'noFill') ? null : parseShapeFill(spPr, c.ctx),
    line: stroke,
  });
}

/** Text properties of a `<c:txPr>` or `<c:rich>` body. */
function parseText(body: Element | undefined, c: ChartContext): ChartText | undefined {
  if (!body) return undefined;
  const bodyPr = child(body, 'bodyPr');
  const paragraph = child(body, 'p');
  const pPr = paragraph && child(paragraph, 'pPr');
  const run = paragraph && (child(paragraph, 'r') ?? child(paragraph, 'fld'));
  const rot = Number((bodyPr && attr(bodyPr, 'rot')) ?? NaN) / 60_000;
  const vert = bodyPr && attr(bodyPr, 'vert');
  const text: ChartText = {
    // Past a right angle it is Office's marker for "automatic" (-1000 degrees).
    rotation: vert === 'vert270' ? -90 : vert === 'vert' ? 90 : Math.abs(rot) <= 90 ? rot : undefined,
  };
  for (const rPr of [pPr && child(pPr, 'defRPr'), run && child(run, 'rPr')]) {
    if (!rPr) continue;
    const size = Number(attr(rPr, 'sz') ?? NaN) / 100;
    const fill = child(rPr, 'solidFill');
    const latin = child(rPr, 'latin');
    const face = latin && attr(latin, 'typeface')?.trim();
    Object.assign(text, compact<ChartText>({
      size: size > 0 ? size : undefined,
      bold: attrBool(rPr, 'b'),
      italic: attrBool(rPr, 'i'),
      color: fill && parseColorFromContainer(fill, c.ctx.clrMap),
      font: face
        ? face.startsWith('+')
          ? { kind: 'role', role: face.startsWith('+mj') ? 'heading' : 'body' }
          : { kind: 'family', family: face }
        : undefined,
    }));
  }
  compact(text);
  return Object.keys(text).length > 0 ? text : undefined;
}

/**
 * The words of a `<c:rich>` body, one line per paragraph. `field` resolves the
 * `<a:fld>`s of data labels, whose stored text is only `[VALUE]` and the like.
 */
function richText(rich: Element, field?: (type: string) => string | undefined): string {
  return children(rich, 'p')
    .map((p) =>
      children(p)
        .map((r) => {
          if (r.localName === 'br') return '\n';
          const text = child(r, 't')?.textContent ?? '';
          return r.localName === 'fld' ? (field?.(attr(r, 'type') ?? '') ?? text) : text;
        })
        .join(''),
    )
    .join('\n')
    .trim();
}

/**
 * `<c:manualLayout>` as shares of the chart. `x` and `y` only when they are
 * positions (`edge`): the other mode moves the thing from an automatic place,
 * which is what data labels alone do (`offset`).
 */
function parseManualLayout(parent: Element | undefined, offset = false): ChartRect | undefined {
  const layout = parent && child(parent, 'layout');
  const manual = layout && child(layout, 'manualLayout');
  if (!manual) return undefined;
  const at = (name: 'x' | 'y') =>
    offset || val(manual, `${name}Mode`) === 'edge' ? numVal(manual, name) : undefined;
  const side = (name: 'w' | 'h', from: number | undefined) => {
    const v = numVal(manual, name);
    // `edge`: the far side rather than the size.
    return v !== undefined && val(manual, `${name}Mode`) === 'edge' ? v - (from ?? 0) : v;
  };
  const [x, y] = [at('x'), at('y')];
  const rect = compact<ChartRect>({ x, y, w: side('w', x), h: side('h', y) });
  return Object.keys(rect).length > 0 ? rect : undefined;
}

function parseTitle(title: Element, c: ChartContext): { content: string; title: ChartTitle } {
  const tx = child(title, 'tx');
  const rich = tx && child(tx, 'rich');
  return {
    content: rich ? richText(rich) : (readCache(tx).values[0] ?? '').trim(),
    title: compact<ChartTitle>({
      ...parsePaint(title, c),
      text: parseText(rich ?? child(title, 'txPr'), c),
      overlay: boolVal(title, 'overlay') || undefined,
      at: parseManualLayout(title),
    }),
  };
}

// ----------------------------------------------------------------- series

interface SeriesNames {
  series: string;
  /** Text of the fields a typed label may hold, for point `i`. */
  field: (type: string, i: number, code: string | undefined) => string | undefined;
}

function parseLabels(
  el: Element | undefined,
  c: ChartContext,
  names?: SeriesNames,
): ChartLabels | undefined {
  if (!el) return undefined;
  if (boolVal(el, 'delete')) return { hidden: true };
  const numFmt = child(el, 'numFmt');
  const numberFormat =
    numFmt && attrBool(numFmt, 'sourceLinked') !== true ? attr(numFmt, 'formatCode') : undefined;
  const tx = child(el, 'tx');
  const rich = tx && child(tx, 'rich');
  const index = numVal(el, 'idx') ?? 0;
  return compact<ChartLabels>({
    ...parsePaint(el, c),
    value: boolVal(el, 'showVal'),
    category: boolVal(el, 'showCatName'),
    series: boolVal(el, 'showSerName'),
    percent: boolVal(el, 'showPercent'),
    size: boolVal(el, 'showBubbleSize'),
    separator: child(el, 'separator')?.textContent ?? undefined,
    position: oneOf(val(el, 'dLblPos'), LABEL_POSITIONS),
    numberFormat,
    text: parseText(rich ?? child(el, 'txPr'), c),
    custom: rich && richText(rich, (type) => names?.field(type, index, numberFormat)),
    offset: parseManualLayout(el, true),
  });
}

function parseMarker(el: Element | undefined, c: ChartContext, color: ThemeColor): ChartMarker | undefined {
  if (!el) return undefined;
  const symbol = val(el, 'symbol');
  if (symbol === 'picture') c.simplified = true;
  return compact<ChartMarker>({
    symbol: oneOf(symbol, MARKER_SYMBOLS) ?? 'auto',
    size: numVal(el, 'size'),
    ...parsePaint(el, c, color),
  });
}

interface ParsedSeries {
  data: ChartSeries;
  format: Omit<ChartSeriesFormat, 'index'>;
  idx: number;
}

function parseSeries(ser: Element, type: ChartPlotType, c: ChartContext, categories: string[]): ParsedSeries {
  const idx = numVal(ser, 'idx') ?? 0;
  const auto = autoChartColor(idx);
  const lined = type === 'line' || type === 'scatter' || type === 'radar';
  const xy = type === 'scatter' || type === 'bubble';
  const name = seriesName(child(ser, 'tx'));
  const cache = readCache((xy ? child(ser, 'yVal') : undefined) ?? child(ser, 'val'));
  const values = toNumbers(cache);
  const paint = parsePaint(ser, c, auto, lined ? SERIES_LINE_WIDTH : LINE_WIDTH);
  const marker = parseMarker(child(ser, 'marker'), c, auto);
  if (child(ser, 'trendline') || child(ser, 'errBars')) c.simplified = true;

  // The one color older clients paint the series in.
  const main = lined ? (paint.line === null ? marker?.fill : paint.line?.color) : paint.fill;
  const color = main && typeof main !== 'string' ? representativeColor(main) : undefined;
  // A plain fill is that color already.
  if (paint.fill && paint.fill.kind !== 'gradient' && !paint.fill.paint) delete paint.fill;

  const total = values.reduce<number>((sum, v) => sum + Math.abs(v ?? 0), 0);
  const range = descendant(ser, 'datalabelsRange');
  const cells = range && readRangeCache(range);
  const names: SeriesNames = {
    series: name ?? '',
    field: (type, i, code) => {
      const v = values[i];
      switch (type) {
        case 'VALUE':
        case 'YVALUE':
          return v == null ? '' : formatNumber(v, code ?? cache.code);
        case 'PERCENTAGE':
          return v == null || !total ? '' : formatNumber(Math.abs(v) / total, code?.includes('%') ? code : '0%');
        case 'CATEGORYNAME':
          return categories[i] ?? '';
        case 'SERIESNAME':
          return name ?? '';
        case 'CELLRANGE':
          return cells?.[i] ?? '';
        default:
          return undefined;
      }
    },
  };

  const points = new Map<number, ChartPoint>();
  const point = (el: Element): ChartPoint | undefined => {
    const index = numVal(el, 'idx');
    if (index === undefined || !Number.isInteger(index) || index < 0 || index >= MAX_CHART_POINTS) return undefined;
    const found = points.get(index) ?? { index };
    points.set(index, found);
    return found;
  };
  for (const dPt of children(ser, 'dPt')) {
    const p = point(dPt);
    if (!p) continue;
    Object.assign(p, compact<Omit<ChartPoint, 'index'>>({
      ...parsePaint(dPt, c, color ?? auto, lined ? SERIES_LINE_WIDTH : LINE_WIDTH),
      explosion: numVal(dPt, 'explosion'),
      marker: parseMarker(child(dPt, 'marker'), c, color ?? auto),
    }));
  }
  const dLbls = child(ser, 'dLbls');
  for (const dLbl of dLbls ? children(dLbls, 'dLbl') : []) {
    const p = point(dLbl);
    if (p) p.labels = parseLabels(dLbl, c, names);
  }

  return {
    idx,
    data: compact<ChartSeries>({ name, values, color }),
    format: compact<Omit<ChartSeriesFormat, 'index'>>({
      ...paint,
      x: xy ? xNumbers(child(ser, 'xVal')) : undefined,
      sizes: type === 'bubble' ? toNumbers(readCache(child(ser, 'bubbleSize'))) : undefined,
      smooth: boolVal(ser, 'smooth') || undefined,
      invertNegative: boolVal(ser, 'invertIfNegative') || undefined,
      explosion: numVal(ser, 'explosion'),
      marker,
      labels: parseLabels(dLbls, c),
      points: points.size > 0 ? [...points.values()] : undefined,
      numberFormat: cache.code,
    }),
  };
}

/** Horizontal values, unless the file gives words there: then 1, 2, 3, … */
function xNumbers(xVal: Element | undefined): (number | null)[] | undefined {
  const cache = readCache(xVal);
  return cache.isNumber ? toNumbers(cache) : undefined;
}

/** `<c15:dlblRangeCache>`: the cells whose text labels show. */
function readRangeCache(range: Element): string[] {
  const out: string[] = [];
  const cache = descendant(range, 'dlblRangeCache');
  for (const pt of cache ? children(cache, 'pt') : []) {
    const idx = Number(attr(pt, 'idx') ?? NaN);
    if (Number.isInteger(idx) && idx >= 0 && idx < MAX_CHART_POINTS) out[idx] = child(pt, 'v')?.textContent ?? '';
  }
  return out;
}

// ------------------------------------------------------------------- axes

const DISPLAY_UNITS = new Map<string | undefined, number>([
  ['hundreds', 1e2], ['thousands', 1e3], ['tenThousands', 1e4], ['hundredThousands', 1e5], ['millions', 1e6],
  ['tenMillions', 1e7], ['hundredMillions', 1e8], ['billions', 1e9], ['trillions', 1e12],
]);

function parseAxis(el: Element | undefined, type: ChartAxis['type'], c: ChartContext): ChartAxis {
  if (!el) return { type };
  const scaling = child(el, 'scaling');
  const grid = child(el, 'majorGridlines');
  const gridLine = grid && parsePaint(grid, c).line;
  const title = child(el, 'title');
  const parsedTitle = title && parseTitle(title, c);
  const numFmt = child(el, 'numFmt');
  const units = child(el, 'dispUnits');
  const crosses = val(el, 'crosses');
  const between = val(el, 'crossBetween');
  if (child(el, 'minorGridlines') || (units && child(units, 'dispUnitsLbl'))) c.simplified = true;
  return compact<ChartAxis>({
    type,
    hidden: boolVal(el, 'delete') || undefined,
    min: numVal(scaling, 'min'),
    max: numVal(scaling, 'max'),
    majorUnit: type === 'value' ? numVal(el, 'majorUnit') : undefined,
    logBase: numVal(scaling, 'logBase'),
    reversed: val(scaling, 'orientation') === 'maxMin' || undefined,
    crosses: crosses === 'min' || crosses === 'max' ? crosses : numVal(el, 'crossesAt'),
    between: between === undefined ? undefined : between !== 'midCat',
    tickMarks: oneOf(val(el, 'majorTickMark'), TICK_MARKS),
    tickLabels: oneOf(val(el, 'tickLblPos'), ['low', 'high', 'none']),
    labelInterval: numVal(el, 'tickLblSkip'),
    dateUnit: oneOf(val(el, 'baseTimeUnit'), ['days', 'months', 'years']),
    displayUnit: units && (numVal(units, 'custUnit') ?? DISPLAY_UNITS.get(val(units, 'builtInUnit'))),
    numberFormat: numFmt && attrBool(numFmt, 'sourceLinked') !== true ? attr(numFmt, 'formatCode') : undefined,
    text: parseText(child(el, 'txPr'), c),
    line: parsePaint(el, c).line,
    gridlines:
      grid && gridLine !== null
        ? (gridLine ?? { color: AXIS_COLOR, width: emuToStrokePx(LINE_WIDTH, c.ctx.scale) })
        : undefined,
    title: parsedTitle && { ...parsedTitle.title, content: parsedTitle.content || 'Axis Title' },
  });
}

/** Excel counts from 1900 or, in `date1904` files, 1462 days later. */
const DATE_1904_OFFSET = 1462;

/** Category labels as the axis shows them, and their dates if they are ones. */
function parseCategories(
  plots: { el: Element; type: ChartPlotType }[],
  axis: ChartAxis,
  date1904: boolean,
  c: ChartContext,
): { labels: string[]; dates?: number[]; code?: string } {
  const sources = plots.flatMap(({ el, type }) =>
    children(el, 'ser').map((ser) => child(ser, type === 'scatter' || type === 'bubble' ? 'xVal' : 'cat')),
  );
  const source = sources.find((s) => s !== undefined);
  if (source && descendant(source, 'multiLvlStrCache') && children(descendant(source, 'multiLvlStrCache')!, 'lvl').length > 1) {
    c.simplified = true;
  }
  const cache = readCache(source);
  if (!cache.isNumber) return { labels: cache.values };
  const code = axis.numberFormat ?? cache.code ?? (axis.type === 'date' ? 'm/d/yyyy' : undefined);
  const shift = date1904 && isDateFormat(code) ? DATE_1904_OFFSET : 0;
  const numbers = toNumbers(cache).map((n) => n && n + shift);
  return {
    labels: numbers.map((n, i) => (n === null ? cache.values[i] : formatNumber(n, code))),
    ...(axis.type === 'date' && numbers.every((n) => n !== null) ? { dates: numbers, code } : {}),
  };
}

// ------------------------------------------------------------------ plots

/** Plot elements we draw. The three-dimensional ones are drawn flat. */
const PLOTS = new Map<string, ChartPlotType>([
  ['barChart', 'bar'], ['bar3DChart', 'bar'],
  ['lineChart', 'line'], ['line3DChart', 'line'],
  ['areaChart', 'area'], ['area3DChart', 'area'],
  ['pieChart', 'pie'], ['pie3DChart', 'pie'], ['ofPieChart', 'pie'],
  ['doughnutChart', 'doughnut'],
  ['scatterChart', 'scatter'],
  ['bubbleChart', 'bubble'],
  ['radarChart', 'radar'],
]);
const SIMPLIFIED_PLOTS = /3DChart$|^ofPieChart$/;
const PLOT_DETAILS = ['dropLines', 'hiLowLines', 'upDownBars', 'serLines'];

/** The closest kind older clients know. */
const KINDS: Record<ChartPlotType, ChartKind> = {
  bar: 'column', line: 'line', area: 'area', pie: 'pie',
  doughnut: 'pie', scatter: 'line', bubble: 'line', radar: 'line',
};

function parsePlot(el: Element, type: ChartPlotType, c: ChartContext): Omit<ChartPlot, 'series'> {
  if (SIMPLIFIED_PLOTS.test(el.localName) || PLOT_DETAILS.some((d) => child(el, d))) c.simplified = true;
  const grouping = oneOf(val(el, 'grouping'), ['clustered', 'stacked', 'percentStacked', 'standard']);
  const scatter = type === 'scatter' ? (val(el, 'scatterStyle') ?? 'marker') : undefined;
  const radar = type === 'radar' ? val(el, 'radarStyle') : undefined;
  const round = type === 'pie' || type === 'doughnut';
  return compact<Omit<ChartPlot, 'series'>>({
    type,
    horizontal: (type === 'bar' && val(el, 'barDir') === 'bar') || undefined,
    grouping,
    varyColors: (boolVal(el, 'varyColors') ?? round) || undefined,
    gapWidth: type === 'bar' ? numVal(el, 'gapWidth') : undefined,
    // Flat, the bars of a 3-D stack stand on each other as they do in depth.
    overlap: type !== 'bar' ? undefined
      : el.localName === 'bar3DChart' && grouping?.toLowerCase().includes('stacked') ? 100 : numVal(el, 'overlap'),
    holeSize: type === 'doughnut' ? numVal(el, 'holeSize') : undefined,
    firstAngle: round ? numVal(el, 'firstSliceAng') : undefined,
    markers:
      (type === 'line' ? boolVal(el, 'marker')
        : type === 'radar' ? radar === 'marker'
          : scatter !== undefined ? !['none', 'line', 'smooth'].includes(scatter) : undefined) || undefined,
    filled: radar === 'filled' || undefined,
    bubbleScale: type === 'bubble' ? numVal(el, 'bubbleScale') : undefined,
    sizeIsWidth: (type === 'bubble' && val(el, 'sizeRepresents') === 'w') || undefined,
    showNegativeBubbles: (type === 'bubble' && boolVal(el, 'showNegBubbles')) || undefined,
    labels: parseLabels(child(el, 'dLbls'), c),
  });
}

const LEGEND_POS = new Map<string | undefined, ChartElement['data']['legend']>([
  ['t', 'top'], ['b', 'bottom'], ['l', 'left'], ['r', 'right'], ['tr', 'right'],
]);

function parseLegend(legend: Element, c: ChartContext): ChartLegend {
  const hidden = children(legend, 'legendEntry')
    .filter((e) => boolVal(e, 'delete'))
    .flatMap((e) => numVal(e, 'idx') ?? []);
  return compact<ChartLegend>({
    ...parsePaint(legend, c),
    text: parseText(child(legend, 'txPr'), c),
    overlay: boolVal(legend, 'overlay') || undefined,
    at: parseManualLayout(legend),
    corner: val(legend, 'legendPos') === 'tr' || undefined,
    hidden: hidden.length > 0 ? hidden : undefined,
  });
}

/**
 * Map a parsed `chartN.xml` Document to `ChartElement['data']`, or
 * `undefined` when it has a plot we do not draw (the caller then inserts a
 * placeholder + bumps the report): leaving one plot of a chart out would show
 * a wrong chart. Frame/position is owned by the host `<p:graphicFrame>`.
 */
export function parseChartXml(
  chartDoc: Document,
  ctx: SlideParseContext,
): ChartElement['data'] | undefined {
  const c: ChartContext = { ctx, simplified: false };
  const chart = descendant(chartDoc, 'chart');
  const plotArea = chart ? child(chart, 'plotArea') : undefined;
  if (!chart || !plotArea) return undefined;
  const space = child(chartDoc, 'chartSpace');

  const plotEls = children(plotArea).filter((el) => /Chart$/.test(el.localName));
  const plots = plotEls.flatMap((el) => {
    const type = PLOTS.get(el.localName);
    return type ? [{ el, type }] : [];
  });
  if (plots.length === 0 || plots.length < plotEls.length) return undefined;
  if (child(plotArea, 'dTable') || (space && child(space, 'userShapes'))) c.simplified = true;

  // Plots on the same axes make a group: the primary one, then the secondary.
  const axisEls = new Map<string | undefined, Element>();
  for (const el of children(plotArea)) if (/Ax$/.test(el.localName)) axisEls.set(val(el, 'axId'), el);
  const groups: { key: string; axes: ChartFormat['axes'][number] }[] = [];
  const groupOf = (el: Element, type: ChartPlotType): number => {
    const own = children(el, 'axId').flatMap((id) => axisEls.get(attr(id, 'val')) ?? []);
    const isX = (a: Element) =>
      type === 'scatter' || type === 'bubble' ? /^[bt]$/.test(val(a, 'axPos') ?? '') : a.localName !== 'valAx';
    const category = own.find(isX) ?? (type === 'scatter' || type === 'bubble' ? own[0] : undefined);
    // Files without `axId`s still have axes to take.
    const loose = (name: RegExp) => (own.length > 0 ? undefined : [...axisEls.values()].find((a) => name.test(a.localName)));
    const x = category ?? loose(/^(cat|date)Ax$/);
    const y = own.find((a) => a !== category && a.localName === 'valAx') ?? loose(/^valAx$/);
    const key = `${x ? val(x, 'axId') : ''}|${y ? val(y, 'axId') : ''}`;
    const known = groups.findIndex((g) => g.key === key);
    if (known >= 0) return known;
    if (groups.length === 2) {
      c.simplified = true;
      return 1;
    }
    const xType = type === 'scatter' || type === 'bubble' ? 'value' : x?.localName === 'dateAx' ? 'date' : 'category';
    return groups.push({ key, axes: { category: parseAxis(x, xType, c), value: parseAxis(y, 'value', c) } }) - 1;
  };
  const groupIndex = plots.map(({ el, type }) => (type === 'pie' || type === 'doughnut' ? undefined : groupOf(el, type)));

  const firstAxis = groups[0]?.axes.category ?? { type: 'category' };
  const { labels: categories, dates, code: dateCode } = parseCategories(plots, firstAxis, boolVal(space, 'date1904') ?? false, c);
  for (const { axes } of groups) {
    if (axes.category.type === 'date' && dates) Object.assign(axes.category, { dates, numberFormat: dateCode });
  }

  const series: ChartSeries[] = [];
  const formatted = plots.map(({ el, type }, i): ChartPlot => {
    const parsed = children(el, 'ser')
      .map((ser) => ({ order: numVal(ser, 'order') ?? 0, ...parseSeries(ser, type, c, categories) }))
      .sort((a, b) => a.order - b.order);
    return {
      ...parsePlot(el, type, c),
      ...(groupIndex[i] ? { axes: groupIndex[i] } : {}),
      series: parsed.map(({ data, format, idx }) => {
        const index = series.push(data) - 1;
        return { index, ...(idx !== index && idx >= 0 ? { autoColor: idx } : {}), ...format };
      }),
    };
  });
  // An axis with no format of its own shows numbers as its first series does.
  groups.forEach(({ axes }, g) => {
    const mine = formatted.filter((p) => (p.axes ?? 0) === g);
    if (axes.value.numberFormat || mine.some((p) => p.grouping === 'percentStacked')) return;
    const code = mine.flatMap((p) => p.series).find((s) => s.numberFormat)?.numberFormat;
    if (code) axes.value.numberFormat = code;
  });

  const old = formatted.find((p) => p.type === 'bar') ?? formatted[0];
  const data: ChartElement['data'] = compact<ChartElement['data']>({
    kind: old.horizontal ? 'bar' : KINDS[old.type],
    grouping: old.grouping,
    categories,
    series,
  });

  const titleEl = child(chart, 'title');
  const title = titleEl && parseTitle(titleEl, c);
  // One series gives the chart its name, unless the title was deleted.
  const single = series.length === 1 ? series[0].name : undefined;
  const content = title
    ? title.content || single || 'Chart Title'
    : boolVal(chart, 'autoTitleDeleted') === false ? single : undefined;
  if (content) data.title = content;

  const legendEl = child(chart, 'legend');
  // `none` rather than nothing, for which older clients draw one.
  data.legend = legendEl ? (LEGEND_POS.get(val(legendEl, 'legendPos') ?? 'r') ?? 'right') : 'none';
  if (groups[0]?.axes.value.gridlines) data.showGridlines = true;

  const area = parsePaint(space, c);
  const at = parseManualLayout(plotArea);
  const layout = child(plotArea, 'layout');
  const manual = layout && child(layout, 'manualLayout');
  const plotPaint = compact({
    ...parsePaint(plotArea, c),
    at,
    inner: (at && val(manual, 'layoutTarget') === 'inner') || undefined,
  });
  const blanks = val(chart, 'dispBlanksAs');
  data.format = writeChartFormat(compact<ChartFormat>({
    plots: formatted,
    axes: groups.map((g) => g.axes),
    text: space && parseText(child(space, 'txPr'), c),
    title: title && Object.keys(title.title).length > 0 ? title.title : undefined,
    legend: legendEl && parseLegend(legendEl, c),
    area: Object.keys(area).length > 0 ? area : undefined,
    plotArea: Object.keys(plotPaint).length > 0 ? plotPaint : undefined,
    blanks: blanks === 'zero' || blanks === 'span' ? blanks : undefined,
  }));
  if (c.simplified) ctx.report.chartsSimplified++;
  return data;
}

/**
 * Grey placeholder rect for a `<p:graphicFrame>` this importer can't
 * paint natively — an unsupported chart plot family, a missing/malformed
 * chart part, or (via `shape.ts`'s dispatcher) a non-chart, non-table
 * graphicData kind such as chartex, a diagram/SmartArt, or an OLE object.
 * Exported so `shape.ts` can reuse the exact same rect rather than
 * duplicating the literal.
 */
export function graphicFramePlaceholder(
  graphicFrame: Element,
  ctx: SlideParseContext,
): SlideElement {
  const xfrm = parseXfrm(child(graphicFrame, 'xfrm'), ctx.scale);
  return {
    id: generateId(),
    type: 'shape',
    frame: xfrm,
    data: {
      kind: 'rect',
      fill: { kind: 'srgb', value: '#E6E6E6' },
      stroke: { color: { kind: 'srgb', value: '#B0B0B0' }, width: 1 },
    },
  };
}

/**
 * Parse a `<p:graphicFrame>` whose `graphicData@uri` is the chart URI.
 * Resolves `<c:chart r:id>` → `ppt/charts/chartN.xml`, maps it, and
 * positions the resulting ChartElement with the frame's xfrm. Falls back
 * to the picture the file has for it (`fallback`), or else a placeholder, when
 * the part is missing or the plot family is unsupported; both are reported.
 */
export async function parseChartFrame(
  graphicFrame: Element,
  ctx: SlideParseContext,
  fallback?: () => Promise<SlideElement[]>,
): Promise<SlideElement[]> {
  const unsupported = async (): Promise<SlideElement[]> => {
    ctx.report.unsupportedCharts++;
    const picture = (await fallback?.()) ?? [];
    return picture.length > 0 ? picture : [graphicFramePlaceholder(graphicFrame, ctx)];
  };
  const chartRef = descendant(graphicFrame, 'chart');
  // Match image.ts's `parseBlipFill` technique: try the namespace-aware
  // lookup first so a deck that binds the relationships namespace to a
  // prefix other than the conventional `r:` still resolves, then fall
  // back to the literal `r:id` (and bare `id`) attribute names.
  const rid = chartRef
    ? chartRef.getAttributeNS(NS.R, 'id') ||
      attr(chartRef, 'r:id') ||
      attr(chartRef, 'id') ||
      undefined
    : undefined;
  const rel = rid ? ctx.rels.get(rid) : undefined;
  if (!rel) return unsupported();
  const partPath = resolveRelsTarget(ctx.slidePartPath, rel.target);
  // A missing part, malformed XML (parseXml throws on `<parsererror>`),
  // or any other unexpected failure while reading/mapping the chart part
  // must not abort the whole import — fall back to the same placeholder
  // path used for a missing/unsupported part.
  let data: ChartElement['data'] | undefined;
  try {
    const xml = await ctx.archive.readText(partPath);
    data = xml ? parseChartXml(parseXml(xml), ctx) : undefined;
  } catch {
    data = undefined;
  }
  if (!data) return unsupported();
  const xfrm = parseXfrm(child(graphicFrame, 'xfrm'), ctx.scale);
  const alt = readAltText(graphicFrame);
  if (alt) data.alt = alt;
  ctx.report.importedCharts++;
  return [{ id: generateId(), type: 'chart', frame: xfrm, data }];
}
