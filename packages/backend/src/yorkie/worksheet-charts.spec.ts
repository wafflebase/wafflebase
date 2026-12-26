import { BadRequestException } from '@nestjs/common';
import type { ChartOptions } from '@wafflebase/sheets';
import { parseChartPatch, parseCharts } from './worksheet-charts';

const CHART = {
  id: 'chart-1',
  type: 'bar',
  sourceTabId: 'tab-1',
  sourceRange: 'A1:B5',
  anchor: 'D2',
  offsetX: 0,
  offsetY: 0,
  width: 400,
  height: 300,
};

describe('parseCharts', () => {
  it('accepts a valid chart with optional fields', () => {
    const out = parseCharts({
      charts: [
        {
          ...CHART,
          title: 'Sales',
          seriesColumns: ['B'],
          legendPosition: 'bottom',
          showGridlines: true,
        },
      ],
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 'chart-1', title: 'Sales' });
  });

  it('keeps the variants of a type', () => {
    const variants = {
      stacking: 'percent',
      horizontal: true,
      donut: false,
      lineColumns: ['C'],
      rightAxisColumns: ['C'],
      showDataLabels: true,
    };
    expect(parseCharts({ charts: [{ ...CHART, ...variants }] })[0]).toEqual({
      ...CHART,
      ...variants,
    });
  });

  it('writes column letters one way', () => {
    const [chart] = parseCharts({
      charts: [{ ...CHART, seriesColumns: ['b', 'C'], lineColumns: [' c'] }],
    });
    expect(chart).toMatchObject({
      seriesColumns: ['B', 'C'],
      lineColumns: ['C'],
    });
  });

  it.each([
    ['stacking', 'piled'],
    ['horizontal', 'yes'],
    ['lineColumns', 'C'],
    ['rightAxisColumns', [3]],
  ])('rejects a wrong %s', (field, value) => {
    expect(() =>
      parseCharts({ charts: [{ ...CHART, [field]: value }] }),
    ).toThrow(BadRequestException);
  });

  it('rejects a non-array or non-object body', () => {
    expect(() => parseCharts({})).toThrow(BadRequestException);
    expect(() => parseCharts({ charts: {} })).toThrow(BadRequestException);
  });

  it('rejects an unknown chart type', () => {
    expect(() =>
      parseCharts({ charts: [{ ...CHART, type: 'radar' }] }),
    ).toThrow(BadRequestException);
  });

  it('rejects a malformed anchor', () => {
    expect(() =>
      parseCharts({ charts: [{ ...CHART, anchor: '123' }] }),
    ).toThrow(BadRequestException);
  });

  it('rejects a non-positive size', () => {
    expect(() => parseCharts({ charts: [{ ...CHART, width: 0 }] })).toThrow(
      BadRequestException,
    );
  });

  it.each(['toJSON', 'toJS', 'getID', '__proto__', 'constructor', 'a.b'])(
    'refuses the id %s, which the document cannot read back',
    (id) => {
      expect(() => parseCharts({ charts: [{ ...CHART, id }] })).toThrow(
        BadRequestException,
      );
    },
  );

  it('limits the styles of all charts together', () => {
    const points = Object.fromEntries(
      Array.from({ length: 1000 }, (_, i) => [`c:p${i}`, { explode: 1 }]),
    );
    const charts = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        ...CHART,
        id: `chart-${i}`,
        seriesStyles: { B: { points } },
      }));
    expect(parseCharts({ charts: charts(9) })).toHaveLength(9);
    expect(() => parseCharts({ charts: charts(10) })).toThrow(/at most 10000/);
  });

  it('rejects duplicate chart ids', () => {
    expect(() => parseCharts({ charts: [CHART, CHART] })).toThrow(
      BadRequestException,
    );
  });
});

/** Every option once, so that a new one missing here is noticed. */
const OPTIONS: Required<ChartOptions> = {
  subtitle: 'By month',
  altText: 'Bars',
  headerRow: true,
  seriesInRows: false,
  excludeHidden: true,
  blanks: 'span',
  background: '#ffffff',
  text: { size: 10, font: 'Inter' },
  titleText: { bold: true, italic: false },
  legendText: { color: '#112233' },
  categoryAxis: { title: 'Month', reversed: true, labelRotation: -45 },
  valueAxis: { min: -5, max: 10.5, log: false, numberFormat: 'compact' },
  rightAxis: { numberFormat: 'currency', currency: 'USD', decimals: 0 },
  dataLabels: { position: 'above', content: ['value', 'percent'] },
  seriesStyles: {
    B: {
      color: '#ff0000',
      trendline: 'poly',
      trendlineOrder: 3,
      points: { 'c:Q1%2E5': { color: '#00ff00' } },
    },
  },
  gapWidth: 80,
  holeSize: 60,
  firstAngle: 90,
};

describe('chart options', () => {
  it('keeps every option', () => {
    expect(parseCharts({ charts: [{ ...CHART, ...OPTIONS }] })[0]).toEqual({
      ...CHART,
      ...OPTIONS,
    });
  });

  it('drops an unknown field of a chart but refuses one of an option', () => {
    const [chart] = parseCharts({ charts: [{ ...CHART, sparkle: 1 }] });
    expect(chart).toEqual(CHART);
    expect(() =>
      parseCharts({ charts: [{ ...CHART, valueAxis: { sparkle: 1 } }] }),
    ).toThrow("chart 'valueAxis.sparkle' is not a chart option");
  });

  it('answers a wrong option with a 400 that names it', () => {
    const charts = [{ ...CHART, valueAxis: { min: 'low' } }];
    expect(() => parseCharts({ charts })).toThrow(BadRequestException);
    expect(() => parseCharts({ charts })).toThrow(
      "chart 'valueAxis.min' must be a finite number",
    );
  });

  it('accepts a chart whose source is gone', () => {
    const lost = { ...CHART, sourceTabId: 'tab-gone', sourceRange: '#REF!' };
    expect(parseCharts({ charts: [lost] })[0]).toEqual(lost);
  });
});

describe('parseChartPatch', () => {
  it('takes some fields, and null for the optional ones', () => {
    const chart = {
      type: 'line',
      width: 500,
      title: null,
      seriesColumns: ['c '],
      valueAxis: { min: 0, max: null },
      text: null,
    };
    expect(parseChartPatch({ chart })).toEqual({
      ...chart,
      seriesColumns: ['C'],
    });
    expect(parseChartPatch({ chart: {} })).toEqual({});
  });

  it.each([
    [{ id: 'other' }, "chart 'id' cannot be changed"],
    [{ width: null }, "chart 'width' cannot be null"],
    [{ width: 0 }, 'must be positive'],
    [{ type: 'radar' }, "chart 'type' must be one of"],
    [{ anchor: '123' }, 'valid A1 reference'],
    [{ colour: 'red' }, "'colour' is not a field of a chart"],
    [{ toString: 'x' }, "'toString' is not a field of a chart"],
    [{ dataLabels: { position: 'up' } }, "chart 'dataLabels.position'"],
    ['line', "'chart' must be an object"],
    [null, "'chart' must be an object"],
    [undefined, "'chart' is required"],
  ])('rejects %j', (chart, message) => {
    expect(() => parseChartPatch({ chart })).toThrow(BadRequestException);
    expect(() => parseChartPatch({ chart })).toThrow(message);
  });
});
