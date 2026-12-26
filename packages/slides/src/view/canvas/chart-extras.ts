import type { ChartPlot, ChartTrendline } from '../../model/chart';
import { isStacked } from '../../model/chart';
import type { FreeformCommand, Stroke } from '../../model/element';
import type { ThemeColor } from '../../model/theme';
import { formatNumber } from '../../model/chart-number-format';
import {
  along, AXIS_COLOR, inside, LABEL_GAP, largest, LINE_HEIGHT, linePath, sum, up, xValues,
  type ChartLayout, type LegendEntry, type Point, type Rect, type SeriesLook,
} from './chart-layout';
import type { Scale } from './chart-scale';
import { errorSpans, fitTrend, movingAverage, type MathRun, type Trend } from './chart-trend';
import { slidesCanvasMessages } from './messages';

/** Trend lines, error bars, drop and high-low lines, up and down bars. */

const TEXT: ThemeColor = { kind: 'role', role: 'text' };
/** Straight pieces a curved trend line is drawn as. */
const CURVE_STEPS = 100;
/** Half the length of the cap of an error bar, in ems of the chart's text. */
const CAP = 0.3;
/** An exponent's size and rise, in ems. */
const UP_SIZE = 0.65;
const UP_RISE = 0.35;

const trendsOf = (plot: ChartPlot, look: SeriesLook): ChartTrendline[] =>
  // Office offers none for these.
  isStacked(plot) || plot.solid || plot.type === 'radar' ? [] : (look.series.trendlines ?? []);

/** Where the points of a series are on the horizontal axis: its x values, its dates, or 1, 2, 3, … */
function positions(l: ChartLayout, plot: ChartPlot, look: SeriesLook): (number | null)[] {
  if (plot.type === 'scatter' || plot.type === 'bubble') return xValues(look.series, look);
  const axis = l.format.axes[plot.axes ?? 0]?.category;
  const { dates } = axis ?? {};
  return look.values.map((_, i) => (axis?.type === 'date' && dates ? (dates[i] ?? null) : i + 1));
}

interface Curve {
  from: number;
  to: number;
  /** The points of a moving average, or the curve. */
  points: { x: number; y: number }[];
  trend?: Trend;
}

function curveOf(t: ChartTrendline, xs: readonly (number | null)[], look: SeriesLook): Curve | undefined {
  const known = xs.flatMap((x, i) => {
    const y = look.values[i];
    return x === null || y == null ? [] : [{ x, y }];
  });
  if (known.length < 2) return undefined;
  if (t.type === 'movingAvg') {
    const points = movingAverage(look.values, t.period ?? 2).flatMap((y, i) => {
      const x = xs[i];
      return y === null || x == null ? [] : [{ x, y }];
    });
    return points.length > 1 ? { from: points[0].x, to: points[points.length - 1].x, points } : undefined;
  }
  const trend = fitTrend(t, known);
  if (!trend) return undefined;
  const from = known.reduce((m, p) => Math.min(m, p.x), Infinity) - (t.backward ?? 0);
  const to = known.reduce((m, p) => Math.max(m, p.x), -Infinity) + (t.forward ?? 0);
  const steps = t.type === 'linear' ? 1 : CURVE_STEPS;
  const points = Array.from({ length: steps + 1 }, (_, i) => {
    const x = from + ((to - from) * i) / steps;
    return { x, y: trend.at(x) };
  }).filter((p) => Number.isFinite(p.y));
  return { from, to, points, trend };
}

/** What trend lines and error bars add to the values the axes must cover. */
export function extraRange(l: ChartLayout, plot: ChartPlot, coverY: (v: number) => void, coverX: (v: number) => void): void {
  const xy = plot.type === 'scatter' || plot.type === 'bubble';
  const stacks = plot.series.some((s) => s.errorBars) ? l.spansOf(plot) : undefined;
  plot.series.forEach((s, si) => {
    const look = l.looks.get(s)!;
    const trends = trendsOf(plot, look);
    if (trends.length === 0 && !s.errorBars) return;
    const xs = positions(l, plot, look);
    for (const t of trends) {
      const curve = curveOf(t, xs, look);
      if (!curve) continue;
      curve.points.forEach((p) => coverY(p.y));
      if (xy) [curve.from, curve.to].forEach(coverX);
    }
    for (const e of s.errorBars ?? []) {
      const sideways = e.direction === 'x' && xy;
      const span = errorSpans(e, sideways ? xs : look.values);
      look.values.forEach((_, i) => span(i, sideways ? undefined : stacks?.[si].spans[i]?.[1])?.forEach(sideways ? coverX : coverY));
    }
  });
}

