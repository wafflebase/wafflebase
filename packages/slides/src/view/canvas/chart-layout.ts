import type { ChartElement, FreeformCommand, Stroke } from '../../model/element';
import {
  autoChartColor,
  axisTitleText,
  CHART_TEXT_SIZE,
  displayUnitName,
  inheritText,
  isStacked,
  titleText,
  type ChartAxis,
  type ChartFormat,
  type ChartLabels,
  type ChartMarker,
  type ChartPaint,
  type ChartPlot,
  type ChartPoint,
  type ChartSeriesFormat,
  type ChartText,
} from '../../model/chart';
import { formatNumber } from '../../model/chart-number-format';
import { shadeFill } from '../../model/paint';
import { readPicture, type PictureTile } from '../../model/picture';
import { representativeColor, resolveFont, type Fill, type Theme, type ThemeColor } from '../../model/theme';
import { categoryScale, keepsUnit, minorTicks, valueScale, type Scale } from './chart-scale';
import { drawBoxes } from './chart-boxes';
import { drawDeep, drawDeepPie, surfaceBands } from './chart-deep';
import { drawOfPie } from './chart-of-pie';
import { drawExtras, drawRanges, extraRange, trendEntries } from './chart-extras';
import { branchEntries, drawSunburst, drawTreemap } from './chart-hierarchy';
import { lowerChart } from './chart-lower';
import { markBounds } from './chart-regions';
import { slidesCanvasMessages } from './messages';

/**
 * A chart as a list of paths and texts, in element-local px, bottom first.
 * The canvas and the server's SVG preview both paint this list, so there is
 * one chart layout; it touches no DOM and measures text through `measure`.
 *
 * What a file states (sizes, colors, limits, layouts) is taken from it. The
 * room an automatic layout leaves around things is not specified anywhere:
 * those shares are the constants below, all relative to the text size.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Matrix = readonly [number, number, number, number, number, number];

export interface TextStyle {
  px: number;
  bold: boolean;
  italic: boolean;
  family: string;
  color: ThemeColor;
}

export type ChartMark =
  | {
      kind: 'path';
      path: FreeformCommand[];
      fill?: Fill;
      line?: Stroke;
      box: Rect;
      clip?: Rect;
      /** Where `path` and `box` are, as in CSS `matrix()`: the slanted face a picture lies on. */
      matrix?: Matrix;
    }
  | {
      kind: 'text';
      text: string;
      /** The start, middle or end of the text, on its vertical middle. */
      x: number;
      y: number;
      align: 'left' | 'center' | 'right';
      /** Degrees clockwise about `(x, y)`. */
      rotation?: number;
      style: TextStyle;
    };

export interface ChartEnv {
  theme: Theme;
  /** Canvas px per point. */
  pxPerPt: number;
  measure: (text: string, style: TextStyle) => number;
  /**
   * A host's own formatting of axis ticks and data labels. `undefined` leaves
   * a value to its Excel format code.
   */
  number?: (value: number, code: string | undefined) => string | undefined;
  /** Leave out data labels that would cover an earlier one. Office draws them all. */
  sparseLabels?: boolean;
  /** Told where each value of a flat bar, line, area, scatter, pie or doughnut plot is drawn. */
  onPoint?: (hit: ChartHit) => void;
  /** Told where each part of the chart is drawn, from the back to the front. */
  onRegion?: (region: ChartRegion) => void;
}

/** A part of a chart that can be pointed at. Lines and slices are in `ChartHit`. */
export interface ChartRegion {
  part: 'title' | 'legend' | 'legendEntry' | 'axis' | 'axisTitle' | 'plot' | 'bar' | 'label';
  /**
   * Canvas px, around what is drawn, turned text included. Of an axis: its
   * labels and its line, or the labels alone when they are not next to it.
   * Of a bar without a length: a box without one.
   */
  box: Rect;
  /** Of an axis and its title: which group, and which of its two axes. */
  axis?: { group: number; side: 'category' | 'value' };
  /**
   * Of a bar, a label and a legend entry: indexes into `data.series` and its
   * values. The entry of a trend line has the series it belongs to.
   */
  series?: number;
  point?: number;
}

export interface LegendEntry {
  label: string;
  paint: (at: Rect) => void;
  wide: boolean;
  /** What it stands for, when that is a series or a point. */
  of?: { series: number; point?: number };
}

/** Where one value is, for whatever answers to the pointer. */
export interface ChartHit {
  /** Indexes into `data.series` and its values. */
  series: number;
  point: number;
  /** The point itself, or the far end of a bar at the middle of its category. */
  x: number;
  y: number;
  /** The plot it is in, between the axes. */
  plot: Rect;
  /** Of a pie or doughnut; angles in radians, clockwise from the right. */
  slice?: { cx: number; cy: number; inner: number; outer: number; start: number; sweep: number };
}

export const LINE_HEIGHT = 1.2;
/** Room around titles, the legend and the plot, in ems of the chart's text. */
const GAP = 0.6;
/** Between an axis and its labels, and a point and its label, in ems. */
export const LABEL_GAP = 0.4;
/** Length of a tick mark, in ems. */
const TICK = 0.3;
const MAX_LABEL_LINES = 3;
/** Steps of an automatic value axis, however long it is. */
export const MAX_STEPS = 10;
/** Most of the chart that axis labels or a legend may take. */
const MAX_LABEL_SHARE = 0.4;
/** More labels than this are never legible. */
export const MAX_LABELS = 2_000;

/** Office's automatic axis lines and gridlines: 0.75 pt, text color at 75% tint. */
export const AXIS_COLOR: ThemeColor = { kind: 'role', role: 'text', mods: 'tint 75000' };
/** Office's automatic line series are 2.25 pt wide, with 7 pt markers. */
const SERIES_LINE_PT = 2.25;
const MARKER_PT = 7;
const AUTO_SYMBOLS = ['diamond', 'square', 'triangle', 'x', 'star', 'circle', 'plus', 'dot', 'dash'] as const;

const WHITE: ThemeColor = { kind: 'srgb', value: '#FFFFFF' };
export const sum = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0);
export const largest = (v: readonly number[], floor = 0): number => v.reduce((a, b) => Math.max(a, b), floor);

const rectPath = ({ x, y, w, h }: Rect): FreeformCommand[] => [
  { c: 'M', x, y }, { c: 'L', x: x + w, y }, { c: 'L', x: x + w, y: y + h }, { c: 'L', x, y: y + h }, { c: 'Z' },
];
export const linePath = (points: readonly Point[]): FreeformCommand[] =>
  points.map((p, i) => ({ c: i ? 'L' : 'M', x: p.x, y: p.y }));

export interface Point {
  x: number;
  y: number;
}

/** What one series paints with, defaults filled in. */
export interface SeriesLook {
  series: ChartSeriesFormat;
  name: string;
  values: (number | null)[];
  color: ThemeColor;
}

/** One group of plots on its two axes. */
export interface Group {
  /** Its place in `format.axes`. */
  index: number;
  category: ChartAxis;
  value: ChartAxis;
  /** Bars lie down: the category axis is the vertical one. */
  flipped: boolean;
  plots: ChartPlot[];
  percent: boolean;
  /** Values the axes must cover. */
  range: [number, number];
  xRange: [number, number];
  /** Whether both axes hold values. */
  numeric: boolean;
}

export interface PieParts {
  slices: { s: ChartSeriesFormat; look: SeriesLook; own: Map<number, ChartPoint>; shares: number[] }[];
  mx: number;
  my: number;
  /** The farthest a slice is pulled out, as a share of the radius. */
  explosion: number;
}

export interface AxisLook {
  axis: ChartAxis;
  vertical: boolean;
  scale: Scale;
  style: TextStyle;
  labels: AxisLabel[];
  rotation: number;
  /** Px from the axis line to the far side of its labels, and of the caption of its units. */
  depth: number;
  units?: TurnedText;
  /** Px from the axis line to the outer levels of its categories. */
  outer?: number;
}

/** A block of text that may be turned; `depth` is how far it reaches from the axis. */
interface TurnedText {
  lines: string[];
  style: TextStyle;
  rotation: number;
  depth: number;
}

interface AxisLabel {
  at: number;
  lines: string[];
  width: number;
}

export function layoutChart(
  data: ChartElement['data'],
  format: ChartFormat,
  size: { w: number; h: number },
  env: ChartEnv,
): ChartMark[] {
  if (!(size.w > 0) || !(size.h > 0)) return [];
  const chart = lowerChart(data, format);
  const { onRegion } = env;
  // The bars of a histogram are classes, and no values of `data`.
  if (onRegion && format.plots[0]?.type === 'histogram') {
    env = { ...env, onRegion: (r) => r.series === undefined && onRegion(r) };
  }
  return new ChartLayout(chart.data, chart.format, size, env, chart.rows).run();
}

export class ChartLayout {
  readonly marks: ChartMark[] = [];
  /** Labels stand above every series. */
  readonly labelMarks: ChartMark[] = [];
  private readonly labelBoxes: Rect[] = [];
  private readonly labelRegions: ChartRegion[] = [];
  readonly em: number;
  /** Room left for the plot. */
  free: Rect;
  readonly looks = new Map<ChartSeriesFormat, SeriesLook>();

  constructor(
    readonly data: ChartElement['data'],
    readonly format: ChartFormat,
    readonly size: { w: number; h: number },
    readonly env: ChartEnv,
    /** Box and whisker: the category of each row of values. */
    readonly rows: number[] = [],
  ) {
    this.em = (format.text?.size ?? CHART_TEXT_SIZE) * env.pxPerPt;
    const gap = GAP * this.em;
    this.free = { x: gap, y: gap, w: size.w - 2 * gap, h: size.h - 2 * gap };
    for (const plot of format.plots) {
      for (const s of plot.series) {
        const stored = data.series[s.index];
        this.looks.set(s, {
          series: s,
          name: stored?.name ?? slidesCanvasMessages().series(s.index + 1),
          values: stored?.values ?? [],
          color: stored?.color ?? autoChartColor(s.autoColor ?? s.index),
        });
      }
    }
  }

  run(): ChartMark[] {
    const { format, size } = this;
    this.box({ x: 0, y: 0, ...size }, format.area ?? {});
    const from = this.marks.length;
    this.title();
    this.region({ part: 'title' }, this.marks, from);
    this.legend();
    const round = format.plots.filter((p) => p.type === 'pie' || p.type === 'doughnut');
    const radar = format.plots.filter((p) => p.type === 'radar');
    const [first] = format.plots;
    if (first?.type === 'treemap') drawTreemap(this, first);
    else if (first?.type === 'sunburst') drawSunburst(this, first);
    else if (round.length > 0) for (const plot of round) plot.second ? drawOfPie(this, plot, plot.second) : plot.solid ? drawDeepPie(this, plot) : this.pie(plot);
    else if (radar.length > 0) for (const plot of radar) this.radar(plot);
    else if (!drawDeep(this)) this.cartesian();
    for (const region of this.labelRegions) this.env.onRegion?.(region);
    return [...this.marks, ...this.labelMarks];
  }

