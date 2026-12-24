import { attr, attrBool, child, children, descendant } from './xml';
import type { SlideParseContext } from './shape';
import { emuToStrokePx } from './geometry';
import { chartContext, KINDS, LINE_WIDTH, oneOf, parseLines, parsePaint, parseText, richText, type ChartBlips, type ChartContext } from './chart';
import {
  autoChartColor,
  compact,
  DISPLAY_UNITS,
  EX_PLOT_TYPES,
  MAX_CHART_POINTS,
  MAX_LEVELS,
  LABEL_POSITIONS,
  TICK_MARKS,
  writeChartFormat,
  type ChartAxis,
  type ChartBins,
  type ChartFormat,
  type ChartLabels,
  type ChartLevel,
  type ChartPlot,
  type ChartPlotType,
  type ChartPoint,
  type ChartSeriesFormat,
  type ChartTitle,
} from '../../model/chart';
import type { ChartElement, ChartSeries, Stroke } from '../../model/element';
import { representativeColor, type ThemeColor } from '../../model/theme';

export const CHARTEX_URI = 'http://schemas.microsoft.com/office/drawing/2014/chartex';

/**
 * The 2014 charts: waterfall, funnel, treemap, sunburst, box and whisker,
 * histogram and Pareto ([MS-ODRAWXML] 2.24). A region map needs the borders of
 * the regions, which no file has: the caller shows the picture beside it.
 */

