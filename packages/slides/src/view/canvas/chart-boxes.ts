import type { ChartPlot } from '../../model/chart';
import { representativeColor } from '../../model/theme';
import type { FreeformCommand } from '../../model/element';
import { along, linePath, markerPath, up, type ChartLayout, type Point, type Rect } from './chart-layout';
import type { Scale } from './chart-scale';

/** The five numbers of a box and whisker chart, its mean, and what lies outside. */
export interface BoxStats {
  low: number;
  q1: number;
  median: number;
  q3: number;
  high: number;
  mean: number;
  outliers: number[];
  inner: number[];
}

/** Share of the sorted `values` below position `p`, as QUARTILE.INC and QUARTILE.EXC interpolate it. */
function quartile(values: readonly number[], p: number, inclusive: boolean): number {
  const n = values.length;
  const at = Math.max(0, Math.min(n - 1, inclusive ? p * (n - 1) : p * (n + 1) - 1));
  const i = Math.floor(at);
  return values[i] + (at - i) * ((values[i + 1] ?? values[i]) - values[i]);
}

/** Whiskers reach the last value within 1.5 times the box, as "Create a box and whisker chart" says. */
export function boxStats(raw: readonly number[], inclusive: boolean): BoxStats | undefined {
  if (raw.length === 0) return undefined;
  const values = [...raw].sort((a, b) => a - b);
  const [q1, median, q3] = [0.25, 0.5, 0.75].map((p) => quartile(values, p, inclusive));
  const reach = 1.5 * (q3 - q1);
  const within = values.filter((v) => v >= q1 - reach && v <= q3 + reach);
  const [low, high] = [within[0] ?? q1, within[within.length - 1] ?? q3];
  return {
    q1, median, q3, low, high,
    mean: values.reduce((s, v) => s + v / values.length, 0),
    outliers: values.filter((v) => v < low || v > high),
    inner: within.filter((v) => v > low && v < high),
  };
}

/** The outline is the fill darkened as much as the darkest face of a preset shape. */
const DARK = -0.4;
/** Points drawn of one chart; more are a smear anyway. */
const MAX_DOTS = 2_000;
const MAX_BOXES = 5_000;

export function drawBoxes(l: ChartLayout, plot: ChartPlot, category: Scale, value: Scale, inner: Rect): void {
  const n = plot.series.length;
  const width = category.slot / (n + (plot.gapWidth ?? 100) / 100);
  let [boxes, dots] = [0, 0];
  plot.series.forEach((s, si) => {
    const look = l.looks.get(s)!;
    const groups: number[][] = l.data.categories.map(() => []);
    look.values.forEach((v, i) => {
      if (v !== null) groups[l.rows[i]]?.push(v);
    });
    const { fill, line: own } = l.pointPaint(plot, look, -1);
    const line = l.line(own, representativeColor(l.shade(fill ?? look.color, DARK)));
    const y = (v: number) => up(inner, value.at(Math.max(value.min, Math.min(value.max, v))));
    const means: Point[] = [];
    groups.forEach((values, c) => {
      const stats = boxStats(values, plot.inclusive ?? false);
      if (!stats || boxes++ >= MAX_BOXES) return;
      const from = category.at(c) + (si - n / 2) * width;
      const [x, w] = [along(inner, from), width * inner.w];
      const middle = x + w / 2;
      const { low, q1, median, q3, high, mean } = stats;
      const cap = w / 4;
      const across = (v: number, half: number): FreeformCommand[] => linePath([{ x: middle - half, y: y(v) }, { x: middle + half, y: y(v) }]);
      const whiskers = [
        ...linePath([{ x: middle, y: y(high) }, { x: middle, y: y(q3) }]), ...across(high, cap),
        ...linePath([{ x: middle, y: y(q1) }, { x: middle, y: y(low) }]), ...across(low, cap),
      ];
      l.path(whiskers, inner, { line });
      l.box({ x, y: y(q3), w, h: Math.max(0, y(q1) - y(q3)) }, { fill, line });
      l.path(across(median, w / 2), inner, { line });
      const r = Math.min(w / 6, 0.25 * l.em);
      if (plot.meanMarker ?? true) l.path(markerPath('x', { x: middle, y: y(mean) }, r), inner, { line });
      means.push({ x: middle, y: y(mean) });
      const shown = [...((plot.outliers ?? true) ? stats.outliers : []), ...(plot.innerPoints ? stats.inner : [])];
      for (const v of shown) {
        if (dots++ >= MAX_DOTS) break;
        const at = { x: middle, y: y(v) };
        l.path(markerPath('circle', at, r * 0.7), { x: at.x - r, y: at.y - r, w: 2 * r, h: 2 * r }, { fill, line });
      }
      const labels = l.labelOf(plot, look, undefined);
      if (!labels?.value) return;
      for (const v of new Set([low, q1, median, q3, high])) {
        const block = l.labelBlock(labels, l.labelText({ ...labels, category: false }, { ...look, values: [v] }, 0, undefined));
        if (block) l.label(labels, block.lines, block.style, x + w + block.w / 2 + 0.2 * block.style.px, y(v));
      }
    });
    if (plot.meanLine && means.length > 1) l.path(linePath(means), inner, { line });
  });
}
