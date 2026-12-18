import { toSref } from '../core/coordinates';
import type { Axis, Cell, CellStyle, Ref, Sref } from '../core/types';
import { resolveRangeStyleAt } from '../worksheet/range-styles';
import type { RangeStylePatch } from '../worksheet/range-styles';
import {
  createWorksheetAxisId,
  createWorksheetCellKey,
  parseWorksheetCellKey,
  safeWorksheetRecordEntries,
  safeWorksheetRecordKeys,
  type WorksheetGridShape,
} from './worksheet-record';

/**
 * WorksheetStyleShape augments the grid shape with the style layers stored on
 * a worksheet document (keyed by index, mirroring `Sheet`'s in-memory maps).
 */
export type WorksheetStyleShape = WorksheetGridShape & {
  sheetStyle?: CellStyle;
  colStyles?: Record<string, CellStyle>;
  rowStyles?: Record<string, CellStyle>;
  rangeStyles?: RangeStylePatch[];
};

function ensureAxisLength(
  ws: WorksheetGridShape,
  axis: Axis,
  minLength: number,
): void {
  const order = axis === 'row' ? (ws.rowOrder ??= []) : (ws.colOrder ??= []);
  const prefix = axis === 'row' ? 'r' : 'c';
  if (order.length >= minLength) {
    return;
  }
  const existing = new Set(order);

  while (order.length < minLength) {
    const id = createWorksheetAxisId(prefix, existing);
    existing.add(id);
    order.push(id);
  }
}

function ensureWorksheetGrid(
  ws: WorksheetGridShape,
  minRef?: Ref,
): void {
  ws.cells ??= {};
  ws.rowOrder ??= [];
  ws.colOrder ??= [];
  ws.nextRowId ??= ws.rowOrder.length + 1;
  ws.nextColId ??= ws.colOrder.length + 1;

  if (minRef) {
    ensureAxisLength(ws, 'row', minRef.r);
    ensureAxisLength(ws, 'column', minRef.c);
  }
}

/**
 * `ensureWorksheetExtent` grows the row and column axes to cover `ref` in a
 * single pass.
 *
 * Bulk loaders (import, paste) should call this once with the bottom-right
 * corner before writing, then write cells in any order. Growing an axis still
 * scans it once to guard the generated ids against collisions, so letting each
 * cell write extend it by one more row pays that scan per row: a 50,000-cell
 * fill takes about 1.1s that way, and 64ms when the axes are grown once up
 * front. Every subsequent write then finds the axis long enough and returns
 * immediately.
 */
export function ensureWorksheetExtent(
  ws: WorksheetGridShape,
  ref: Ref,
): void {
  ensureWorksheetGrid(ws, ref);
}

export function getWorksheetCell(
  ws: WorksheetGridShape,
  ref: Ref,
): Cell | undefined {
  const rowId = ws.rowOrder?.[ref.r - 1];
  const colId = ws.colOrder?.[ref.c - 1];
  if (!rowId || !colId) {
    return undefined;
  }
  return ws.cells?.[createWorksheetCellKey(rowId, colId)];
}

/**
 * `resolveWorksheetCellStyle` computes the effective style of a cell from a raw
 * worksheet document, merging sheet → column → row → range → cell layers (later
 * layers win), mirroring `Sheet.resolveEffectiveStyle`.
 *
 * Use this when you need a cell's resolved format outside the live `Sheet`
 * instance — e.g. building a source grid for a pivot table from a different
 * tab, where number formats often live in `rangeStyles`/`colStyles` rather
 * than on `cell.s`.
 *
 * Pass `cellStyle` when the caller has already read the cell (e.g. in a grid
 * build loop) to skip a redundant `getWorksheetCell` lookup, matching
 * `Sheet.resolveEffectiveStyle(row, col, cellStyle)`.
 */
