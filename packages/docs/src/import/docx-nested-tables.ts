import {
  DEFAULT_BLOCK_STYLE, createBlock, generateBlockId, type Block, type BorderStyle,
} from '../model/types.js';

const NO_BORDER: BorderStyle = { width: 0, color: '#000000', style: 'none' };

/** Blocks side by side: a one-row table without lines or padding. */
export function layoutRow(columns: { width: number; blocks: Block[] }[]): Block {
  const total = columns.reduce((sum, column) => sum + column.width, 0);
  return {
    id: generateBlockId(),
    type: 'table',
    inlines: [],
    style: { ...DEFAULT_BLOCK_STYLE },
    tableData: {
      columnWidths: columns.map((column) => column.width / total),
      cellLayout: 'word',
      rows: [{
        cells: columns.map(({ blocks }) => ({
          blocks: blocks.length > 0 ? blocks : [createBlock()],
          style: {
            padding: 0,
            paddingY: 0,
            borderTop: NO_BORDER,
            borderBottom: NO_BORDER,
            borderLeft: NO_BORDER,
            borderRight: NO_BORDER,
          },
        })),
      }],
    },
  };
}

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

/** How many tables deep `blocks` go. */
export function nesting(blocks: Block[]): number {
  // Not by spreading: a section has more blocks than a call takes arguments.
  let deepest = 0;
  for (const { tableData } of blocks) {
    for (const row of tableData?.rows ?? []) {
      for (const cell of row.cells) deepest = Math.max(deepest, 1 + nesting(cell.blocks));
    }
  }
  return deepest;
}
