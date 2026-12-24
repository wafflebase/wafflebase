import type { ChartElement, FreeformCommand, Stroke } from '../../model/element';
import {
  autoChartColor,
  axisTitleText,
  CHART_TEXT_SIZE,
  inheritText,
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
import { resolveFont, type Fill, type Theme, type ThemeColor } from '../../model/theme';
import { categoryScale, valueScale, type Scale } from './chart-scale';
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

export interface TextStyle {
  px: number;
  bold: boolean;
  italic: boolean;
  family: string;
  color: ThemeColor;
}

export type ChartMark =
  | { kind: 'path'; path: FreeformCommand[]; fill?: Fill; line?: Stroke; box: Rect; clip?: Rect }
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
}

const LINE_HEIGHT = 1.2;
/** Room around titles, the legend and the plot, in ems of the chart's text. */
const GAP = 0.6;
/** Between an axis and its labels, and a point and its label, in ems. */
const LABEL_GAP = 0.4;
/** Length of a tick mark, in ems. */
const TICK = 0.3;
const MAX_LABEL_LINES = 3;
/** Steps of an automatic value axis, however long it is. */
const MAX_STEPS = 10;
/** Most of the chart that axis labels or a legend may take. */
const MAX_LABEL_SHARE = 0.4;
/** More labels than this are never legible. */
const MAX_LABELS = 2_000;

/** Office's automatic axis lines and gridlines: 0.75 pt, text color at 75% tint. */
const AXIS_COLOR: ThemeColor = { kind: 'role', role: 'text', mods: 'tint 75000' };
/** Office's automatic line series are 2.25 pt wide, with 7 pt markers. */
const SERIES_LINE_PT = 2.25;
const MARKER_PT = 7;
const AUTO_SYMBOLS = ['diamond', 'square', 'triangle', 'x', 'star', 'circle', 'plus', 'dot', 'dash'] as const;

const WHITE: ThemeColor = { kind: 'srgb', value: '#FFFFFF' };
const sum = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0);
const largest = (v: readonly number[], floor = 0): number => v.reduce((a, b) => Math.max(a, b), floor);

const rectPath = ({ x, y, w, h }: Rect): FreeformCommand[] => [
  { c: 'M', x, y }, { c: 'L', x: x + w, y }, { c: 'L', x: x + w, y: y + h }, { c: 'L', x, y: y + h }, { c: 'Z' },
];
const linePath = (points: readonly Point[]): FreeformCommand[] =>
  points.map((p, i) => ({ c: i ? 'L' : 'M', x: p.x, y: p.y }));

interface Point {
  x: number;
  y: number;
}

/** What one series paints with, defaults filled in. */
interface SeriesLook {
  series: ChartSeriesFormat;
  name: string;
  values: (number | null)[];
  color: ThemeColor;
}

/** One group of plots on its two axes. */
interface Group {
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

interface AxisLook {
  axis: ChartAxis;
  vertical: boolean;
  scale: Scale;
  style: TextStyle;
  labels: AxisLabel[];
  rotation: number;
  /** Px from the axis line to the far side of its labels. */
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
  return new ChartLayout(data, format, size, env).run();
}

class ChartLayout {
  private readonly marks: ChartMark[] = [];
  /** Labels stand above every series. */
  private readonly labelMarks: ChartMark[] = [];
  private readonly em: number;
  /** Room left for the plot. */
  private free: Rect;
  private readonly looks = new Map<ChartSeriesFormat, SeriesLook>();

  constructor(
    private readonly data: ChartElement['data'],
    private readonly format: ChartFormat,
    private readonly size: { w: number; h: number },
    private readonly env: ChartEnv,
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
    this.title();
    this.legend();
    const round = format.plots.filter((p) => p.type === 'pie' || p.type === 'doughnut');
    const radar = format.plots.filter((p) => p.type === 'radar');
    if (round.length > 0) for (const plot of round) this.pie(plot);
    else if (radar.length > 0) for (const plot of radar) this.radar(plot);
    else this.cartesian();
    return [...this.marks, ...this.labelMarks];
  }

  // ------------------------------------------------------------------ helpers

  private style(text: ChartText): TextStyle {
    return {
      px: (text.size ?? CHART_TEXT_SIZE) * this.env.pxPerPt,
      bold: text.bold ?? false,
      italic: text.italic ?? false,
      family: resolveFont(text.font ?? { kind: 'role', role: 'body' }, this.env.theme),
      color: text.color ?? { kind: 'role', role: 'text' },
    };
  }

