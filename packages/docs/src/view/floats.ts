/**
 * Pictures behind or in front of the text (`ImageData.float`). They take no
 * room in the line their inline is on, so they are not part of any painter's
 * walk over the text: every painter and the hit test ask here where they are.
 */
import type { TableData } from '../model/types.js';
import type { LayoutBlock, LayoutRun } from './layout.js';
import type { LayoutPage } from './pagination.js';
import { computeCellLineLayouts } from './table-geometry.js';
import type { LayoutTable } from './table-layout.js';

export interface PlacedFloat {
  run: LayoutRun;
  /** Block that holds the picture's inline, and the inline's offset in it. */
  blockId: string;
  offset: number;
  /** In the coordinates of the page. */
  x: number;
  y: number;
  width: number;
  height: number;
  behind: boolean;
}

interface Lines { runs: LayoutRun[] }

/** The floats of one paragraph whose first line starts at (`x`, `y`). */
function fromParagraph(blockId: string, lines: ReadonlyArray<Lines>, x: number, y: number, out: PlacedFloat[]): void {
  let offset = 0;
  for (const { runs } of lines) {
    for (const run of runs) {
      const image = run.floating && run.inline.style.image;
      if (image && image.float) {
        const { float, width, height } = image;
        out.push({
          run, blockId, offset, width, height,
          x: x + float.x,
          y: float.fromPage ? float.y : y + float.y,
          behind: float.behind === true,
        });
      }
      offset += run.charEnd - run.charStart;
    }
  }
}

/** A paragraph of a table that floats hang on; `x` and `y` from the table's corner. */
interface CellAnchor {
  row: number;
  blockId: string;
  lines: ReadonlyArray<Lines>;
  x: number;
  y: number;
}

const NONE: CellAnchor[] = [];
const anchors = new WeakMap<LayoutTable, CellAnchor[]>();

/** Every page asks for each of its rows, so a table is walked once. */
function anchorsIn(data: TableData, table: LayoutTable): CellAnchor[] {
  const known = anchors.get(table);
  if (known) return known;
  const found: CellAnchor[] = [];
  table.cells.forEach((cells, r) => cells.forEach((layoutCell, c) => {
    const cell = data.rows[r]?.cells[c];
    if (!cell || layoutCell.merged) return;
    const { lines, blockBoundaries } = layoutCell;
    let placed: ReturnType<typeof computeCellLineLayouts> | undefined;
    const x = table.columnXOffsets[c] + (cell.style?.padding ?? 4);
    blockBoundaries.forEach((first, b) => {
      const block = cell.blocks[b];
      const own = lines.slice(first, blockBoundaries[b + 1] ?? lines.length);
      const nested = own[0]?.nestedTable && block?.tableData ? anchorsIn(block.tableData, own[0].nestedTable) : NONE;
      if (!block || (nested.length === 0 && !own.some((line) => line.runs.some((run) => run.floating)))) return;
      placed ??= computeCellLineLayouts(lines, cell, r, table.rowYOffsets, table.rowHeights);
      const { ownerRow, runLineY } = placed[first];
      if (nested.length === 0) found.push({ row: ownerRow, blockId: block.id, lines: own, x, y: runLineY });
      for (const inner of nested) found.push({ ...inner, row: ownerRow, x: x + inner.x, y: runLineY + inner.y });
    });
  }));
  anchors.set(table, found);
  return found;
}

/** The floats of a page's body, in the order of the text. */
export function floatsOnPage(page: LayoutPage, blocks: ReadonlyArray<LayoutBlock>): PlacedFloat[] {
  const out: PlacedFloat[] = [];
  for (const pl of page.lines) {
    const lb = blocks[pl.blockIndex];
    if (!lb) continue;
    const { layoutTable, block } = lb;
    if (!layoutTable || !block.tableData) {
      if (pl.lineIndex === 0) fromParagraph(block.id, lb.lines, pl.x, pl.y, out);
      continue;
    }
    const top = layoutTable.rowYOffsets[pl.lineIndex] + (pl.rowSplitOffset ?? 0);
    const end = pl.rowSplitHeight === undefined ? Infinity : top + pl.rowSplitHeight;
    for (const { row, blockId, lines, x, y } of anchorsIn(block.tableData, layoutTable)) {
      // The part of a split row the paragraph starts in has its pictures.
      if (row !== pl.lineIndex || y >= end || (pl.rowSplitOffset && y < top)) continue;
      fromParagraph(blockId, lines, pl.x + x, pl.y + y - top, out);
    }
  }
  return out;
}

/** The floats of text laid out on no pages: a header, a footer, a text box. */
export function floatsInRegion(blocks: ReadonlyArray<LayoutBlock>, x: number, y: number, pageTop = y): PlacedFloat[] {
  const out: PlacedFloat[] = [];
  for (const { block, layoutTable, lines, x: left, y: top } of blocks) {
    if (layoutTable && block.tableData) {
      for (const a of anchorsIn(block.tableData, layoutTable)) fromParagraph(a.blockId, a.lines, x + left + a.x, y + top + a.y, out);
    } else fromParagraph(block.id, lines, x + left, y + top + (lines[0]?.y ?? 0), out);
  }
  if (pageTop !== 0) for (const float of out) if (float.run.inline.style.image?.float?.fromPage) float.y += pageTop;
  return out;
}

/**
 * Whether text, or a table, is at a point of a page. A picture behind it must
 * not take the click: the text over a page background would be out of reach.
 */
export function isOverText(page: LayoutPage, blocks: ReadonlyArray<LayoutBlock>, x: number, y: number): boolean {
  return page.lines.some((pl) => {
    const height = pl.rowSplitHeight ?? pl.line.height;
    if (y < pl.y || y >= pl.y + height) return false;
    const table = blocks[pl.blockIndex]?.layoutTable;
    if (table) {
      const left = pl.x + (table.columnXOffsets[0] ?? 0);
      return x >= left && x < left + table.totalWidth;
    }
    return pl.line.runs.some((run) => run.text.trim() !== '' && !run.floating && x >= pl.x + run.x && x < pl.x + run.x + run.width);
  });
}