  // ------------------------------------------------------------------ helpers

  /** Tells the host of a part drawn as the marks of `list` between `from` and `to`. */
  private region(
    part: Omit<ChartRegion, 'box'>, list: readonly ChartMark[], from: number, to = list.length,
    tell: ((region: ChartRegion) => void) | undefined = this.env.onRegion,
  ): void {
    if (!this.env.onRegion || !tell) return;
    const box = markBounds(list.slice(from, to), this.env.measure);
    if (box) tell({ ...part, box });
  }

  number(value: number, code: string | undefined): string {
    return this.env.number?.(value, code) ?? formatNumber(value, code);
  }

  style(text: ChartText): TextStyle {
    return {
      px: (text.size ?? CHART_TEXT_SIZE) * this.env.pxPerPt,
      bold: text.bold ?? false,
      italic: text.italic ?? false,
      family: resolveFont(text.font ?? { kind: 'role', role: 'body' }, this.env.theme),
      color: text.color ?? { kind: 'role', role: 'text' },
    };
  }

  inherited(text: ChartText | undefined): TextStyle {
    return this.style(inheritText(this.format.text, text));
  }

  width(lines: readonly string[], style: TextStyle): number {
    return largest(lines.map((l) => this.env.measure(l, style)));
  }

  path(path: FreeformCommand[], box: Rect, paint: ChartPaint, clip?: Rect, into = this.marks): void {
    const fill = paint.fill ?? undefined;
    const line = paint.line && paint.line.width > 0 ? paint.line : undefined;
    if (path.length > 0 && (fill || line)) {
      into.push({ kind: 'path', path, box, ...(fill && { fill }), ...(line && { line }), ...(clip && { clip }) });
    }
  }

  box(rect: Rect, paint: ChartPaint, into = this.marks): void {
    this.path(rectPath(rect), rect, paint, undefined, into);
  }

  /** Lines of text whose block is centered on `y`. */
  text(
    lines: readonly string[],
    x: number,
    y: number,
    style: TextStyle,
    align: 'left' | 'center' | 'right' = 'center',
    rotation = 0,
    into = this.marks,
  ): void {
    const rad = (rotation * Math.PI) / 180;
    lines.forEach((text, i) => {
      if (!text) return;
      const d = (i - (lines.length - 1) / 2) * style.px * LINE_HEIGHT;
      into.push({
        kind: 'text', text, align, style,
        x: x - d * Math.sin(rad),
        y: y + d * Math.cos(rad),
        ...(rotation && { rotation }),
      });
    });
  }

  /** `text` broken at spaces to `max` px; `undefined` when a word is wider, or it takes too many lines. */
  wrap(text: string, max: number, style: TextStyle, maxLines = 50): string[] | undefined {
    const lines: string[] = [];
    for (const paragraph of text.split('\n')) {
      let line = '';
      for (const word of paragraph.split(' ')) {
        const longer = line ? `${line} ${word}` : word;
        if (this.env.measure(longer, style) <= max) {
          line = longer;
          continue;
        }
        if (this.env.measure(word, style) > max) return undefined;
        if (line) lines.push(line);
        line = word;
        if (lines.length >= maxLines) return undefined;
      }
      lines.push(line);
      if (lines.length > maxLines) return undefined;
    }
    return lines;
  }

  ellipsis(text: string, max: number, style: TextStyle): string {
    if (this.env.measure(text, style) <= max) return text;
    let [fits, over] = [0, text.length];
    while (over - fits > 1) {
      const mid = (fits + over) >> 1;
      if (this.env.measure(`${text.slice(0, mid)}…`, style) <= max) fits = mid;
      else over = mid;
    }
    return `${text.slice(0, fits)}…`;
  }

  /** `fill` lighter (`by` > 0) or darker, for the faces of solids. */
  shade(fill: Fill, by: number): Fill {
    return shadeFill(readPicture(fill) ? representativeColor(fill) : fill, by, this.env.theme) as Fill;
  }

  /**
   * `paint` with its picture repeated as it asks for, from the foot of what
   * fills `box` on. `value` is what the box is worth on its axis.
   */
  repeated(paint: ChartPaint, box: Rect, opts: { lying?: boolean; back?: boolean; value?: number; own?: boolean } = {}): ChartPaint {
    const { fill, picture } = paint;
    const shown = picture?.stack && picture.w && picture.h ? readPicture(fill) : undefined;
    if (!shown || !fill || fill.kind === 'gradient') return paint;
    const ratio = picture!.h! / picture!.w!;
    const [long, wide] = opts.lying ? [box.w, box.h] : [box.h, box.w];
    // As wide as a bar; anything else shows it at its own size.
    const across = opts.own ? picture![opts.lying ? 'h' : 'w']! : wide;
    const along = picture!.stack === 'scale' && opts.value
      ? (long * (picture!.unit ?? 1)) / opts.value
      : opts.lying ? across / ratio : across * ratio;
    const tile: PictureTile = opts.lying
      ? { w: along, h: across, x: 0, y: 0, align: opts.back ? 'tr' : 'tl' }
      : { w: across, h: along, x: 0, y: 0, align: opts.back ? 'tl' : 'bl' };
    return { ...paint, fill: { ...fill, paint: { ...shown, tile } } };
  }

  line(line: Stroke | null | undefined, color: ThemeColor, widthPt = 0.75): Stroke | null {
    return line === undefined ? { color, width: widthPt * this.env.pxPerPt } : line;
  }

  // --------------------------------------------------------- title and legend

  private title(): void {
    const { format, size, em } = this;
    if (!this.data.title) return;
    const title = format.title ?? {};
    const style = this.style(titleText(format.text, title.text));
    const max = size.w * 0.9;
    const lines = this.data.title
      .split('\n')
      .flatMap((l) => this.wrap(l, max, style) ?? [this.ellipsis(l, max, style)]);
    const h = lines.length * style.px * LINE_HEIGHT;
    const w = this.width(lines, style);
    const pad = GAP * em;
    const x = title.at?.x !== undefined ? title.at.x * size.w : (size.w - w) / 2;
    const y = title.at?.y !== undefined ? title.at.y * size.h : pad;
    this.box({ x: x - pad / 2, y: y - pad / 4, w: w + pad, h: h + pad / 2 }, title);
    this.text(lines, x + w / 2, y + h / 2, style);
    if (!title.overlay) this.reserve('top', h + pad);
  }

  private reserve(side: 'top' | 'bottom' | 'left' | 'right', by: number): void {
    const f = { ...this.free };
    if (side === 'top' || side === 'left') f[side === 'top' ? 'y' : 'x'] += by;
    f[side === 'top' || side === 'bottom' ? 'h' : 'w'] -= by;
    this.free = f;
  }

  private legendEntries(): LegendEntry[] {
    const { format } = this;
    const out: LegendEntry[] = [];
    for (const plot of format.plots) {
      if (plot.type === 'surface') {
        out.push(...surfaceBands(this, plot).map((b) => ({ label: b.label, wide: false, paint: (at: Rect) => this.box(at, b.paint) })));
        continue;
      }
      if (plot.type === 'treemap' || plot.type === 'sunburst') {
        out.push(...branchEntries(this, plot));
        continue;
      }
      if (plot.type === 'waterfall') {
        const { rise, fall, total } = slidesCanvasMessages();
        out.push(...[rise, fall, total].map((label, i) => ({
          label, wide: false, paint: (at: Rect) => this.box(at, { fill: plot.series[0]?.fill ?? autoChartColor(i) }),
        })));
        continue;
      }
      if (this.varies(plot)) {
        const look = this.looks.get(plot.series[0])!;
        const count = Math.max(this.data.categories.length, look.values.length);
        const points = pointsOf(look.series);
        for (let i = 0; i < Math.min(count, MAX_LABELS); i++) {
          out.push({
            label: this.data.categories[i] || slidesCanvasMessages().slice(i + 1),
            wide: false,
            paint: (at) => this.box(at, this.pointPaint(plot, look, i, points)),
            of: { series: look.series.index, point: i },
          });
        }
        continue;
      }
      const entries = plot.series.map((s) => {
        const look = this.looks.get(s)!;
        return { label: look.name, wide: isLined(plot), paint: (at: Rect) => this.legendKey(plot, look, at), of: { series: s.index } };
      });
      // Listed from the top of the stack down, to match what is next to them.
      const beside = this.data.legend === 'left' || this.data.legend === 'right';
      const stacked = isStacked(plot);
      out.push(...(beside && stacked && !plot.horizontal ? entries.reverse() : entries));
    }
    out.push(...trendEntries(this));
    const hidden = new Set(format.legend?.hidden);
    return out.filter((_, i) => !hidden.has(i));
  }

  private legendKey(plot: ChartPlot, look: SeriesLook, at: Rect): void {
    if (!isLined(plot)) return this.box(at, this.pointPaint(plot, look, -1));
    const y = at.y + at.h / 2;
    this.path(linePath([{ x: at.x, y }, { x: at.x + at.w, y }]), at, { line: this.seriesLine(look) });
    this.marker(plot, look, undefined, { x: at.x + at.w / 2, y }, at);
  }

