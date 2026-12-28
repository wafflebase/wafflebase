import { describe, expect, it } from 'vitest';
import { axisTranslator, autoRowHeight, computeAutoRowHeights } from '../../src/view/auto-row-height';
import { DefaultCellHeight } from '../../src/view/layout';
import { AxisIndex } from '../../src/model/workbook/axis-index';
import type { Grid } from '../../src/model/core/types';

describe('autoRowHeight', () => {
  it('leaves single-line content at the default height', () => {
    expect(autoRowHeight(0)).toBe(DefaultCellHeight);
    expect(autoRowHeight(1)).toBe(DefaultCellHeight);
  });

  it('grows with the line count', () => {
    const two = autoRowHeight(2);
    const three = autoRowHeight(3);
    expect(two).toBeGreaterThan(DefaultCellHeight);
    expect(three).toBeGreaterThan(two);
  });
});

describe('computeAutoRowHeights', () => {
  it('reports nothing for single-line rows', () => {
    const grid: Grid = new Map([
      ['A1', { v: 'first' }],
      ['B1', { v: 'second' }],
    ]);

    expect(computeAutoRowHeights(grid).size).toBe(0);
  });

  it('sizes a row to its multi-line value, whoever wrote it', () => {
    const grid: Grid = new Map([['A1', { v: 'first\nsecond' }]]);

    expect(computeAutoRowHeights(grid)).toEqual(
      new Map([[1, autoRowHeight(2)]]),
    );
  });

  it('takes the tallest cell in the row', () => {
    const grid: Grid = new Map([
      ['A2', { v: 'one\ntwo' }],
      ['C2', { v: 'one\ntwo\nthree' }],
      ['D2', { v: 'flat' }],
    ]);

    expect(computeAutoRowHeights(grid)).toEqual(
      new Map([[2, autoRowHeight(3)]]),
    );
  });

  it('ignores formulas and empty values', () => {
    const grid: Grid = new Map([
      ['A1', { f: '=A2\n+1' }],
      ['A2', { v: '' }],
    ]);

    expect(computeAutoRowHeights(grid).size).toBe(0);
  });

  it('skips rows the caller excludes', () => {
    const grid: Grid = new Map([
      ['A1', { v: 'first\nsecond' }],
      ['A3', { v: 'first\nsecond' }],
    ]);

    expect(computeAutoRowHeights(grid, new Set([1]))).toEqual(
      new Map([[3, autoRowHeight(2)]]),
    );
  });
});

const rows = (ids: string[]) => AxisIndex.dense('row', ids);

describe('axisTranslator', () => {
  it('maps an index to where its axis ID went', () => {
    const toNow = axisTranslator(rows(['a', 'b', 'c']), rows(['x', 'a', 'c', 'b']));

    expect([toNow(1), toNow(2), toNow(3)]).toEqual([2, 4, 3]);
  });

  it('maps an index whose ID is gone to nothing', () => {
    const toNow = axisTranslator(rows(['a', 'b']), rows(['a']));

    expect(toNow(2)).toBeUndefined();
  });

  it('maps an index past the IDs to itself', () => {
    // Coverage ends at the last row ever written; past it there is no ID to
    // follow, and no content either.
    const toNow = axisTranslator(rows(['a', 'b']), rows(['x', 'a', 'b']));

    expect([toNow(3), toNow(40)]).toEqual([3, 40]);
  });

  it('follows numbered rows on a sparse axis', () => {
    const before = AxisIndex.from({ axisVersion: 2 }, 'row');
    const after = AxisIndex.from(
      { axisVersion: 2, rowAxis: ['ra@2', '-4-4'] },
      'row',
    );
    const toNow = axisTranslator(before, after);

    expect([2, 3, 4, 5, 900_000].map(toNow)).toEqual([
      2,
      4,
      undefined,
      5,
      900_000,
    ]);
    expect(axisTranslator(after, before)(3)).toBeUndefined();
  });

  it('maps every index to itself without IDs to go by', () => {
    expect(axisTranslator(rows([]), rows(['a', 'b']))(5)).toBe(5);
    expect(axisTranslator(rows(['a', 'b']), rows([]))(5)).toBe(5);
  });
});

describe('font sizes', () => {
  it('leaves rows of the default size and smaller at the default height', () => {
    expect(autoRowHeight(1, 13)).toBe(DefaultCellHeight);
    expect(autoRowHeight(1, 6)).toBe(DefaultCellHeight);
  });

  it('fits the tallest cell of a row, by size and by lines', () => {
    const grid: Grid = new Map([
      ['A1', { v: 'x', s: { fs: 36 } }],
      ['B1', { v: 'x\ny' }],
      ['A2', { v: '', s: { fs: 24 } }],
      ['A3', { v: 'x' }],
    ]);
    // 36pt is 46.8px here, in 5px of padding above and below.
    expect(computeAutoRowHeights(grid)).toEqual(new Map([[1, 57]]));
    expect(
      computeAutoRowHeights(grid, undefined, (row, _col, s) =>
        row === 3 ? 48 : s?.fs,
      ),
    ).toEqual(
      new Map([
        [1, 57],
        [3, 73],
      ]),
    );
  });
});
