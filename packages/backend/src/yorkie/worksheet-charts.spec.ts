import { BadRequestException } from '@nestjs/common';
import { parseCharts } from './worksheet-charts';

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

  it('rejects duplicate chart ids', () => {
    expect(() => parseCharts({ charts: [CHART, CHART] })).toThrow(
      BadRequestException,
    );
  });
});