  private legend(): void {
    const { size, em } = this;
    const side = this.data.legend;
    if (!side || side === 'none') return;
    const legend = this.format.legend ?? {};
    const entries = this.legendEntries();
    if (entries.length === 0) return;
    const style = this.inherited(legend.text);
    const lh = style.px * LINE_HEIGHT * 1.1;
    const keyW = entries.some((e) => e.wide) ? 2 * style.px : 0.55 * style.px;
    const keyGap = 0.35 * style.px;
    const pad = GAP * em;
    const at = legend.at ?? {};
    const boxW = at.w !== undefined && at.w > 0 ? at.w * size.w : undefined;
    const beside = side === 'left' || side === 'right';
    const maxText = Math.max(
      style.px,
      (boxW ?? (beside ? size.w * MAX_LABEL_SHARE : size.w - 2 * pad)) - keyW - keyGap,
    );
    const labels = entries.map((e) => this.ellipsis(e.label.replace(/\n/g, ' '), maxText, style));
    const widths = labels.map((l) => keyW + keyGap + this.env.measure(l, style));

    // Rows of entries: one each beside the plot, as many as fit above or below.
    const rows: number[][] = [];
    const between = style.px;
    let used = Infinity;
    const maxRow = boxW ?? size.w - 2 * pad;
    widths.forEach((w, i) => {
      if (beside || used + between + w > maxRow) {
        rows.push([i]);
        used = w;
      } else {
        rows[rows.length - 1].push(i);
        used += between + w;
      }
    });
    const maxH = at.h !== undefined && at.h > 0 ? at.h * size.h : (beside ? this.free.h : size.h * MAX_LABEL_SHARE);
    const shown = rows.slice(0, Math.max(1, Math.floor(maxH / lh + 1e-6)));
    const rowWidth = (row: number[]) => sum(row.map((i) => widths[i])) + between * (row.length - 1);
    const w = largest(shown.map(rowWidth));
    const h = shown.length * lh;

    const free = this.free;
    let x = side === 'left' ? free.x : side === 'right' ? free.x + free.w - w : (size.w - w) / 2;
    let y = side === 'top' ? free.y : side === 'bottom' ? free.y + free.h - h : free.y + (free.h - h) / 2;
    if (legend.corner) y = free.y;
    if (at.x !== undefined) x = at.x * size.w + (boxW !== undefined ? Math.max(0, boxW - w) / 2 : 0);
    if (at.y !== undefined) y = at.y * size.h + (at.h !== undefined ? Math.max(0, at.h * size.h - h) / 2 : 0);
    const first = this.marks.length;
    const parts: ChartRegion[] = [];
    this.box({ x: x - keyGap, y, w: w + 2 * keyGap, h }, legend);
    shown.forEach((row, r) => {
      const cy = y + (r + 0.5) * lh;
      let left = beside ? x : x + (w - rowWidth(row)) / 2;
      for (const i of row) {
        const key = entries[i].wide ? 2 * style.px : 0.55 * style.px;
        const keyH = 0.55 * style.px;
        const from = this.marks.length;
        entries[i].paint({ x: left + (keyW - key) / 2, y: cy - keyH / 2, w: key, h: keyH });
        this.text([labels[i]], left + keyW + keyGap, cy, style, 'left');
        const { of } = entries[i];
        if (of) this.region({ part: 'legendEntry', ...of }, this.marks, from, undefined, (r) => parts.push(r));
        left += widths[i] + between;
      }
    });
    this.region({ part: 'legend' }, this.marks, first);
    for (const part of parts) this.env.onRegion?.(part);
    if (!legend.overlay) this.reserve(side, (beside ? w : h) + pad);
  }

  // ------------------------------------------------------------ series paint

  private varies(plot: ChartPlot): boolean {
    return !!plot.varyColors && (plot.series.length === 1 || plot.type === 'pie' || plot.type === 'doughnut') && plot.series.length > 0;
  }

  /** Fill and outline of a bar, slice, area or bubble. `i` < 0 ⇒ of the series. */
  pointPaint(plot: ChartPlot, look: SeriesLook, i: number, points = pointsOf(look.series)): ChartPaint {
    const { series } = look;
    const point = points.get(i);
    const auto =
      plot.type === 'waterfall' && i >= 0 ? autoChartColor(plot.totals?.includes(i) ? 2 : (look.values[i] ?? 0) < 0 ? 1 : 0)
      : this.varies(plot) && i >= 0 ? autoChartColor(i) : look.color;
    const fill = point?.fill !== undefined ? point.fill : series.fill !== undefined ? series.fill : auto;
    const line = point?.line !== undefined ? point.line : series.line;
    const picture = point?.fill !== undefined ? point.picture : series.picture;
    if (series.invertNegative && (look.values[i] ?? 0) < 0 && point?.fill === undefined) return { fill: WHITE, line };
    return { fill, line, ...(picture && { picture }) };
  }

  seriesLine({ series, color }: SeriesLook): Stroke | null {
    return this.line(series.line, color, SERIES_LINE_PT);
  }

  marker(plot: ChartPlot, look: SeriesLook, point: ChartPoint | undefined, at: Point, room: { w: number; h: number } = this.size): void {
    const own: ChartMarker | undefined = point?.marker ?? look.series.marker;
    const shown = own ? own.symbol !== 'none' : plot.markers;
    if (!shown) return;
    const auto = look.series.autoColor ?? look.series.index;
    const symbol = !own || own.symbol === 'auto' ? AUTO_SYMBOLS[auto % AUTO_SYMBOLS.length] : own.symbol;
    // `ST_MarkerSize` defaults to 5, which a stated marker without a size has.
    const r = ((own ? (own.size ?? 5) : MARKER_PT) * this.env.pxPerPt) / 2;
    if (symbol === 'picture') {
      // At its own size, unless one is stated.
      const { w = 2 * r, h = 2 * r } = own?.picture ?? {};
      const k = Math.min(own?.size ? (2 * r) / Math.max(w, h) : 1, room.w / w, room.h / h);
      return this.box({ x: at.x - (w * k) / 2, y: at.y - (h * k) / 2, w: w * k, h: h * k }, own ?? {});
    }
    const color = point?.fill ?? look.color;
    const fill = own?.fill !== undefined ? own.fill : color;
    const line = this.line(own?.line, representative(color, look.color));
    this.path(markerPath(symbol, at, r), { x: at.x - r, y: at.y - r, w: 2 * r, h: 2 * r }, {
      // Crosses are lines alone.
      fill: symbol === 'x' || symbol === 'plus' || symbol === 'star' ? null : fill,
      line,
    });
  }

  // ------------------------------------------------------------- data labels

  labelOf(plot: ChartPlot, look: SeriesLook, point: ChartPoint | undefined): ChartLabels | undefined {
    const { series } = look;
    if (!plot.labels && !series.labels && !point?.labels) return undefined;
    if ((point?.labels ?? series.labels ?? plot.labels)?.hidden) return undefined;
    const merged = { ...plot.labels, ...series.labels, ...point?.labels };
    // Not inherited: a series' own label is its own text.
    merged.custom = point?.labels?.custom;
    merged.offset = point?.labels?.offset;
    merged.text = { ...plot.labels?.text, ...series.labels?.text, ...point?.labels?.text };
    return merged;
  }

  labelText(
    labels: ChartLabels,
    look: SeriesLook,
    i: number,
    share: number | undefined,
    unit = 1,
  ): string {
    if (labels.custom !== undefined) return labels.custom;
    const value = look.values[i];
    const code = labels.numberFormat ?? look.series.numberFormat;
    const parts: string[] = [];
    if (labels.series) parts.push(look.name);
    if (labels.category) {
      const x = look.series.x?.[i];
      parts.push(x != null ? this.number(x, undefined) : (this.data.categories[i] ?? ''));
    }
    if (labels.value && value != null) parts.push(this.number(value / unit, code));
    if (labels.percent && share !== undefined) {
      parts.push(this.number(share, labels.numberFormat?.includes('%') ? labels.numberFormat : '0%'));
    }
    const size = look.series.sizes?.[i];
    if (labels.size && size != null) parts.push(this.number(size, code));
    return parts.join(labels.separator ?? ', ');
  }

  /** A label whose block is centered on `(x, y)`; `of` is the value it tells. */
  label(labels: ChartLabels, lines: string[], style: TextStyle, x: number, y: number, of?: { series: number; point: number }): void {
    const cx = x + (labels.offset?.x ?? 0) * this.size.w;
    const cy = y + (labels.offset?.y ?? 0) * this.size.h;
    const w = this.width(lines, style) + LABEL_GAP * style.px;
    const h = (lines.length * LINE_HEIGHT + 0.1) * style.px;
    const box = { x: cx - w / 2, y: cy - h / 2, w, h };
    if (this.env.sparseLabels) {
      if (this.labelBoxes.some((b) => overlaps(b, box))) return;
      this.labelBoxes.push(box);
    }
    const from = this.labelMarks.length;
    this.box(box, labels, this.labelMarks);
    this.text(lines, cx, cy, style, 'center', labels.text?.rotation, this.labelMarks);
    // Told last, as they are drawn over everything.
    if (of) this.region({ part: 'label', ...of }, this.labelMarks, from, undefined, (r) => this.labelRegions.push(r));
  }

  labelBlock(labels: ChartLabels, text: string): { lines: string[]; style: TextStyle; w: number; h: number } | undefined {
    if (!text || this.labelMarks.length > MAX_LABELS) return undefined;
    const style = this.inherited(labels.text);
    const lines = text.split('\n');
    return { lines, style, w: this.width(lines, style), h: lines.length * LINE_HEIGHT * style.px };
  }

  /** The label of a bar: in it, at one of its ends, or past the far one. */
  barLabel(
    plot: ChartPlot, look: SeriesLook, point: ChartPoint | undefined, i: number,
    bar: Rect, forward: boolean, share: number | undefined, unit?: number,
  ): void {
    const labels = this.labelOf(plot, look, point);
    const block = labels && this.labelBlock(labels, this.labelText(labels, look, i, share, unit));
    if (!labels || !block) return;
    const position = labels.position ?? (isStacked(plot) || plot.type === 'funnel' ? 'ctr' : 'outEnd');
    const lying = !!plot.horizontal;
    // Right for bars that lie down, up for the others.
    const dir = (forward ? 1 : -1) * (lying ? 1 : -1);
    const length = lying ? bar.w : bar.h;
    const half = (lying ? block.w : block.h) / 2 + LABEL_GAP * block.style.px * 0.5;
    const [cx, cy] = [bar.x + bar.w / 2, bar.y + bar.h / 2];
    const from =
      position === 'ctr' ? 0
      : position === 'inEnd' ? length / 2 - half
      : position === 'inBase' ? half - length / 2
      : length / 2 + half;
    this.label(labels, block.lines, block.style, cx + (lying ? dir * from : 0), cy + (lying ? 0 : dir * from), { series: look.series.index, point: i });
  }

  /** The label of a point on a line, beside its marker. */
  pointLabel(plot: ChartPlot, look: SeriesLook, point: ChartPoint | undefined, i: number, at: Point, r: number, share?: number, unit?: number): void {
    const labels = this.labelOf(plot, look, point);
    const block = labels && this.labelBlock(labels, this.labelText(labels, look, i, share, unit));
    if (!labels || !block) return;
    const dx = r + block.w / 2 + LABEL_GAP * block.style.px;
    const dy = r + block.h / 2;
    const position = labels.position ?? (plot.type === 'radar' ? 'outEnd' : plot.type === 'area' ? 'ctr' : 'r');
    const [x, y] =
      position === 'ctr' ? [0, 0]
      : position === 'l' ? [-dx, 0]
      : position === 'r' ? [dx, 0]
      : position === 'b' ? [0, dy]
      : [0, -dy];
    this.label(labels, block.lines, block.style, at.x + x, at.y + y, { series: look.series.index, point: i });
  }

  // -------------------------------------------------------------- cartesian

