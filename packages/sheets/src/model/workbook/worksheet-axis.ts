import {
  safeWorksheetRecordKeys,
  createWorksheetAxisId,
  parseWorksheetCellKey,
} from './worksheet-record';
import type { Axis } from '../core/types';
import { AxisIndex, isSparseWorksheet } from './axis-index';
import {
  insertAxisIds,
  moveSparseAxis,
  removeSparseAxis,
  type AxisIdSet,
} from './axis-edit';
import type { Worksheet } from './worksheet-document';

function ensureAxisLength(
  ws: Worksheet,
  axis: Axis,
  minLength: number,
): void {
  if (isSparseWorksheet(ws)) return;
  const order = axis === "row" ? ws.rowOrder : ws.colOrder;
  const prefix = axis === "row" ? "r" : "c";
  const existing = new Set(order);

  while (order.length < minLength) {
    const id = createWorksheetAxisId(prefix, existing);
    existing.add(id);
    order.push(id);
  }
}

export function insertWorksheetAxis(
  ws: Worksheet,
  axis: Axis,
  index: number,
  count: number,
): void {
  ensureAxisLength(ws, axis, Math.max(0, index - 1));

  const order = axis === "row" ? ws.rowOrder : ws.colOrder;
  const prefix = axis === "row" ? "r" : "c";
  // A sparse order holds tokens, not bare IDs.
  const existing = isSparseWorksheet(ws)
    ? new Set(AxisIndex.from(ws, axis).listedIds())
    : new Set(order);
  const created: string[] = [];

  for (let i = 0; i < count; i++) {
    const id = createWorksheetAxisId(prefix, existing);
    existing.add(id);
    created.push(id);
  }

  insertAxisIds(ws, axis, index, created);
}

export function deleteWorksheetAxis(
  ws: Worksheet,
  axis: Axis,
  index: number,
  count: number,
): AxisIdSet {
  const order = axis === "row" ? ws.rowOrder : ws.colOrder;
  const removedIds = isSparseWorksheet(ws)
    ? removeSparseAxis(ws, axis, index, count)
    : new Set(order.splice(Math.max(0, index - 1), Math.max(0, count)));

  if (removedIds.size === 0) {
    return removedIds;
  }

  const cells = ws.cells;
  for (const key of safeWorksheetRecordKeys(cells)) {
    const { rowId, colId } = parseWorksheetCellKey(key);
    const axisId = axis === "row" ? rowId : colId;
    if (removedIds.has(axisId)) {
      delete cells[key];
    }
  }

  return removedIds;
}

export function moveWorksheetAxis(
  ws: Worksheet,
  axis: Axis,
  srcIndex: number,
  count: number,
  dstIndex: number,
): void {
  if (isSparseWorksheet(ws)) {
    moveSparseAxis(ws, axis, srcIndex, count, dstIndex);
    return;
  }
  ensureAxisLength(ws, axis, Math.max(srcIndex + count - 1, dstIndex - 1));

  const order = axis === "row" ? ws.rowOrder : ws.colOrder;
  const start = Math.max(0, srcIndex - 1);
  const moved = order.splice(start, count);
  if (moved.length === 0) {
    return;
  }

  let destination = Math.max(0, dstIndex - 1);
  if (destination > start) {
    destination -= moved.length;
  }

  order.splice(destination, 0, ...moved);
}
