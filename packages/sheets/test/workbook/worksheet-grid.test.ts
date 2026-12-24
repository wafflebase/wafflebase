import { describe, it, expect } from 'vitest';
import {
  ensureWorksheetExtent,
  getWorksheetEntries,
  normalizeStoredCell,
  replaceWorksheetCells,
  writeWorksheetCell,
} from '../../src/model/workbook/worksheet-grid';
import type { WorksheetGridShape } from '../../src/model/workbook/worksheet-record';
import type { Cell, Ref } from '../../src/model/core/types';

/**
 * `normalizeStoredCell` decides what a stored cell looks like on disk, and is
 * now the single definition both the editor's `YorkieStore` and the v1 REST
 * controller write through. The rule it encodes that nothing else states: the
 * spill fields are tested with `!== undefined`, not for truthiness, because a
 * spill of zero rows and `spillBlocked: false` are both meaningful state and
 * dropping them would silently un-spill a cell.
 */
describe('normalizeStoredCell', () => {
  it('drops empty values, formulas and styles', () => {
    expect(normalizeStoredCell({ v: '1', f: '', s: {} })).toEqual({ v: '1' });
    expect(normalizeStoredCell({ v: '', f: '=A1' })).toEqual({ f: '=A1' });
    expect(normalizeStoredCell({ v: '1', s: { b: true } })).toEqual({
      v: '1',
      s: { b: true },
    });
  });

  it('returns null when nothing is left worth storing', () => {
    expect(normalizeStoredCell({})).toBeNull();
    expect(normalizeStoredCell({ v: '', f: '', s: {} })).toBeNull();
  });

  it('preserves every spill field, including the falsy ones', () => {
    expect(
      normalizeStoredCell({
        spillAnchor: 'A1',
        spillRows: 0,
        spillCols: 0,
        spillBlocked: false,
      }),
    ).toEqual({
      spillAnchor: 'A1',
      spillRows: 0,
      spillCols: 0,
      spillBlocked: false,
    });
  });

  it('keeps a cell alive on a spill field alone', () => {
    expect(normalizeStoredCell({ v: '', spillAnchor: 'A1' })).toEqual({
      spillAnchor: 'A1',
    });
  });
});

/**
 * Growing an axis scans every id on it. On a Yorkie document each scanned id
 * goes through a proxy, so a bulk writer that grows the axis once per row
 * blocks the thread for seconds. Counted in scans rather than time, so the
 * test does not depend on the machine.
 */
describe('bulk writes and axis scans', () => {
  function countScans(ws: WorksheetGridShape): () => number {
    let scans = 0;
    const order = ws.rowOrder!;
    ws.rowOrder = new Proxy(order, {
      get(target, key, receiver) {
        if (key === Symbol.iterator) scans += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    return () => scans;
  }

  const column = (rows: number): Array<[Ref, Cell]> =>
    Array.from({ length: rows }, (_, i) => [
      { r: i + 1, c: 1 },
      { v: String(i + 1) },
    ]);

  it('replaceWorksheetCells scans the row axis once, whatever the row count', () => {
    for (const rows of [10, 200]) {
      const ws: WorksheetGridShape = { cells: {}, rowOrder: [], colOrder: [] };
      const scans = countScans(ws);
      replaceWorksheetCells(ws, column(rows));
      expect(ws.rowOrder).toHaveLength(rows);
      expect(scans()).toBe(1);
    }
  });

  it('replaceWorksheetCells accepts a one-shot iterable and sparse refs', () => {
    const cells: Array<[Ref, Cell]> = [
      [{ r: 7, c: 1 }, { v: 'a' }],
      [{ r: 2, c: 5 }, { v: 'b' }],
      [{ r: 2, c: 5 }, { v: 'last wins' }],
    ];
    const ws: WorksheetGridShape = {};
    writeWorksheetCell(ws, { r: 1, c: 1 }, { v: 'replaced' });
    replaceWorksheetCells(ws, cells.values());

    expect(Object.fromEntries(getWorksheetEntries(ws))).toEqual({
      A7: { v: 'a' },
      E2: { v: 'last wins' },
    });
    expect(ws.rowOrder).toHaveLength(7);
    expect(ws.colOrder).toHaveLength(5);
  });

  it('replaceWorksheetCells with no cells leaves the axes alone', () => {
    const ws: WorksheetGridShape = {};
    ensureWorksheetExtent(ws, { r: 3, c: 2 });
    replaceWorksheetCells(ws, []);
    expect(ws.rowOrder).toHaveLength(3);
    expect(ws.colOrder).toHaveLength(2);
  });
});
