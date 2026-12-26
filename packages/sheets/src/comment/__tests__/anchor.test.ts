import { describe, it, expect } from 'vitest';
import { cellAnchorToSref, isAnchorAlive } from '../anchor';
import { AxisIndex } from '../../model/workbook/axis-index';

const axes = (rows: string[], cols: string[]) => ({
  rows: AxisIndex.dense('row', rows),
  cols: AxisIndex.dense('column', cols),
});

describe('cellAnchorToSref', () => {
  it('returns the visual Sref for a live anchor', () => {
    const order = axes(['r1', 'r2', 'r3'], ['cA', 'cB', 'cC']);
    expect(cellAnchorToSref({ rowId: 'r2', colId: 'cB' }, order)).toBe('B2');
  });

  it('returns null for a deleted rowId', () => {
    const order = axes(['r1', 'r2'], ['cA']);
    expect(cellAnchorToSref({ rowId: 'rGone', colId: 'cA' }, order)).toBeNull();
  });

  it('returns null for a deleted colId', () => {
    const order = axes(['r1'], ['cA', 'cB']);
    expect(cellAnchorToSref({ rowId: 'r1', colId: 'cGone' }, order)).toBeNull();
  });
});

describe('isAnchorAlive', () => {
  it('true when both axis ids are present', () => {
    const order = axes(['r1'], ['cA']);
    expect(isAnchorAlive({ rowId: 'r1', colId: 'cA' }, order)).toBe(true);
  });

  it('false when row is missing', () => {
    const order = axes([], ['cA']);
    expect(isAnchorAlive({ rowId: 'r1', colId: 'cA' }, order)).toBe(false);
  });
});