  private cartesian(): void {
    const groups = this.groups();
    if (groups.length === 0) return;
    const { size, format } = this;
    const at = format.plotArea?.at;
    const manual =
      at?.w !== undefined && at.h !== undefined && at.w > 0 && at.h > 0
        ? { x: (at.x ?? 0) * size.w, y: (at.y ?? 0) * size.h, w: at.w * size.w, h: at.h * size.h }
        : undefined;
    const outer = manual ?? this.free;
    let inner = outer;
    let axes: { group: Group; category: AxisLook; value: AxisLook }[] = [];
    // Labels need the length of their axis, and the plot the size of its labels.
    for (let pass = 0; pass < 3; pass++) {
      axes = groups.map((group) => {
        const value = this.axisLook(group, group.value, inner);
        return { group, value, category: this.axisLook(group, group.category, inner) };
      });
      if (manual && format.plotArea?.inner) break;
      const inset = { left: 0, right: 0, top: 0, bottom: 0 };
      for (const { category, value } of axes) {
        this.insets(category, value, inner, inset);
        this.insets(value, category, inner, inset);
      }
      const table = this.table(inner);
      if (table) {
        inset.left = Math.max(inset.left, table.names);
        // Upright charts have it where the names of the categories were.
        if (groups[0].flipped) inset.bottom += table.height;
      }
      const limit = 1 - 2 * 0.05;
      const [sx, sy] = [
        Math.min(1, (outer.w * limit) / Math.max(1, inset.left + inset.right)),
        Math.min(1, (outer.h * limit) / Math.max(1, inset.top + inset.bottom)),
      ];
      inner = {
        x: outer.x + inset.left * sx,
        y: outer.y + inset.top * sy,
        w: outer.w - (inset.left + inset.right) * sx,
        h: outer.h - (inset.top + inset.bottom) * sy,
      };
    }
    if (!(inner.w > 0) || !(inner.h > 0)) return;

    this.box(inner, format.plotArea ?? {});
    this.env.onRegion?.({ part: 'plot', box: inner });
    for (const minor of [true, false]) {
      for (const { category, value } of axes) {
        this.gridlines(value, inner, minor);
        this.gridlines(category, inner, minor);
      }
    }
    const order: ChartPlot['type'][] = ['area', 'bar', 'waterfall', 'funnel', 'boxWhisker', 'line', 'scatter', 'bubble'];
    for (const type of order) {
      for (const { group, category, value } of axes) {
        for (const plot of group.plots) if (plot.type === type) this.plot(plot, category.scale, value.scale, group, inner);
      }
    }
    for (const { group: { index }, category, value } of axes) {
      this.axis(value, category, inner, { group: index, side: 'value' });
      this.axis(category, value, inner, { group: index, side: 'category' });
    }
    this.drawTable(axes[0], inner);
  }

  // ------------------------------------------------------------- data table

  /** Sizes of the table under a plot of categories. */
  table(inner: Rect): { names: number; height: number; row: number; style: TextStyle } | undefined {
    const { table, plots } = this.format;
    if (!table || plots.some((p) => p.type === 'scatter' || p.type === 'bubble' || p.type === 'boxWhisker')) return undefined;
    const style = this.inherited(table.text);
    const row = style.px * LINE_HEIGHT * 1.1;
    const count = sum(plots.map((p) => p.series.length));
    if (count * this.data.categories.length > MAX_LABELS) return undefined;
    const names = largest(plots.flatMap((p) => p.series.map((s) => this.env.measure(this.looks.get(s)!.name, style))));
    const key = table.keys ? 2 * style.px : 0;
    return {
      style, row, height: (count + 1) * row,
      names: Math.min(this.size.w * MAX_LABEL_SHARE, names + key + style.px, inner.w),
    };
  }

  drawTable({ value, group }: { group: Group; category: AxisLook; value: AxisLook }, inner: Rect): void {
    const table = this.table(inner);
    const format = this.format.table;
    const names = this.data.categories;
    if (!table || !format || names.length === 0) return;
    const { style, row } = table;
    const top = inner.y + inner.h + (group.flipped ? value.depth : 0);
    const series = this.format.plots.flatMap((plot) => plot.series.map((s) => ({ plot, look: this.looks.get(s)! })));
    const left = inner.x - table.names;
    const slot = inner.w / names.length;
    const bottom = top + row * (series.length + 1);
    this.box({ x: inner.x, y: top, w: inner.w, h: row }, { fill: format.fill });
    const line = this.line(format.line, AXIS_COLOR);
    const lines: Point[][] = [];
    const across = (y: number, from = left) => lines.push([{ x: from, y }, { x: inner.x + inner.w, y }]);
    const down = (x: number, from = top) => lines.push([{ x, y: from }, { x, y: bottom }]);
    if (format.horizontal) for (let i = 1; i <= series.length; i++) across(top + i * row);
    if (format.vertical) for (let i = 1; i < names.length; i++) down(inner.x + i * slot);
    if (format.outline) {
      across(top, inner.x);
      if (!format.horizontal) across(top + row, left);
      across(bottom);
      down(left, top + row);
      down(inner.x);
      down(inner.x + inner.w);
    }
    this.path(lines.flatMap(linePath), { x: left, y: top, w: inner.x + inner.w - left, h: bottom - top }, { line });
    const max = slot - 0.3 * style.px;
    const cell = (text: string, i: number, r: number) => {
      const at = group.category.reversed && !group.flipped ? names.length - 1 - i : i;
      if (max > style.px) this.text([this.ellipsis(text, max, style)], inner.x + (at + 0.5) * slot, top + (r + 0.5) * row, style);
    };
    names.forEach((n, i) => cell(n.replace(/\n/g, ' '), i, 0));
    const key = format.keys ? 2 * style.px : 0;
    series.forEach(({ plot, look }, r) => {
      const y = top + (r + 1.5) * row;
      const text = this.ellipsis(look.name, table.names - key - 0.5 * style.px, style);
      this.text([text], inner.x - 0.25 * style.px, y, style, 'right');
      if (format.keys) this.legendKey(plot, look, { x: left + 0.25 * style.px, y: y - 0.275 * style.px, w: 1.5 * style.px, h: 0.55 * style.px });
      look.values.forEach((v, i) => {
        if (v !== null && i < names.length) cell(this.number(v, look.series.numberFormat), i, r + 1);
      });
    });
  }

  groups(): Group[] {
    return this.format.axes.flatMap(({ category, value }, i): Group[] => {
      const plots = this.format.plots.filter((p) => (p.axes ?? 0) === i && p.series.length > 0);
      if (plots.length === 0) return [];
      const range: [number, number] = [Infinity, -Infinity];
      const xRange: [number, number] = [Infinity, -Infinity];
      const cover = (r: [number, number], v: number) => {
        r[0] = Math.min(r[0], v);
        r[1] = Math.max(r[1], v);
      };
      for (const plot of plots) {
        const stacks = this.spansOf(plot);
        if (stacks) {
          for (const { spans } of stacks) for (const s of spans) if (s) { cover(range, s[0]); cover(range, s[1]); }
        } else {
          for (const s of plot.series) for (const v of this.looks.get(s)!.values) if (v !== null) cover(range, v);
        }
        for (const s of plot.series) for (const v of xValues(s, this.looks.get(s)!)) if (v !== null) cover(xRange, v);
        extraRange(this, plot, (v) => cover(range, v), (x) => cover(xRange, x));
      }
      return [{
        index: i, category, value, plots, range, xRange,
        flipped: plots.some((p) => isBar(p) && p.horizontal),
        percent: plots.every((p) => p.grouping === 'percentStacked'),
        numeric: plots.every((p) => p.type === 'scatter' || p.type === 'bubble'),
      }];
    });
  }

  categoryCount(plots: readonly ChartPlot[]): number {
    return largest([
      this.data.categories.length,
      ...plots.flatMap((p) => p.type === 'boxWhisker' ? [] : p.series.map((s) => this.looks.get(s)!.values.length)),
    ]);
  }

  axisLook(group: Group, axis: ChartAxis, inner: Rect): AxisLook {
    const isValue = axis === group.value || group.numeric;
    const vertical = (axis === group.value) !== group.flipped;
    const style = this.inherited(axis.text);
    const length = Math.max(1, vertical ? inner.h : inner.w);
    const none = axis.hidden || axis.tickLabels === 'none';
    const lh = style.px * LINE_HEIGHT;
    const gap = (LABEL_GAP + TICK) * style.px;

    if (isValue) {
      const [lo, hi] = axis === group.value ? group.range : group.xRange;
      const percent = axis === group.value && group.percent;
      const code = axis.numberFormat ?? (percent ? '0%' : undefined);
      const unit = axis.displayUnit ?? 1;
      const make = (maxSteps: number) => valueScale(lo, hi, axis, { percent, maxSteps });
      const toLabels = (scale: Scale) =>
        scale.ticks.map((v) => {
          const text = this.number(v / unit, code);
          return { at: scale.at(v), lines: [text], width: this.env.measure(text, style) };
        });
      let scale = make(vertical ? Math.min(MAX_STEPS, Math.floor(length / (2 * style.px))) : MAX_STEPS);
      let labels = toLabels(scale);
      const rotation = vertical ? 0 : (axis.text?.rotation ?? 0);
      const rad = (Math.abs(rotation) * Math.PI) / 180;
      const widest = () => largest(labels.map((l) => l.width));
      // Turned labels need no more than their height apart.
      const room = () => Math.min(widest() + 0.4 * style.px, rad ? lh / Math.sin(rad) : Infinity);
      // Lying labels take their own width: as many steps as leave them apart.
      for (let steps = MAX_STEPS - 1; !vertical && !keepsUnit(scale, axis) && steps > 0; steps--) {
        if (room() <= length / Math.max(1, labels.length - 1)) break;
        scale = make(steps);
        labels = toLabels(scale);
      }
      const units = this.unitCaption(axis, vertical);
      const depth = (none ? 0 : gap + (vertical ? widest() : widest() * Math.sin(rad) + lh * Math.cos(rad))) + (units?.depth ?? 0);
      return { axis, vertical, scale, style, labels: none ? [] : labels, rotation, depth, ...(units && { units }) };
    }

    // A surface has its points on the ticks, whatever the axis says.
    const between = !group.plots.some((p) => p.type === 'surface') &&
      (group.value.between ?? !group.plots.every((p) => p.type === 'area'));
    const inSlots = between || group.plots.some((p) => isBar(p) || p.type === 'boxWhisker');
    const count = this.categoryCount(group.plots);
    // Trend lines go on for a number of categories; half a one is there already.
    const ahead = largest(group.plots.flatMap((p) => p.series.flatMap((s) => (s.trendlines ?? []).map((t) => t.forward ?? 0))));
    const more = axis.type === 'category' ? Math.min(count, Math.ceil(ahead - (inSlots ? 0.5 : 0))) : 0;
    const scale = categoryScale(count + more, axis, inSlots);
    const table = group.category === this.format.axes[0]?.category && !group.flipped ? this.table(inner) : undefined;
    if (table) return { axis, vertical, scale, style, labels: [], rotation: 0, depth: table.height };
    if (none) return { axis, vertical, scale, style, labels: [], rotation: 0, depth: 0 };
    const own = this.categoryLabels(axis, vertical, scale, style, length, gap);
    const outer = axis.flatLevels ? [] : (axis.levels ?? []);
    if (outer.length === 0) return { axis, vertical, scale, style, ...own };
    return { axis, vertical, scale, style, ...own, outer: own.depth, depth: own.depth + outer.length * lh };
  }

