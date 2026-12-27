import type { ChartElement, Stroke } from './element';
import { isColor, readPaint } from './paint';
import type { Picture, PictureFill } from './picture';
import { isPresetDash } from './stroke-dash';
import type { ColorRole, Fill, PaintedColor, ThemeColor, ThemeFont } from './theme';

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
  /** How a picture `fill` lies on bars, areas, walls and markers. */
  picture?: ChartPicture;
}

/** `<c:pictureOptions>`, and the size it goes by. */
export interface ChartPicture {
  /** Repeated at its own proportions, or once per `unit` of the axis. Absent ⇒ stretched. */
  stack?: 'stack' | 'scale';
  unit?: number;
  /** Its own size in slide px. */
  w?: number;
  h?: number;
  /** Faces of a 3-D bar it is not on. */
  front?: false;
  sides?: false;
  end?: false;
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
  /** From a slice to a label far outside it. Absent ⇒ none. */
  leaderLines?: Stroke;
}

export const MARKER_SYMBOLS = [
  'none', 'auto', 'circle', 'dash', 'diamond', 'dot', 'picture', 'plus', 'square', 'star', 'triangle', 'x',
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

export const TREND_TYPES = ['linear', 'log', 'exp', 'power', 'poly', 'movingAvg'] as const;
export interface ChartTrendline {
  type: (typeof TREND_TYPES)[number];
  /** Absent ⇒ named after its type and series. */
  name?: string;
  line?: Stroke | null;
  /** Of a polynomial. Absent ⇒ 2. */
  order?: number;
  /** Points of a moving average. Absent ⇒ 2. */
  period?: number;
  /** How far it goes on past the last and before the first point. */
  forward?: number;
  backward?: number;
  intercept?: number;
  equation?: boolean;
  rSquared?: boolean;
  /** The look and place of the equation; `custom` is typed over it. */
  label?: ChartLabels;
}

export const ERROR_AMOUNTS = ['cust', 'fixedVal', 'percentage', 'stdDev', 'stdErr'] as const;
export interface ChartErrorBars {
  /** Absent ⇒ along the value axis. */
  direction?: 'x' | 'y';
  /** Absent ⇒ both. */
  sides?: 'plus' | 'minus';
  amount: (typeof ERROR_AMOUNTS)[number];
  value?: number;
  /** Lengths per point, for `cust`. */
  plus?: (number | null)[];
  minus?: (number | null)[];
  noEndCap?: boolean;
  line?: Stroke | null;
}

/** Solids a 3-D bar is drawn as; the `ToMax` ones taper towards the largest value. */
export const BAR_SHAPES = ['box', 'cone', 'coneToMax', 'cylinder', 'pyramid', 'pyramidToMax'] as const;
export type ChartBarShape = (typeof BAR_SHAPES)[number];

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
  trendlines?: ChartTrendline[];
  errorBars?: ChartErrorBars[];
  shape?: ChartBarShape;
}

/** Kinds of the 2014 `chartex` part. The others are of the classic one. */
export const EX_PLOT_TYPES = ['waterfall', 'funnel', 'treemap', 'sunburst', 'boxWhisker', 'histogram'] as const;
export const PLOT_TYPES = [
  'bar', 'line', 'area', 'pie', 'doughnut', 'scatter', 'bubble', 'radar', 'surface', ...EX_PLOT_TYPES,
] as const;
export type ChartPlotType = (typeof PLOT_TYPES)[number];

/** Whether a plot stands on a category and a value axis. */
export const hasAxes = (type: ChartPlotType): boolean =>
  type !== 'pie' && type !== 'doughnut' && type !== 'treemap' && type !== 'sunburst';

/**
 * An outer level of a hierarchy of categories: where each group starts. The
 * innermost level is `data.categories`.
 */
export type ChartLevel = { index: number; label: string }[];

/** Classes of a histogram. Without a size or a count, both are automatic. */
export interface ChartBins {
  size?: number;
  count?: number;
  /** Everything up to, or past, these goes into one class. `auto` ⇒ three deviations from the mean. */
  underflow?: number | 'auto';
  overflow?: number | 'auto';
  /** Classes hold their lower limit rather than their upper one. */
  closedLeft?: boolean;
}

