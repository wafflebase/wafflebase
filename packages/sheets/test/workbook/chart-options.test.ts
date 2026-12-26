import { describe, expect, it } from 'vitest';
import {
  applyChartPatch,
  chartPointCategory,
  chartPointKey,
  parseChartOptions,
  pinSeriesColors,
  readChartOptions,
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

describe('chart options from a document', () => {
  it.each(['__proto__', 'constructor', 'prototype'])(
    'does not merge into %s',
    (field) => {
      const patch = JSON.parse(
        `{"text":{"${field}":{"prototype":{"polluted":1},"polluted":1}}}`,
      );
      applyChartPatch(chart({ text: { bold: true } }), patch);
      applyChartPatch(chart(), patch);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect((Object as unknown as Record<string, unknown>).polluted).toBeUndefined();
    },
  );

  it('replaces what is no object with one', () => {
    const own = chart({ text: 'bold' as never });
    applyChartPatch(own, { text: { bold: true } });
    expect(own.text).toEqual({ bold: true });
  });

  it('leaves out what the parser refuses and keeps the rest', () => {
    const raw = {
      gapWidth: 9999,
      valueAxis: { min: 1e301, max: 5, nope: 1 },
      dataLabels: { content: new Set(['value', 'nope', 'value']) },
      seriesStyles: { B: { color: 'red', smooth: true }, 'b.c': { smooth: true } },
    } as never;
    expect(
      readChartOptions(raw, ['gapWidth', 'valueAxis', 'dataLabels', 'seriesStyles']),
    ).toEqual({
      valueAxis: { max: 5 },
      dataLabels: { content: ['value'] },
      seriesStyles: { B: { smooth: true } },
    });
  });

  it('limits the styled points of all series together', () => {
    const points = Object.fromEntries(
      Array.from({ length: 900 }, (_, i) => [chartPointKey(`p${i}`), { explode: 1 }]),
    );
    const styles = (keys: string[]) => ({
      seriesStyles: Object.fromEntries(keys.map((key) => [key, { points }])),
    });
    expect(() => parseChartOptions(styles(['B', 'C']))).not.toThrow();
    expect(() => parseChartOptions(styles(['B', 'C', 'D']))).toThrow(/2000 points/);
  });

  it.each(['v1.5', '100%', '가 나'])('gets %s back from its key', (category) => {
    expect(chartPointCategory(chartPointKey(category))).toBe(category);
  });
});
