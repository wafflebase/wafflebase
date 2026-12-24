import type { ChartElement, Stroke } from './element';
import { isColor, readPaint } from './paint';
import { isPresetDash } from './stroke-dash';
import type { ColorRole, Fill, ThemeColor, ThemeFont } from './theme';

/**
 * How an imported chart looks: everything `ChartElement.data` does not say.
 *
 * It is stored as ONE JSON string (`data.format`). A chart has a few hundred
 * formatting values, each of which would be a CRDT node with its own metadata,
 * and nothing edits them one by one. The numbers, names, categories and plain
 * series colors stay in `data`, which is what older clients read: they draw
 * the chart as they always did and carry the string along.
 *
 * No DOM here: the server's preview and the PPTX exporter read it too.
 */

/** Text properties; an absent one is inherited from the chart's own text. */
export interface ChartText {
  /** Points. */
  size?: number;
  bold?: boolean;
  italic?: boolean;
  color?: ThemeColor;
  /** Absent ⇒ the theme's body font. */
  font?: ThemeFont;
  /** Degrees clockwise. */
  rotation?: number;
}

/** A box's paint. Absent ⇒ automatic, `null` ⇒ none. */
export interface ChartPaint {
  fill?: Fill | null;
  line?: Stroke | null;
}

/** A place in the chart, in shares of its width and height. */
export interface ChartRect {
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export const LABEL_POSITIONS = ['bestFit', 'b', 'ctr', 'inBase', 'inEnd', 'l', 'outEnd', 'r', 't'] as const;
export type ChartLabelPosition = (typeof LABEL_POSITIONS)[number];

export interface ChartLabels extends ChartPaint {
  hidden?: boolean;
  value?: boolean;
  category?: boolean;
  series?: boolean;
  percent?: boolean;
  size?: boolean;
  separator?: string;
  position?: ChartLabelPosition;
  numberFormat?: string;
  text?: ChartText;
  /** Typed over one point's label. */
  custom?: string;
  /** Moved by hand: shares of the chart, from where it would stand. */
  offset?: ChartRect;
}

export const MARKER_SYMBOLS = [
  'none', 'auto', 'circle', 'dash', 'diamond', 'dot', 'plus', 'square', 'star', 'triangle', 'x',
] as const;
export interface ChartMarker extends ChartPaint {
  symbol: (typeof MARKER_SYMBOLS)[number];
  /** Points. */
  size?: number;
}

export interface ChartPoint extends ChartPaint {
  index: number;
  /** Percent of the radius. */
  explosion?: number;
  marker?: ChartMarker;
  labels?: ChartLabels;
}

export interface ChartSeriesFormat extends ChartPaint {
  /** Index into `data.series`, which holds the name, values and plain color. */
  index: number;
  /** Which automatic color it takes, when not its own index. */
  autoColor?: number;
  /** Horizontal values of a scatter or bubble series. */
  x?: (number | null)[];
  sizes?: (number | null)[];
  smooth?: boolean;
  /** Paint negative bars white. */
  invertNegative?: boolean;
  explosion?: number;
  marker?: ChartMarker;
  labels?: ChartLabels;
  points?: ChartPoint[];
  /** Number format of the values. */
  numberFormat?: string;
}

export const PLOT_TYPES = ['bar', 'line', 'area', 'pie', 'doughnut', 'scatter', 'bubble', 'radar'] as const;
export type ChartPlotType = (typeof PLOT_TYPES)[number];

export interface ChartPlot {
  type: ChartPlotType;
  /** Index into {@link ChartFormat.axes}; absent for pies and doughnuts. */
  axes?: number;
  horizontal?: boolean;
  grouping?: 'clustered' | 'stacked' | 'percentStacked' | 'standard';
  /** One color per point, when the plot has a single series. */
  varyColors?: boolean;
  /** Percent of a bar's width. Absent ⇒ 150. */
  gapWidth?: number;
  /** Percent of a bar's width. Absent ⇒ 0. */
  overlap?: number;
  /** Percent of the doughnut's radius. */
  holeSize?: number;
  /** Degrees clockwise from the top. */
  firstAngle?: number;
  /** Show automatic markers on the series that name none. */
  markers?: boolean;
  /** Fill the polygons of a radar plot. */
  filled?: boolean;
  /** Percent. */
  bubbleScale?: number;
  /** `sizes` are diameters rather than areas. */
  sizeIsWidth?: boolean;
  showNegativeBubbles?: boolean;
  labels?: ChartLabels;
  series: ChartSeriesFormat[];
}

export const TICK_MARKS = ['none', 'in', 'out', 'cross'] as const;
export interface ChartAxis {
  type: 'category' | 'date' | 'value';
  /** Not drawn, but it still scales the plot. */
  hidden?: boolean;
  min?: number;
  max?: number;
  majorUnit?: number;
  logBase?: number;
  reversed?: boolean;
  /** Where it meets the other axis. Absent ⇒ at zero, or the closest to it. */
  crosses?: 'min' | 'max' | number;
  /** Value axes: whether they stand between two categories or on one. */
  between?: boolean;
  tickMarks?: (typeof TICK_MARKS)[number];
  tickLabels?: 'low' | 'high' | 'none';
  /** Categories per label. Absent ⇒ as many as fit. */
  labelInterval?: number;
  /** Date axes: the date of each category, as an Excel serial number. */
  dates?: number[];
  dateUnit?: 'days' | 'months' | 'years';
  /** Labels show the value divided by this. */
  displayUnit?: number;
  numberFormat?: string;
  text?: ChartText;
  line?: Stroke | null;
  gridlines?: Stroke;
  title?: ChartTitle & { content: string };
}

export interface ChartTitle extends ChartPaint {
  text?: ChartText;
  /** The plot does not make room for it. */
  overlay?: boolean;
  at?: ChartRect;
}

export interface ChartLegend extends ChartPaint {
  text?: ChartText;
  overlay?: boolean;
  at?: ChartRect;
  /** At the top of the right side rather than its middle. */
  corner?: boolean;
  /** Entries that are not listed. */
  hidden?: number[];
}

export interface ChartFormat {
  plots: ChartPlot[];
  /** The horizontal and vertical axis of each group: primary, secondary. */
  axes: { category: ChartAxis; value: ChartAxis }[];
  text?: ChartText;
  title?: ChartTitle;
  legend?: ChartLegend;
  area?: ChartPaint;
  plotArea?: ChartPaint & { at?: ChartRect; /** `at` excludes the axis labels. */ inner?: boolean };
  /** How missing values are drawn. Absent ⇒ as a gap. */
  blanks?: 'zero' | 'span';
}

/** Numbers past this are dropped: sums of them must stay finite. */
const MAX_NUMBER = 1e300;
/** Excel's own limits are 255 series and 32,000 points in a series. */
export const MAX_CHART_SERIES = 255;
export const MAX_CHART_POINTS = 32_000;
/** All points of one chart, which bounds what painting it can cost. */
const MAX_TOTAL_POINTS = 60_000;
const MAX_TEXT_LENGTH = 1_000;
/** Far more than an imported chart of the largest size takes. */
const MAX_FORMAT_LENGTH = 4_000_000;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

/** A finite number within bounds, else `undefined`. */
const num = (v: unknown, min = -MAX_NUMBER, max = MAX_NUMBER): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_NUMBER
    ? Math.max(min, Math.min(max, v))
    : undefined;
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const str = (v: unknown): string | undefined =>
  typeof v === 'string' ? v.slice(0, MAX_TEXT_LENGTH) : undefined;
const oneOf = <T extends string>(v: unknown, values: readonly T[]): T | undefined =>
  values.find((x) => x === v);
const list = <T>(v: unknown, max: number, read: (x: unknown) => T | undefined): T[] =>
  Array.isArray(v) ? v.slice(0, max).flatMap((x) => read(x) ?? []) : [];
const values = (v: unknown, max = MAX_CHART_POINTS): (number | null)[] =>
  Array.isArray(v) ? v.slice(0, max).map((x) => num(x) ?? null) : [];

/** `o` without its undefined entries, which would not survive JSON. */
export function compact<T extends object>(o: T): T {
  for (const key of Object.keys(o) as (keyof T)[]) if (o[key] === undefined) delete o[key];
  return o;
}

function readFill(v: unknown): Fill | null | undefined {
  if (v === null) return null;
  if (!isObject(v)) return undefined;
  if (v.kind === 'gradient') {
    const paint = readPaint({ paint: v });
    return paint?.kind === 'gradient' ? paint : undefined;
  }
  return isColor(v) ? (v as Fill) : undefined;
}

function readStroke(v: unknown): Stroke | null | undefined {
  if (v === null) return null;
  if (!isObject(v) || !isColor(v.color)) return undefined;
  const dash = str(v.dash);
  return compact<Stroke>({
    color: v.color,
    width: num(v.width, 0, 1000) ?? 1,
    dash: isPresetDash(dash) ? dash : undefined,
    cap: oneOf(v.cap, ['round', 'square']),
    join: oneOf(v.join, ['miter', 'bevel']),
  });
}

const readBox = (v: Json): ChartPaint => ({ fill: readFill(v.fill), line: readStroke(v.line) });

function readText(v: unknown): ChartText | undefined {
  if (!isObject(v)) return undefined;
  const font = isObject(v.font) ? v.font : {};
  const family = str(font.family);
  const role = oneOf(font.role, ['heading', 'body']);
  return compact<ChartText>({
    size: num(v.size, 1, 400),
    bold: bool(v.bold),
    italic: bool(v.italic),
    color: isColor(v.color) ? v.color : undefined,
    font: family ? { kind: 'family', family } : role && { kind: 'role', role },
    rotation: num(v.rotation, -90, 90),
  });
}

function readRect(v: unknown): ChartRect | undefined {
  if (!isObject(v)) return undefined;
  const share = (x: unknown) => num(x, -1, 2);
  return compact({ x: share(v.x), y: share(v.y), w: share(v.w), h: share(v.h) });
}

function readLabels(v: unknown): ChartLabels | undefined {
  if (!isObject(v)) return undefined;
  return compact<ChartLabels>({
    ...readBox(v),
    hidden: bool(v.hidden),
    value: bool(v.value),
    category: bool(v.category),
    series: bool(v.series),
    percent: bool(v.percent),
    size: bool(v.size),
    separator: str(v.separator),
    position: oneOf(v.position, LABEL_POSITIONS),
    numberFormat: str(v.numberFormat),
    text: readText(v.text),
    custom: str(v.custom),
    offset: readRect(v.offset),
  });
}

function readMarker(v: unknown): ChartMarker | undefined {
  if (!isObject(v)) return undefined;
  const symbol = oneOf(v.symbol, MARKER_SYMBOLS) ?? 'auto';
  // `ST_MarkerSize`.
  return compact<ChartMarker>({ ...readBox(v), symbol, size: num(v.size, 2, 72) });
}

const index = (v: unknown, max: number): number | undefined =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) < max ? (v as number) : undefined;

