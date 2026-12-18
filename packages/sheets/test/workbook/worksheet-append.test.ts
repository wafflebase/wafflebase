import { describe, it, expect } from 'vitest';
import {
  appendWorksheetColumns,
  appendWorksheetRows,
  getWorksheetCell,
  readWorksheetRowEntriesByColumnIds,
  readWorksheetRowsByColumnIds,
  writeWorksheetCell,
} from '../../src/model/workbook/worksheet-grid';
import {
  createWorksheetCellKey,
  type WorksheetGridShape,
} from '../../src/model/workbook/worksheet-record';
import { deleteWorksheetAxis } from '../../src/model/workbook/worksheet-axis';
import { createWorksheet } from '../../src/model/workbook/worksheet-document';

/**
 * Append is how form responses land in a sheet. Its contract is that it
 * mints fresh row ids instead of resolving "the first empty row" to an index,
 * because an index computed from a stale snapshot can name a row another
 * writer already filled. These tests pin where the new ids go and that no
 * existing row id is ever reused.
 */
function grid(rows: string[][]): WorksheetGridShape {
  const ws: WorksheetGridShape = {};
  rows.forEach((row, r) =>
    row.forEach((v, c) => {
      if (v !== '') writeWorksheetCell(ws, { r: r + 1, c: c + 1 }, { v });
    }),
  );
  return ws;
}

describe('appendWorksheetRows', () => {
  it('inserts after the last data row, ignoring trailing formatted rows', () => {
    const ws = grid([['h1', 'h2'], ['a', 'b']]);
    // Rows 3-5 exist and row 4 carries a style-only cell: not data.
    writeWorksheetCell(ws, { r: 4, c: 1 }, { s: { b: true } });
    writeWorksheetCell(ws, { r: 5, c: 1 }, { v: '' });
    const before = [...ws.rowOrder!];
    const [colA, colB] = ws.colOrder!;

    const ids = appendWorksheetRows(ws, [
      { [colA]: { v: 'x' }, [colB]: { v: 'y' } },
      { [colA]: { v: 'z' } },
    ]);

    expect(ids).toHaveLength(2);
    for (const id of ids) expect(before).not.toContain(id);
    expect(ws.rowOrder).toEqual([
      before[0],
      before[1],
      ids[0],
      ids[1],
      ...before.slice(2),
    ]);
    expect(getWorksheetCell(ws, { r: 3, c: 1 })).toEqual({ v: 'x' });
    expect(getWorksheetCell(ws, { r: 3, c: 2 })).toEqual({ v: 'y' });
    expect(getWorksheetCell(ws, { r: 4, c: 1 })).toEqual({ v: 'z' });
    // The formatted row moved down with the rest; nothing was overwritten.
    expect(getWorksheetCell(ws, { r: 6, c: 1 })).toEqual({ s: { b: true } });
  });

  it('counts a formula-only cell as data', () => {
    const ws = grid([['h']]);
    writeWorksheetCell(ws, { r: 3, c: 1 }, { f: '=1+1' });
    const ids = appendWorksheetRows(ws, [{ [ws.colOrder![0]]: { v: 'n' } }]);
    expect(ws.rowOrder!.indexOf(ids[0])).toBe(3);
  });

  it('starts at the first row of an empty sheet', () => {
    const ws = createWorksheet();
    const [col] = appendWorksheetColumns(ws, 1);
    const ids = appendWorksheetRows(ws, [
      { [col]: { v: 'header' } },
      { [col]: { v: 'first' } },
    ]);

    expect(ws.rowOrder).toEqual(ids);
    expect(readWorksheetRowsByColumnIds(ws, [col])).toEqual([
      ['header'],
      ['first'],
    ]);
  });

  it('starts at the first row when the axis is materialized but empty', () => {
    const ws: WorksheetGridShape = {};
    writeWorksheetCell(ws, { r: 3, c: 1 }, { s: { b: true } });
    const ids = appendWorksheetRows(ws, [{ [ws.colOrder![0]]: { v: 'x' } }]);
    expect(ws.rowOrder![0]).toBe(ids[0]);
    expect(getWorksheetCell(ws, { r: 1, c: 1 })).toEqual({ v: 'x' });
  });

  it('drops empty cells instead of storing them', () => {
    const ws = createWorksheet();
    const [a, b] = appendWorksheetColumns(ws, 2);
    const [row] = appendWorksheetRows(ws, [{ [a]: { v: '' }, [b]: { v: '1' } }]);
    expect(ws.cells[createWorksheetCellKey(row, a)]).toBeUndefined();
    expect(ws.cells[createWorksheetCellKey(row, b)]).toEqual({ v: '1' });
  });

  it('never reuses an id that still keys a cell', () => {
    const ws = grid([['a'], ['b']]);
    const removed = deleteWorksheetAxis(createWorksheetFrom(ws), 'row', 2, 1);
    // Re-add an orphaned cell under the removed id, as a concurrent
    // writer's late cell write would leave behind.
    const [orphan] = [...removed];
    ws.cells![createWorksheetCellKey(orphan, ws.colOrder![0])] = { v: 'late' };

    for (let i = 0; i < 50; i++) {
      const [id] = appendWorksheetRows(ws, [{}]);
      expect(id).not.toBe(orphan);
    }
  });

  it('keeps every row through repeated appends', () => {
    const ws = createWorksheet();
    const [col] = appendWorksheetColumns(ws, 1);
    for (let i = 0; i < 200; i++) {
      appendWorksheetRows(ws, [{ [col]: { v: String(i) } }]);
    }
    expect(new Set(ws.rowOrder).size).toBe(200);
    expect(readWorksheetRowsByColumnIds(ws, [col]).map(([v]) => v)).toEqual(
      Array.from({ length: 200 }, (_, i) => String(i)),
    );
  });

  it('returns no ids for no rows', () => {
    const ws = grid([['a']]);
    const before = [...ws.rowOrder!];
    expect(appendWorksheetRows(ws, [])).toEqual([]);
    expect(ws.rowOrder).toEqual(before);
  });
});

