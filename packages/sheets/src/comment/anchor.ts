import { toSref } from '../model/core/coordinates';
import type { WorksheetAxes } from '../model/workbook/axis-index';

export type CellAnchorIds = { rowId: string; colId: string };

/**
 * `isAnchorAlive` returns whether both the row and column IDs exist on their
 * axes. This indicates that the anchor is still valid (neither axis has been
 * deleted).
 */
export function isAnchorAlive(
  anchor: CellAnchorIds,
  axes: WorksheetAxes,
): boolean {
  return axes.rows.has(anchor.rowId) && axes.cols.has(anchor.colId);
}

/**
 * `cellAnchorToSref` converts a CellAnchor (rowId/colId pair) to a visual Sref string (e.g., "B3").
 * Returns null if either the row or column ID has been deleted.
 */
export function cellAnchorToSref(
  anchor: CellAnchorIds,
  axes: WorksheetAxes,
): string | null {
  const r = axes.rows.indexOf(anchor.rowId);
  const c = axes.cols.indexOf(anchor.colId);
  if (r === undefined || c === undefined) return null;
  return toSref({ r, c });
}