  /** The labels of a category axis, with those of the levels around it when they share a line. */
  private categoryNames(axis: ChartAxis): string[] {
    const { categories } = this.data;
    if (!axis.flatLevels || !axis.levels) return categories;
    const levels = axis.levels.map((level) => {
      let [at, name] = [0, ''];
      return categories.map((_, i) => {
        while (level[at]?.index <= i) name = level[at++].label;
        return name;
      });
    });
    return categories.map((c, i) => [...levels.map((l) => l[i]).reverse(), c].filter(Boolean).join(' '));
  }

  /** The outer levels of the categories: a name in the middle of each group, and lines between them. */
  outerLevels(look: AxisLook, side: { at: number; dir: 1 | -1 }, place: (t: number, across: number, off: number) => Point, line: Stroke | null, inner: Rect): void {
    const { axis, scale, style, vertical, outer } = look;
    if (outer === undefined || !axis.levels) return;
    const lh = style.px * LINE_HEIGHT;
    const count = this.data.categories.length;
    const lines: FreeformCommand[] = [];
    axis.levels.forEach((level, row) => {
      const depth = outer + row * lh;
      level.slice(0, MAX_LABELS).forEach((group, i) => {
        if (group.index >= count) return;
        const last = Math.min(count, level[i + 1]?.index ?? count) - 1;
        const half = (axis.reversed ? -1 : 1) * (scale.slot / 2);
        const [from, to] = [scale.at(group.index) - half, scale.at(last) + half];
        for (const t of [from, to]) lines.push(...linePath([place(t, side.at, 0), place(t, side.at, side.dir * (depth + lh))]));
        const p = place((from + to) / 2, side.at, side.dir * (depth + lh / 2));
        const room = Math.abs(to - from) * (vertical ? inner.h : inner.w);
        this.text([this.ellipsis(group.label, room, style)], p.x, p.y, style, 'center', vertical ? -90 : 0);
      });
    });
    this.path(lines, inner, { line });
  }

  /** Labels that fit: whole, then wrapped, then slanted, then only some. */
  private categoryLabels(
    axis: ChartAxis, vertical: boolean, scale: Scale, style: TextStyle, length: number, gap: number,
  ): Pick<AxisLook, 'labels' | 'rotation' | 'depth'> {
    const names = this.categoryNames(axis);
    const lh = style.px * LINE_HEIGHT;
    const slot = scale.slot * length;
    const maxDepth = MAX_LABEL_SHARE * (vertical ? this.size.w : this.size.h);
    // Few enough to be told apart, whatever the file says about intervals.
    const fewest = Math.max(1, Math.ceil(names.length / MAX_LABELS));
    const pick = (every: number, lines: (name: string) => string[]) => {
      const labels: AxisLabel[] = [];
      for (let i = 0; i < names.length; i += Math.max(every, fewest)) {
        const l = lines(names[i]);
        labels.push({ at: scale.at(i), lines: l, width: this.width(l, style) });
      }
      return labels;
    };
    const interval = axis.labelInterval;
    if (vertical) {
      const every = interval ?? Math.max(1, Math.ceil(lh / Math.max(slot, 0.01)));
      const labels = pick(every, (n) => {
        const lines = this.wrap(n, maxDepth, style, MAX_LABEL_LINES) ?? [this.ellipsis(n, maxDepth, style)];
        return lines.length * lh <= slot * every ? lines : [this.ellipsis(n.replace(/\n/g, ' '), maxDepth, style)];
      });
      return { labels, rotation: 0, depth: gap + largest(labels.map((l) => l.width)) };
    }
    let rotation = axis.text?.rotation ?? 0;
    if (!rotation) {
      const room = slot * (interval ?? 1);
      const wrapped = names.length > MAX_LABELS ? [undefined] : names.map((n) => this.wrap(n, room, style, MAX_LABEL_LINES));
      if (wrapped.every((l) => l)) {
        const labels = pick(interval ?? 1, (n) => this.wrap(n, room, style, MAX_LABEL_LINES)!);
        return { labels, rotation: 0, depth: gap + largest(labels.map((l) => l.lines.length)) * lh };
      }
      // Dates in order need no label each; other names do.
      const widest = largest(names.slice(0, MAX_LABELS).map((n) => this.env.measure(n, style)));
      if (axis.type === 'date' || axis.text?.rotation === 0) {
        const every = interval ?? Math.max(1, Math.ceil((widest + style.px) / Math.max(slot, 0.01)));
        return { labels: pick(every, (n) => [n]), rotation: 0, depth: gap + lh };
      }
      rotation = -45;
    }
    const rad = (Math.abs(rotation) * Math.PI) / 180;
    const every = interval ?? Math.max(1, Math.ceil(lh / Math.max(slot * Math.sin(rad), 0.01)));
    const max = (maxDepth - lh * Math.cos(rad)) / Math.max(0.1, Math.sin(rad));
    const labels = pick(every, (n) => [this.ellipsis(n.replace(/\n/g, ' '), Math.max(max, lh), style)]);
    const depth = gap + largest(labels.map((l) => l.width)) * Math.sin(rad) + lh * Math.cos(rad);
    return { labels, rotation, depth };
  }

  /** Where `axis` meets `other`, as a share of `other`. */
  private crossing({ axis }: AxisLook, other: AxisLook): number {
    const { scale } = other;
    const clamp = (t: number) => (t >= 0 ? Math.min(1, t) : 0);
    const isValue = scale.slot === 0;
    const [start, end] = isValue ? [scale.at(scale.min), scale.at(scale.max)] : other.axis.reversed ? [1, 0] : [0, 1];
    if (axis.crosses === 'min') return start;
    if (axis.crosses === 'max') return end;
    if (!isValue) {
      if (axis.crosses === undefined) return start;
      // Before the category of that number.
      const half = other.axis.reversed ? scale.slot / 2 : -scale.slot / 2;
      return clamp(scale.at(axis.crosses - 1) + (axis.between === false ? 0 : half));
    }
    const at = axis.crosses ?? (scale.log ? scale.min : 0);
    return clamp(scale.at(Math.max(scale.min, Math.min(scale.max, at))));
  }

  /** Where the labels start and which way they go: -1 left or down, 1 right or up. */
  private labelSide(look: AxisLook, other: AxisLook): { at: number; dir: 1 | -1 } {
    const crossing = this.crossing(look, other);
    const { scale } = other;
    const start = scale.slot === 0 ? scale.at(scale.min) : other.axis.reversed ? 1 : 0;
    if (look.axis.tickLabels === 'low') return { at: start, dir: start < 0.5 ? -1 : 1 };
    if (look.axis.tickLabels === 'high') return { at: 1 - start, dir: start < 0.5 ? 1 : -1 };
    return { at: crossing, dir: crossing > 0.999 ? 1 : -1 };
  }

  axisTitle({ axis: { title, hidden }, vertical }: AxisLook): TurnedText | undefined {
    return title?.content && !hidden ? this.turned(title.content, title.text, vertical) : undefined;
  }

  /** The caption of the units a value axis counts in. */
  private unitCaption(axis: ChartAxis, vertical: boolean): TurnedText | undefined {
    const { unitLabel, displayUnit, hidden } = axis;
    if (!unitLabel || !displayUnit || hidden) return undefined;
    const caption = this.turned(unitLabel.content || unitName(displayUnit), unitLabel.text, vertical);
    return { ...caption, depth: unitLabel.at?.x === undefined ? caption.depth + 0.5 * GAP * this.em : 0 };
  }

