import type { Range, Ref, SelectionType } from '../core/types';
import type { AxisIndex } from './axis-index';

export type CellAnchor = {
  rowId: string;
  colId: string;
};

export type RangeAnchor = {
  startRowId: string | null;
  startColId: string | null;
  endRowId: string | null;
  endColId: string | null;
};

export type SelectionPresence = {
  activeCell: CellAnchor;
  ranges: RangeAnchor[];
};

export function anchorToRef(
  anchor: CellAnchor,
  rows: AxisIndex,
  cols: AxisIndex,
): Ref | null {
  const r = rows.indexOf(anchor.rowId);
  const c = cols.indexOf(anchor.colId);
  if (r === undefined || c === undefined) return null;
  return { r, c };
}

export function refToAnchor(
  ref: Ref,
  rows: AxisIndex,
  cols: AxisIndex,
): CellAnchor | null {
  const rowId = rows.idAt(ref.r);
  const colId = cols.idAt(ref.c);
  if (!rowId || !colId) return null;
  return { rowId, colId };
}

export function rangeAnchorToRange(
  anchor: RangeAnchor,
  rows: AxisIndex,
  cols: AxisIndex,
  dimension?: { rows: number; columns: number },
): Range | null {
  const maxRows = dimension?.rows ?? rows.length;
  const maxCols = dimension?.columns ?? cols.length;
  const startR = anchor.startRowId ? (rows.indexOf(anchor.startRowId) ?? 0) : 1;
  const startC = anchor.startColId ? (cols.indexOf(anchor.startColId) ?? 0) : 1;
  const endR = anchor.endRowId ? (rows.indexOf(anchor.endRowId) ?? 0) : maxRows;
  const endC = anchor.endColId ? (cols.indexOf(anchor.endColId) ?? 0) : maxCols;

  // 0 means deleted
  if (anchor.startRowId && startR === 0 && anchor.endRowId && endR === 0) return null;
  if (anchor.startColId && startC === 0 && anchor.endColId && endC === 0) return null;

  // When one endpoint is deleted, snap it to the surviving endpoint
  let finalStartR = startR;
  let finalStartC = startC;
  let finalEndR = endR;
  let finalEndC = endC;
  if (anchor.startRowId && finalStartR === 0) finalStartR = finalEndR;
  if (anchor.endRowId && finalEndR === 0) finalEndR = finalStartR;
  if (anchor.startColId && finalStartC === 0) finalStartC = finalEndC;
  if (anchor.endColId && finalEndC === 0) finalEndC = finalStartC;

  const r1 = Math.max(1, Math.min(finalStartR, finalEndR));
  const c1 = Math.max(1, Math.min(finalStartC, finalEndC));
  const r2 = Math.max(1, Math.max(finalStartR, finalEndR));
  const c2 = Math.max(1, Math.max(finalStartC, finalEndC));

  return [
    { r: r1, c: c1 },
    { r: r2, c: c2 },
  ];
}

export function rangeToRangeAnchor(
  range: Range,
  rows: AxisIndex,
  cols: AxisIndex,
  selectionType: SelectionType,
): RangeAnchor {
  const [start, end] = range;
  const useRow = selectionType !== 'column' && selectionType !== 'all';
  const useCol = selectionType !== 'row' && selectionType !== 'all';

  // When an index exceeds the axis order length (e.g. selecting column E
  // when only A-B have data), use null to mean "extends to end of sheet".
  // This is intentional: row/col selection with selectionType 'row'/'column'
  // already sets the other axis to null, but for the selected axis we also
  // need to handle the case where the visual grid is larger than the CRDT
  // axis order.
  return {
    startRowId: useRow ? (rows.idAt(start.r) ?? null) : null,
    startColId: useCol ? (cols.idAt(start.c) ?? null) : null,
    endRowId: useRow ? (rows.idAt(end.r) ?? null) : null,
    endColId: useCol ? (cols.idAt(end.c) ?? null) : null,
  };
}
