import { describe, expect, it } from 'vitest';
import type { ChartElement } from '../../src/model/element';
import { autoChartColor, readChartData, readChartFormat, writeChartFormat, type ChartFormat } from '../../src/model/chart';

const FORMAT: ChartFormat = {
  plots: [{ type: 'bar', gapWidth: 80, overlap: -10, labels: { value: true, position: 'outEnd' }, series: [{ index: 0, points: [{ index: 1, fill: null }] }] }],
  axes: [{ category: { type: 'category' }, value: { type: 'value', min: 0, max: 5, title: { content: 'USD' } } }],
  legend: { corner: true },
};

describe('readChartFormat', () => {
  it('returns a well-formed format unchanged', () => {
    expect(readChartFormat(writeChartFormat(FORMAT))).toEqual(FORMAT);
  });

  it.each([undefined, 1, {}, '', '{', 'null', '[]', '{"plots":[]}', '{"plots":[{"type":"bar","series":[]}]}', '{"plots":[{"type":"nope"}],"axes":[{}]}'])(
    'rejects %j',
    (raw) => expect(readChartFormat(raw)).toBeUndefined(),
  );

  it('drops or clamps fields of the wrong type or size', () => {
    const format = readChartFormat(JSON.stringify({
      plots: [{ type: 'bar', gapWidth: 1e9, overlap: 'x', holeSize: -4, series: [null, 3, { index: -1 }, { index: 1e9 }, { index: 0, fill: 'red', line: { color: 1 }, marker: { symbol: 'zzz', size: 1e9 }, points: 'x', x: ['a', 1] }] }],
      axes: [{ value: { min: 'x', logBase: 0, displayUnit: 0, text: { size: 1e9, font: { family: 3 } } } }, {}, {}, {}],
    }))!;
    expect(format.axes).toHaveLength(2);
    expect(format.plots[0]).toEqual({ type: 'bar', gapWidth: 500, holeSize: 1, series: [{ index: 0, marker: { symbol: 'auto', size: 72 }, x: [null, 1] }] });
    expect(format.axes[0].value).toMatchObject({ type: 'value', logBase: 2, displayUnit: 1e-15, text: { size: 400 } });
    expect(format.axes[0].value.min).toBeUndefined();
  });

  it('draws each series once, however often plots name it', () => {
    const series = Array.from({ length: 200 }, () => ({ index: 0 }));
    const format = readChartFormat(JSON.stringify({ plots: [{ type: 'line', series }, { type: 'bar', series }], axes: [{}] }))!;
    expect(format.plots.map((p) => p.series.length)).toEqual([1, 0]);
  });
});

describe('readChartData', () => {
  it('returns a well-formed chart equal', () => {
    const data: ChartElement['data'] = { kind: 'bar', title: 'T', categories: ['a'], series: [{ name: 's', values: [1, null], color: { kind: 'srgb', value: '#112233' } }] };
    expect(readChartData(data)).toEqual(data);
  });

  it('puts every array a painter reads in place and bounds the points', () => {
    expect(readChartData({} as never)).toMatchObject({ categories: [], series: [] });
    const hostile = readChartData({ kind: 'bar', categories: [1, null, {}], series: [null, { values: [NaN, 'x', 1e308, 2], color: 7, name: {} }] } as never);
    expect(hostile.categories).toEqual(['1', '', '']);
    expect(hostile.series).toEqual([{ values: [] }, { values: [null, null, null, 2] }]);
    const huge = readChartData({ kind: 'bar', categories: [], series: Array.from({ length: 1000 }, () => ({ values: new Array(1000).fill(1) })) });
    expect(huge.series.length).toBe(255);
    expect(huge.series.reduce((n, s) => n + s.values.length, 0)).toBeLessThanOrEqual(60_000);
  });
});

it('cycles automatic colors through the accents, then their shades', () => {
  expect(autoChartColor(1)).toEqual({ kind: 'role', role: 'accent2' });
  expect(autoChartColor(6)).toEqual({ kind: 'role', role: 'accent1', lumMod: 0.6 });
  expect(autoChartColor(99_999).kind).toBe('role');
});