  /** Draws it between the labels and the title, at the far end of the axis. */
  drawUnits({ axis, units, depth, vertical }: AxisLook, dir: 1 | -1, place: (t: number, off: number) => Point): void {
    if (!units) return;
    const { lines, style, rotation } = units;
    const turned = rotation !== 0;
    const [long, high] = [this.width(lines, style), lines.length * style.px * LINE_HEIGHT];
    const [w, h] = turned ? [high, long] : [long, high];
    const [a, b] = [place(0, 0), place(1, 0)];
    const t = 1 - Math.min(0.5, (vertical ? h : w) / 2 / Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)));
    const p = place(t, dir * (depth - (vertical ? w : h) / 2));
    const { x, y } = axis.unitLabel?.at ?? {};
    if (x !== undefined) p.x = x * this.size.w + w / 2;
    if (y !== undefined) p.y = y * this.size.h + h / 2;
    this.box({ x: p.x - w / 2, y: p.y - h / 2, w, h }, axis.unitLabel ?? {});
    this.text(lines, p.x, p.y, style, 'center', rotation);
  }

  private turned(content: string, text: ChartText | undefined, vertical: boolean): TurnedText {
    const style = this.style(axisTitleText(this.format.text, text));
    const rotation = text?.rotation ?? (vertical ? -90 : 0);
    const max = (vertical && rotation ? this.size.h : this.size.w) * 0.8;
    const lines = content
      .split('\n')
      .flatMap((l) => this.wrap(l, max, style) ?? [this.ellipsis(l, max, style)]);
    const across = vertical !== (rotation !== 0);
    const depth = across ? this.width(lines, style) : lines.length * style.px * LINE_HEIGHT;
    return { lines, style, rotation, depth };
  }

  private insets(
    look: AxisLook, other: AxisLook, inner: Rect,
    inset: { left: number; right: number; top: number; bottom: number },
  ): void {
    const { at, dir } = this.labelSide(look, other);
    const across = look.vertical ? inner.w : inner.h;
    // Labels in the middle of the plot reach outside it only in part.
    const inside = (dir < 0 ? at : 1 - at) * across;
    let depth = Math.max(0, look.depth - inside);
    const title = this.axisTitle(look);
    if (title && !look.axis.title?.overlay) depth += title.depth + GAP * this.em;
    const side = look.vertical ? (dir < 0 ? 'left' : 'right') : dir < 0 ? 'bottom' : 'top';
    inset[side] += depth;
    // Labels at the ends of the axis stand half outside.
    const lh = look.style.px * LINE_HEIGHT;
    const reach = (l: AxisLabel) => (look.vertical ? lh * l.lines.length : look.rotation ? 0 : l.width) / 2;
    const length = look.vertical ? inner.h : inner.w;
    const [low, high] = look.vertical ? (['bottom', 'top'] as const) : (['left', 'right'] as const);
    for (const l of look.labels) {
      inset[low] = Math.max(inset[low], reach(l) - l.at * length);
      inset[high] = Math.max(inset[high], reach(l) - (1 - l.at) * length);
    }
    if (look.rotation && !look.vertical && look.labels.length > 0) {
      // A slanted label leans out of the plot at its first or last category.
      const back = look.rotation < 0 === dir < 0;
      const edge = back ? 'left' : 'right';
      const l = look.labels[back !== !!look.axis.reversed ? 0 : look.labels.length - 1];
      const lean = l.width * Math.cos((look.rotation * Math.PI) / 180);
      inset[edge] = Math.max(inset[edge], lean - (edge === 'left' ? l.at : 1 - l.at) * length);
    }
  }

  private gridlines(look: AxisLook, inner: Rect, minor: boolean): void {
    const { axis, scale, vertical } = look;
    const line = minor ? axis.minorGridlines : axis.gridlines;
    if (!line || line.width <= 0) return;
    const at =
      minor ? minorTicks(scale, axis) : scale.slot === 0
        ? scale.ticks.map(scale.at)
        : Array.from({ length: Math.min(MAX_LABELS, Math.round(1 / scale.slot)) + 1 }, (_, i) => i * scale.slot);
    const path = at.flatMap((t): FreeformCommand[] => {
      if (!(t >= -1e-6 && t <= 1 + 1e-6)) return [];
      return vertical
        ? linePath([{ x: inner.x, y: up(inner, t) }, { x: inner.x + inner.w, y: up(inner, t) }])
        : linePath([{ x: along(inner, t), y: inner.y }, { x: along(inner, t), y: inner.y + inner.h }]);
    });
    this.path(path, inner, { line });
  }

  private axis(look: AxisLook, other: AxisLook, inner: Rect, own: ChartRegion['axis']): void {
    const { axis, scale, vertical, style } = look;
    if (axis.hidden) return;
    const crossing = this.crossing(look, other);
    const place = (t: number, across: number, off: number): Point =>
      vertical
        ? { x: along(inner, across) + off, y: up(inner, t) }
        : { x: along(inner, t), y: up(inner, across) - off };
    const line = this.line(axis.line, AXIS_COLOR);
    const path = linePath([place(0, crossing, 0), place(1, crossing, 0)]);
    const tick = TICK * style.px;
    const marks = axis.tickMarks ?? 'out';
    if (marks !== 'none') {
      const at =
        scale.slot === 0
          ? scale.ticks.map(scale.at)
          : Array.from({ length: Math.min(MAX_LABELS, Math.round(1 / scale.slot)) + 1 }, (_, i) => i * scale.slot);
      const dir = crossing > 0.999 ? 1 : -1;
      for (const t of at) {
        if (!(t >= -1e-6 && t <= 1 + 1e-6)) continue;
        path.push(...linePath([
          place(t, crossing, marks === 'out' ? 0 : -dir * tick),
          place(t, crossing, marks === 'in' ? 0 : dir * tick),
        ]));
      }
    }
    const small = axis.minorTickMarks;
    if (small && small !== 'none') {
      const dir = crossing > 0.999 ? 1 : -1;
      for (const t of minorTicks(scale, axis)) {
        path.push(...linePath([
          place(t, crossing, small === 'out' ? 0 : (-dir * tick) / 2),
          place(t, crossing, small === 'in' ? 0 : (dir * tick) / 2),
        ]));
      }
    }
    const start = this.marks.length;
    this.path(path, inner, { line });

    const side = this.labelSide(look, other);
    const labelled = this.marks.length;
    this.outerLevels(look, side, place, line, inner);
    const gap = (LABEL_GAP + TICK) * style.px;
    const lh = style.px * LINE_HEIGHT;
    for (const l of look.labels) {
      if (!(l.at >= -1e-6 && l.at <= 1 + 1e-6)) continue;
      if (vertical) {
        const p = place(l.at, side.at, side.dir * gap);
        this.text(l.lines, p.x, p.y, style, side.dir < 0 ? 'right' : 'left');
      } else if (look.rotation) {
        const p = place(l.at, side.at, side.dir * (gap + (lh / 2) * Math.cos((look.rotation * Math.PI) / 180)));
        // The end nearest to the axis is the one under the tick.
        this.text(l.lines, p.x, p.y, style, look.rotation < 0 === side.dir < 0 ? 'right' : 'left', look.rotation);
      } else {
        const p = place(l.at, side.at, side.dir * (gap + (l.lines.length * lh) / 2));
        this.text(l.lines, p.x, p.y, style);
      }
    }

    this.drawUnits(look, side.dir, (t, off) => place(t, side.at, off));
    // A box around both would cover the bars between them.
    const apart = side.at !== crossing && this.marks.length > labelled;
    this.region({ part: 'axis', axis: own }, this.marks, apart ? labelled : start);
    const title = this.axisTitle(look);
    if (!title) return;
    const stated = axis.title?.at;
    const w = vertical && title.rotation ? title.depth : this.width(title.lines, title.style);
    const h = vertical && title.rotation ? this.width(title.lines, title.style) : title.lines.length * title.style.px * LINE_HEIGHT;
    const inside = (side.dir < 0 ? side.at : 1 - side.at) * (vertical ? inner.w : inner.h);
    const off = Math.max(0, look.depth - inside) + GAP * this.em * 0.5 + title.depth / 2;
    const p = place(0.5, side.dir < 0 ? 0 : 1, side.dir * off);
    if (stated?.x !== undefined) p.x = stated.x * this.size.w + w / 2;
    if (stated?.y !== undefined) p.y = stated.y * this.size.h + h / 2;
    const from = this.marks.length;
    this.box({ x: p.x - w / 2, y: p.y - h / 2, w, h }, axis.title ?? {});
    this.text(title.lines, p.x, p.y, title.style, 'center', title.rotation);
    this.region({ part: 'axisTitle', axis: own }, this.marks, from);
  }

  /** What each series of a stacked plot covers: `[from, to]` per category. */
  stack(plot: ChartPlot): { look: SeriesLook; spans: ([number, number] | undefined)[] }[] {
    const looks = plot.series.map((s) => this.looks.get(s)!);
    const count = largest(looks.map((l) => l.values.length));
    const percent = plot.grouping === 'percentStacked';
    const above = new Array<number>(count).fill(0);
    const below = new Array<number>(count).fill(0);
    const total = new Array<number>(count).fill(0);
    if (percent) for (const l of looks) l.values.forEach((v, i) => (total[i] += Math.abs(v ?? 0)));
    return looks.map((look) => ({
      look,
      spans: Array.from({ length: count }, (_, i) => {
        const raw = look.values[i];
        if (raw == null && plot.type === 'bar') return undefined;
        const v = percent ? (raw ?? 0) / (total[i] || 1) : (raw ?? 0);
        // Bars grow both ways from zero; lines and areas add up.
        const base = plot.type === 'bar' && v < 0 ? below : above;
        const from = base[i];
        base[i] += v;
        return [from, base[i]];
      }),
    }));
  }

  /** What the bars of a plot cover, unless each stands on the axis. */
  spansOf(plot: ChartPlot): { look: SeriesLook; spans: ([number, number] | undefined)[] }[] | undefined {
    if (isStacked(plot)) return this.stack(plot);
    if (plot.type === 'waterfall') {
      const totals = new Set(plot.totals);
      return plot.series.map((s) => {
        const look = this.looks.get(s)!;
        let sum = 0;
        return {
          look,
          spans: look.values.map((v, i): [number, number] | undefined => {
            if (v === null) return undefined;
            // A total starts over from the axis.
            const from = totals.has(i) ? 0 : sum;
            sum = from + v;
            return [from, sum];
          }),
        };
      });
    }
    if (plot.type === 'funnel') {
      return plot.series.map((s) => {
        const look = this.looks.get(s)!;
        return { look, spans: look.values.map((v) => (v === null ? undefined : [-Math.abs(v) / 2, Math.abs(v) / 2])) };
      });
    }
    return undefined;
  }

  private plot(plot: ChartPlot, category: Scale, value: Scale, group: Group, inner: Rect): void {
    const unit = group.value.displayUnit;
    if (plot.type === 'boxWhisker') drawBoxes(this, plot, category, value, inner);
    else if (isBar(plot)) this.bars(plot, category, value, group, inner, unit);
    else if (plot.type === 'bubble') this.bubbles(plot, category, value, inner);
    else this.lines(plot, category, value, inner, unit);
  }

  private bars(plot: ChartPlot, category: Scale, value: Scale, group: Group, inner: Rect, unit?: number): void {
    const n = plot.series.length;
    const overlap = (plot.overlap ?? 0) / 100;
    const gap = (plot.gapWidth ?? 150) / 100;
    // The bars and the gap between groups of them fill a category.
    const width = category.slot / (n - (n - 1) * overlap + gap);
    const from = Math.max(value.min, Math.min(value.max, group.category.crosses === undefined ? 0
      : group.category.crosses === 'max' ? value.max : group.category.crosses === 'min' ? value.min : group.category.crosses));
    const logBase = value.log ? value.min : from;
    const spans = this.spansOf(plot);
    // Where the end of each bar is, for what hangs on them.
    const ends: { look: SeriesLook; at: (Rect | undefined)[]; far: (number | undefined)[] }[] = [];
    plot.series.forEach((s, si) => {
      const look = this.looks.get(s)!;
      const points = pointsOf(s);
      const direction = group.category.reversed ? -1 : 1;
      const offset = (si * (1 - overlap) - (n - (n - 1) * overlap) / 2) * width;
      const end = { look, at: [] as (Rect | undefined)[], far: [] as (number | undefined)[] };
      ends.push(end);
      look.values.forEach((v, i) => {
        if (v === null) return;
        const span: [number, number] = spans?.[si].spans[i] ?? [logBase, v];
        const clamp = (x: number) => Math.max(value.min, Math.min(value.max, x));
        const [a, b] = [value.at(clamp(span[0])), value.at(clamp(span[1]))];
        const middle = category.at(i);
        const start = direction > 0 ? middle + offset : middle - offset - width;
        if (![a, b, start].every(Number.isFinite)) return;
        const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
        const bar: Rect = plot.horizontal
          ? { x: along(inner, lo), y: up(inner, start + width), w: (hi - lo) * inner.w, h: width * inner.h }
          : { x: along(inner, start), y: up(inner, hi), w: width * inner.w, h: (hi - lo) * inner.h };
        [end.at[i], end.far[i]] = [bar, span[1]];
        this.env.onPoint?.({
          series: s.index, point: i, plot: inner,
          ...(plot.horizontal ? { x: along(inner, b), y: up(inner, middle) } : { x: along(inner, middle), y: up(inner, b) }),
        });
        this.env.onRegion?.({ part: 'bar', box: bar, series: s.index, point: i });
        const forward = b === a ? !group.value.reversed : b > a;
        if (bar.w > 0 && bar.h > 0) {
          const paint = this.pointPaint(plot, look, i, points);
          this.box(bar, this.repeated(paint, bar, { lying: plot.horizontal, back: !forward, value: Math.abs(clamp(span[1]) - clamp(span[0])) }));
        }
        this.barLabel(plot, look, points.get(i), i, bar, forward, undefined, unit);
      });
    });
    const joined = plot.type === 'waterfall' ? (plot.connectors === false ? null : this.line(undefined, AXIS_COLOR)) : plot.seriesLines;
    if (joined && spans) {
      const path = ends.flatMap(({ at, far }) => at.flatMap((bar, i) => {
        const next = at[i + 1];
        const to = plot.type === 'waterfall' ? far[i] : far[i + 1];
        if (!bar || !next || far[i] === undefined || to === undefined) return [];
        const [a, b] = [value.at(far[i]!), value.at(to)];
        return linePath(
          plot.horizontal
            ? [{ x: along(inner, a), y: bar.y }, { x: along(inner, b), y: next.y + next.h }]
            : [{ x: bar.x + bar.w, y: up(inner, a) }, { x: next.x, y: up(inner, b) }],
        );
      }));
      this.path(path, inner, { line: joined }, inner);
    }
    ends.forEach(({ look, at, far }) => {
      const middle = (bar: Rect) => (plot.horizontal ? bar.y + bar.h / 2 : bar.x + bar.w / 2);
      drawExtras(this, plot, look, category, value, inner, far, at.map((b) => b && middle(b)));
    });
  }

  /** Line, area and scatter series. */
  private lines(plot: ChartPlot, category: Scale, value: Scale, inner: Rect, unit?: number): void {
    const stacks = isStacked(plot) ? this.stack(plot) : undefined;
    const place = (x: number, v: number): Point => ({ x: along(inner, x), y: up(inner, value.at(v)) });
    const zero = Math.max(value.min, Math.min(value.max, 0));
    const isArea = plot.type === 'area';
    const work = plot.series.map((s, si) => {
      const look = this.looks.get(s)!;
      const xs = plot.type === 'scatter' ? xValues(s, look) : undefined;
      const missing = isArea || this.format.blanks === 'zero' ? 0 : null;
      const count = Math.max(look.values.length, isArea ? this.categoryCount([plot]) : 0);
      const points = Array.from({ length: count }, (_, i): Point | undefined => {
        const v = stacks ? stacks[si].spans[i]?.[1] : (look.values[i] ?? missing);
        const x = xs ? xs[i] : i;
        if (v == null || x == null || (stacks && !isArea && look.values[i] == null)) return undefined;
        const p = place(category.at(x), v);
        return Number.isFinite(p.x) && Number.isFinite(p.y) ? p : undefined;
      });
      return { s, si, look, points };
    });

    if (isArea) {
      // Unstacked areas are drawn first to last, each over the one before.
      for (const { si, look, points } of work) {
        const top = points.filter((p) => !!p);
        if (top.length === 0) continue;
        const base = points
          .map((p, i) => p && { x: p.x, y: up(inner, value.at(stacks?.[si].spans[i]?.[0] ?? zero)) })
          .filter((p) => !!p)
          .reverse();
        const path = [...linePath([...top, ...base]), { c: 'Z' } as const];
        this.path(path, inner, this.repeated(this.pointPaint(plot, look, -1), inner, { own: true, value: value.max - value.min }), inner);
      }
    }
    drawRanges(this, plot, work.map((w) => w.points), category, inner, up(inner, value.at(zero)));
    for (const { s, si, look, points } of work) {
      drawExtras(
        this, plot, look, category, value, inner,
        look.values.map((v, i) => stacks?.[si].spans[i]?.[1] ?? v ?? undefined),
        points.map((p) => p?.x),
      );
      const own = pointsOf(s);
      if (!isArea) {
        const line = this.seriesLine(look);
        for (const run of this.runs(points)) {
          if (run.length > 1) this.path(s.smooth ? smoothPath(run) : linePath(run), inner, { line }, inner);
        }
        // Points may restyle the segment that leads to them.
        for (const [i, point] of own) {
          const [a, b] = [points[i - 1], points[i]];
          if (a && b && point.line !== undefined && !s.smooth) this.path(linePath([a, b]), inner, { line: point.line }, inner);
        }
      }
      points.forEach((p, i) => {
        if (!p || !inside(inner, p)) return;
        if (look.values[i] != null) this.env.onPoint?.({ series: s.index, point: i, x: p.x, y: p.y, plot: inner });
        const point = own.get(i);
        if (!isArea) this.marker(plot, look, point, p);
        // The label of an area is in the middle of its band.
        const from = stacks?.[si].spans[i]?.[0] ?? zero;
        const at = isArea ? { x: p.x, y: (p.y + up(inner, value.at(from))) / 2 } : p;
        const r = ((point?.marker?.size ?? s.marker?.size ?? 5) * this.env.pxPerPt) / 2;
        this.pointLabel(plot, look, point, i, at, r, undefined, unit);
      });
    }
  }

  /** `points` cut at the missing ones, or joined over them. */
  private runs(points: readonly (Point | undefined)[]): Point[][] {
    if (this.format.blanks === 'span') return [points.filter((p) => !!p)];
    const out: Point[][] = [[]];
    for (const p of points) {
      if (p) out[out.length - 1].push(p);
      else if (out[out.length - 1].length > 0) out.push([]);
    }
    return out;
  }

  private bubbles(plot: ChartPlot, category: Scale, value: Scale, inner: Rect): void {
    const sizes = plot.series.flatMap((s) => (s.sizes ?? []).map((v) => Math.abs(v ?? 0)));
    const most = largest(sizes) || 1;
    // At 100% the largest bubble is a quarter of the plot's shorter side.
    const full = ((Math.min(inner.w, inner.h) / 4) * (plot.bubbleScale ?? 100)) / 100 / 2;
    for (const s of plot.series) {
      const look = this.looks.get(s)!;
      const own = pointsOf(s);
      const xs = xValues(s, look);
      drawExtras(
        this, plot, look, category, value, inner, look.values.map((v) => v ?? undefined),
        look.values.map((_, i) => (xs[i] == null ? undefined : along(inner, category.at(xs[i]!)))),
      );
      look.values.forEach((v, i) => {
        const size = s.sizes?.[i] ?? 1;
        const x = xs[i];
        if (v === null || x == null || size === 0 || (size < 0 && !plot.showNegativeBubbles)) return;
        const c = { x: along(inner, category.at(x)), y: up(inner, value.at(v)) };
        const share = Math.abs(size) / most;
        const r = full * (plot.sizeIsWidth ? share : Math.sqrt(share));
        if (!Number.isFinite(c.x) || !Number.isFinite(c.y) || !inside(inner, c)) return;
        const box = { x: c.x - r, y: c.y - r, w: 2 * r, h: 2 * r };
        this.path(circlePath(c, r), box, this.pointPaint(plot, look, i, own), inner);
        this.pointLabel(plot, look, own.get(i), i, c, r);
      });
    }
  }

  // ------------------------------------------------------------------- round

  /** The square a pie or radar chart is drawn in. */
  roundArea(): Rect {
    const at = this.format.plotArea?.at;
    if (at?.w !== undefined && at.h !== undefined && at.w > 0 && at.h > 0) {
      const { w, h } = this.size;
      return { x: (at.x ?? 0) * w, y: (at.y ?? 0) * h, w: at.w * w, h: at.h * h };
    }
    return this.free;
  }

  /** The slices of each ring, and the room labels outside them need. */
  pieParts(plot: ChartPlot, area: Rect): PieParts {
    const ring = plot.type === 'doughnut';
    // A pie shows its first series only.
    const series = ring ? plot.series : plot.series.slice(0, 1);
    const slices = series.map((s) => {
      const look = this.looks.get(s)!;
      const amounts = look.values.map((v) => Math.abs(v ?? 0));
      const total = sum(amounts) || 1;
      const own = pointsOf(s);
      return { s, look, own, shares: amounts.map((v) => v / total) };
    });
    let [mx, my] = [0, 0];
    if (!ring && !this.format.plotArea?.at) {
      for (const { look, own, shares } of slices) {
        shares.forEach((share, i) => {
          const labels = this.labelOf(plot, look, own.get(i));
          // Beside a second pie there is no space to spare for a label that turns out not to fit.
          const beside = labels?.position === 'outEnd' || (plot.second && (labels?.position ?? 'bestFit') === 'bestFit');
          if (!labels || !beside) return;
          const block = this.labelBlock(labels, this.labelText(labels, look, i, share));
          if (!block) return;
          mx = Math.max(mx, block.w + block.style.px);
          my = Math.max(my, block.h + 0.5 * block.style.px);
        });
      }
      mx = Math.min(mx, area.w * 0.25);
      my = Math.min(my, area.h * 0.25);
    }
    const explosion = largest(slices.flatMap(({ s, own }) => [s.explosion ?? 0, ...[...own.values()].map((p) => p.explosion ?? 0)])) / 100;
    return { slices, mx, my, explosion };
  }

  private pie(plot: ChartPlot): void {
    const area = this.roundArea();
    this.box(area, this.format.plotArea ?? {});
    this.env.onRegion?.({ part: 'plot', box: area });
    const ring = plot.type === 'doughnut';
    const { slices, mx, my, explosion } = this.pieParts(plot, area);
    if (slices.length === 0) return;
    const reach = Math.max(1, Math.min(area.w / 2 - mx, area.h / 2 - my));
    const outer = reach / (1 + explosion);
    // `CT_HoleSize` defaults to 10%.
    const hole = ring ? (outer * (plot.holeSize ?? 10)) / 100 : 0;
    const thick = (outer - hole) / slices.length;
    const center = { x: area.x + area.w / 2, y: area.y + area.h / 2 };
    slices.forEach(({ s, look, own, shares }, k) => {
      let angle = (((plot.firstAngle ?? 0) - 90) * Math.PI) / 180;
      const [r0, r1] = [hole + k * thick, hole + (k + 1) * thick];
      shares.forEach((share, i) => {
        const sweep = share * Math.PI * 2;
        const mid = angle + sweep / 2;
        const away = ((own.get(i)?.explosion ?? s.explosion ?? 0) / 100) * outer;
        const c = { x: center.x + Math.cos(mid) * away, y: center.y + Math.sin(mid) * away };
        if (sweep > 0) {
          const middle = (r0 + r1) / 2;
          this.env.onPoint?.({
            series: s.index, point: i, plot: area,
            x: c.x + Math.cos(mid) * middle, y: c.y + Math.sin(mid) * middle,
            slice: { cx: c.x, cy: c.y, inner: r0, outer: r1, start: angle, sweep },
          });
          this.path(slicePath(c, r0, r1, angle, sweep), { x: c.x - r1, y: c.y - r1, w: 2 * r1, h: 2 * r1 }, this.pointPaint(plot, look, i, own));
          this.sliceLabel(plot, look, own.get(i), i, share, c, r0, r1, mid, ring);
        }
        angle += sweep;
      });
    });
  }

  sliceLabel(
    plot: ChartPlot, look: SeriesLook, point: ChartPoint | undefined, i: number, share: number,
    c: Point, r0: number, r1: number, mid: number, ring: boolean,
    /** A pie seen at a slant: how flat it is, and the height of its rim. */
    tilt = { flat: 1, rim: 0 },
    /** What it covers of its circle: another share in the second pie of a pie of pie. */
    part = share,
  ): void {
    const labels = this.labelOf(plot, look, point);
    const block = labels && this.labelBlock(labels, this.labelText(labels, look, i, share));
    if (!labels || !block) return;
    const [cos, sin] = [Math.cos(mid), Math.sin(mid)];
    // How far the block reaches from its center towards the pie's.
    const reach = Math.abs(cos) * (block.w / 2) + Math.abs(sin) * (block.h / 2) + 0.25 * block.style.px;
    let position = ring ? 'ctr' : (labels.position ?? 'bestFit');
    if (position === 'bestFit') {
      const r = r1 - reach;
      const room = 2 * r * Math.sin(Math.min(Math.PI / 2, part * Math.PI));
      position = r > 0 && (part >= 0.5 || room >= Math.hypot(block.w, block.h) * 0.9) ? 'inEnd' : 'outEnd';
    }
    const r = position === 'ctr' ? (r0 + r1) / 2 : position === 'inEnd' ? r1 - reach : r1 + reach;
    const rim = position === 'outEnd' && sin > 0 ? sin * tilt.rim : 0;
    // The slice that stands for a second pie is no value of the data.
    const of = plot.second && i === look.values.length - 1 ? undefined : { series: look.series.index, point: i };
    this.label(labels, block.lines, block.style, c.x + cos * r, c.y + sin * r * tilt.flat + rim, of);
  }

  private radar(plot: ChartPlot): void {
    const area = this.roundArea();
    const group = this.format.axes[plot.axes ?? 0];
    const count = this.categoryCount([plot]);
    if (!group || count === 0) return;
    const names = inheritText(this.format.text, group.category.text);
    const style = this.style(names);
    const lh = style.px * LINE_HEIGHT;
    const shown = !group.category.hidden && group.category.tickLabels !== 'none' && count <= MAX_LABELS;
    const labels = shown ? this.data.categories.map((n) => this.ellipsis(n, this.size.w * 0.25, style)) : [];
    const mx = this.format.plotArea?.inner ? 0 : this.width(labels, style);
    const my = this.format.plotArea?.inner || !shown ? 0 : lh * 1.3;
    const r = Math.max(1, Math.min(area.w / 2 - mx, area.h / 2 - my));
    const c = { x: area.x + area.w / 2, y: area.y + area.h / 2 };
    const range: [number, number] = [Infinity, -Infinity];
    for (const s of plot.series) {
      for (const v of this.looks.get(s)!.values) if (v !== null) { range[0] = Math.min(range[0], v); range[1] = Math.max(range[1], v); }
    }
    const axisStyle = this.inherited(group.value.text);
    const scale = valueScale(range[0], range[1], group.value, { maxSteps: Math.min(MAX_STEPS, Math.floor(r / (1.5 * axisStyle.px))) });
    const spoke = (i: number, t: number): Point => {
      const a = (i / count) * Math.PI * 2 - Math.PI / 2;
      return { x: c.x + Math.cos(a) * r * t, y: c.y + Math.sin(a) * r * t };
    };
    const box = { x: c.x - r, y: c.y - r, w: 2 * r, h: 2 * r };
    const round = (t: number) => [...linePath(Array.from({ length: count }, (_, i) => spoke(i, t))), { c: 'Z' } as const];
    if (group.value.gridlines && count * scale.ticks.length < 100_000) {
      this.path(scale.ticks.flatMap((v) => round(scale.at(v))), box, { line: group.value.gridlines });
    }
    if (!group.value.hidden) {
      const spokes = Array.from({ length: count }, (_, i) => linePath([c, spoke(i, 1)])).flat();
      this.path(spokes, box, { line: this.line(group.value.line, AXIS_COLOR) });
    }
    for (const s of plot.series) {
      const look = this.looks.get(s)!;
      const own = pointsOf(s);
      const points = Array.from({ length: count }, (_, i): Point | undefined => {
        const v = look.values[i];
        const t = v == null ? NaN : scale.at(Math.max(scale.min, Math.min(scale.max, v)));
        return Number.isFinite(t) ? spoke(i, t) : undefined;
      });
      const line = this.seriesLine(look);
      if (plot.filled) {
        const path = [...linePath(points.filter((p) => !!p)), { c: 'Z' } as const];
        this.path(path, box, this.pointPaint(plot, look, -1));
      } else {
        // Closed: the last category leads back to the first.
        for (const run of this.runs(points)) {
          if (run.length > 1) this.path([...linePath(run), ...(run.length === count ? [{ c: 'Z' } as const] : [])], box, { line });
        }
      }
      points.forEach((p, i) => {
        if (!p) return;
        if (!plot.filled) this.marker(plot, look, own.get(i), p);
        this.pointLabel(plot, look, own.get(i), i, p, (MARKER_PT * this.env.pxPerPt) / 2);
      });
    }
    if (!group.value.hidden && group.value.tickLabels !== 'none') {
      for (const v of scale.ticks) {
        const p = spoke(0, scale.at(v));
        this.text([this.number(v, group.value.numberFormat)], p.x - LABEL_GAP * axisStyle.px, p.y, axisStyle, 'right');
      }
    }
    labels.forEach((name, i) => {
      const p = spoke(i, 1);
      const [dx, dy] = [(p.x - c.x) / r, (p.y - c.y) / r];
      const align = dx > 0.05 ? 'left' : dx < -0.05 ? 'right' : 'center';
      this.text([name], p.x + dx * LABEL_GAP * style.px, p.y + dy * lh * 0.65, style, align);
    });
  }
}