export function resolveWorksheetCellStyle(
  ws: WorksheetStyleShape,
  ref: Ref,
  cellStyle?: CellStyle,
): CellStyle | undefined {
  const cell = cellStyle ?? getWorksheetCell(ws, ref)?.s;
  const sheetStyle = ws.sheetStyle;
  const colStyle = ws.colStyles?.[String(ref.c)];
  const rowStyle = ws.rowStyles?.[String(ref.r)];
  const rangeStyle = ws.rangeStyles
    ? resolveRangeStyleAt(ws.rangeStyles, ref.r, ref.c)
    : undefined;
  if (!sheetStyle && !colStyle && !rowStyle && !rangeStyle && !cell) {
    return undefined;
  }
  return { ...sheetStyle, ...colStyle, ...rowStyle, ...rangeStyle, ...cell };
}

function setWorksheetGridCell(
  ws: WorksheetGridShape,
  ref: Ref,
  cell: Cell | undefined,
): void {
  ensureWorksheetGrid(ws, ref);
  const cells = ws.cells;

  const rowId = ws.rowOrder?.[ref.r - 1];
  const colId = ws.colOrder?.[ref.c - 1];
  if (!rowId || !colId || !cells) {
    return;
  }

  const key = createWorksheetCellKey(rowId, colId);
  if (cell) {
    cells[key] = cell;
    return;
  }
  delete cells[key];
}

export function getWorksheetEntries(
  ws: WorksheetGridShape,
): Array<[Sref, Cell]> {
  const rowOrder = ws.rowOrder ?? [];
  const colOrder = ws.colOrder ?? [];
  const rowIndex = new Map<string, number>();
  const colIndex = new Map<string, number>();

  rowOrder.forEach((rowId, index) => rowIndex.set(rowId, index + 1));
  colOrder.forEach((colId, index) => colIndex.set(colId, index + 1));

  const entries: Array<[Sref, Cell]> = [];
  for (const [key, cell] of safeWorksheetRecordEntries(ws.cells)) {
    const { rowId, colId } = parseWorksheetCellKey(key);
    const row = rowIndex.get(rowId);
    const col = colIndex.get(colId);
    if (!row || !col) {
      continue;
    }
    entries.push([toSref({ r: row, c: col }), cell]);
  }

  return entries;
}

export function getWorksheetKeys(ws: WorksheetGridShape): Sref[] {
  return getWorksheetEntries(ws).map(([sref]) => sref);
}

export function forEachWorksheetStoredCell(
  ws: WorksheetGridShape,
  visitor: (key: string, cell: Cell) => void,
): void {
  for (const [key, cell] of safeWorksheetRecordEntries(ws.cells)) {
    visitor(key, cell);
  }
}

export function writeWorksheetCell(
  ws: WorksheetGridShape,
  ref: Ref,
  cell: Cell | undefined,
): void {
  if (cell !== undefined) {
    ensureWorksheetGrid(ws, ref);
    setWorksheetGridCell(ws, ref, cell);
    return;
  }

  if (getWorksheetCell(ws, ref) === undefined) {
    return;
  }

  ensureWorksheetGrid(ws, ref);
  setWorksheetGridCell(ws, ref, undefined);
}

export function updateWorksheetCell(
  ws: WorksheetGridShape,
  ref: Ref,
  updater: (current: Cell | undefined) => Cell | undefined,
): void {
  const current = getWorksheetCell(ws, ref);
  writeWorksheetCell(ws, ref, updater(current));
}

export function replaceWorksheetCells(
  ws: WorksheetGridShape,
  cells: Iterable<[Ref, Cell]>,
): void {
  ensureWorksheetGrid(ws);
  const cellsRecord = ws.cells;
  if (!cellsRecord) {
    return;
  }

  for (const key of safeWorksheetRecordKeys(cellsRecord)) {
    delete cellsRecord[key];
  }

  for (const [ref, cell] of cells) {
    setWorksheetGridCell(ws, ref, cell);
  }
}

/**
 * Reduce a cell to what is worth storing: empty values, empty formulas and
 * empty style objects are dropped, and a cell left with nothing at all
 * becomes `null` so the caller deletes it rather than writing an empty
 * object. Structural edits run every rewritten cell through this, so the
 * rule about what a stored cell looks like lives in one place instead of
 * once per store.
 */
