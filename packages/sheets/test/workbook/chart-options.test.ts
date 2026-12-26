import { describe, expect, it } from 'vitest';
import {
  applyChartPatch,
  chartPointKey,
  parseChartOptions,
  pinSeriesColors,
  type SheetChart,
} from '../../src';

const chart = (own: Partial<SheetChart> = {}): SheetChart => ({
  id: 'c',
  type: 'bar',
  sourceTabId: 'tab-1',
  sourceRange: 'A1:D5',
  anchor: 'F1',
  offsetX: 0,
  offsetY: 0,
  width: 1,
  height: 1,
  ...own,
});

describe('applyChartPatch', () => {
  it('merges objects, replaces lists and removes on null', () => {
    const c = chart({
      seriesColumns: ['B'],
      valueAxis: { min: 1, max: 9, text: { bold: true } },
      seriesStyles: { B: { color: '#111111' } },
    });
    applyChartPatch(c, {
      title: undefined,
      seriesColumns: ['C'],
      valueAxis: { min: null, title: 'KRW', text: { size: 12 } },
      seriesStyles: { C: { dash: 'dot' } },
    });
    expect(c.seriesColumns).toEqual(['C']);
    expect(c.valueAxis).toEqual({ max: 9, title: 'KRW', text: { bold: true, size: 12 } });
    expect(c.seriesStyles).toEqual({ B: { color: '#111111' }, C: { dash: 'dot' } });
    expect('title' in c).toBe(false);
  });

  it('writes no object for a reset of something that is not there', () => {
    const c = chart();
    applyChartPatch(c, { valueAxis: { min: null }, legendText: null });
    expect(c).toEqual(chart());
  });

  it('writes only what differs', () => {
    const writes: string[] = [];
    const c = new Proxy(chart({ title: 'A' }), {
      set(target, key, value) {
        writes.push(String(key));
        return Reflect.set(target, key, value);
      },
    });
    applyChartPatch(c, { title: 'A', altText: 'B' });
    expect(writes).toEqual(['altText']);
  });
});

describe('parseChartOptions', () => {
  it('returns the options and ignores other fields', () => {
    const options = {
      holeSize: 40,
      valueAxis: { min: 0, numberFormat: 'compact' },
      dataLabels: { content: ['value', 'value', 'category'] },
      seriesStyles: { B: { points: { [chartPointKey('v1.5')]: { color: '#ff0000' } } } },
    };
    expect(parseChartOptions({ id: 'c', type: 'bar', ...options })).toEqual({
      ...options,
      dataLabels: { content: ['value', 'category'] },
    });
  });

  it.each([
    [{ valueAxis: { mni: 1 } }, "'valueAxis.mni' is not a chart option"],
    [{ valueAxis: { constructor: 1 } }, "'valueAxis.constructor' is not a chart option"],
    [{ background: 'red' }, "'background' must be a #rrggbb color"],
    [{ holeSize: 5 }, "'holeSize' must be between 10 and 90"],
    [{ valueAxis: { majorUnit: -1 } }, "'valueAxis.majorUnit' must be at least 0"],
    [{ seriesStyles: { 'a.b': {} } }, "a key of 'seriesStyles' must be a column letter"],
    [{ holeSize: null }, "'holeSize' must be a finite number"],
  ])('refuses %j', (raw, message) => {
    expect(() => parseChartOptions(raw)).toThrow(message);
  });

  it('takes null in a patch', () => {
    const patch = { holeSize: null, valueAxis: { min: null }, seriesStyles: { B: null } };
    expect(parseChartOptions(patch, { isPatch: true })).toEqual(patch);
  });
});

describe('chartPointKey', () => {
  it('has no dot, tells names apart and takes any text', () => {
    expect(chartPointKey('v1.5')).toBe('c:v1%2E5');
    expect(chartPointKey('v1%2E5')).not.toBe(chartPointKey('v1.5'));
    expect(() => chartPointKey('\ud800')).not.toThrow();
  });
});

describe('pinSeriesColors', () => {
  it('keeps the colors of those that stay when one leaves', () => {
    expect(pinSeriesColors({}, ['B', 'C', 'D'], ['C', 'D'])).toEqual({
      C: { colorIndex: 1 },
      D: { colorIndex: 2 },
    });
  });

  it('gives one that joins the first free color', () => {
    const seriesStyles = { C: { colorIndex: 1 }, D: { colorIndex: 2 } };
    expect(pinSeriesColors({ seriesStyles }, ['C', 'D'], ['C', 'D', 'B'])).toEqual({
      C: { colorIndex: 1 },
      D: { colorIndex: 2 },
      B: { colorIndex: 0 },
    });
  });
});
