import type { ChartElement } from '../../model/element';
import { compact, MAX_BINS, type ChartAxis, type ChartBins, type ChartFormat, type ChartPlot, type ChartSecondPie } from '../../model/chart';
import { formatNumber } from '../../model/chart-number-format';
import { slidesCanvasMessages } from './messages';

/**
 * The 2014 kinds that are drawn as something simpler, turned into it: a
 * histogram into bars of what it counts, a Pareto line into a line on the
 * second axis group, a funnel into centered bars, and the rows of a box and
 * whisker chart into the categories they belong to.
 */
export interface LoweredChart {
  data: ChartElement['data'];
  format: ChartFormat;
  /** Box and whisker: the category of each row of values. */
  rows?: number[];
}

/** `<cx:catScaling gapWidth>` when a file states none, as percent: Office's own per kind. */
const GAPS: Partial<Record<ChartPlot['type'], number>> = { funnel: 6, waterfall: 50, boxWhisker: 100, histogram: 0 };

export function lowerChart(data: ChartElement['data'], format: ChartFormat): LoweredChart {
  const [plot] = format.plots;
  if (!plot || plot.series.length === 0) return { data, format };
  const gapWidth = plot.gapWidth ?? GAPS[plot.type];
  const withAxes = (over: Partial<ChartFormat['axes'][number]>, own: Partial<ChartPlot> = {}): ChartFormat => ({
    ...format,
    plots: [{ ...plot, gapWidth, ...own }],
    axes: [{ ...format.axes[0], ...over }, ...format.axes.slice(1)],
  });
  const axes = format.axes[0];
  switch (plot.type) {
    case 'histogram':
      return histogram(data, format, { ...plot, gapWidth });
    case 'waterfall':
      return { data, format: withAxes({ category: { ...axes.category, tickLabels: axes.category.tickLabels ?? 'low' } }) };
    case 'funnel': {
      const values = data.series[plot.series[0].index]?.values ?? [];
      const widest = values.reduce<number>((m, v) => Math.max(m, Math.abs(v ?? 0)), 0) || 1;
      return {
        data,
        format: withAxes({
          // From the top down, around the middle of an axis nobody sees.
          category: { ...axes.category, reversed: !axes.category.reversed, crosses: 'min', line: axes.category.line ?? null },
          value: { type: 'value', hidden: true, min: -widest / 2, max: widest / 2 },
        }, { horizontal: true }),
      };
    }
    case 'boxWhisker': {
      const names = new Map<string, number>();
      const length = plot.series.reduce((n, s) => Math.max(n, data.series[s.index]?.values.length ?? 0), 0);
      const rows = Array.from({ length }, (_, i) => {
        const name = data.categories[i] ?? '';
        if (!names.has(name)) names.set(name, names.size);
        return names.get(name)!;
      });
      return {
        data: { ...data, categories: [...names.keys()] },
        format: withAxes({ category: { ...axes.category, tickLabels: axes.category.tickLabels ?? 'low' } }),
        rows,
      };
    }
    case 'pie':
      return plot.second ? ofPie(data, format, plot, plot.second) : { data, format };
    default:
      return { data, format };
  }
}

/** A pie of pie: what the second pie takes becomes one more slice of the first. */
function ofPie(data: ChartElement['data'], format: ChartFormat, plot: ChartPlot, second: ChartSecondPie): LoweredChart {
  const { index } = plot.series[0];
  const stored = data.series[index] ?? { values: [] };
  const values = stored.values.map((v) => Math.abs(v ?? 0));
  const total = values.reduce((a, b) => a + b, 0);
  const n = values.length;
  const { split, at = 0 } = second;
  const own = new Set(second.points);
  // Without a type, by position: a third of the points, rounded up ([MS-OI29500] 21.2.2.196).
  const last = split === 'pos' ? at : Math.ceil(n / 3);
  const points = values.flatMap((v, i) => {
    const moved = split === 'cust' ? own.has(i) : split === 'val' ? v < at : split === 'percent' ? (v / (total || 1)) * 100 < at : i >= n - last;
    return moved && v > 0 ? [i] : [];
  });
  if (points.length === 0) return { data, format: { ...format, plots: [{ ...plot, second: undefined }] } };
  const categories = Array.from({ length: n }, (_, i) => data.categories[i] ?? '');
  const sum = points.reduce((s, i) => s + values[i], 0);
  return {
    data: {
      ...data,
      categories: [...categories, slidesCanvasMessages().other],
      series: data.series.map((s, i) => (i === index ? { ...stored, values: [...stored.values, sum] } : s)),
    },
    format: {
      ...format,
      plots: [{ ...plot, second: { ...second, points } }],
      legend: { ...format.legend, hidden: [...(format.legend?.hidden ?? []), n] },
    },
  };
}

interface Bar {
  name: string;
  count: number;
}