/** What the caption of display units says without words of its own. */
function unitName(unit: number): string {
  const names: Partial<Record<string, string>> = slidesCanvasMessages().units;
  return names[displayUnitName(unit) ?? ''] ?? `x ${unit}`;
}

export const along = (r: Rect, t: number): number => r.x + t * r.w;
export const up = (r: Rect, t: number): number => r.y + (1 - t) * r.h;
const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const inside = (r: Rect, p: Point): boolean =>
  p.x >= r.x - 0.5 && p.x <= r.x + r.w + 0.5 && p.y >= r.y - 0.5 && p.y <= r.y + r.h + 0.5;

/** Drawn as lines, so its legend key is one; ribbons of a 3-D chart are not. */
const isLined = (plot: ChartPlot): boolean =>
  !plot.solid && (plot.type === 'line' || plot.type === 'scatter' || (plot.type === 'radar' && !plot.filled));
const isBar = (plot: ChartPlot): boolean => plot.type === 'bar' || plot.type === 'waterfall' || plot.type === 'funnel';

export const pointsOf = (s: ChartSeriesFormat): Map<number, ChartPoint> => new Map((s.points ?? []).map((p) => [p.index, p]));

/** Horizontal values of a scatter series: 1, 2, 3, … when it has none. */
export const xValues = (s: ChartSeriesFormat, look: SeriesLook): (number | null)[] =>
  s.x?.some((v) => v !== null) ? s.x : look.values.map((_, i) => i + 1);

