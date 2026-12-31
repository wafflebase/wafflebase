import type { Block, TableCell, TableData } from '../model/types.js';
import { MAX_TABLE_NESTING_DEPTH } from '../model/table-nesting.js';
import type { DocumentLayout } from '../view/layout.js';
import type { LayoutTable } from '../view/table-layout.js';

/** What a fill needs to know of a layout. */
export interface FillMeasure {
  pages: number;
  /**
   * Height in px of every row of every table: those of a table one after the
   * other, then those of the tables in its cells, in reading order.
   * `BlockIndex` counts rows the same way.
   */
  rowHeights: number[];
}

/** Whether the layout has the tables in a cell in this column of a table at `depth` (0 in the body). */
export function laysOutTables(cell: TableCell, column: number, { columnWidths }: TableData, depth: number): boolean {
  return cell.colSpan !== 0 && column < columnWidths.length && depth < MAX_TABLE_NESTING_DEPTH;
}

export function fillMeasure(layout: DocumentLayout, pages: number): FillMeasure {
  const rowHeights: number[] = [];
  const walk = ({ tableData }: Block, table: LayoutTable, depth: number): void => {
    if (!tableData) return;
    for (const height of table.rowHeights) rowHeights.push(height);
    tableData.rows.forEach((row, r) => row.cells.forEach((cell, c) => {
      if (!laysOutTables(cell, c, tableData, depth)) return;
      const { lines, blockBoundaries } = table.cells[r][c];
      cell.blocks.forEach((block, b) => {
        const nested = lines[blockBoundaries[b]]?.nestedTable;
        if (nested) walk(block, nested, depth + 1);
      });
    }));
  };
  for (const { block, layoutTable } of layout.blocks) if (layoutTable) walk(block, layoutTable, 0);
  return { pages, rowHeights };
}