function histogram(data: ChartElement['data'], format: ChartFormat, plot: ChartPlot): LoweredChart {
  const own = plot.series[0];
  const stored = data.series[own.index] ?? { values: [] };
  const axes = format.axes[0];
  let bars = plot.byCategory
    ? byCategory(data.categories, stored.values)
    : bins(stored.values.filter((v): v is number => v !== null), plot.bins ?? {}, axes.category.numberFormat);
  const { pareto } = plot;
  if (pareto) bars = [...bars].sort((a, b) => b.count - a.count);
  const total = bars.reduce((s, b) => s + Math.max(0, b.count), 0) || 1;
  let sum = 0;
  const shares = bars.map((b) => (sum += Math.max(0, b.count)) / total);
  const second: ChartAxis = { numberFormat: '0%', crosses: 'max', ...format.axes[1]?.value, type: 'value', min: 0, max: 1 };
  return {
    data: {
      ...data,
      categories: bars.map((b) => b.name),
      series: [{ ...stored, values: bars.map((b) => b.count) }, ...(pareto ? [{ name: '', values: shares }] : [])],
    },
    format: {
      ...format,
      plots: [
        {
          type: 'bar', gapWidth: plot.gapWidth, labels: plot.labels,
          // Counts are plain numbers, whatever the values were.
          series: [{ ...own, index: 0, autoColor: own.autoColor ?? own.index, numberFormat: plot.byCategory ? own.numberFormat : undefined }],
        },
        ...(pareto
          ? [{ type: 'line' as const, axes: 1, series: [compact({ index: 1, line: pareto.line, marker: { symbol: 'none' as const } })] }]
          : []),
      ],
      axes: [axes, ...(pareto ? [{ category: { type: 'category' as const, hidden: true }, value: second }] : [])],
      legend: pareto && data.legend !== 'none' ? { ...format.legend, hidden: [...(format.legend?.hidden ?? []), 1] } : format.legend,
    },
  };
}

function byCategory(names: readonly string[], values: readonly (number | null)[]): Bar[] {
  const sums = new Map<string, number>();
  values.forEach((v, i) => {
    const name = names[i] ?? '';
    sums.set(name, (sums.get(name) ?? 0) + (v ?? 0));
  });
  return [...sums].map(([name, count]) => ({ name, count }));
}

/** Classes of `values`. Automatic ones follow Scott's rule, as "Create a histogram" (Microsoft Support) says. */
function bins(values: number[], stated: ChartBins, code: string | undefined): Bar[] {
  if (values.length === 0) return [];
  let [lo, hi] = [Infinity, -Infinity];
  for (const v of values) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const m = values.reduce((s, v) => s + v / values.length, 0);
  const deviation = values.length > 1 ? Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2 / (values.length - 1), 0)) : 0;
  // The same article: automatic limits are three deviations from the mean.
  const b = {
    ...stated,
    underflow: stated.underflow === 'auto' ? m - 3 * deviation : stated.underflow,
    overflow: stated.overflow === 'auto' ? m + 3 * deviation : stated.overflow,
  };
  const from = b.underflow ?? lo;
  const to = Math.max(from, b.overflow ?? hi);
  let size = b.size ?? (b.count ? (to - from) / b.count : (3.5 * deviation) / Math.cbrt(values.length));
  // Equal values, or a class too thin for any screen.
  if (!(size > 0) || !Number.isFinite(size)) size = Math.abs(to - from) || 1;
  size = Math.max(size, (to - from) / MAX_BINS);
  const count = Math.max(1, Math.min(MAX_BINS, Math.ceil((to - from) / size - 1e-9)));
  const counts = new Array<number>(count).fill(0);
  let [under, over] = [0, 0];
  for (const v of values) {
    if (b.underflow !== undefined && (b.closedLeft ? v < from : v <= from)) under++;
    else if (b.overflow !== undefined && (b.closedLeft ? v >= to : v > to)) over++;
    else {
      const at = (v - from) / size;
      const i = b.closedLeft ? Math.floor(at + 1e-9) : Math.ceil(at - 1e-9) - 1;
      counts[Math.max(0, Math.min(count - 1, i))]++;
    }
  }
  const show = (v: number) => formatNumber(Number(v.toPrecision(6)), code);
  const out = counts.map((n, i): Bar => {
    const [a, z] = [show(from + i * size), show(Math.min(b.overflow ?? Infinity, from + (i + 1) * size))];
    const first = i === 0 && b.underflow === undefined;
    const last = i === count - 1 && b.overflow === undefined;
    return { name: b.closedLeft ? `[${a}, ${z}${last ? ']' : ')'}` : `${first ? '[' : '('}${a}, ${z}]`, count: n };
  });
  if (b.underflow !== undefined) out.unshift({ name: `${b.closedLeft ? '<' : '≤'} ${show(from)}`, count: under });
  if (b.overflow !== undefined) out.push({ name: `${b.closedLeft ? '≥' : '>'} ${show(to)}`, count: over });
  return out;
}