export const SPLIT_TYPES = ['cust', 'percent', 'pos', 'val'] as const;
/** The second pie, or bar, that shows some slices of the first ↔ `<c:ofPieChart>`. */
export interface ChartSecondPie {
  kind: 'pie' | 'bar';
  /** Which points it has: `points`, shares or values below `at`, or the last `at`. Absent ⇒ the last third. */
  split?: (typeof SPLIT_TYPES)[number];
  at?: number;
  points?: number[];
  /** Percent of the first. Absent ⇒ 75. */
  size?: number;
}

export interface ChartPlot {
  type: ChartPlotType;
  /** Index into {@link ChartFormat.axes}; absent for pies and doughnuts. */
  axes?: number;
  horizontal?: boolean;
  grouping?: 'clustered' | 'stacked' | 'percentStacked' | 'standard';
  /** One color per point, when the plot has a single series. */
  varyColors?: boolean;
  /** Percent of a bar's width, or of the mean width of a pie and its second one. Absent ⇒ 150. */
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
  /** Lines of a stock chart: open (optional), high, low, close. */
  stock?: boolean;
  /** From the topmost point of a category to the axis. */
  dropLines?: Stroke;
  /** Between the highest and the lowest point of a category. */
  highLowLines?: Stroke;
  /** Between the first and the last series of a category. */
  upDownBars?: { gapWidth?: number; up?: ChartPaint; down?: ChartPaint };
  /** Between the ends of stacked bars, or a pie and its second one. */
  seriesLines?: Stroke;
  second?: ChartSecondPie;
  /** Drawn in three dimensions, as `ChartFormat.view3d` says. */
  solid?: boolean;
  /** Percent of a bar's depth. Absent ⇒ 150. */
  gapDepth?: number;
  shape?: ChartBarShape;
  /** A surface without its faces. */
  wireframe?: boolean;
  /** Paint of the bands of a surface that have their own. */
  bands?: (ChartPaint & { index: number })[];
  /** Waterfall: points that are totals, and whether bars are joined. */
  totals?: number[];
  connectors?: boolean;
  /** Treemap and sunburst: outer levels, the nearest to the leaves first. */
  levels?: ChartLevel[];
  parentLabels?: 'none' | 'overlapping' | 'banner';
  /** Box and whisker. Quartiles leave out the median unless `inclusive`. */
  inclusive?: boolean;
  meanLine?: boolean;
  meanMarker?: boolean;
  outliers?: boolean;
  innerPoints?: boolean;
  /** Histogram: classes of values, or one bar per category. */
  bins?: ChartBins;
  byCategory?: boolean;
  /** Bars from high to low, under a line of their running share on axis group 1. */
  pareto?: { line?: Stroke | null };
  labels?: ChartLabels;
  series: ChartSeriesFormat[];
}

export const isStacked = (p: ChartPlot): boolean => p.grouping === 'stacked' || p.grouping === 'percentStacked';

/** Whether the series of a plot stand behind each other, along a third axis. */
export function isDeep(p: ChartPlot): boolean {
  if (p.type === 'surface') return true;
  if (!p.solid) return false;
  return p.type === 'line' || (p.type === 'area' && !isStacked(p)) || (p.type === 'bar' && p.grouping === 'standard');
}

