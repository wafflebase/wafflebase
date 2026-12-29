import type { TableData } from '../model/types.js';
import type { LayoutBlock } from './layout.js';
import type { PaginatedLayout } from './pagination.js';
import { getBlockPageLines, getPageYOffset } from './pagination.js';
import type { LayoutTable } from './table-layout.js';
import { findRowSplitHeight, firstRowFragment } from './table-layout.js';

/**
 * Most rows a `keepNext` chain is followed for: it is walked once per row of
 * it, and no page holds this many.
 */
const MAX_KEPT_ROWS = 200;

/**
 * The rows at the top of a table shown again on every page it continues on.
 * They are painted only: a page's `lines` hold each row once.
 */
export interface RepeatedRows {
  blockIndex: number;
  /** How many rows, from the first. */
  count: number;
  /** Page-local top, in px. */
  y: number;
  height: number;
}

/** How many rows at the start of a table repeat; 0 when that would be all of them. */
export function headerRowCount(tableData: TableData | undefined): number {
  const rows = tableData?.rows ?? [];
  let count = 0;
  while (count < rows.length && rows[count].repeatHeader) count++;
  return count < rows.length ? count : 0;
}

/** Whether a row moves to the next page whole when that has room for it. */
export function staysWhole(tableData: TableData | undefined, row: number): boolean {
  const data = tableData?.rows[row];
  return !!data && (data.cantSplit === true || data.exactHeight === true);
}

/** Least height of a row's start: the row, or the least of it a page may end after. */
export function rowStartHeight({ block, layoutTable }: LayoutBlock, row: number): number {
  const height = layoutTable?.rowHeights[row] ?? 0;
  if (!layoutTable) return 0;
  const cells = layoutTable.cells[row] ?? [];
  // A Word or Hangul row is not split below its last line.
  const oneLine = block.tableData?.cellLayout !== undefined && cells.every((cell) => cell.lines.length <= 1);
  if (oneLine || staysWhole(block.tableData, row)) return height;
  return firstRowFragment(layoutTable, row, block.tableData);
}

/** Whether a row of a Word table asks to share a page with the one below it. */
function keepsNext(tableData: TableData | undefined, row: number): boolean {
  if (tableData?.cellLayout !== 'word') return false;
  const first = tableData.rows[row]?.cells.find((cell) => cell.colSpan !== 0);
  return first?.blocks[0]?.style.keepNext === true;
}

/**
 * Height from the top of a row that has to share a page: the row and those it
 * is kept with, and the start of the first that is not. `after` is the least
 * height of what follows the table, for a last row that is kept with it.
 */
export function rowsKeptHeight(lb: LayoutBlock, row: number, after: () => number): number {
  const { rowHeights } = lb.layoutTable!;
  const end = Math.min(rowHeights.length, row + MAX_KEPT_ROWS);
  let height = 0;
  let r = row;
  for (; r < end && keepsNext(lb.block.tableData, r); r++) height += rowHeights[r];
  if (r < rowHeights.length) return height + rowStartHeight(lb, r);
  return height + after();
}

/**
 * Whether the rows repeated above it leave room on a page for what is left of
 * a row from `consumed` on, or for a part of it that ends between two lines.
 */
export function fitsBelowHeader(
  layoutTable: LayoutTable, tableData: TableData | undefined, row: number, consumed: number, room: number,
): boolean {
  if (!(room > 0)) return false;
  if (layoutTable.rowHeights[row] - consumed <= room) return true;
  return !staysWhole(tableData, row)
    && findRowSplitHeight(layoutTable, row, consumed + room, tableData) > consumed;
}

/**
 * Where a y that points at a repeated row really is: at the same place of the
 * row itself, on the page it is on. Any other y is returned as it is.
 */
export function repeatedRowTarget(paginatedLayout: PaginatedLayout, y: number): number {
  for (const page of paginatedLayout.pages) {
    if (!page.repeatedRows) continue;
    const pageY = getPageYOffset(paginatedLayout, page.pageIndex);
    const repeat = page.repeatedRows.find((rows) => y >= pageY + rows.y && y < pageY + rows.y + rows.height);
    if (!repeat) continue;
    let left = y - pageY - repeat.y;
    for (const { pageIndex, pageLine } of getBlockPageLines(paginatedLayout).get(repeat.blockIndex) ?? []) {
      if (pageLine.lineIndex >= repeat.count) break;
      const height = pageLine.rowSplitHeight ?? pageLine.line.height;
      if (left < height) return getPageYOffset(paginatedLayout, pageIndex) + pageLine.y + left;
      left -= height;
    }
  }
  return y;
}