  private inherited(text: ChartText | undefined): TextStyle {
    return this.style(inheritText(this.format.text, text));
  }

  private width(lines: readonly string[], style: TextStyle): number {
    return largest(lines.map((l) => this.env.measure(l, style)));
  }

  private path(path: FreeformCommand[], box: Rect, paint: ChartPaint, clip?: Rect, into = this.marks): void {
    const fill = paint.fill ?? undefined;
    const line = paint.line && paint.line.width > 0 ? paint.line : undefined;
    if (path.length > 0 && (fill || line)) {
      into.push({ kind: 'path', path, box, ...(fill && { fill }), ...(line && { line }), ...(clip && { clip }) });
    }
  }

  private box(rect: Rect, paint: ChartPaint, into = this.marks): void {
    this.path(rectPath(rect), rect, paint, undefined, into);
  }

  /** Lines of text whose block is centered on `y`. */
  private text(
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
  private wrap(text: string, max: number, style: TextStyle, maxLines = 50): string[] | undefined {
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

  private ellipsis(text: string, max: number, style: TextStyle): string {
    if (this.env.measure(text, style) <= max) return text;
    let [fits, over] = [0, text.length];
    while (over - fits > 1) {
      const mid = (fits + over) >> 1;
      if (this.env.measure(`${text.slice(0, mid)}…`, style) <= max) fits = mid;
      else over = mid;
    }
    return `${text.slice(0, fits)}…`;
  }

  private line(line: Stroke | null | undefined, color: ThemeColor, widthPt = 0.75): Stroke | null {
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

  private legendEntries(): { label: string; paint: (at: Rect) => void; wide: boolean }[] {
    const { format } = this;
    const out: { label: string; paint: (at: Rect) => void; wide: boolean }[] = [];
    for (const plot of format.plots) {
      if (this.varies(plot)) {
        const look = this.looks.get(plot.series[0])!;
        const count = Math.max(this.data.categories.length, look.values.length);
        const points = pointsOf(look.series);
        for (let i = 0; i < Math.min(count, MAX_LABELS); i++) {
          out.push({
            label: this.data.categories[i] || slidesCanvasMessages().slice(i + 1),
            wide: false,
            paint: (at) => this.box(at, this.pointPaint(plot, look, i, points)),
          });
        }
        continue;
      }
      const entries = plot.series.map((s) => {
        const look = this.looks.get(s)!;
        const lined = plot.type === 'line' || plot.type === 'scatter' || (plot.type === 'radar' && !plot.filled);
        return {
          label: look.name,
          wide: lined,
          paint: (at: Rect) => {
            if (!lined) return this.box(at, this.pointPaint(plot, look, -1));
            const y = at.y + at.h / 2;
            this.path(linePath([{ x: at.x, y }, { x: at.x + at.w, y }]), at, { line: this.seriesLine(look) });
            this.marker(plot, look, undefined, { x: at.x + at.w / 2, y });
          },
        };
      });
      // Listed from the top of the stack down, to match what is next to them.
      const beside = this.data.legend === 'left' || this.data.legend === 'right';
      const stacked = plot.grouping === 'stacked' || plot.grouping === 'percentStacked';
      out.push(...(beside && stacked && !plot.horizontal ? entries.reverse() : entries));
    }
    const hidden = new Set(format.legend?.hidden);
    return out.filter((_, i) => !hidden.has(i));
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
    this.box({ x: x - keyGap, y, w: w + 2 * keyGap, h }, legend);
    shown.forEach((row, r) => {
      const cy = y + (r + 0.5) * lh;
      let left = beside ? x : x + (w - rowWidth(row)) / 2;
      for (const i of row) {
        const key = entries[i].wide ? 2 * style.px : 0.55 * style.px;
        const keyH = 0.55 * style.px;
        entries[i].paint({ x: left + (keyW - key) / 2, y: cy - keyH / 2, w: key, h: keyH });
        this.text([labels[i]], left + keyW + keyGap, cy, style, 'left');
        left += widths[i] + between;
      }
    });
    if (!legend.overlay) this.reserve(side, (beside ? w : h) + pad);
  }

  // ------------------------------------------------------------ series paint

  private varies(plot: ChartPlot): boolean {
    return !!plot.varyColors && (plot.series.length === 1 || plot.type === 'pie' || plot.type === 'doughnut') && plot.series.length > 0;
  }

  /** Fill and outline of a bar, slice, area or bubble. `i` < 0 ⇒ of the series. */
  private pointPaint(plot: ChartPlot, look: SeriesLook, i: number, points = pointsOf(look.series)): ChartPaint {
    const { series } = look;
    const point = points.get(i);
    const auto = this.varies(plot) && i >= 0 ? autoChartColor(i) : look.color;
    const fill = point?.fill !== undefined ? point.fill : series.fill !== undefined ? series.fill : auto;
    const line = point?.line !== undefined ? point.line : series.line;
    if (series.invertNegative && (look.values[i] ?? 0) < 0 && point?.fill === undefined) return { fill: WHITE, line };
    return { fill, line };
  }

  private seriesLine({ series, color }: SeriesLook): Stroke | null {
    return this.line(series.line, color, SERIES_LINE_PT);
  }

  private marker(plot: ChartPlot, look: SeriesLook, point: ChartPoint | undefined, at: Point): void {
    const own: ChartMarker | undefined = point?.marker ?? look.series.marker;
    const shown = own ? own.symbol !== 'none' : plot.markers;
    if (!shown) return;
    const auto = look.series.autoColor ?? look.series.index;
    const symbol = !own || own.symbol === 'auto' ? AUTO_SYMBOLS[auto % AUTO_SYMBOLS.length] : own.symbol;
    // `ST_MarkerSize` defaults to 5, which a stated marker without a size has.
    const r = ((own ? (own.size ?? 5) : MARKER_PT) * this.env.pxPerPt) / 2;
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

  private labelOf(plot: ChartPlot, look: SeriesLook, point: ChartPoint | undefined): ChartLabels | undefined {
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

  private labelText(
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
      parts.push(x != null ? formatNumber(x, undefined) : (this.data.categories[i] ?? ''));
    }
    if (labels.value && value != null) parts.push(formatNumber(value / unit, code));
    if (labels.percent && share !== undefined) {
      parts.push(formatNumber(share, labels.numberFormat?.includes('%') ? labels.numberFormat : '0%'));
    }
    const size = look.series.sizes?.[i];
    if (labels.size && size != null) parts.push(formatNumber(size, code));
    return parts.join(labels.separator ?? ', ');
  }

  /** A label whose block is centered on `(x, y)`. */
  private label(labels: ChartLabels, lines: string[], style: TextStyle, x: number, y: number): void {
    const cx = x + (labels.offset?.x ?? 0) * this.size.w;
    const cy = y + (labels.offset?.y ?? 0) * this.size.h;
    const w = this.width(lines, style) + LABEL_GAP * style.px;
    const h = (lines.length * LINE_HEIGHT + 0.1) * style.px;
    this.box({ x: cx - w / 2, y: cy - h / 2, w, h }, labels, this.labelMarks);
    this.text(lines, cx, cy, style, 'center', labels.text?.rotation, this.labelMarks);
  }

  private labelBlock(labels: ChartLabels, text: string): { lines: string[]; style: TextStyle; w: number; h: number } | undefined {
    if (!text || this.labelMarks.length > MAX_LABELS) return undefined;
    const style = this.inherited(labels.text);
    const lines = text.split('\n');
    return { lines, style, w: this.width(lines, style), h: lines.length * LINE_HEIGHT * style.px };
  }

  /** The label of a bar: in it, at one of its ends, or past the far one. */
  private barLabel(
    plot: ChartPlot, look: SeriesLook, point: ChartPoint | undefined, i: number,
    bar: Rect, forward: boolean, share: number | undefined, unit?: number,
  ): void {
    const labels = this.labelOf(plot, look, point);
    const block = labels && this.labelBlock(labels, this.labelText(labels, look, i, share, unit));
    if (!labels || !block) return;
    const stacked = plot.grouping === 'stacked' || plot.grouping === 'percentStacked';
    const position = labels.position ?? (stacked ? 'ctr' : 'outEnd');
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
    this.label(labels, block.lines, block.style, cx + (lying ? dir * from : 0), cy + (lying ? 0 : dir * from));
  }

  /** The label of a point on a line, beside its marker. */
  private pointLabel(plot: ChartPlot, look: SeriesLook, point: ChartPoint | undefined, i: number, at: Point, r: number, share?: number, unit?: number): void {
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
    this.label(labels, block.lines, block.style, at.x + x, at.y + y);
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
    for (const { category, value } of axes) {
      this.gridlines(value, inner);
      this.gridlines(category, inner);
    }
    const order: ChartPlot['type'][] = ['area', 'bar', 'line', 'scatter', 'bubble'];
    for (const type of order) {
      for (const { group, category, value } of axes) {
        for (const plot of group.plots) if (plot.type === type) this.plot(plot, category.scale, value.scale, group, inner);
      }
    }
    for (const { category, value } of axes) {
      this.axis(value, category, inner);
      this.axis(category, value, inner);
    }
  }

  private groups(): Group[] {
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
        if (stackedKind(plot)) {
          for (const { spans } of this.stack(plot)) for (const s of spans) if (s) { cover(range, s[0]); cover(range, s[1]); }
        } else {
          for (const s of plot.series) for (const v of this.looks.get(s)!.values) if (v !== null) cover(range, v);
        }
        for (const s of plot.series) for (const v of xValues(s, this.looks.get(s)!)) if (v !== null) cover(xRange, v);
      }
      return [{
        category, value, plots, range, xRange,
        flipped: plots.some((p) => p.type === 'bar' && p.horizontal),
        percent: plots.every((p) => p.grouping === 'percentStacked'),
        numeric: plots.every((p) => p.type === 'scatter' || p.type === 'bubble'),
      }];
    });
  }

  private categoryCount(plots: readonly ChartPlot[]): number {
    return largest([
      this.data.categories.length,
      ...plots.flatMap((p) => p.series.map((s) => this.looks.get(s)!.values.length)),
    ]);
  }

  private axisLook(group: Group, axis: ChartAxis, inner: Rect): AxisLook {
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
          const text = formatNumber(v / unit, code);
          return { at: scale.at(v), lines: [text], width: this.env.measure(text, style) };
        });
      let scale = make(vertical ? Math.min(MAX_STEPS, Math.floor(length / (2 * style.px))) : MAX_STEPS);
      let labels = toLabels(scale);
      // Lying labels take their own width: as many steps as leave them apart.
      for (let steps = MAX_STEPS - 1; !vertical && !axis.majorUnit && steps > 0; steps--) {
        const step = length / Math.max(1, labels.length - 1);
        if (largest(labels.map((l) => l.width)) + 0.4 * style.px <= step) break;
        scale = make(steps);
        labels = toLabels(scale);
      }
      const depth = none ? 0 : gap + (vertical ? largest(labels.map((l) => l.width)) : lh);
      return { axis, vertical, scale, style, labels: none ? [] : labels, rotation: 0, depth };
    }