const representative = (fill: Fill, fallback: ThemeColor): ThemeColor =>
  fill.kind === 'gradient' ? fallback : fill;

export function circlePath(c: Point, r: number): FreeformCommand[] {
  return [
    { c: 'M', x: c.x + r, y: c.y },
    { c: 'A', cx: c.x, cy: c.y, rx: r, ry: r, start: 0, sweep: Math.PI * 2 },
    { c: 'Z' },
  ];
}

export function slicePath(c: Point, r0: number, r1: number, start: number, sweep: number): FreeformCommand[] {
  const at = (r: number, a: number): Point => ({ x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r });
  const arc = (r: number, from: number, by: number): FreeformCommand => ({
    c: 'A', cx: c.x, cy: c.y, rx: r, ry: r, start: from, sweep: by,
  });
  const whole = sweep > Math.PI * 2 - 1e-6;
  // No seam in a slice that is the whole circle.
  if (whole) {
    const hole: FreeformCommand[] = r0 > 0 ? [{ c: 'M', ...at(r0, start) }, arc(r0, start, -Math.PI * 2), { c: 'Z' }] : [];
    return [{ c: 'M', ...at(r1, start) }, arc(r1, start, Math.PI * 2), { c: 'Z' }, ...hole];
  }
  if (!(r0 > 0)) return [{ c: 'M', ...c }, { c: 'L', ...at(r1, start) }, arc(r1, start, sweep), { c: 'Z' }];
  return [
    { c: 'M', ...at(r1, start) },
    arc(r1, start, sweep),
    { c: 'L', ...at(r0, start + sweep) },
    arc(r0, start + sweep, -sweep),
    { c: 'Z' },
  ];
}

/** A curve through every point, tangent to the line between its neighbors. */
function smoothPath(p: readonly Point[]): FreeformCommand[] {
  const out: FreeformCommand[] = [{ c: 'M', ...p[0] }];
  for (let i = 1; i < p.length; i++) {
    const [a, b] = [p[i - 1], p[i]];
    const [before, after] = [p[i - 2] ?? a, p[i + 1] ?? b];
    out.push({
      c: 'C',
      x1: a.x + (b.x - before.x) / 6, y1: a.y + (b.y - before.y) / 6,
      x2: b.x - (after.x - a.x) / 6, y2: b.y - (after.y - a.y) / 6,
      x: b.x, y: b.y,
    });
  }
  return out;
}

export function markerPath(symbol: string, { x, y }: Point, r: number): FreeformCommand[] {
  const poly = (...points: [number, number][]): FreeformCommand[] => [
    ...linePath(points.map(([dx, dy]) => ({ x: x + dx * r, y: y + dy * r }))),
    { c: 'Z' },
  ];
  const strokes = (...lines: [number, number, number, number][]): FreeformCommand[] =>
    lines.flatMap(([a, b, c, d]) => linePath([{ x: x + a * r, y: y + b * r }, { x: x + c * r, y: y + d * r }]));
  switch (symbol) {
    case 'circle': return circlePath({ x, y }, r);
    case 'square': return poly([-1, -1], [1, -1], [1, 1], [-1, 1]);
    case 'diamond': return poly([0, -1], [1, 0], [0, 1], [-1, 0]);
    case 'triangle': return poly([0, -1], [1, 1], [-1, 1]);
    case 'x': return strokes([-1, -1, 1, 1], [1, -1, -1, 1]);
    case 'plus': return strokes([0, -1, 0, 1], [-1, 0, 1, 0]);
    case 'star': return strokes([-1, -1, 1, 1], [1, -1, -1, 1], [0, -1, 0, 1]);
    case 'dash': return poly([-1, -0.2], [1, -0.2], [1, 0.2], [-1, 0.2]);
    default: return poly([0, -0.2], [1, -0.2], [1, 0.2], [0, 0.2]);
  }
}
