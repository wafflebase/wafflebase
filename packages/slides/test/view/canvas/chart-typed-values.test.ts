import { describe, expect, it } from 'vitest';
import {
  TREND_TYPES, type ChartAxis, type ChartFormat, type ChartPlot, type ChartSeriesFormat,
} from '../../../src/model/chart';
import { layoutChart, type ChartMark } from '../../../src/view/canvas/chart-layout';
import { minorTicks, valueScale } from '../../../src/view/canvas/chart-scale';
import { defaultLight } from '../../../src/themes/default-light';

/** Whatever a person types for a chart is drawn as something finite. */

const LINE = { color: { kind: 'role' as const, role: 'text' as const }, width: 1 };
type Values = (number | null)[];

function lay(plot: Partial<ChartPlot>, value: Partial<ChartAxis>, values: Values[], series: Partial<ChartSeriesFormat> = {}, name = 'r'): ChartMark[] {
  const format: ChartFormat = {
    plots: [{ type: 'bar', series: values.map((_, index) => ({ index, ...series })), ...plot }],
    axes: [{
      category: plot.type === 'scatter' ? { type: 'value', ...value } : { type: 'category' },
      value: { type: 'value', gridlines: LINE, minorGridlines: LINE, ...value },
    }],
  };
  const categories = (values[0] ?? []).map((_, i) => `c${i}`);
  return layoutChart({ kind: 'column', categories, legend: 'bottom', series: values.map((v) => ({ name, values: v })) }, format, { w: 600, h: 400 }, {
    theme: defaultLight, pxPerPt: 1, measure: (t, s) => t.length * s.px * 0.5,
  });
}

function expectFinite(marks: ChartMark[]): void {
  expect(marks.length).toBeLessThan(2_000);
  const bad = marks.filter((m) =>
    m.kind === 'text' ? !Number.isFinite(m.x) || !Number.isFinite(m.y) || /NaN|Infinity/.test(m.text)
    : [...Object.values(m.box), ...m.path.flatMap((c) => Object.values(c).filter((v) => typeof v === 'number'))].some((v) => !Number.isFinite(v)));
  expect(bad).toEqual([]);
}

const PLOTS: Partial<ChartPlot>[] = [{ type: 'bar' }, { type: 'bar', horizontal: true }, { type: 'line' }, { type: 'area' }, { type: 'scatter' }];
const DATA: Values[] = [[1, 10, 1000], [0, 5, null], [-3, -2, -1], [-5, 0, 5], [0, 0], [null, null], [], [1e300, -1e300], [1e-300, 1]];
const TYPED: Partial<ChartAxis>[] = [
  { logBase: 10 }, { logBase: 10, reversed: true }, { logBase: 10, min: 0 }, { logBase: 10, min: -5, max: -1 },
  { logBase: 10, min: 1000, max: 10 }, { logBase: 10, min: 1e-300, max: 1e300 }, { logBase: 10, majorUnit: 1e-9 }, { logBase: 1 },
  { min: 5, max: 5 }, { min: 10, max: -10 }, { min: 1e9 }, { max: -1e9 }, { majorUnit: 1e-9 }, { majorUnit: 0 }, { majorUnit: 1e300 },
  { min: -1.7e308, max: 1.7e308 }, { min: 0, max: 5e-324 }, { min: 1e17, max: 1e17 + 16 }, { majorUnit: 1e-9, reversed: true },
];

describe('typed limits, steps and logarithms', () => {
  it('draws every plot with finite geometry and a bounded number of ticks', () => {
    for (const plot of PLOTS) for (const axis of TYPED) for (const values of DATA) expectFinite(lay(plot, axis, [values]));
    for (const axis of TYPED) {
      const scale = valueScale(-1e6, 1e12, { type: 'value', ...axis } as ChartAxis, { maxSteps: 10 });
      expect(scale.max).toBeGreaterThan(scale.min);
      expect(scale.ticks.length).toBeLessThanOrEqual(501);
      expect(scale.ticks.every(Number.isFinite)).toBe(true);
    }
  });

  it('is linear where no value is above zero: bars stand on zero, with even minor ticks', () => {
    const axis = { type: 'value' as const, logBase: 10 };
    const scale = valueScale(-8, -2, axis, { maxSteps: 10 });
    expect(scale.log).toBeUndefined();
    const [a, b] = minorTicks(scale, axis);
    expect(b).toBeGreaterThan(a);
    const boxes = (logBase?: number) => lay({}, { logBase }, [[-8, -2]]).flatMap((m) => (m.kind === 'path' && m.fill ? [m.box] : []));
    expect(boxes(10)).toEqual(boxes());
  });

  it('starts a reversed logarithmic axis at the top', () => {
    const scale = valueScale(1, 1000, { logBase: 10, reversed: true }, { maxSteps: 10 });
    expect([scale.at(1), scale.at(1000)]).toEqual([1, 0]);
    expect(scale.at(0)).toBeNaN();
  });

  it('spaces the labels of a lying axis when its step is too small to follow', () => {
    const labels = (majorUnit?: number) =>
      lay({ horizontal: true }, { majorUnit, numberFormat: '0" of something long"' }, [[1e6, 5e6]]).filter((m) => m.kind === 'text' && m.text.endsWith('long')).length;
    expect(labels(1e-9)).toBe(labels());
  });
});

describe('trend lines and error bars of plain series', () => {
  const EXTRAS: ChartSeriesFormat[] = [
    ...TREND_TYPES.map((type) => ({ index: 0, trendlines: [{ type, equation: true, rSquared: true }] })),
    ...(['fixedVal', 'percentage', 'stdDev', 'stdErr'] as const).map((amount) => ({ index: 0, errorBars: [{ amount }] })),
  ];
  const plots = PLOTS.filter((p) => p.type !== 'area');

  it('paints each on bars, lines and scatter plots', () => {
    const values = [[2, 3, 5, 9, 12, 20]];
    for (const plot of plots) {
      const plain = lay(plot, {}, values).length;
      for (const { trendlines, errorBars } of EXTRAS) {
        const marks = lay(plot, {}, values, { trendlines, errorBars });
        expectFinite(marks);
        // Error bars are one path; a trend line has an entry in the legend and, if fitted, its text.
        expect(marks.length).toBeGreaterThan(plain);
        const says = marks.some((m) => m.kind === 'text' && m.text.startsWith('R²'));
        expect(says).toBe(!!trendlines && trendlines[0].type !== 'movingAvg');
      }
    }
  });

  it('takes gaps, single points and no points at all', () => {
    for (const plot of plots) {
      for (const { trendlines, errorBars } of EXTRAS) {
        for (const values of [...DATA, [null, 3, null, 7, null, 4], [5]]) {
          for (const axis of [{}, { logBase: 10 }]) expectFinite(lay(plot, axis, [values], { trendlines, errorBars }));
        }
      }
    }
  });
});