    const between = group.value.between ?? !group.plots.every((p) => p.type === 'area');
    const count = this.categoryCount(group.plots);
    const scale = categoryScale(count, axis, between || group.plots.some((p) => p.type === 'bar'));
    if (none) return { axis, vertical, scale, style, labels: [], rotation: 0, depth: 0 };
    return { axis, vertical, scale, style, ...this.categoryLabels(axis, vertical, scale, style, length, gap) };
  }

  /** Labels that fit: whole, then wrapped, then slanted, then only some. */
  private categoryLabels(
    axis: ChartAxis, vertical: boolean, scale: Scale, style: TextStyle, length: number, gap: number,
  ): Pick<AxisLook, 'labels' | 'rotation' | 'depth'> {
    const names = this.data.categories;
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
    const at = axis.crosses ?? (other.axis.logBase ? scale.min : 0);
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

  private axisTitle(look: AxisLook): { lines: string[]; style: TextStyle; rotation: number; depth: number } | undefined {
    const { title, hidden } = look.axis;
    if (!title?.content || hidden) return undefined;
    const style = this.style(axisTitleText(this.format.text, title.text));
    const rotation = title.text?.rotation ?? (look.vertical ? -90 : 0);
    const max = (look.vertical && rotation ? this.size.h : this.size.w) * 0.8;
    const lines = title.content
      .split('\n')
      .flatMap((l) => this.wrap(l, max, style) ?? [this.ellipsis(l, max, style)]);
    const across = look.vertical !== (rotation !== 0);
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
      const [edge, l] = look.rotation < 0 ? (['left', look.labels[0]] as const) : (['right', look.labels[look.labels.length - 1]] as const);
      const lean = l.width * Math.cos((look.rotation * Math.PI) / 180);
      inset[edge] = Math.max(inset[edge], lean - (edge === 'left' ? l.at : 1 - l.at) * length);
    }
  }

  private gridlines(look: AxisLook, inner: Rect): void {
    const { axis, scale, vertical } = look;
    if (!axis.gridlines || axis.gridlines.width <= 0) return;
    const at =
      scale.slot === 0
        ? scale.ticks.map(scale.at)
        : Array.from({ length: Math.min(MAX_LABELS, Math.round(1 / scale.slot)) + 1 }, (_, i) => i * scale.slot);
    const path = at.flatMap((t): FreeformCommand[] => {
      if (!(t >= -1e-6 && t <= 1 + 1e-6)) return [];
      return vertical
        ? linePath([{ x: inner.x, y: up(inner, t) }, { x: inner.x + inner.w, y: up(inner, t) }])
        : linePath([{ x: along(inner, t), y: inner.y }, { x: along(inner, t), y: inner.y + inner.h }]);
    });
    this.path(path, inner, { line: axis.gridlines });
  }

  private axis(look: AxisLook, other: AxisLook, inner: Rect): void {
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
    this.path(path, inner, { line });

    const side = this.labelSide(look, other);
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
    this.box({ x: p.x - w / 2, y: p.y - h / 2, w, h }, axis.title ?? {});
    this.text(title.lines, p.x, p.y, title.style, 'center', title.rotation);
  }

  /** What each series of a stacked plot covers: `[from, to]` per category. */
  private stack(plot: ChartPlot): { look: SeriesLook; spans: ([number, number] | undefined)[] }[] {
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

  private plot(plot: ChartPlot, category: Scale, value: Scale, group: Group, inner: Rect): void {
    const unit = group.value.displayUnit;
    if (plot.type === 'bar') this.bars(plot, category, value, group, inner, unit);
    else if (plot.type === 'bubble') this.bubbles(plot, category, value, inner);
    else this.lines(plot, category, value, inner, unit);
  }

  private bars(plot: ChartPlot, category: Scale, value: Scale, group: Group, inner: Rect, unit?: number): void {
    const stacked = stackedKind(plot);
    const n = plot.series.length;
    const overlap = (plot.overlap ?? 0) / 100;
    const gap = (plot.gapWidth ?? 150) / 100;
    // The bars and the gap between groups of them fill a category.
    const width = category.slot / (n - (n - 1) * overlap + gap);
    const from = Math.max(value.min, Math.min(value.max, group.category.crosses === undefined ? 0
      : group.category.crosses === 'max' ? value.max : group.category.crosses === 'min' ? value.min : group.category.crosses));
    const logBase = group.value.logBase ? value.min : from;
    const spans = stacked ? this.stack(plot) : undefined;
    plot.series.forEach((s, si) => {
      const look = this.looks.get(s)!;
      const points = pointsOf(s);
      const direction = group.category.reversed ? -1 : 1;
      const offset = (si * (1 - overlap) - (n - (n - 1) * overlap) / 2) * width;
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
        if (bar.w > 0 && bar.h > 0) this.box(bar, this.pointPaint(plot, look, i, points));
        this.barLabel(plot, look, points.get(i), i, bar, b === a ? !group.value.reversed : b > a, undefined, unit);
      });
    });
  }

  /** Line, area and scatter series. */
  private lines(plot: ChartPlot, category: Scale, value: Scale, inner: Rect, unit?: number): void {
    const stacks = stackedKind(plot) ? this.stack(plot) : undefined;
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
        this.path(path, inner, this.pointPaint(plot, look, -1), inner);
      }
    }
    for (const { s, si, look, points } of work) {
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
  private roundArea(): Rect {
    const at = this.format.plotArea?.at;
    if (at?.w !== undefined && at.h !== undefined && at.w > 0 && at.h > 0) {
      const { w, h } = this.size;
      return { x: (at.x ?? 0) * w, y: (at.y ?? 0) * h, w: at.w * w, h: at.h * h };
    }
    return this.free;
  }

  private pie(plot: ChartPlot): void {
    const area = this.roundArea();
    this.box(area, this.format.plotArea ?? {});
    const ring = plot.type === 'doughnut';
    // A pie shows its first series only.
    const series = ring ? plot.series : plot.series.slice(0, 1);
    if (series.length === 0) return;
    const slices = series.map((s) => {
      const look = this.looks.get(s)!;
      const amounts = look.values.map((v) => Math.abs(v ?? 0));
      const total = sum(amounts) || 1;
      const own = pointsOf(s);
      return { s, look, own, shares: amounts.map((v) => v / total) };
    });
    // Labels outside the pie need room around it.
    let [mx, my] = [0, 0];
    if (!ring && !this.format.plotArea?.at) {
      for (const { look, own, shares } of slices) {
        shares.forEach((share, i) => {
          const labels = this.labelOf(plot, look, own.get(i));
          if (!labels || !(labels.position === 'outEnd')) return;
          const block = this.labelBlock(labels, this.labelText(labels, look, i, share));
          if (!block) return;
          mx = Math.max(mx, block.w + block.style.px);
          my = Math.max(my, block.h + 0.5 * block.style.px);
        });
      }
      mx = Math.min(mx, area.w * 0.25);
      my = Math.min(my, area.h * 0.25);
    }
    const reach = Math.max(1, Math.min(area.w / 2 - mx, area.h / 2 - my));
    const explosion = largest(slices.flatMap(({ s, own }) => [s.explosion ?? 0, ...[...own.values()].map((p) => p.explosion ?? 0)])) / 100;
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
          this.path(slicePath(c, r0, r1, angle, sweep), { x: c.x - r1, y: c.y - r1, w: 2 * r1, h: 2 * r1 }, this.pointPaint(plot, look, i, own));
          this.sliceLabel(plot, look, own.get(i), i, share, c, r0, r1, mid, ring);
        }
        angle += sweep;
      });
    });
  }

  private sliceLabel(
    plot: ChartPlot, look: SeriesLook, point: ChartPoint | undefined, i: number, share: number,
    c: Point, r0: number, r1: number, mid: number, ring: boolean,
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
      const room = 2 * r * Math.sin(Math.min(Math.PI / 2, share * Math.PI));
      position = r > 0 && (share >= 0.5 || room >= Math.hypot(block.w, block.h) * 0.9) ? 'inEnd' : 'outEnd';
    }
    const r = position === 'ctr' ? (r0 + r1) / 2 : position === 'inEnd' ? r1 - reach : r1 + reach;
    this.label(labels, block.lines, block.style, c.x + cos * r, c.y + sin * r);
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
        this.text([formatNumber(v, group.value.numberFormat)], p.x - LABEL_GAP * axisStyle.px, p.y, axisStyle, 'right');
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