function readPoint(v: unknown): ChartPoint | undefined {
  if (!isObject(v)) return undefined;
  const i = index(v.index, MAX_CHART_POINTS);
  if (i === undefined) return undefined;
  return compact<ChartPoint>({
    ...readBox(v),
    index: i,
    explosion: num(v.explosion, 0, 400),
    marker: readMarker(v.marker),
    labels: readLabels(v.labels),
  });
}

function readSeries(v: unknown): ChartSeriesFormat | undefined {
  if (!isObject(v)) return undefined;
  const i = index(v.index, MAX_CHART_SERIES);
  if (i === undefined) return undefined;
  const points = list(v.points, MAX_CHART_POINTS, readPoint);
  return compact<ChartSeriesFormat>({
    ...readBox(v),
    index: i,
    autoColor: index(v.autoColor, 100_000),
    x: Array.isArray(v.x) ? values(v.x) : undefined,
    sizes: Array.isArray(v.sizes) ? values(v.sizes) : undefined,
    smooth: bool(v.smooth),
    invertNegative: bool(v.invertNegative),
    explosion: num(v.explosion, 0, 400),
    marker: readMarker(v.marker),
    labels: readLabels(v.labels),
    points: points.length ? points : undefined,
    numberFormat: str(v.numberFormat),
  });
}

