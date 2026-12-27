import { describe, expect, it } from 'vitest';
import { PLOT_TYPES, readChartData, readChartFormat, writeChartFormat, type ChartFormat, type ChartPlot, type ChartSeriesFormat } from '../../../src/model/chart';
import type { ChartElement } from '../../../src/model/element';
import { boxStats } from '../../../src/view/canvas/chart-boxes';
import { squarify } from '../../../src/view/canvas/chart-hierarchy';
import { layoutChart, type ChartMark } from '../../../src/view/canvas/chart-layout';
import { defaultLight } from '../../../src/themes/default-light';

type Path = Extract<ChartMark, { kind: 'path' }>;
type Text = Extract<ChartMark, { kind: 'text' }>;

const SIZE = { w: 600, h: 400 };
const env = { theme: defaultLight, pxPerPt: 2, measure: (t: string, s: { px: number }) => t.length * s.px * 0.5 };
const RED = { kind: 'srgb' as const, value: '#FF0000' };
const BLUE = { kind: 'srgb' as const, value: '#0000FF' };
const LINE = { color: { kind: 'srgb' as const, value: '#123456' }, width: 1 };

function lay(plot: Partial<ChartPlot>, over: Partial<ChartFormat> = {}, data: Partial<ChartElement['data']> = {}, series: Partial<ChartSeriesFormat> = {}): ChartMark[] {
  const full: ChartElement['data'] = {
    kind: 'column', categories: ['A', 'B'], legend: 'none',
    series: [{ name: 'r', values: [1, 2], color: RED }, { name: 'b', values: [3, 4], color: BLUE }],
    ...data,
  };
  return layoutChart(readChartData(full), readChartFormat(writeChartFormat({
    plots: [{ type: 'bar', series: full.series.map((_, index) => ({ index, ...series })), ...plot }],
    axes: [{ category: { type: 'category' }, value: { type: 'value' } }],
    ...over,
  }))!, SIZE, env);
}
const paths = (marks: ChartMark[]): Path[] => marks.filter((m): m is Path => m.kind === 'path');
const filled = (marks: ChartMark[], value: string): Path[] => paths(marks).filter((m) => !!m.fill && 'value' in m.fill && m.fill.value === value);
const lined = (marks: ChartMark[], value: string): Path[] =>
  paths(marks).filter((m) => m.line && typeof m.line.color === 'object' && 'value' in m.line.color && m.line.color.value === value);
const texts = (marks: ChartMark[]): string[] => marks.filter((m): m is Text => m.kind === 'text').map((m) => m.text);
const area = (m: Path): number => m.box.w * m.box.h;

describe('stock charts', () => {
  const data = { series: [4, 6, 1, 5].map((v) => ({ values: [v, 7 - v] })) };
  it('joins the extremes and stands bars between the first and the last series', () => {
    const marks = lay({ type: 'line', stock: true, highLowLines: LINE, upDownBars: { up: { fill: RED }, down: { fill: BLUE } } }, {}, data);
    // Up from 4 to 5 in the first category, down from 3 to 2 in the second.
    const [up, down] = [filled(marks, '#FF0000')[0], filled(marks, '#0000FF')[0]];
    expect(up.box.h).toBeCloseTo(down.box.h);
    expect(up.box.x).toBeLessThan(down.box.x);
    const high = lined(marks, '#123456')[0];
    expect(high.box.h).toBeGreaterThan(up.box.h);
  });
});

describe('extras of a series', () => {
  it('draws a trend line past the data, with its equation and its legend entry', () => {
    const marks = lay({ type: 'line' }, {}, { series: [{ name: 'r', values: [1, 2] }], legend: 'right' },
      { trendlines: [{ type: 'linear', forward: 0.5, equation: true, rSquared: true, line: LINE }] });
    expect(lined(marks, '#123456').length).toBeGreaterThan(0);
    expect(texts(marks).join('')).toContain('y = 1x');
    expect(texts(marks)).toContain('Linear (r)');
  });

  it('gives the axis room for error bars', () => {
    const marks = lay({}, {}, {}, { errorBars: [{ amount: 'fixedVal', value: 10, line: LINE }] });
    expect(Math.max(...texts(marks).map(Number).filter(Number.isFinite))).toBeGreaterThanOrEqual(14);
    expect(lined(marks, '#123456').length).toBeGreaterThan(0);
  });

  it('writes the values below the plot in a data table', () => {
    const marks = lay({}, { table: { horizontal: true, vertical: true, outline: true, keys: true } }, { series: [{ name: 'Sold', values: [123, 456] }] });
    expect(texts(marks)).toEqual(expect.arrayContaining(['Sold', '123', '456', 'A', 'B']));
  });

  it('names the groups of a category axis below its categories', () => {
    const marks = lay({}, { axes: [{ category: { type: 'category', levels: [[{ index: 0, label: '2026' }]] }, value: { type: 'value' } }] });
    const at = (t: string) => marks.find((m): m is Text => m.kind === 'text' && m.text === t)!;
    expect(at('2026').y).toBeGreaterThan(at('A').y);
  });
});