/**
 * The trend lines and error bars of one series. `ends` are the values its
 * points stand at, `across` the px of each along the category axis.
 */
export function drawExtras(
  l: ChartLayout, plot: ChartPlot, look: SeriesLook, category: Scale, value: Scale, inner: Rect,
  ends: readonly (number | undefined)[], across: readonly (number | undefined)[],
): void {
  const { series } = look;
  const trends = trendsOf(plot, look);
  if (trends.length === 0 && !series.errorBars) return;
  const xy = plot.type === 'scatter' || plot.type === 'bubble';
  const flipped = !!plot.horizontal;
  const xs = positions(l, plot, look);

  const clamp = (v: number) => Math.max(value.min, Math.min(value.max, v));
  for (const e of series.errorBars ?? []) {
    const sideways = e.direction === 'x' && xy;
    const span = errorSpans(e, sideways ? xs : look.values);
    const cap = e.noEndCap ? 0 : CAP * l.em;
    const path: FreeformCommand[] = [];
    ends.forEach((end, i) => {
      const at = across[i];
      const range = end === undefined || at === undefined ? undefined : span(i, sideways ? undefined : end);
      if (!range || end === undefined || at === undefined) return;
      const place = (v: number, off: number): Point =>
        sideways ? { x: along(inner, category.at(v)), y: up(inner, value.at(end)) + off }
        : flipped ? { x: along(inner, value.at(clamp(v))), y: at + off }
        : { x: at + off, y: up(inner, value.at(clamp(v))) };
      const [from, to] = [place(range[0], 0), place(range[1], 0)];
      if (![from.x, from.y, to.x, to.y].every(Number.isFinite)) return;
      path.push(...linePath([from, to]));
      if (cap && e.sides !== 'plus') path.push(...linePath([place(range[0], -cap), place(range[0], cap)]));
      if (cap && e.sides !== 'minus') path.push(...linePath([place(range[1], -cap), place(range[1], cap)]));
    });
    l.path(path, inner, { line: l.line(e.line, TEXT) }, inner);
  }

  if (trends.length === 0) return;
  const dates = !xy && l.format.axes[plot.axes ?? 0]?.category.type === 'date';
  const last = xs.length - 1;
  const [first, final] = [xs[0] ?? 0, xs[last] ?? 0];
  const share = (x: number): number => {
    if (xy) return category.at(x);
    if (!dates || final === first) return category.at(x - 1);
    return category.at(0) + ((x - first) / (final - first)) * (category.at(last) - category.at(0));
  };
  for (const t of trends) {
    const curve = curveOf(t, xs, look);
    if (!curve) continue;
    const points = curve.points
      .map((p) => (flipped ? { x: along(inner, value.at(p.y)), y: up(inner, share(p.x)) } : { x: along(inner, share(p.x)), y: up(inner, value.at(p.y)) }))
      .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    l.path(linePath(points), inner, { line: l.line(t.line, TEXT) }, inner);
    const shown = points.filter((p) => inside(inner, p));
    trendLabel(l, t, curve.trend, shown[shown.length - 1] ?? { x: inner.x + inner.w, y: inner.y }, inner);
  }
}