function readAxis(v: unknown): ChartAxis {
  const o = isObject(v) ? v : {};
  const title = isObject(o.title) ? { ...readTitle(o.title), content: str(o.title.content) ?? '' } : undefined;
  const [min, max, majorUnit] = [num(o.min), num(o.max), num(o.majorUnit)];
  const ordered = min === undefined || max === undefined || min < max;
  return compact<ChartAxis>({
    type: oneOf(o.type, ['category', 'date', 'value']) ?? 'value',
    hidden: bool(o.hidden),
    min: ordered ? min : undefined,
    max: ordered ? max : undefined,
    majorUnit: majorUnit !== undefined && majorUnit > 0 ? majorUnit : undefined,
    // `ST_LogBase`.
    logBase: num(o.logBase, 2, 1000),
    reversed: bool(o.reversed),
    crosses: oneOf<'min' | 'max'>(o.crosses, ['min', 'max']) ?? num(o.crosses),
    between: bool(o.between),
    tickMarks: oneOf(o.tickMarks, TICK_MARKS),
    tickLabels: oneOf(o.tickLabels, ['low', 'high', 'none']),
    labelInterval: index(o.labelInterval, MAX_CHART_POINTS) || undefined,
    dates: Array.isArray(o.dates) ? values(o.dates).map((d) => d ?? 0) : undefined,
    dateUnit: oneOf(o.dateUnit, ['days', 'months', 'years']),
    displayUnit: num(o.displayUnit, 1e-15, 1e15),
    numberFormat: str(o.numberFormat),
    text: readText(o.text),
    line: readStroke(o.line),
    gridlines: readStroke(o.gridlines) ?? undefined,
    title,
  });
}