export const TICK_MARKS = ['none', 'in', 'out', 'cross'] as const;
export interface ChartAxis {
  type: 'category' | 'date' | 'value' | 'series';
  /** Not drawn, but it still scales the plot. */
  hidden?: boolean;
  min?: number;
  max?: number;
  majorUnit?: number;
  minorUnit?: number;
  logBase?: number;
  reversed?: boolean;
  /** Where it meets the other axis. Absent ⇒ at zero, or the closest to it. */
  crosses?: 'min' | 'max' | number;
  /** Value axes: whether they stand between two categories or on one. */
  between?: boolean;
  tickMarks?: (typeof TICK_MARKS)[number];
  minorTickMarks?: (typeof TICK_MARKS)[number];
  tickLabels?: 'low' | 'high' | 'none';
  /** Categories per label. Absent ⇒ as many as fit. */
  labelInterval?: number;
  /** Outer levels of the categories, the nearest to the innermost first. */
  levels?: ChartLevel[];
  /** Every level in one line of text instead of below each other. */
  flatLevels?: boolean;
  /** Date axes: the date of each category, as an Excel serial number. */
  dates?: number[];
  dateUnit?: 'days' | 'months' | 'years';
  /** Labels show the value divided by this. */
  displayUnit?: number;
  /** Says so beside the axis. Without `content`, by the name of the unit. */
  unitLabel?: ChartTitle & { content?: string };
  numberFormat?: string;
  text?: ChartText;
  line?: Stroke | null;
  gridlines?: Stroke;
  minorGridlines?: Stroke;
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

/** How a chart with depth is looked at; the ranges are those of `CT_View3D`. */
export interface ChartView3D {
  /** Degrees the chart is tilted and turned. */
  rotX?: number;
  rotY?: number;
  /** Axes stay at right angles, and depth is a slant. Absent ⇒ in perspective. */
  rightAngles?: boolean;
  /** Twice the angle of view in degrees, as Office stores it. Absent ⇒ 30. */
  perspective?: number;
  /** Percent of the width. Absent height ⇒ as fits. */
  height?: number;
  depth?: number;
}

/** The values as a table under the plot. */
export interface ChartTable extends ChartPaint {
  text?: ChartText;
  horizontal?: boolean;
  vertical?: boolean;
  outline?: boolean;
  /** Legend keys before the names of the series. */
  keys?: boolean;
}

export interface ChartAxes {
  category: ChartAxis;
  value: ChartAxis;
  /** Names the series along the depth of a 3-D or surface chart. */
  depth?: ChartAxis;
}

export interface ChartFormat {
  plots: ChartPlot[];
  /** The horizontal and vertical axis of each group: primary, secondary. */
  axes: ChartAxes[];
  view3d?: ChartView3D;
  floor?: ChartPaint;
  sideWall?: ChartPaint;
  backWall?: ChartPaint;
  table?: ChartTable;
  text?: ChartText;
  title?: ChartTitle;
  legend?: ChartLegend;
  area?: ChartPaint;
  plotArea?: ChartPaint & { at?: ChartRect; /** `at` excludes the axis labels. */ inner?: boolean };
  /** How missing values are drawn. Absent ⇒ as a gap. */
  blanks?: 'zero' | 'span';
  /** Further rounds through the accents are shades and tints of them, see {@link autoChartColor}. */
  shades?: boolean;
}

/** Numbers past this are dropped: sums of them must stay finite. */
const MAX_NUMBER = 1e300;
/** Excel's own limits are 255 series and 32,000 points in a series. */
export const MAX_CHART_SERIES = 255;
export const MAX_CHART_POINTS = 32_000;
/** All points of one chart, which bounds what painting it can cost. */
const MAX_TOTAL_POINTS = 60_000;
const MAX_TEXT_LENGTH = 1_000;
/** Levels of a hierarchy of categories; no axis has room for more. */
export const MAX_LEVELS = 8;
/** Classes of a histogram, past which its bars are thinner than a pixel. */
export const MAX_BINS = 1_000;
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
  Array.isArray(v) ? v.slice(0, max).map(read).filter((x) => x !== undefined) : [];
const values = (v: unknown, max = MAX_CHART_POINTS): (number | null)[] =>
  Array.isArray(v) ? v.slice(0, max).map((x) => num(x) ?? null) : [];

/** `o` without its undefined entries, which would not survive JSON. */
export function compact<T extends object>(o: T): T {
  for (const key of Object.keys(o) as (keyof T)[]) if (o[key] === undefined) delete o[key];
  return o;
}

/** A fill that is `data.pictures[at]`, over the color for those who do not know it. */
export const pictureRef = (base: ThemeColor, at: number): PaintedColor =>
  ({ ...base, paint: { kind: 'picture', at } as unknown as PictureFill });

/** `data.pictures` of the chart {@link readChartFormat} is reading. */
let listed: readonly unknown[] = [];

function readFill(v: unknown): Fill | null | undefined {
  if (v === null) return null;
  if (!isObject(v)) return undefined;
  if (v.kind === 'gradient') {
    const paint = readPaint({ paint: v });
    return paint?.kind === 'gradient' ? paint : undefined;
  }
  if (!isColor(v)) return undefined;
  const { paint, ...color } = v as ThemeColor & { paint?: unknown };
  if (!isObject(paint) || paint.kind !== 'picture') return v as Fill;
  // Only a listed one: `picturesOf` knows of no other, so no exporter could load it.
  const picture = Number.isInteger(paint.at) ? listed[paint.at as number] : undefined;
  return isObject(picture) ? { ...color, paint: { ...(picture as Picture), kind: 'picture' } } : color;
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

const readBox = (v: Json): ChartPaint => ({ fill: readFill(v.fill), line: readStroke(v.line), picture: readOptions(v.picture) });

function readOptions(v: unknown): ChartPicture | undefined {
  if (!isObject(v)) return undefined;
  const above = (x: unknown) => num(x, 0) || undefined;
  const off = (x: unknown) => (x === false ? false : undefined);
  const out = compact<ChartPicture>({
    stack: oneOf(v.stack, ['stack', 'scale']),
    unit: above(v.unit), w: above(v.w), h: above(v.h),
    front: off(v.front), sides: off(v.sides), end: off(v.end),
  });
  return Object.keys(out).length > 0 ? out : undefined;
}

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
    leaderLines: readStroke(v.leaderLines) ?? undefined,
  });
}

