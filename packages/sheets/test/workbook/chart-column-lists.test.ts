import { describe, expect, it } from 'vitest';
import {
  createWorksheet,
  moveCrossTabDataRanges,
  shiftCrossTabDataRanges,
  type SheetChart,
} from '../../src';

function sheetsWithCombo() {
  const worksheet = createWorksheet();
  worksheet.charts = {
    c: {
      id: 'c',
      type: 'bar',
      sourceTabId: 'tab-1',
      sourceRange: 'A1:D5',
      xAxisColumn: 'A',
      seriesColumns: ['B', 'C', 'D'],
      lineColumns: ['C', 'D'],
      rightAxisColumns: ['D'],
      anchor: 'F1',
      offsetX: 0,
      offsetY: 0,
      width: 1,
      height: 1,
    } satisfies SheetChart,
  };
  return { 'tab-1': worksheet };
}

describe('column lists of a chart', () => {
  it('follow an inserted column', () => {
    const sheets = sheetsWithCombo();
    shiftCrossTabDataRanges(sheets, 'tab-1', 'column', 3, 1);
    expect(sheets['tab-1'].charts!.c).toMatchObject({
      seriesColumns: ['B', 'D', 'E'],
      lineColumns: ['D', 'E'],
      rightAxisColumns: ['E'],
    });
  });

  it('drop a deleted column', () => {
    const sheets = sheetsWithCombo();
    shiftCrossTabDataRanges(sheets, 'tab-1', 'column', 4, -1);
    expect(sheets['tab-1'].charts!.c).toMatchObject({
      seriesColumns: ['B', 'C'],
      lineColumns: ['C'],
      rightAxisColumns: [],
    });
  });

  it('follow a moved column', () => {
    const sheets = sheetsWithCombo();
    moveCrossTabDataRanges(sheets, 'tab-1', 'column', 4, 1, 2);
    expect(sheets['tab-1'].charts!.c).toMatchObject({
      lineColumns: ['D', 'B'],
      rightAxisColumns: ['B'],
    });
  });
});
