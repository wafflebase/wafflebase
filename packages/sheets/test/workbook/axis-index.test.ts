import { describe, expect, it, vi } from 'vitest';
import {
  AxisIndex,
  diffAxisIndexes,
} from '../../src/model/workbook/axis-index';
import {
  deleteWorksheetAxis,
  insertWorksheetAxis,
  moveWorksheetAxis,
} from '../../src/model/workbook/worksheet-axis';
import { createWorksheet } from '../../src/model/workbook/worksheet-document';
import {
  appendWorksheetRows,
  cellAnchorAt,
  getWorksheetCell,
  getWorksheetEntries,
  readWorksheetRowEntriesByColumnIds,
  writeWorksheetCell,
} from '../../src/model/workbook/worksheet-grid';
import type { Axis } from '../../src/model/core/types';

const sparse = (overrides: Parameters<typeof createWorksheet>[0] = {}) =>
  createWorksheet({ axisVersion: 2, ...overrides });

const countRemovals = (ws: ReturnType<typeof sparse>, axis: Axis) =>
  (axis === 'row' ? ws.rowOrder : ws.colOrder).filter((t) => t.startsWith('-'))
    .length;

/** A seeded generator, so a failure reproduces. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below);
  };
}

describe('AxisIndex', () => {
  it('has no IDs past the end of a dense axis', () => {
    const rows = AxisIndex.from(createWorksheet({ rowOrder: ['ra', 'rb'] }), 'row');
    expect(rows.length).toBe(2);
    expect(rows.idAt(2)).toBe('rb');
    expect(rows.idAt(3)).toBeUndefined();
    expect(rows.idAt(0)).toBeUndefined();
    expect(rows.indexOf('rb')).toBe(2);
    expect(rows.indexOf('r_3')).toBeUndefined();
  });

  it('resolves the example in the design doc', () => {
    const rows = AxisIndex.from(
      sparse({
        rowOrder: ['ra1b2', 'rc3d4', 're5f6', 'rnew1@2', '-4-4'],
      }),
      'row',
    );
    const expected = ['ra1b2', 'rc3d4', 're5f6', 'r_1', 'r_2', 'rnew1', 'r_3', 'r_5'];
    expect(rows.slice(1, 8)).toEqual(expected);
    expected.forEach((id, i) => expect(rows.indexOf(id)).toBe(i + 1));
    expect(rows.indexOf('r_4')).toBeUndefined();
    expect(rows.indexOf('r_1000000')).toBe(1_000_003);
  });

  it('settles concurrent results the same way everywhere', () => {
    const rows = AxisIndex.from(
      sparse({
        // r_2 was moved by two users; r_3 was moved and removed; the row
        // anchored at 5 outlives row 5.
        // Two users each removed row 5, and one entry is malformed.
        rowOrder: [
          '-3-3', 'r_2@6', '-5-5', 'r_3@6', 'rx@5', '-5-5', 'r_2@8', '-9-x',
        ],
      }),
      'row',
    );
    expect(rows.slice(1, 7)).toEqual(['r_1', 'r_4', 'rx', 'r_6', 'r_2', 'r_7', 'r_8']);
  });

  it('keeps a row with a malformed anchor visible', () => {
    const rows = AxisIndex.from(sparse({ rowOrder: ['ra@nope'] }), 'row');
    expect(rows.slice(1, 2)).toEqual(['ra', 'r_1']);
  });
});

describe('sparse axis edits', () => {
  it('tells the first and last position of an ID a dense axis repeats', () => {
    const rows = AxisIndex.dense('row', ['ra', 'rb', 'ra', 'ra']);
    expect(rows.indexOf('ra')).toBe(1);
    expect(rows.lastIndexOf('ra')).toBe(4);
    expect(rows.lastIndexOf('rb')).toBe(2);
    expect(rows.lastIndexOf('rc')).toBeUndefined();
  });

  it('is empty only when dense and without IDs', () => {
    expect(AxisIndex.dense('row').empty).toBe(true);
    expect(AxisIndex.dense('row', ['ra']).empty).toBe(false);
    expect(AxisIndex.from(sparse(), 'row').empty).toBe(false);
  });

  it('compares a dense axis with the sparse one it became', () => {
    const dense = AxisIndex.dense('row', ['ra', 'rb']);
    const same = AxisIndex.from(sparse({ rowOrder: ['ra', 'rb'] }), 'row');
    const inserted = AxisIndex.from(
      sparse({ rowOrder: ['ra', 'rx', 'rb'] }),
      'row',
    );
    expect(diffAxisIndexes(dense, same)).toBeUndefined();
    expect(diffAxisIndexes(same, dense)).toBeUndefined();
    expect(diffAxisIndexes(dense, inserted)).toEqual({ from: 2, to: 2 });
    expect(diffAxisIndexes(inserted, dense)).toEqual({ from: 2, to: 2 });
  });

  it('stores nothing on the axis for a cell write, at any row', () => {
    const ws = sparse();
    writeWorksheetCell(ws, { r: 1_000_000, c: 18_278 }, { v: 'x' });
    expect(ws.rowOrder).toEqual([]);
    expect(ws.colOrder).toEqual([]);
    expect(Object.keys(ws.cells)).toEqual(['r_1000000|c_18278']);
    expect(getWorksheetCell(ws, { r: 1_000_000, c: 18_278 })).toEqual({ v: 'x' });
    expect(getWorksheetEntries(ws)).toEqual([['ZZZ1000000', { v: 'x' }]]);
  });

  it('stores one entry for an insert or a range delete far down', () => {
    const ws = sparse();
    insertWorksheetAxis(ws, 'row', 900_000, 1);
    expect(ws.rowOrder).toHaveLength(1);
    deleteWorksheetAxis(ws, 'row', 10, 1000);
    expect(ws.rowOrder).toHaveLength(2);
    expect(ws.rowOrder[1]).toBe('-10-1009');
  });

  it('deletes the whole grid without working row by row', () => {
    const ws = sparse({ rowOrder: ['rold1', 'r_7@20'] });
    writeWorksheetCell(ws, { r: 500_000, c: 1 }, { v: 'x' });
    const slice = vi.spyOn(AxisIndex.prototype, 'slice');
    deleteWorksheetAxis(ws, 'row', 1, 1_000_000);
    expect(slice).not.toHaveBeenCalled();
    slice.mockRestore();
    expect(ws.rowOrder).toEqual(['-1-999999']);
    expect(ws.cells).toEqual({});
  });

  it('gives the cell anchor of any cell, and of the IDs a dense axis has', () => {
    expect(cellAnchorAt(sparse(), { r: 9, c: 2 })).toEqual({
      rowId: 'r_9',
      colId: 'c_2',
    });
    const dense = createWorksheet({ rowOrder: ['ra'], colOrder: ['ca'] });
    expect(cellAnchorAt(dense, { r: 1, c: 1 })).toEqual({
      rowId: 'ra',
      colId: 'ca',
    });
    expect(cellAnchorAt(dense, { r: 2, c: 1 })).toBeNull();
  });

  it('spans exactly the rows a move disturbed', () => {
    const before = sparse();
    const down = sparse();
    moveWorksheetAxis(down, 'row', 3, 2, 10);
    expect(
      diffAxisIndexes(
        AxisIndex.from(before, 'row'),
        AxisIndex.from(down, 'row'),
      ),
    ).toEqual({ from: 3, to: 9 });
  });

  it('finds every ID it computes, whatever a stored anchor says', () => {
    for (const token of ['rx@999999999999', 'rx@999999999999999', '-1-999999999999']) {
      const rows = AxisIndex.from(sparse({ rowOrder: [token] }), 'row');
      for (const at of [1, 2, 1_000_000, rows.length + 5]) {
        expect(rows.indexOf(rows.idAt(at)!)).toBe(at);
      }
    }
  });

  it('ignores a removal whose ends are swapped', () => {
    const rows = AxisIndex.from(sparse({ rowOrder: ['-6-4'] }), 'row');
    expect(rows.slice(4, 3)).toEqual(['r_4', 'r_5', 'r_6']);
  });

  it('leaves a dense worksheet in the dense format', () => {
    const ws = createWorksheet();
    writeWorksheetCell(ws, { r: 5, c: 2 }, { v: 'x' });
    insertWorksheetAxis(ws, 'row', 2, 1);
    deleteWorksheetAxis(ws, 'row', 1, 1);
    moveWorksheetAxis(ws, 'row', 1, 1, 4);
    expect(ws.rowOrder).toHaveLength(5);
    expect(ws.rowOrder.every((id) => /^r[a-z0-9]{4}$/.test(id))).toBe(true);
    expect(ws).not.toHaveProperty('axisVersion');
  });

  it('appends rows after the last one with data, and reads them back', () => {
    const ws = sparse({ rowOrder: ['rold1'] });
    writeWorksheetCell(ws, { r: 3, c: 1 }, { v: 'last' });
    const [first] = appendWorksheetRows(ws, [{ c_1: { v: 'a' } }]);
    const [second] = appendWorksheetRows(ws, [{ c_1: { v: 'b' } }]);
    expect(readWorksheetRowEntriesByColumnIds(ws, ['c_1'])).toEqual([
      { rowId: 'r_2', values: ['last'] },
      { rowId: first, values: ['a'] },
      { rowId: second, values: ['b'] },
    ]);
    expect(AxisIndex.from(ws, 'row').indexOf(second)).toBe(5);
  });

  for (const axis of ['row', 'column'] as Axis[]) {
    it(`orders ${axis}s like a plain array through random edits`, () => {
      const next = random(axis === 'row' ? 7 : 11);
      const window = 150;
      let splits = 0;
      for (let run = 0; run < 100; run++) {
        const prefix = Array.from(
          { length: run % 2 ? next(12) : 0 },
          (_, i) => `${axis[0]}old${i}`,
        );
        const ws = sparse(
          axis === 'row' ? { rowOrder: prefix } : { colOrder: prefix },
        );
        // Long enough that deletes never drain it into the window.
        let model = AxisIndex.from(ws, axis).slice(1, 400);
        for (let step = 0; step < 25; step++) {
          const at = 1 + next(40);
          const count = 1 + next(8);
          const before = AxisIndex.from(ws, axis);
          const old = model.slice(0, window);
          const op = next(3);
          if (op === 0) {
            insertWorksheetAxis(ws, axis, at, count);
            model.splice(at - 1, 0, ...AxisIndex.from(ws, axis).slice(at, count));
          } else if (op === 1) {
            const removals = countRemovals(ws, axis);
            const removed = deleteWorksheetAxis(ws, axis, at, count);
            const gone = model.splice(at - 1, count);
            expect(gone.every((id) => removed.has(id))).toBe(true);
            expect(model.some((id) => removed.has(id))).toBe(false);
            if (countRemovals(ws, axis) - removals > 1) splits++;
          } else {
            const to = 1 + next(40);
            moveWorksheetAxis(ws, axis, at, count, to);
            if (to < at || to > at + count) {
              const block = model.splice(at - 1, count);
              model.splice(to > at ? to - 1 - count : to - 1, 0, ...block);
            }
          }
          const after = AxisIndex.from(ws, axis);
          const ids = after.slice(1, window);
          expect(ids).toEqual(model.slice(0, window));
          expect(new Set(ids).size).toBe(window);
          expect(ids.map((id) => after.indexOf(id))).toEqual(ids.map((_, i) => i + 1));

          const span = diffAxisIndexes(before, after);
          const firstChange = ids.findIndex((id, i) => id !== old[i]);
          expect(span?.from).toBe(firstChange === -1 ? undefined : firstChange + 1);
          if (op === 0) expect(span).toEqual({ from: at, to: at + count - 1 });
          if (op === 1) expect(span).toEqual({ from: at, to: at });
        }
      }
      // The case that needs care: a delete that must not cover a moved row.
      expect(splits).toBeGreaterThan(10);
    });
  }
});
