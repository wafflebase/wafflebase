import type { Block, TableCell, TableData } from '../model/types.js';
import { MAX_TABLE_NESTING_DEPTH } from '../model/table-nesting.js';
import type { DocumentLayout, LayoutLine } from '../view/layout.js';
import type { LayoutTable } from '../view/table-layout.js';

/** One line of a paragraph. */
export interface FillLine {
  /** Index in the paragraph's text of its first character. */
  start: number;
  /** Left edge in px of each character, then the right edge of the last. */
  edges: number[];
  /** Share of its own width that each character is drawn at (`InlineStyle.charScale` as laid out). */
  scales: number[];
}

/** What a fill needs to know of a layout. */
export interface FillMeasure {
  pages: number;
  /**
   * Height in px of every row of every table: those of a table one after the
   * other, then those of the tables in its cells, in reading order.
   * `BlockIndex` counts rows the same way.
   */
  rowHeights: number[];
  /** The lines of the paragraphs that were asked for, by block id. */
  lines: Map<string, FillLine[]>;
}

/** Whether the layout has the tables in a cell in this column of a table at `depth` (0 in the body). */
export function laysOutTables(cell: TableCell, column: number, { columnWidths }: TableData, depth: number): boolean {
  return cell.colSpan !== 0 && column < columnWidths.length && depth < MAX_TABLE_NESTING_DEPTH;
}

export function fillMeasure(layout: DocumentLayout, pages: number, blocks: ReadonlySet<string> = new Set()): FillMeasure {
  const rowHeights: number[] = [];
  const lines: FillMeasure['lines'] = new Map();
  const read = (block: Block, own: LayoutLine[]): void => {
    if (blocks.has(block.id) && !block.tableData) lines.set(block.id, fillLines(block, own));
  };
  const walk = ({ tableData }: Block, table: LayoutTable, depth: number): void => {
    if (!tableData) return;
    for (const height of table.rowHeights) rowHeights.push(height);
    tableData.rows.forEach((row, r) => row.cells.forEach((cell, c) => {
      if (!laysOutTables(cell, c, tableData, depth)) return;
      const { lines: all, blockBoundaries } = table.cells[r][c];
      cell.blocks.forEach((block, b) => {
        const own = all.slice(blockBoundaries[b], blockBoundaries[b + 1]);
        read(block, own);
        const nested = own[0]?.nestedTable;
        if (nested) walk(block, nested, depth + 1);
      });
    }));
  };
  for (const { block, layoutTable, lines: own } of layout.blocks) {
    if (layoutTable) walk(block, layoutTable, 0);
    else read(block, own);
  }
  return { pages, rowHeights, lines };
}

function fillLines(block: Block, lines: LayoutLine[]): FillLine[] {
  const starts: number[] = [];
  let length = 0;
  for (const { text } of block.inlines) {
    starts.push(length);
    length += text.length;
  }
  return lines.filter(({ runs }) => runs.length > 0).map(({ runs }) => {
    const last = runs[runs.length - 1];
    return {
      start: starts[runs[0].inlineIndex] + runs[0].charStart,
      edges: [...runs.flatMap(({ x, charOffsets }) => charOffsets.map((_, i) => x + (charOffsets[i - 1] ?? 0))), last.x + last.width],
      scales: runs.flatMap(({ inline, charOffsets }) => charOffsets.map(() => inline.style.charScale ?? 1)),
    };
  });
}