function readTitle(v: unknown): ChartTitle | undefined {
  if (!isObject(v)) return undefined;
  return compact<ChartTitle>({
    ...readBox(v),
    text: readText(v.text),
    overlay: bool(v.overlay),
    at: readRect(v.at),
  });
}

function readLegend(v: unknown): ChartLegend | undefined {
  if (!isObject(v)) return undefined;
  const hidden = list(v.hidden, MAX_CHART_POINTS, (x) => index(x, MAX_CHART_POINTS));
  return compact<ChartLegend>({
    ...readTitle(v),
    corner: bool(v.corner),
    hidden: hidden.length ? hidden : undefined,
  });
}

function readPlot(v: unknown): ChartPlot | undefined {
  if (!isObject(v)) return undefined;
  const type = oneOf(v.type, PLOT_TYPES);
  if (!type) return undefined;
  return compact<ChartPlot>({
    type,
    axes: index(v.axes, 2),
    horizontal: bool(v.horizontal),
    grouping: oneOf(v.grouping, ['clustered', 'stacked', 'percentStacked', 'standard']),
    varyColors: bool(v.varyColors),
    // `ST_GapAmount`, `ST_Overlap`, `ST_HoleSize`, `ST_BubbleScale`.
    gapWidth: num(v.gapWidth, 0, 500),
    overlap: num(v.overlap, -100, 100),
    holeSize: num(v.holeSize, 1, 90),
    firstAngle: num(v.firstAngle, 0, 360),
    markers: bool(v.markers),
    filled: bool(v.filled),
    bubbleScale: num(v.bubbleScale, 0, 300),
    sizeIsWidth: bool(v.sizeIsWidth),
    showNegativeBubbles: bool(v.showNegativeBubbles),
    labels: readLabels(v.labels),
    series: list(v.series, MAX_CHART_SERIES, readSeries),
  });
}

