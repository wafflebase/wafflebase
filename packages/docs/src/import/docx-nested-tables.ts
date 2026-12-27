import type { Block } from '../model/types.js';

/**
 * Keep the size of tables that move from text `from` px wide into a cell `to`
 * px wide. Column widths are shares of the width around the table; one as wide
 * as the text, or too wide for the cell, fills the cell.
 */
export function nestTables(blocks: Block[], from: number, to: number): void {
  if (!(from > 0) || !(to > 0)) return;
  for (const { tableData, style } of blocks) {
    if (!tableData) continue;
    const sum = tableData.columnWidths.reduce((a, b) => a + b, 0);
    if (!(sum > 0)) continue;
    const scale = Math.min(1 / sum, from / to);
    tableData.columnWidths = tableData.columnWidths.map((width) => width * scale);
    style.marginLeft = Math.max(0, Math.min(style.marginLeft, to * (1 - sum * scale)));
  }
}