function readMarker(v: unknown): ChartMarker | undefined {
  if (!isObject(v)) return undefined;
  const symbol = oneOf(v.symbol, MARKER_SYMBOLS) ?? 'auto';
  // `ST_MarkerSize`.
  return compact<ChartMarker>({ ...readBox(v), symbol, size: num(v.size, 2, 72) });
}

/** An integer within bounds. */
const whole = (v: unknown, min: number, max: number): number | undefined => {
  const n = num(v, min, max);
  return n === undefined ? undefined : Math.round(n);
};
const some = <T>(v: T[]): T[] | undefined => (v.length ? v : undefined);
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

/** `ST_Order` is 2 to 6. Excel shows no more trend lines than anyone can tell apart. */
const MAX_TRENDLINES = 10;

function readTrendline(v: unknown): ChartTrendline | undefined {
  const type = isObject(v) ? oneOf(v.type, TREND_TYPES) : undefined;
  if (!isObject(v) || !type) return undefined;
  return compact<ChartTrendline>({
    type,
    name: str(v.name),
    line: readStroke(v.line),
    order: whole(v.order, 2, 6),
    period: whole(v.period, 2, MAX_CHART_POINTS),
    forward: num(v.forward, 0),
    backward: num(v.backward, 0),
    intercept: num(v.intercept),
    equation: bool(v.equation),
    rSquared: bool(v.rSquared),
    label: readLabels(v.label),
  });
}

function readErrorBars(v: unknown): ChartErrorBars | undefined {
  const amount = isObject(v) ? oneOf(v.amount, ERROR_AMOUNTS) : undefined;
  if (!isObject(v) || !amount) return undefined;
  return compact<ChartErrorBars>({
    direction: oneOf(v.direction, ['x', 'y']),
    sides: oneOf(v.sides, ['plus', 'minus']),
    amount,
    value: num(v.value, 0),
    plus: Array.isArray(v.plus) ? values(v.plus) : undefined,
    minus: Array.isArray(v.minus) ? values(v.minus) : undefined,
    noEndCap: bool(v.noEndCap),
    line: readStroke(v.line),
  });
}