/** `data.format` checked field by field, as peers can store anything there. */
export function readChartFormat(raw: unknown): ChartFormat | undefined {
  if (typeof raw !== 'string' || raw.length > MAX_FORMAT_LENGTH) return undefined;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isObject(v)) return undefined;
  // One group of each kind at most: more would only be drawn over each other.
  const plots = list(v.plots, 16, readPlot);
  if (plots.length === 0) return undefined;
  const axes = list(v.axes, 2, (g) =>
    isObject(g) ? { category: readAxis(g.category), value: { ...readAxis(g.value), type: 'value' as const } } : undefined,
  );
  // Each series is drawn once, so that painting stays in proportion to the data.
  const seen = new Set<number>();
  for (const plot of plots) {
    plot.series = plot.series.filter((s) => !seen.has(s.index) && seen.add(s.index));
    if (plot.type !== 'pie' && plot.type !== 'doughnut' && !axes[plot.axes ?? 0]) return undefined;
  }
  return compact<ChartFormat>({
    plots,
    axes,
    text: readText(v.text),
    title: readTitle(v.title),
    legend: readLegend(v.legend),
    area: isObject(v.area) ? compact(readBox(v.area)) : undefined,
    plotArea: isObject(v.plotArea)
      ? compact({ ...readBox(v.plotArea), at: readRect(v.plotArea.at), inner: bool(v.plotArea.inner) })
      : undefined,
    blanks: oneOf(v.blanks, ['zero', 'span']),
  });
}

export function writeChartFormat(format: ChartFormat): string {
  return JSON.stringify(format);
}

/**
 * `data` with every field its painters dereference in place, and no more
 * points than one chart may cost. A well-formed chart comes back equal.
 */
export function readChartData(data: ChartElement['data']): ChartElement['data'] {
  const series = Array.isArray(data.series) ? data.series.slice(0, MAX_CHART_SERIES) : [];
  const perSeries = Math.min(MAX_CHART_POINTS, Math.floor(MAX_TOTAL_POINTS / Math.max(1, series.length)));
  return {
    ...data,
    title: str(data.title),
    // Without `format`, saying nothing about the legend means one when it helps.
    legend: data.legend ?? (!data.format && series.length > 1 ? 'bottom' : undefined),
    categories: (Array.isArray(data.categories) ? data.categories : [])
      .slice(0, perSeries)
      .map((c) => str(c) ?? (typeof c === 'number' ? String(c) : '')),
    series: series.map((s) =>
      compact({
        name: str(s?.name),
        values: values(s?.values, perSeries),
        color: isColor(s?.color) || isCssColor(s?.color) ? s.color : undefined,
      }),
    ),
  };
}

/** What is known of the look of a chart without `data.format`. */
export function plainFormat(data: ChartElement['data']): ChartFormat {
  const round = data.kind === 'pie';
  const type: ChartPlotType = data.kind === 'column' || data.kind === 'bar' ? 'bar'
    : data.kind === 'line' || data.kind === 'area' ? data.kind : 'pie';
  const stacked = data.grouping === 'stacked' || data.grouping === 'percentStacked';
  const line: Stroke = { color: { kind: 'role', role: 'backgroundAlt' }, width: 1 };
  return {
    plots: [
      compact<ChartPlot>({
        type,
        horizontal: data.kind === 'bar' || undefined,
        grouping: data.grouping,
        varyColors: round || undefined,
        overlap: type === 'bar' && stacked ? 100 : undefined,
        series: data.series.map((_, index) => ({ index })),
      }),
    ],
    axes: round
      ? []
      : [{ category: { type: 'category' }, value: { type: 'value', ...(data.showGridlines ? { gridlines: line } : {}) } }],
  };
}