describe('appendWorksheetColumns', () => {
  it('inserts after the last column holding data', () => {
    const ws = grid([['a', '', 'c']]);
    writeWorksheetCell(ws, { r: 1, c: 5 }, { s: { b: true } });
    const before = [...ws.colOrder!];

    const ids = appendWorksheetColumns(ws, 2);

    expect(ids).toHaveLength(2);
    for (const id of ids) expect(before).not.toContain(id);
    expect(ws.colOrder).toEqual([
      ...before.slice(0, 3),
      ...ids,
      ...before.slice(3),
    ]);
  });

  it('starts at the first column of an empty sheet', () => {
    const ws: WorksheetGridShape = {};
    expect(appendWorksheetColumns(ws, 3)).toEqual(ws.colOrder);
    expect(ws.colOrder).toHaveLength(3);
  });

  it('mints unique ids', () => {
    const ws: WorksheetGridShape = {};
    const ids = appendWorksheetColumns(ws, 500);
    expect(new Set(ids).size).toBe(500);
    expect(appendWorksheetColumns(ws, 0)).toEqual([]);
  });
});

describe('readWorksheetRowsByColumnIds', () => {
  it('reads by column id in row order, skipping empty rows', () => {
    const ws = grid([
      ['h1', 'h2', 'h3'],
      ['a', 'skip', ''],
      ['', 'only-b', ''],
      ['', 'b-only-unread', ''],
      ['c', '', 'e'],
    ]);
    const [colA, , colC] = ws.colOrder!;

    expect(readWorksheetRowsByColumnIds(ws, [colC, colA])).toEqual([
      ['h3', 'h1'],
      ['', 'a'],
      ['e', 'c'],
    ]);
  });

  it('starts at fromRow', () => {
    const ws = grid([['h'], ['1'], ['2']]);
    const [col] = ws.colOrder!;
    expect(readWorksheetRowsByColumnIds(ws, [col], 2)).toEqual([['1'], ['2']]);
    expect(readWorksheetRowsByColumnIds(ws, [col], 4)).toEqual([]);
  });

  it('reads an unknown column as empty', () => {
    const ws = grid([['h']]);
    expect(readWorksheetRowsByColumnIds(ws, ['cgone'])).toEqual([]);
    expect(readWorksheetRowsByColumnIds({}, ['cgone'])).toEqual([]);
  });
});

/** Narrows a grid built by `grid()` to the full `Worksheet` axis helpers take. */
function createWorksheetFrom(ws: WorksheetGridShape) {
  return ws as ReturnType<typeof createWorksheet>;
}

describe('readWorksheetRowEntriesByColumnIds', () => {
  it('pairs each non-empty row with its id, from fromRow, as the rows read does', () => {
    const ws = createWorksheet();
    const [a, b] = appendWorksheetColumns(ws, 2);
    const ids = appendWorksheetRows(ws, [
      { [a]: { v: 'h1' }, [b]: { v: 'h2' } },
      { [a]: { v: 'x' } },
      { [b]: { v: '' } },
      { [b]: { v: 'y' } },
    ]);
    // The third row stored nothing, so it is skipped, as the rows read does.
    expect(readWorksheetRowEntriesByColumnIds(ws, [a, b], 2)).toEqual([
      { rowId: ids[1], values: ['x', ''] },
      { rowId: ids[3], values: ['', 'y'] },
    ]);
    expect(readWorksheetRowsByColumnIds(ws, [a, b], 2)).toEqual([
      ['x', ''],
      ['', 'y'],
    ]);
    expect(readWorksheetRowEntriesByColumnIds(ws, [], 1)).toEqual([]);
  });
});

describe('append keeps position-keyed sizes and styles on their axis', () => {
  // `colWidths`/`colStyles`/`rowHeights`/`rowStyles` are keyed by 1-based
  // position. A splice before trailing columns or rows must move theirs.
  it('shifts widths and column styles past the inserted columns', () => {
    const ws = {
      ...grid([['h1', 'h2']]),
      colWidths: { '1': 80, '4': 300 } as Record<string, number>,
      colStyles: { '3': { b: true } } as Record<string, { b: boolean }>,
    };
    writeWorksheetCell(ws, { r: 1, c: 4 }, { s: { i: true } });
    const ids = appendWorksheetColumns(ws, 2);
    expect(ws.colOrder!.indexOf(ids[0])).toBe(2);
    expect(ws.colWidths).toEqual({ '1': 80, '6': 300 });
    expect(ws.colStyles).toEqual({ '5': { b: true } });
  });

  it('shifts heights and row styles past the inserted rows', () => {
    const ws = {
      ...grid([['h'], ['a']]),
      rowHeights: { '2': 30, '3': 50 } as Record<string, number>,
      rowStyles: { '4': { b: true } } as Record<string, { b: boolean }>,
    };
    writeWorksheetCell(ws, { r: 4, c: 1 }, { s: { i: true } });
    appendWorksheetRows(ws, [{}]);
    expect(ws.rowHeights).toEqual({ '2': 30, '4': 50 });
    expect(ws.rowStyles).toEqual({ '5': { b: true } });
  });

  it('leaves records alone when the append lands past every axis id', () => {
    const ws = { ...grid([['h']]), colWidths: { '1': 80 } };
    appendWorksheetColumns(ws, 1);
    expect(ws.colWidths).toEqual({ '1': 80 });
  });
});