const along = (r: Rect, t: number): number => r.x + t * r.w;
const up = (r: Rect, t: number): number => r.y + (1 - t) * r.h;
const inside = (r: Rect, p: Point): boolean =>
  p.x >= r.x - 0.5 && p.x <= r.x + r.w + 0.5 && p.y >= r.y - 0.5 && p.y <= r.y + r.h + 0.5;

const stackedKind = (plot: ChartPlot): boolean => plot.grouping === 'stacked' || plot.grouping === 'percentStacked';

const pointsOf = (s: ChartSeriesFormat): Map<number, ChartPoint> => new Map((s.points ?? []).map((p) => [p.index, p]));

/** Horizontal values of a scatter series: 1, 2, 3, … when it has none. */
const xValues = (s: ChartSeriesFormat, look: SeriesLook): (number | null)[] =>
  s.x?.some((v) => v !== null) ? s.x : look.values.map((_, i) => i + 1);

const representative = (fill: Fill, fallback: ThemeColor): ThemeColor =>
  fill.kind === 'gradient' ? fallback : fill;

function circlePath(c: Point, r: number): FreeformCommand[] {
  return [
    { c: 'M', x: c.x + r, y: c.y },
    { c: 'A', cx: c.x, cy: c.y, rx: r, ry: r, start: 0, sweep: Math.PI * 2 },
    { c: 'Z' },
  ];
}

function slicePath(c: Point, r0: number, r1: number, start: number, sweep: number): FreeformCommand[] {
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

function markerPath(symbol: string, { x, y }: Point, r: number): FreeformCommand[] {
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