export function normalizeStoredCell(cell: Cell): Cell | null {
  const normalized: Cell = {};

  if (cell.v !== undefined && cell.v !== '') {
    normalized.v = cell.v;
  }
  if (cell.f !== undefined && cell.f !== '') {
    normalized.f = cell.f;
  }
  if (cell.s && Object.keys(cell.s).length > 0) {
    normalized.s = cell.s;
  }
  if (cell.spillAnchor !== undefined) {
    normalized.spillAnchor = cell.spillAnchor;
  }
  if (cell.spillRows !== undefined) {
    normalized.spillRows = cell.spillRows;
  }
  if (cell.spillCols !== undefined) {
    normalized.spillCols = cell.spillCols;
  }
  if (cell.spillBlocked !== undefined) {
    normalized.spillBlocked = cell.spillBlocked;
  }

  if (
    normalized.v === undefined &&
    normalized.f === undefined &&
    normalized.s === undefined &&
    normalized.spillAnchor === undefined &&
    normalized.spillRows === undefined &&
    normalized.spillCols === undefined &&
    normalized.spillBlocked === undefined
  ) {
    return null;
  }

  return normalized;
}

/**
 * A cell holds data when it carries a value or a formula. Style-only cells
 * (a formatted but empty row) do not count, so formatting the rows below a
 * table does not push appended rows further down.
 */
function holdsData(cell: Cell | undefined): boolean {
  return (
    !!cell &&
    ((cell.v !== undefined && cell.v !== '') ||
      (cell.f !== undefined && cell.f !== ''))
  );
}

/**
 * `findAppendPosition` returns the axis index right after the last row (or
 * column) that holds data, or 0 when none does, together with every axis id
 * already in use — the ones in the order plus any that still key a cell — so
 * freshly minted ids never revive orphaned cells.
 */
function findAppendPosition(
  ws: WorksheetGridShape,
  axis: Axis,
): { index: number; existing: Set<string> } {
  const order = (axis === 'row' ? ws.rowOrder : ws.colOrder) ?? [];
  const existing = new Set<string>();
  const withData = new Set<string>();

  for (const [key, cell] of safeWorksheetRecordEntries(ws.cells)) {
    const { rowId, colId } = parseWorksheetCellKey(key);
    const id = axis === 'row' ? rowId : colId;
    existing.add(id);
    if (holdsData(cell)) {
      withData.add(id);
    }
  }

  let index = 0;
  order.forEach((id, i) => {
    existing.add(id);
    if (withData.has(id)) {
      index = i + 1;
    }
  });
  return { index, existing };
}

function mintWorksheetAxisIds(
  prefix: 'r' | 'c',
  existing: Set<string>,
  count: number,
): string[] {
  const created: string[] = [];
  for (let i = 0; i < count; i++) {
    const id = createWorksheetAxisId(prefix, existing);
    existing.add(id);
    created.push(id);
  }
  return created;
}

/** The per-row or per-column records keyed by 1-based position. */
type PositionKeyedShape = {
  rowHeights?: Record<string, number>;
  colWidths?: Record<string, number>;
  rowStyles?: Record<string, CellStyle>;
  colStyles?: Record<string, CellStyle>;
};

/**
 * Moves every position key at or after `from` (1-based) up by `count`, so a
 * size or style stays on the row or column it was set on after `count` new
 * ones are spliced in at `from`, as an insert from the grid does.
 */
function shiftPositionKeys(
  record: Record<string, unknown> | undefined,
  from: number,
  count: number,
): void {
  if (!record) return;
  const moved: Array<[number, unknown]> = [];
  for (const [key, value] of safeWorksheetRecordEntries(record)) {
    const index = Number(key);
    if (Number.isInteger(index) && index >= from) {
      moved.push([index + count, value]);
      delete record[key];
    }
  }
  for (const [index, value] of moved) record[String(index)] = value;
}