/** The equation and R² of a trend line, above its end. */
function trendLabel(l: ChartLayout, t: ChartTrendline, trend: Trend | undefined, end: Point, inner: Rect): void {
  const labels = t.label ?? {};
  const rows: MathRun[][] = [];
  if (labels.custom !== undefined) rows.push(...labels.custom.split('\n').map((text) => [{ text }]));
  else {
    if (t.equation && trend?.equation) rows.push(trend.equation(labels.numberFormat));
    if (t.rSquared && trend?.r2 !== undefined) {
      rows.push([{ text: `R² = ${labels.numberFormat && labels.numberFormat !== 'General' ? formatNumber(trend.r2, labels.numberFormat) : Number(trend.r2.toFixed(4))}` }]);
    }
  }
  if (rows.length === 0 || (!t.equation && !t.rSquared)) return;
  const style = l.inherited(labels.text);
  const small = { ...style, px: style.px * UP_SIZE };
  const widths = rows.map((row) => row.map((r) => l.env.measure(r.text, r.up ? small : style)));
  const lh = style.px * LINE_HEIGHT;
  const [w, h] = [largest(widths.map(sum)), rows.length * lh];
  const gap = LABEL_GAP * style.px;
  const within = (v: number, from: number, to: number) => Math.max(from, Math.min(to, v));
  const x = within(end.x - w - gap, inner.x, inner.x + inner.w - w) + (labels.offset?.x ?? 0) * l.size.w;
  const y = within(end.y - h - gap, inner.y, inner.y + inner.h - h) + (labels.offset?.y ?? 0) * l.size.h;
  l.box({ x: x - gap / 2, y, w: w + gap, h }, labels, l.labelMarks);
  rows.forEach((row, r) => {
    let left = x + (w - sum(widths[r])) / 2;
    row.forEach((run, i) => {
      l.text([run.text], left, y + (r + 0.5) * lh - (run.up ? UP_RISE * style.px : 0), run.up ? small : style, 'left', 0, l.labelMarks);
      left += widths[r][i];
    });
  });
}

/** Legend entries of the trend lines, which follow those of all series. */
export function trendEntries(l: ChartLayout): LegendEntry[] {
  const names = slidesCanvasMessages().trend;
  return l.format.plots.flatMap((plot) =>
    plot.series.flatMap((s) => {
      const look = l.looks.get(s)!;
      return trendsOf(plot, look).map((t) => ({
        label: t.name || names[t.type](look.name, t.period ?? 2),
        wide: true,
        of: { series: s.index },
        paint: (at: Rect) => {
          const y = at.y + at.h / 2;
          l.path(linePath([{ x: at.x, y }, { x: at.x + at.w, y }]), at, { line: l.line(t.line, TEXT) });
        },
      }));
    }),
  );
}

const UP: ThemeColor = { kind: 'role', role: 'background' };
const DOWN: ThemeColor = { kind: 'role', role: 'text', lumMod: 0.65, lumOff: 0.35 };

/** What joins the points of one category: drop and high-low lines, up and down bars. */
export function drawRanges(
  l: ChartLayout, plot: ChartPlot, series: readonly (readonly (Point | undefined)[])[], category: Scale, inner: Rect, axis: number,
): void {
  const { dropLines, highLowLines, upDownBars } = plot;
  if (!dropLines && !highLowLines && !upDownBars) return;
  const drops: FreeformCommand[] = [];
  const ranges: FreeformCommand[] = [];
  const bars: { box: Rect; rises: boolean }[] = [];
  const width = (category.slot * inner.w) / (1 + (upDownBars?.gapWidth ?? 150) / 100);
  for (let i = 0; i < largest(series.map((s) => s.length)); i++) {
    const points = series.flatMap((s) => s[i] ?? []);
    if (points.length === 0) continue;
    const { x } = points[0];
    const [top, bottom] = [points.reduce((m, p) => Math.min(m, p.y), Infinity), largest(points.map((p) => p.y), -Infinity)];
    if (dropLines) drops.push(...linePath([{ x, y: top }, { x, y: axis }]));
    if (highLowLines && bottom > top) ranges.push(...linePath([{ x, y: top }, { x, y: bottom }]));
    const [open, close] = [series[0][i], series[series.length - 1][i]];
    if (upDownBars && series.length > 1 && open && close) {
      bars.push({
        box: { x: x - width / 2, y: Math.min(open.y, close.y), w: width, h: Math.abs(open.y - close.y) },
        rises: close.y < open.y,
      });
    }
  }
  const draw = (path: FreeformCommand[], line: Stroke | undefined) => line && l.path(path, inner, { line }, inner);
  draw(drops, dropLines);
  draw(ranges, highLowLines);
  for (const { box, rises } of bars) {
    const own = rises ? upDownBars?.up : upDownBars?.down;
    l.box(box, { fill: own?.fill !== undefined ? own.fill : rises ? UP : DOWN, line: l.line(own?.line, AXIS_COLOR) });
  }
}