function readLevels(v: unknown): ChartLevel[] | undefined {
  const levels = list(v, MAX_LEVELS, (level) => {
    let last = -1;
    return list(level, MAX_CHART_POINTS, (g) => {
      const i = isObject(g) ? index(g.index, MAX_CHART_POINTS) : undefined;
      if (!isObject(g) || i === undefined || i <= last) return undefined;
      last = i;
      return { index: i, label: str(g.label) ?? '' };
    });
  });
  return levels.length ? levels : undefined;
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
    trendlines: some(list(v.trendlines, MAX_TRENDLINES, readTrendline)),
    // One of each direction.
    errorBars: some(list(v.errorBars, 2, readErrorBars)),
    shape: oneOf(v.shape, BAR_SHAPES),
  });
}

function readAxis(v: unknown): ChartAxis {
  const o = isObject(v) ? v : {};
  const title = isObject(o.title) ? { ...readTitle(o.title), content: str(o.title.content) ?? '' } : undefined;
  const [min, max] = [num(o.min), num(o.max)];
  const unit = (x: unknown) => ((num(x) ?? 0) > 0 ? num(x) : undefined);
  const ordered = min === undefined || max === undefined || min < max;
  return compact<ChartAxis>({
    type: oneOf(o.type, ['category', 'date', 'value', 'series']) ?? 'value',
    hidden: bool(o.hidden),
    min: ordered ? min : undefined,
    max: ordered ? max : undefined,
    majorUnit: unit(o.majorUnit),
    minorUnit: unit(o.minorUnit),
    // `ST_LogBase`.
    logBase: num(o.logBase, 2, 1000),
    reversed: bool(o.reversed),
    crosses: oneOf<'min' | 'max'>(o.crosses, ['min', 'max']) ?? num(o.crosses),
    between: bool(o.between),
    tickMarks: oneOf(o.tickMarks, TICK_MARKS),
    minorTickMarks: oneOf(o.minorTickMarks, TICK_MARKS),
    tickLabels: oneOf(o.tickLabels, ['low', 'high', 'none']),
    labelInterval: index(o.labelInterval, MAX_CHART_POINTS) || undefined,
    levels: readLevels(o.levels),
    flatLevels: bool(o.flatLevels),
    dates: Array.isArray(o.dates) ? values(o.dates).map((d) => d ?? 0) : undefined,
    dateUnit: oneOf(o.dateUnit, ['days', 'months', 'years']),
    displayUnit: num(o.displayUnit, 1e-15, 1e15),
    unitLabel: isObject(o.unitLabel) ? compact({ ...readTitle(o.unitLabel), content: str(o.unitLabel.content) }) : undefined,
    numberFormat: str(o.numberFormat),
    text: readText(o.text),
    line: readStroke(o.line),
    gridlines: readStroke(o.gridlines) ?? undefined,
    minorGridlines: readStroke(o.minorGridlines) ?? undefined,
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

function readUpDown(v: unknown): ChartPlot['upDownBars'] {
  if (!isObject(v)) return undefined;
  const paint = (x: unknown) => (isObject(x) ? compact(readBox(x)) : undefined);
  return compact({ gapWidth: num(v.gapWidth, 0, 500), up: paint(v.up), down: paint(v.down) });
}

function readBins(v: unknown): ChartBins | undefined {
  if (!isObject(v)) return undefined;
  const size = num(v.size);
  return compact<ChartBins>({
    size: size !== undefined && size > 0 ? size : undefined,
    count: whole(v.count, 1, MAX_BINS),
    underflow: oneOf<'auto'>(v.underflow, ['auto']) ?? num(v.underflow),
    overflow: oneOf<'auto'>(v.overflow, ['auto']) ?? num(v.overflow),
    closedLeft: bool(v.closedLeft),
  });
}

function readSecond(v: unknown): ChartSecondPie | undefined {
  const kind = isObject(v) ? oneOf(v.kind, ['pie', 'bar']) : undefined;
  if (!isObject(v) || !kind) return undefined;
  return compact<ChartSecondPie>({
    kind,
    split: oneOf(v.split, SPLIT_TYPES),
    at: num(v.at),
    points: some(list(v.points, MAX_CHART_POINTS, (x) => index(x, MAX_CHART_POINTS))),
    // `ST_SecondPieSize`.
    size: num(v.size, 5, 200),
  });
}

function readView(v: unknown): ChartView3D | undefined {
  if (!isObject(v)) return undefined;
  return compact<ChartView3D>({
    rotX: num(v.rotX, -90, 90),
    rotY: num(v.rotY, 0, 360),
    rightAngles: bool(v.rightAngles),
    perspective: num(v.perspective, 0, 240),
    height: num(v.height, 5, 500),
    depth: num(v.depth, 20, 2000),
  });
}

function readTable(v: unknown): ChartTable | undefined {
  if (!isObject(v)) return undefined;
  return compact<ChartTable>({
    ...readBox(v),
    text: readText(v.text),
    horizontal: bool(v.horizontal),
    vertical: bool(v.vertical),
    outline: bool(v.outline),
    keys: bool(v.keys),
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
    stock: bool(v.stock),
    dropLines: readStroke(v.dropLines) ?? undefined,
    highLowLines: readStroke(v.highLowLines) ?? undefined,
    upDownBars: readUpDown(v.upDownBars),
    seriesLines: readStroke(v.seriesLines) ?? undefined,
    second: type === 'pie' ? readSecond(v.second) : undefined,
    solid: bool(v.solid),
    gapDepth: num(v.gapDepth, 0, 500),
    shape: oneOf(v.shape, BAR_SHAPES),
    wireframe: bool(v.wireframe),
    bands: some(list(v.bands, 500, (b) => {
      const i = isObject(b) ? index(b.index, 500) : undefined;
      return i === undefined ? undefined : compact({ index: i, ...readBox(b as Json) });
    })),
    totals: some(list(v.totals, MAX_CHART_POINTS, (x) => index(x, MAX_CHART_POINTS))),
    connectors: bool(v.connectors),
    levels: readLevels(v.levels),
    parentLabels: oneOf(v.parentLabels, ['none', 'overlapping', 'banner']),
    inclusive: bool(v.inclusive),
    meanLine: bool(v.meanLine),
    meanMarker: bool(v.meanMarker),
    outliers: bool(v.outliers),
    innerPoints: bool(v.innerPoints),
    bins: readBins(v.bins),
    byCategory: bool(v.byCategory),
    pareto: isObject(v.pareto) ? compact({ line: readStroke(v.pareto.line) }) : undefined,
    labels: readLabels(v.labels),
    series: list(v.series, MAX_CHART_SERIES, readSeries),
  });
}

/** `data.format` checked field by field, as peers can store anything there. */
export function readChartFormat(raw: unknown, pictures?: ChartElement['data']['pictures']): ChartFormat | undefined {
  if (typeof raw !== 'string' || raw.length > MAX_FORMAT_LENGTH) return undefined;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isObject(v)) return undefined;
  listed = Array.isArray(pictures) ? pictures : [];
  // One group of each kind at most: more would only be drawn over each other.
  const plots = list(v.plots, 16, readPlot);
  if (plots.length === 0) return undefined;
  const axes = list(v.axes, 2, (g) =>
    isObject(g)
      ? compact<ChartAxes>({
          category: readAxis(g.category),
          value: { ...readAxis(g.value), type: 'value' },
          depth: isObject(g.depth) ? { ...readAxis(g.depth), type: 'series' } : undefined,
        })
      : undefined,
  );
  // Each series is drawn once, so that painting stays in proportion to the data.
  const seen = new Set<number>();
  for (const plot of plots) {
    plot.series = plot.series.filter((s) => !seen.has(s.index) && seen.add(s.index));
    if (hasAxes(plot.type) && !axes[plot.axes ?? 0]) return undefined;
  }
  const paint = (x: unknown) => (isObject(x) ? compact(readBox(x)) : undefined);
  return compact<ChartFormat>({
    plots,
    axes,
    view3d: readView(v.view3d),
    floor: paint(v.floor),
    sideWall: paint(v.sideWall),
    backWall: paint(v.backWall),
    table: readTable(v.table),
    text: readText(v.text),
    title: readTitle(v.title),
    legend: readLegend(v.legend),
    area: paint(v.area),
    plotArea: isObject(v.plotArea)
      ? compact({ ...readBox(v.plotArea), at: readRect(v.plotArea.at), inner: bool(v.plotArea.inner) })
      : undefined,
    blanks: oneOf(v.blanks, ['zero', 'span']),
    shades: v.shades === true || undefined,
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
  return readChartFormat(data.format, data.pictures) ?? (data.kind === 'bar' ? plainFormat(data) : undefined);
}

/** Looser than `isColor`: a chart from the content API may name any CSS color. */
const isCssColor = (c: unknown): c is ThemeColor =>
  isObject(c) && c.kind === 'srgb' && typeof c.value === 'string';

/** Lightness changes of each further round through the accents, as Office cycles them. */
const ROUNDS: readonly { lumMod?: number; lumOff?: number }[] = [
  {}, { lumMod: 0.6 }, { lumMod: 0.8, lumOff: 0.2 }, { lumMod: 0.8 }, { lumMod: 0.6, lumOff: 0.4 },
  { lumMod: 0.5 }, { lumMod: 0.7, lumOff: 0.3 }, { lumMod: 0.7 }, { lumMod: 0.5, lumOff: 0.5 },
];

/** How far the first and the last shade of the accents are from them at most. */
const SHADE_RANGE = 0.7;

/**
 * Color of the `i`th series, or point, that has none of its own. A chart
 * without a palette of its own (`ChartFormat.shades`) takes chart style 2,
 * where `of` says how many share the colors: Office spreads the rounds through
 * the accents evenly from dark to light.
 */
export function autoChartColor(i: number, of?: number): ThemeColor {
  const role = `accent${(i % 6) + 1}` as ColorRole;
  if (of !== undefined) {
    const rounds = Math.floor(of / 6) + 1;
    const at = (2 * (Math.floor(i / 6) + 1)) / (rounds + 1) - 1;
    const keep = Math.round((1 - SHADE_RANGE * Math.abs(at)) * 100_000);
    return Math.abs(at) < 1e-9 ? { kind: 'role', role } : { kind: 'role', role, mods: `${at < 0 ? 'shade' : 'tint'} ${keep}` };
  }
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
  // Names of groups, trend lines and their equations are in the chart's text or near it.
  const words = [
    ...format.axes.flatMap((g) => g.category.levels ?? []),
    ...format.plots.flatMap((p) => p.levels ?? []),
  ].flat().map((g) => g.label);
  const trends = format.plots.flatMap((p) => p.series.flatMap((s) => s.trendlines ?? []));
  const math = trends.length > 0 ? 'yxelnR²()[]=' : '';
  words.push(math, ...trends.map((t) => `${t.name ?? t.type}${t.label?.custom ?? ''}`));
  yield { ...format.text, content: names + digits + words.join('') };
  for (const t of trends) if (t.label?.text) yield { ...inheritText(format.text, t.label.text), content: digits + math + (t.label.custom ?? '') };
  if (format.table?.text) yield { ...inheritText(format.text, format.table.text), content: names + digits };
  if (data.title) yield { ...titleText(format.text, format.title?.text), content: data.title };
  if (format.legend?.text) yield { ...inheritText(format.text, format.legend.text), content: names };
  for (const axis of format.axes.flatMap((g) => [g.category, g.value, ...(g.depth ? [g.depth] : [])])) {
    if (axis.text) yield { ...inheritText(format.text, axis.text), content: names + digits + words.join('') };
    if (axis.title) yield { ...axisTitleText(format.text, axis.title.text), content: axis.title.content };
    if (axis.unitLabel) yield { ...axisTitleText(format.text, axis.unitLabel.text), content: axis.unitLabel.content ?? digits };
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

/** `ST_BuiltInUnit`. */
export const DISPLAY_UNITS = new Map<string | undefined, number>([
  ['hundreds', 1e2], ['thousands', 1e3], ['tenThousands', 1e4], ['hundredThousands', 1e5], ['millions', 1e6],
  ['tenMillions', 1e7], ['hundredMillions', 1e8], ['billions', 1e9], ['trillions', 1e12],
]);

export const displayUnitName = (unit: number | undefined): string | undefined =>
  [...DISPLAY_UNITS].find(([, v]) => v === unit)?.[0];