function shiftAxisRecords(
  ws: WorksheetGridShape,
  axis: 'row' | 'column',
  from: number,
  count: number,
): void {
  const records = ws as PositionKeyedShape;
  if (axis === 'row') {
    shiftPositionKeys(records.rowHeights, from, count);
    shiftPositionKeys(records.rowStyles, from, count);
  } else {
    shiftPositionKeys(records.colWidths, from, count);
    shiftPositionKeys(records.colStyles, from, count);
  }
}

/**
 * `appendWorksheetColumns` mints `count` fresh column ids placed right after
 * the last column that holds data (or at the first column when none does) and
 * returns them in order. Widths and column styles past that point move along,
 * since they are keyed by position.
 */
export function appendWorksheetColumns(
  ws: WorksheetGridShape,
  count: number,
): string[] {
  ensureWorksheetGrid(ws);
  if (count <= 0) {
    return [];
  }
  const { index, existing } = findAppendPosition(ws, 'column');
  const created = mintWorksheetAxisIds('c', existing, count);
  ws.colOrder!.splice(index, 0, ...created);
  shiftAxisRecords(ws, 'column', index + 1, count);
  return created;
}

/**
 * `appendWorksheetRows` inserts one fresh row id per entry right after the
 * last row that holds data (or at the first row when none does), writes each
 * entry's cells keyed `rowId|colId`, and returns the new row ids in order.
 * Heights and row styles past that point move along, as for columns.
 *
 * Unlike `writeWorksheetCell`, it never resolves a numeric index to a row id,
 * so a writer working from a stale snapshot cannot land on an existing row.
 * On a Yorkie array the splice is an insert-after the last data row's id:
 * two concurrent appends after the same row both survive, and a concurrent
 * sort, which rewrites only the row ids it has seen, cannot touch the new
 * ones.
 */
export function appendWorksheetRows(
  ws: WorksheetGridShape,
  rows: Array<Record<string, Cell>>,
): string[] {
  ensureWorksheetGrid(ws);
  if (rows.length === 0) {
    return [];
  }
  const { index, existing } = findAppendPosition(ws, 'row');
  const created = mintWorksheetAxisIds('r', existing, rows.length);
  ws.rowOrder!.splice(index, 0, ...created);
  shiftAxisRecords(ws, 'row', index + 1, rows.length);

  const cells = ws.cells!;
  rows.forEach((row, i) => {
    for (const [colId, cell] of Object.entries(row)) {
      const stored = normalizeStoredCell(cell);
      if (stored) {
        cells[createWorksheetCellKey(created[i], colId)] = stored;
      }
    }
  });
  return created;
}

/**
 * `readWorksheetRowsByColumnIds` reads the given columns for every row, in
 * `rowOrder` order, starting at `fromRow` (1-based). Rows where every given
 * column is empty are skipped. Values are each cell's display string `v`
 * (`''` when absent).
 */
export function readWorksheetRowsByColumnIds(
  ws: WorksheetGridShape,
  colIds: string[],
  fromRow = 1,
): string[][] {
  return readWorksheetRowEntriesByColumnIds(ws, colIds, fromRow).map(
    (entry) => entry.values,
  );
}

/**
 * `readWorksheetRowEntriesByColumnIds` is {@link readWorksheetRowsByColumnIds}
 * with each row's axis id alongside its values, so a caller can point back at
 * the row (e.g. open it in the sheet) whatever has moved since.
 */
export function readWorksheetRowEntriesByColumnIds(
  ws: WorksheetGridShape,
  colIds: string[],
  fromRow = 1,
): Array<{ rowId: string; values: string[] }> {
  const cells = ws.cells;
  const rows: Array<{ rowId: string; values: string[] }> = [];
  if (!cells || colIds.length === 0) {
    return rows;
  }

  const start = Math.max(0, fromRow - 1);
  (ws.rowOrder ?? []).forEach((rowId, i) => {
    if (i < start) {
      return;
    }
    const values = colIds.map(
      (colId) => cells[createWorksheetCellKey(rowId, colId)]?.v ?? '',
    );
    if (values.some((value) => value !== '')) {
      rows.push({ rowId, values });
    }
  });
  return rows;
}