/**
 * The format to lay `data` out by; `undefined` leaves a chart that names none
 * to the plain painter. That one only draws upright bars, so horizontal ones
 * are laid out by what is known of them.
 */
export function chartLook(data: ChartElement['data']): ChartFormat | undefined {
  return readChartFormat(data.format) ?? (data.kind === 'bar' ? plainFormat(data) : undefined);
}

/** Looser than `isColor`: a chart from the content API may name any CSS color. */
const isCssColor = (c: unknown): c is ThemeColor =>
  isObject(c) && c.kind === 'srgb' && typeof c.value === 'string';

/** Lightness changes of each further round through the accents, as Office cycles them. */
const ROUNDS: readonly { lumMod?: number; lumOff?: number }[] = [
  {}, { lumMod: 0.6 }, { lumMod: 0.8, lumOff: 0.2 }, { lumMod: 0.8 }, { lumMod: 0.6, lumOff: 0.4 },
  { lumMod: 0.5 }, { lumMod: 0.7, lumOff: 0.3 }, { lumMod: 0.7 }, { lumMod: 0.5, lumOff: 0.5 },
];

/** Color of the `i`th series, or point, that has none of its own. */
export function autoChartColor(i: number): ThemeColor {
  const role = `accent${(i % 6) + 1}` as ColorRole;
  return { kind: 'role', role, ...ROUNDS[Math.floor(i / 6) % ROUNDS.length] };
}

/** Points; ECMA-376 leaves it to the application, and Office uses 10. */
export const CHART_TEXT_SIZE = 10;

/** `text` over what it inherits. */
export function inheritText(base: ChartText | undefined, text: ChartText | undefined): ChartText {
  return { ...base, rotation: undefined, ...text };
}

/** A chart title: bold and a fifth larger than the chart's own text, or 18 pt. */
export function titleText(chart: ChartText | undefined, title: ChartText | undefined): ChartText {
  return inheritText(
    { ...chart, size: chart?.size ? chart.size * 1.2 : 18, bold: chart?.bold ?? true },
    title,
  );
}

/** Every distinct text style `data` is painted in, with the characters drawn. */
export function* chartTexts(raw: ChartElement['data']): Generator<ChartText & { content: string }> {
  const format = readChartFormat(raw.format);
  if (!format) return;
  const data = readChartData(raw);
  const names = [...data.categories, ...data.series.map((s) => s.name ?? '')].join('');
  const digits = '0123456789.,-+%$()/: EADFJMNOSabceghilnoprstuvy';
  const custom = (labels: (ChartLabels | undefined)[]) => labels.map((l) => l?.custom ?? '').join('');
  yield { ...format.text, content: names + digits };
  if (data.title) yield { ...titleText(format.text, format.title?.text), content: data.title };
  if (format.legend?.text) yield { ...inheritText(format.text, format.legend.text), content: names };
  for (const axis of format.axes.flatMap((g) => [g.category, g.value])) {
    if (axis.text) yield { ...inheritText(format.text, axis.text), content: names + digits };
    if (axis.title) yield { ...axisTitleText(format.text, axis.title.text), content: axis.title.content };
  }
  for (const plot of format.plots) {
    for (const s of plot.series) {
      const labels = [plot.labels, s.labels, ...(s.points ?? []).map((p) => p.labels)];
      let style: ChartText = format.text ?? {};
      for (const l of labels) {
        if (!l) continue;
        style = inheritText(style, l.text);
        yield { ...style, content: names + digits + custom(labels) };
      }
    }
  }
}

/** An axis title: the chart's own text in bold. */
export function axisTitleText(chart: ChartText | undefined, title: ChartText | undefined): ChartText {
  return inheritText({ ...chart, bold: chart?.bold ?? true }, title);
}
