import { describe, expect, it } from 'vitest';
import { errorSpans, fitTrend, movingAverage } from '../../../src/view/canvas/chart-trend';
import type { ChartTrendline } from '../../../src/model/chart';

const xs = [1, 2, 3, 4, 5, 6];
const on = (f: (x: number) => number) => xs.map((x) => ({ x, y: f(x) }));
const written = (t: ChartTrendline, points: { x: number; y: number }[]) =>
  fitTrend(t, points)!.equation!(undefined).map((r) => (r.up ? `^${r.text}` : r.text)).join('');

describe('fitTrend', () => {
  it.each([
    ['linear', {}, (x: number) => 2 * x + 1, 'y = 2x + 1'],
    ['linear', { intercept: 0 }, (x: number) => 3 * x, 'y = 3x'],
    ['log', {}, (x: number) => 2 * Math.log(x) - 1, 'y = 2ln(x) - 1'],
    ['exp', {}, (x: number) => 3 * Math.exp(0.5 * x), 'y = 3e^0.5x'],
    ['power', {}, (x: number) => 2 * x ** 1.5, 'y = 2x^1.5'],
    ['poly', { order: 3 }, (x: number) => x ** 3 - 2 * x ** 2 + 4, 'y = 1x^3 - 2x^2 '],
  ] as const)('finds the %s curve its points lie on', (type, more, f, equation) => {
    const t = fitTrend({ type, ...more }, on(f))!;
    expect(t.r2).toBeCloseTo(1, 9);
    expect(t.at(7.5)).toBeCloseTo(f(7.5), 6);
    expect(written({ type, ...more }, on(f))).toContain(equation);
  });

  it('fits points that lie on no line by least squares', () => {
    const t = fitTrend({ type: 'linear' }, [{ x: 1, y: 1 }, { x: 2, y: 3 }, { x: 3, y: 2 }])!;
    expect(t.at(0)).toBeCloseTo(1);
    expect(t.at(1)).toBeCloseTo(1.5);
    expect(t.r2).toBeCloseTo(0.25);
  });

  it('stays exact for dates, which are large and close together', () => {
    const points = xs.map((x) => ({ x: 46_000 + x, y: x * x }));
    expect(fitTrend({ type: 'poly', order: 2 }, points)!.at(46_007)).toBeCloseTo(49, 6);
  });

  it('has no curve where the points define none', () => {
    expect(fitTrend({ type: 'linear' }, [{ x: 1, y: 1 }])).toBeUndefined();
    expect(fitTrend({ type: 'linear' }, [{ x: 1, y: 1 }, { x: 1, y: 2 }])).toBeUndefined();
    expect(fitTrend({ type: 'exp' }, on((x) => x - 3))).toBeUndefined();
    expect(fitTrend({ type: 'log' }, [{ x: 0, y: 1 }, { x: 1, y: 2 }])).toBeUndefined();
  });
});

it('averages the last values, over gaps', () => {
  expect(movingAverage([3, 6, 3, null, 9], 3)).toEqual([null, null, 4, 4.5, 6]);
});

it('spans an error bar by each kind of amount', () => {
  const values = [2, 4, 6];
  const span = (e: Omit<Parameters<typeof errorSpans>[0], 'sides'>, sides?: 'plus' | 'minus') => errorSpans({ ...e, sides } as never, values)(1);
  expect(span({ amount: 'fixedVal', value: 0.5 })).toEqual([3.5, 4.5]);
  expect(span({ amount: 'percentage', value: 10 }, 'plus')).toEqual([4, 4.4]);
  // Around the mean, not the point.
  expect(errorSpans({ amount: 'stdDev', value: 1 }, values)(2)).toEqual([2, 6]);
  expect(span({ amount: 'stdErr' })![1]).toBeCloseTo(4 + 2 / Math.sqrt(3));
  expect(span({ amount: 'cust', plus: [1, 2, 3], minus: [5] })).toEqual([-1, 6]);
});