describe('charts with depth', () => {
  const RIGHT = { view3d: { rotX: 15, rotY: 20, rightAngles: true } };
  it('draws the front, the top and the side of a bar', () => {
    const marks = lay({ solid: true }, RIGHT, { series: [{ values: [2], color: RED }], categories: ['A'] });
    const faces = paths(marks).filter((m) => m.fill);
    expect(faces).toHaveLength(3);
    // The front of a chart with right angles is not distorted.
    expect(filled(marks, '#FF0000')).toHaveLength(1);
  });

  it('shrinks what is farther away only in perspective', () => {
    const front = (over: Partial<ChartFormat>) => {
      const marks = lay({ solid: true, grouping: 'standard' }, over, { categories: ['A'], series: [{ values: [2], color: RED }, { values: [2], color: BLUE }] });
      return filled(marks, '#0000FF')[0].box.h / filled(marks, '#FF0000')[0].box.h;
    };
    expect(front(RIGHT)).toBeCloseTo(1);
    expect(front({ view3d: { rotX: 0, rotY: 0, perspective: 60 } })).toBeLessThan(0.95);
  });

  it('stays in the chart whatever the view', () => {
    for (const rotX of [-90, -20, 0, 45, 90]) {
      for (const rotY of [0, 90, 200, 360]) {
        for (const type of ['bar', 'line', 'area', 'surface', 'pie'] as const) {
          const marks = lay({ type, solid: true, grouping: 'standard' }, { view3d: { rotX, rotY, perspective: 240 } });
          for (const { box } of paths(marks)) {
            expect(Object.values(box).every(Number.isFinite)).toBe(true);
            expect(box.x > -SIZE.w * 0.1 && box.y > -SIZE.h * 0.1 && box.x + box.w < SIZE.w * 1.1 && box.y + box.h < SIZE.h * 1.1).toBe(true);
          }
        }
      }
    }
  });

  it('flattens a pie by its tilt and shows its rim', () => {
    const marks = lay({ type: 'pie', solid: true }, { view3d: { rotX: 30 } }, { series: [{ values: [1, 1] }] });
    const [a] = paths(marks).filter((m) => m.fill);
    expect(a.box.h).toBeLessThan(a.box.w);
    expect(paths(marks).filter((m) => m.fill).length).toBeGreaterThan(2);
  });

  it('colors a contour by bands, which its legend lists', () => {
    const marks = lay({ type: 'surface', bands: [{ index: 0, fill: RED }] }, {}, { legend: 'right', series: [{ values: [0, 4] }, { values: [2, 6] }] });
    // The key is plain, the band as light as its slope is.
    expect(filled(marks, '#FF0000').length).toBe(1);
    expect(paths(marks).filter((m) => m.fill && 'value' in m.fill && /^#(?!FF)..0000$/i.test(m.fill.value))).toHaveLength(1);
    expect(texts(marks)).toContain('0-1');
  });
});

describe('2014 charts', () => {
  const one = (values: (number | null)[], categories = values.map((_, i) => `c${i}`)) => ({ categories, series: [{ values, color: RED }] });

  it('floats the steps of a waterfall and stands its totals on zero', () => {
    const marks = lay({ type: 'waterfall', totals: [2], series: [{ index: 0, points: [0, 1, 2].map((index) => ({ index, fill: [RED, BLUE, RED][index] })) }] }, {}, one([10, -4, 6]));
    const [first, total] = filled(marks, '#FF0000');
    const [step] = filled(marks, '#0000FF');
    expect(step.box.y).toBeCloseTo(first.box.y);
    expect(step.box.y + step.box.h).toBeCloseTo(total.box.y);
    expect(total.box.y + total.box.h).toBeCloseTo(first.box.y + first.box.h);
  });

  it('centers the bars of a funnel, the first on top', () => {
    const [a, b] = filled(lay({ type: 'funnel' }, {}, one([10, 5])), '#FF0000');
    expect(a.box.y).toBeLessThan(b.box.y);
    expect(b.box.w / a.box.w).toBeCloseTo(0.5);
    expect(a.box.x + a.box.w / 2).toBeCloseTo(b.box.x + b.box.w / 2);
  });

  it('counts a histogram by class', () => {
    const values = [1, 5, 10, 11, 20, 35];
    const names = (bins: ChartPlot['bins']) => texts(lay({ type: 'histogram', bins }, {}, one(values)));
    expect(names({ size: 10, underflow: 10, overflow: 30 })).toEqual(expect.arrayContaining(['≤ 10', '(10, 20]', '(20, 30]', '> 30']));
    expect(names({ count: 2, closedLeft: true })).toEqual(expect.arrayContaining(['[1, 18)', '[18, 35]']));
  });

  it('sorts a Pareto chart and ends its line at 100%', () => {
    const marks = lay({ type: 'histogram', byCategory: true, pareto: { line: LINE } }, {}, one([1, 5, 2], ['x', 'y', 'x']));
    const [y, x] = filled(marks, '#FF0000');
    expect(y.box.h / x.box.h).toBeCloseTo(5 / 3);
    expect(texts(marks)).toContain('100%');
    expect(lined(marks, '#123456')).toHaveLength(1);
  });

  it('gives a tree rectangles as large as its values', () => {
    const levels = [[{ index: 0, label: 'X' }, { index: 2, label: 'Y' }]];
    const marks = lay({ type: 'treemap', levels, series: [{ index: 0, points: [{ index: 0, fill: RED }, { index: 2, fill: BLUE }] }] }, {}, one([4, 4, 8]));
    expect(area(filled(marks, '#0000FF')[0]) / area(filled(marks, '#FF0000')[0])).toBeCloseTo(2);
    const rings = lay({ type: 'sunburst', levels }, {}, one([4, 4, 8]));
    // Two branches and three leaves.
    expect(paths(rings).filter((m) => m.fill)).toHaveLength(5);
  });

  it('fills an area with rectangles, none of them thin', () => {
    const rects = squarify([6, 6, 4, 3, 2, 2, 1], { x: 0, y: 0, w: 6, h: 4 });
    expect(rects.reduce((s, r) => s + r.w * r.h, 0)).toBeCloseTo(24);
    for (const r of rects) expect(Math.max(r.w / r.h, r.h / r.w)).toBeLessThan(3.1);
  });

  it('takes quartiles with or without the median, and sets outliers apart', () => {
    const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 100];
    expect(boxStats(v, false)).toMatchObject({ median: 5.5, q1: 2.75, q3: 8.25, low: 1, high: 9, outliers: [100] });
    expect(boxStats(v, true)).toMatchObject({ q1: 3.25, q3: 7.75 });
  });
});

it('stays finite and small for the worst stored chart of every kind', () => {
  const extremes = [1.7e308, -1.7e308, 0, 5e-324, null, 1e300];
  for (const type of PLOT_TYPES) {
    for (const solid of [false, true]) {
      for (const values of [Array.from({ length: 50_000 }, (_, i) => extremes[i % 6]), Array.from({ length: 50_000 }, (_, i) => Math.sin(i) * 1e3), [], [null], [0, 0], [-1, -1]]) {
        const series = Array.from({ length: values.length > 100 ? 300 : 3 }, () => ({ values }));
        const marks = lay(
          { type, solid, stock: true, grouping: 'standard', dropLines: LINE, highLowLines: LINE, upDownBars: {}, seriesLines: LINE, innerPoints: true, connectors: true, pareto: {}, levels: [[{ index: 0, label: 'x' }, { index: 7, label: 'y' }]], labels: { value: true }, bins: { size: 1e-300 } },
          { table: { keys: true }, view3d: { rotX: 90, rotY: 45, height: 500, depth: 2000 } },
          { categories: values.map((_, i) => String(i)), series, legend: 'right' },
          { trendlines: [{ type: 'poly', order: 6, forward: 1e300, equation: true }, { type: 'movingAvg', period: 2 }], errorBars: [{ amount: 'stdDev' }, { amount: 'percentage', value: 1e300, direction: 'x' }] },
        );
        expect(marks.length, `${type} ${solid}`).toBeLessThan(150_000);
        for (const m of marks) {
          const numbers = m.kind === 'text' ? [m.x, m.y] : Object.values(m.box);
          if (!numbers.every(Number.isFinite)) throw new Error(`${type} ${solid} ${values.length}: ${JSON.stringify(m).slice(0, 200)}`);
        }
      }
    }
  }
}, 120_000);
