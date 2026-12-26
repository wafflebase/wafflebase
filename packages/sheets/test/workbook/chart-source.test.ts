import { describe, expect, it } from 'vitest';
import {
  createWorksheet,
  moveCrossTabDataRanges,
  shiftCrossTabDataRanges,
  type SheetChart,
} from '../../src';

const base: SheetChart = {
  id: 'c',
  type: 'bar',
  sourceTabId: 'tab-1',
  sourceRange: 'A1:D5',
  anchor: 'F1',
  offsetX: 0,
  offsetY: 0,
  width: 1,
  height: 1,
};

function shift(
  own: Partial<SheetChart>,
  ...edits: Array<['row' | 'column', number, number]>
): SheetChart {
  const worksheet = createWorksheet();
  worksheet.charts = { c: structuredClone({ ...base, ...own }) };
  const sheets = { 'tab-1': worksheet };
  for (const [axis, index, count] of edits) {
    shiftCrossTabDataRanges(sheets, 'tab-1', axis, index, count);
  }
  return worksheet.charts.c;
}

describe('deleting the label column', () => {
  it.each([
    ['chosen', { xAxisColumn: 'A', seriesColumns: ['B', 'C', 'D'] }],
    ['unset', { seriesColumns: ['B', 'C', 'D'] }],
  ])('leaves the chart without one (%s)', (_, own) => {
    expect(shift(own, ['column', 1, -1])).toMatchObject({
      sourceRange: 'A1:C5',
      xAxisColumn: '',
      seriesColumns: ['A', 'B', 'C'],
    });
  });

  it('keeps one that is chosen past the deleted column', () => {
    const chart = shift({ xAxisColumn: 'C' }, ['column', 1, -1]);
    expect(chart.xAxisColumn).toBe('B');
  });

  it('stays automatic when the chosen column was not in the range', () => {
    const chart = shift({ xAxisColumn: 'H' }, ['column', 8, -1]);
    expect('xAxisColumn' in chart).toBe(false);
  });
});

describe('deleting the source', () => {
  it('leaves no range, and later edits do not bring one back', () => {
    const own = { xAxisColumn: 'A', seriesColumns: ['B'] };
    expect(
      shift(own, ['row', 1, -5], ['row', 1, 3], ['column', 1, 1]),
    ).toMatchObject({ sourceRange: '#REF!', seriesColumns: ['C'] });

    const chart = shift(own, ['column', 1, -4], ['column', 1, -1]);
    expect(chart.sourceRange).toBe('#REF!');
    // A new range is plotted by its own columns.
    expect('xAxisColumn' in chart || 'seriesColumns' in chart).toBe(false);
  });

  it('takes the row below a deleted header as data', () => {
    expect(shift({ headerRow: true }, ['row', 1, -1]).headerRow).toBe(false);
    expect(shift({ headerRow: true }, ['row', 2, -1]).headerRow).toBe(true);
    expect('headerRow' in shift({}, ['row', 1, -1])).toBe(false);
  });
});

describe('series styles', () => {
  const seriesStyles = {
    B: { color: '#111111' },
    C: { dash: 'dot' as const, points: { 'c:Jan': { color: '#222222' } } },
    '3': { smooth: true },
  };

  it('follow their column', () => {
    expect(shift({ seriesStyles }, ['column', 2, 1]).seriesStyles).toEqual({
      C: seriesStyles.B,
      D: seriesStyles.C,
      '3': seriesStyles['3'],
    });
  });

  it('follow their row', () => {
    expect(shift({ seriesStyles }, ['row', 2, 4]).seriesStyles).toEqual({
      B: seriesStyles.B,
      C: seriesStyles.C,
      '7': seriesStyles['3'],
    });
  });

  it('swap when columns are moved', () => {
    const worksheet = createWorksheet();
    worksheet.charts = { c: structuredClone({ ...base, seriesStyles }) };
    moveCrossTabDataRanges({ 'tab-1': worksheet }, 'tab-1', 'column', 3, 1, 2);
    expect(worksheet.charts.c.seriesStyles).toMatchObject({
      B: seriesStyles.C,
      C: seriesStyles.B,
    });
  });

  it('go with a deleted column, and the others keep their colors', () => {
    const chart = shift(
      { xAxisColumn: 'A', seriesColumns: ['B', 'C', 'D'], seriesStyles },
      ['column', 2, -1],
    );
    expect(chart.seriesStyles).toEqual({
      B: { ...seriesStyles.C, colorIndex: 1 },
      C: { colorIndex: 2 },
      '3': seriesStyles['3'],
    });
  });

  it('keep the colors of series in rows', () => {
    const chart = shift({ seriesInRows: true, headerRow: true }, ['row', 3, -1]);
    expect(chart.seriesStyles).toEqual({ '3': { colorIndex: 2 }, '4': { colorIndex: 3 } });
  });

  it('are not written for a color that stays the same', () => {
    expect(shift({ xAxisColumn: 'A' }, ['column', 4, -1]).seriesStyles).toBeUndefined();
  });
});

it('writes nothing when nothing changes', () => {
  const worksheet = createWorksheet();
  const writes: string[] = [];
  const chart: SheetChart = {
    ...base,
    xAxisColumn: 'A',
    seriesColumns: ['B'],
    seriesStyles: { B: { colorIndex: 1 } },
  };
  worksheet.charts = {
    c: new Proxy(chart, {
      set(target, key, value) {
        writes.push(String(key));
        return Reflect.set(target, key, value);
      },
    }),
  };
  const sheets = { 'tab-1': worksheet };
  shiftCrossTabDataRanges(sheets, 'tab-1', 'row', 9, -1);
  shiftCrossTabDataRanges(sheets, 'tab-1', 'column', 9, 2);
  moveCrossTabDataRanges(sheets, 'tab-1', 'column', 8, 1, 12);
  expect(writes).toEqual([]);
});