const number = (el: Element | undefined, name: string): number | undefined => {
  const raw = el && attr(el, name)?.trim();
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

/** `val` of an element, which the schema writes as its text and Office as an attribute. */
const valueOf = (el: Element | undefined): string | undefined => el && (attr(el, 'val') ?? el.textContent?.trim() ?? undefined);

/**
 * What the chart style of Office 2013 gives the parts a file says nothing
 * about, which is most of them: these charts are stored without their look.
 */
const GREY: ThemeColor = { kind: 'role', role: 'text', lumMod: 0.65, lumOff: 0.35 };
const hairline = (c: ChartContext): Stroke => ({
  color: { kind: 'role', role: 'text', lumMod: 0.15, lumOff: 0.85 }, width: emuToStrokePx(LINE_WIDTH, c.ctx.scale),
});

const some = <T>(list: T[]): T[] | undefined => (list.length > 0 ? list : undefined);

/** The points of a `<cx:lvl>`; an index past any chart is dropped, not allocated for. */
function readLevel(lvl: Element | undefined): (string | undefined)[] {
  if (!lvl) return [];
  const points = children(lvl, 'pt');
  const max = Math.min(MAX_CHART_POINTS, Math.max(points.length, 4096));
  const out: (string | undefined)[] = [];
  const grow = (length: number) => {
    while (out.length < length) out.push(undefined);
  };
  points.forEach((pt, i) => {
    const idx = number(pt, 'idx') ?? i;
    if (!Number.isInteger(idx) || idx < 0 || idx >= max) return;
    grow(idx + 1);
    out[idx] = pt.textContent ?? '';
  });
  const count = number(lvl, 'ptCount') ?? 0;
  if (count <= max) grow(count);
  return out;
}

/** Where the name of an outer level changes. */
function toLevel(names: (string | undefined)[]): ChartLevel {
  let last: string | undefined;
  return names.flatMap((label, index) => {
    if (label === undefined || label === last) return [];
    last = label;
    return [{ index, label }];
  });
}

function textOf(tx: Element | undefined): string | undefined {
  if (!tx) return undefined;
  const rich = child(tx, 'rich');
  if (rich) return richText(rich) || undefined;
  const data = child(tx, 'txData');
  return (data && child(data, 'v')?.textContent?.trim()) || undefined;
}

function parseTitle(el: Element, c: ChartContext): ChartTitle {
  const tx = child(el, 'tx');
  return compact<ChartTitle>({
    ...parsePaint(el, c),
    text: parseText((tx && child(tx, 'rich')) ?? child(el, 'txPr'), c),
    overlay: attrBool(el, 'overlay') || undefined,
  });
}

function parseLabels(el: Element | undefined, c: ChartContext): ChartLabels | undefined {
  if (!el) return undefined;
  const shown = child(el, 'visibility');
  const numFmt = child(el, 'numFmt');
  return compact<ChartLabels>({
    ...parsePaint(el, c),
    value: shown ? attrBool(shown, 'value') : true,
    category: shown && attrBool(shown, 'categoryName'),
    series: shown && attrBool(shown, 'seriesName'),
    separator: child(el, 'separator')?.textContent ?? undefined,
    position: oneOf(attr(el, 'pos'), LABEL_POSITIONS),
    numberFormat: numFmt && attrBool(numFmt, 'sourceLinked') !== true ? attr(numFmt, 'formatCode') : undefined,
    text: parseText(child(el, 'txPr'), c),
  });
}

function parseAxis(el: Element | undefined, type: 'category' | 'value', c: ChartContext): ChartAxis {
  if (!el) return { type, ...(type === 'value' ? { hidden: true } : {}) };
  const scaling = child(el, 'valScaling');
  const title = child(el, 'title');
  const numFmt = child(el, 'numFmt');
  const units = child(el, 'units');
  const unit = units && attr(units, 'unit');
  const unitsLabel = units && child(units, 'unitsLabel');
  const marks = (name: string) => {
    const ticks = child(el, name);
    return ticks && oneOf(attr(ticks, 'type') ?? 'out', TICK_MARKS);
  };
  const minor = marks('minorTickMarks');
  const lines = (name: string) => {
    const grid = child(el, name);
    return grid && (child(grid, 'spPr') ? parseLines(grid, c) : hairline(c));
  };
  return compact<ChartAxis>({
    type,
    hidden: attrBool(el, 'hidden') || undefined,
    // `auto` is no number.
    min: number(scaling, 'min'),
    max: number(scaling, 'max'),
    majorUnit: number(scaling, 'majorUnit'),
    minorUnit: number(scaling, 'minorUnit'),
    tickMarks: marks('majorTickMarks') ?? 'none',
    minorTickMarks: minor === 'none' ? undefined : minor,
    tickLabels: child(el, 'tickLabels') ? undefined : 'none',
    displayUnit: DISPLAY_UNITS.get(unit),
    unitLabel: unitsLabel && DISPLAY_UNITS.has(unit) ? compact({ ...parseTitle(unitsLabel, c), content: textOf(child(unitsLabel, 'tx')) }) : undefined,
    numberFormat: numFmt && attrBool(numFmt, 'sourceLinked') !== true
      ? attr(numFmt, 'formatCode')
      : unit === 'percentage' ? '0%' : undefined,
    text: parseText(child(el, 'txPr'), c),
    line: child(el, 'spPr') ? parsePaint(el, c).line : type === 'value' ? null : hairline(c),
    gridlines: lines('majorGridlines'),
    minorGridlines: lines('minorGridlines'),
    title: title && { ...parseTitle(title, c), content: textOf(child(title, 'tx')) ?? 'Axis Title' },
  });
}

function parseBins(el: Element | undefined): ChartBins | undefined {
  if (!el) return undefined;
  const size = Number(valueOf(child(el, 'binSize')) || NaN);
  const count = Number(valueOf(child(el, 'binCount')) || NaN);
  const limit = (name: string) => (attr(el, name) === 'auto' ? 'auto' : number(el, name));
  return compact<ChartBins>({
    size: size > 0 ? size : undefined,
    count: count >= 1 ? Math.round(count) : undefined,
    underflow: limit('underflow'),
    overflow: limit('overflow'),
    closedLeft: attr(el, 'intervalClosed') === 'l' || undefined,
  });
}

const LAYOUTS = new Map<string | undefined, ChartPlotType>([
  ...EX_PLOT_TYPES.map((t): [string, ChartPlotType] => [t, t]),
  ['clusteredColumn', 'histogram'],
]);

/** The chart of a `chartExN.xml`, or `undefined` for one we do not draw. */
export function parseChartExXml(doc: Document, ctx: SlideParseContext, blips?: ChartBlips): ChartElement['data'] | undefined {
  const c = chartContext(ctx, blips);
  const space = child(doc, 'chartSpace');
  const chart = space && child(space, 'chart');
  const plotArea = chart && child(chart, 'plotArea');
  const region = plotArea && child(plotArea, 'plotAreaRegion');
  const chartData = space && child(space, 'chartData');
  if (!space || !chart || !plotArea || !region || !chartData) return undefined;

  const all = children(region, 'series').filter((s) => attrBool(s, 'hidden') !== true);
  const paretoEl = all.find((s) => attr(s, 'layoutId') === 'paretoLine');
  const own = all.filter((s) => s !== paretoEl);
  const layout = own[0] && attr(own[0], 'layoutId');
  const type = LAYOUTS.get(layout);
  if (!type || own.some((s) => attr(s, 'layoutId') !== layout)) return undefined;
  // Only boxes stand beside each other; of the others Office shows one series.
  const shown = type === 'boxWhisker' ? own : own.slice(0, 1);

  const dataOf = (ser: Element): Element | undefined => {
    const id = valueOf(child(ser, 'dataId'));
    const list = children(chartData, 'data');
    return list.find((d) => attr(d, 'id') === id) ?? list[0];
  };
  const first = dataOf(shown[0]);
  const words = first && children(first, 'strDim').find((d) => (attr(d, 'type') ?? 'cat') === 'cat');
  const levels = words ? children(words, 'lvl').slice(0, 1 + MAX_LEVELS).map(readLevel) : [];

  const series: ChartSeries[] = [];
  const formats = shown.map((ser, index): ChartSeriesFormat => {
    const el = dataOf(ser);
    const numbers = el && children(el, 'numDim')[0];
    const lvl = numbers && child(numbers, 'lvl');
    const paint = parsePaint(ser, c, autoChartColor(index));
    const color = paint.fill ? representativeColor(paint.fill) : undefined;
    if (paint.fill && paint.fill.kind !== 'gradient' && !paint.fill.paint) delete paint.fill;
    series.push(compact<ChartSeries>({
      name: textOf(child(ser, 'tx')),
      values: readLevel(lvl).map((v) => {
        const n = v?.trim() ? Number(v) : NaN;
        return Number.isFinite(n) ? n : null;
      }),
      color,
    }));
    const points = new Map<number, ChartPoint>();
    const point = (from: Element, more: Omit<ChartPoint, 'index'>) => {
      const i = number(from, 'idx');
      if (i === undefined || !Number.isInteger(i) || i < 0 || i >= MAX_CHART_POINTS) return;
      points.set(i, { ...(points.get(i) ?? { index: i }), ...more });
    };
    for (const p of children(ser, 'dataPt')) point(p, parsePaint(p, c));
    const labels = child(ser, 'dataLabels');
    for (const l of labels ? children(labels, 'dataLabel') : []) point(l, { labels: parseLabels(l, c) });
    for (const l of labels ? children(labels, 'dataLabelHidden') : []) point(l, { labels: { hidden: true } });
    return compact<ChartSeriesFormat>({
      index, ...paint,
      labels: parseLabels(labels, c),
      points: some([...points.values()]),
      numberFormat: lvl && attr(lvl, 'formatCode'),
    });
  });
  if (series.every((s) => s.values.length === 0)) return undefined;

  const pr = child(shown[0], 'layoutPr');
  const visible = pr && child(pr, 'visibility');
  const flag = (name: string) => visible && attrBool(visible, name);
  const subtotals = pr && child(pr, 'subtotals');
  const statistics = pr && child(pr, 'statistics');
  const parents = pr && child(pr, 'parentLabelLayout');
  const tree = type === 'treemap' || type === 'sunburst';

  const axes = children(plotArea, 'axis');
  const categoryAxis = axes.find((a) => child(a, 'catScaling'));
  const lineAxis = valueOf(paretoEl && child(paretoEl, 'axisId'));
  const second = paretoEl && (axes.find((a) => attr(a, 'id') === lineAxis && a !== categoryAxis) ?? axes.find((a) => attr(descendant(a, 'units') ?? a, 'unit') === 'percentage'));
  const valueAxis = axes.find((a) => a !== categoryAxis && a !== second);
  const gapWidth = number(categoryAxis && child(categoryAxis, 'catScaling'), 'gapWidth');

  const plot = compact<ChartPlot>({
    type,
    // A ratio here, percent in the classic charts.
    gapWidth: gapWidth === undefined ? undefined : gapWidth * 100,
    totals: type === 'waterfall' && subtotals
      ? some(children(subtotals, 'idx').flatMap((i) => number(i, 'val') ?? []))
      : undefined,
    connectors: type === 'waterfall' ? flag('connectorLines') : undefined,
    levels: tree ? some(levels.slice(1).map(toLevel)) : undefined,
    parentLabels: type === 'treemap' && parents ? oneOf(attr(parents, 'val'), ['none', 'overlapping', 'banner'] as const) : undefined,
    inclusive: (type === 'boxWhisker' && statistics && attr(statistics, 'quartileMethod') === 'inclusive') || undefined,
    meanLine: type === 'boxWhisker' ? flag('meanLine') : undefined,
    meanMarker: type === 'boxWhisker' ? flag('meanMarker') : undefined,
    outliers: type === 'boxWhisker' ? flag('outliers') : undefined,
    innerPoints: type === 'boxWhisker' ? flag('nonoutliers') : undefined,
    bins: type === 'histogram' ? parseBins(pr && child(pr, 'binning')) : undefined,
    byCategory: (type === 'histogram' && !!pr && !!child(pr, 'aggregation')) || undefined,
    pareto: paretoEl && type === 'histogram' ? compact({ line: parsePaint(paretoEl, c, autoChartColor(1)).line }) : undefined,
    series: formats,
  });

  const data: ChartElement['data'] = compact<ChartElement['data']>({
    kind: KINDS[type],
    categories: (levels[0] ?? []).map((n) => n ?? ''),
    series,
  });
  const title = child(chart, 'title');
  if (title) data.title = textOf(child(title, 'tx')) ?? (series.length === 1 ? series[0].name : undefined) ?? 'Chart Title';
  const legend = child(chart, 'legend');
  const sides = { t: 'top', b: 'bottom', l: 'left', r: 'right' } as const;
  data.legend = legend ? sides[oneOf(attr(legend, 'pos'), ['t', 'b', 'l', 'r']) ?? 'r'] : 'none';

  const value = parseAxis(valueAxis, 'value', c);
  if (value.gridlines) data.showGridlines = true;
  // The values' own format is what an axis of them shows; a histogram counts.
  if (!value.numberFormat && type !== 'histogram' && formats[0].numberFormat) value.numberFormat = formats[0].numberFormat;
  const titleLook = title && parseTitle(title, c);
  if (titleLook) titleLook.text = { bold: false, ...titleLook.text };
  const legendLook = legend && compact({
    ...parsePaint(legend, c),
    text: parseText(child(legend, 'txPr'), c),
    overlay: attrBool(legend, 'overlay') || undefined,
    corner: attr(legend, 'align') === 'min' || undefined,
  });
  const area = parsePaint(space, c);
  const surface = child(region, 'plotSurface');
  const plotPaint = { ...parsePaint(plotArea, c), ...parsePaint(surface, c) };
  const nonEmpty = <T extends object>(o: T | undefined): T | undefined => (o && Object.keys(o).length > 0 ? o : undefined);
  data.format = writeChartFormat(compact<ChartFormat>({
    plots: [plot],
    axes: tree ? [] : [
      { category: parseAxis(categoryAxis, 'category', c), value },
      ...(plot.pareto ? [{ category: { type: 'category' as const, hidden: true }, value: parseAxis(second, 'value', c) }] : []),
    ],
    text: { color: GREY, ...parseText(child(space, 'txPr'), c) },
    title: nonEmpty(titleLook),
    legend: nonEmpty(legendLook),
    area: nonEmpty(area),
    plotArea: nonEmpty(plotPaint),
  }));
  if (c.pictures.length > 0) data.pictures = c.pictures;
  return data;
}
