// Pure geometry helpers for table layout — shared between the Canvas
// renderer (`table-renderer.ts`) and the PDF painter
// (`export/pdf-table-painter.ts`). Nothing in this module touches a
// CanvasRenderingContext2D or draws — every export is a pure function
// over layout/data structures so both rendering backends can compute
// the same rectangles, row ranges, and merged-cell line placements.

import type { LayoutTable, LayoutTableCell } from './table-layout.js';
import type { LayoutBlock, LayoutLine } from './layout.js';
import type { LayoutPage, PageLine } from './pagination.js';
import type { BorderStyle, CellStyle, TableCell, TableData } from '../model/types.js';
import { normalizeCellPadding } from '../model/numeric-attrs.js';

/** The space above and below a cell's content, in px. */
export function cellPaddingY(cell: Pick<TableCell, 'style'> | undefined): number {
  return normalizeCellPadding(cell?.style?.paddingY)
    ?? normalizeCellPadding(cell?.style?.padding) ?? 4;
}

export interface CellDiagonal {
  border: BorderStyle;
  from: [number, number];
  to: [number, number];
}

/** The diagonals to draw in a cell's box, corner to corner. */
export function cellDiagonals(
  style: CellStyle | undefined, x: number, y: number, w: number, h: number,
): CellDiagonal[] {
  const out: CellDiagonal[] = [];
  const { borderDiagonalDown: down, borderDiagonalUp: up } = style ?? {};
  if (!(h > 0)) return out;
  if (down && down.style !== 'none') out.push({ border: down, from: [x, y], to: [x + w, y + h] });
  if (up && up.style !== 'none') out.push({ border: up, from: [x, y + h], to: [x + w, y] });
  return out;
}

/** The height of a cell's lines with the paragraph spacing around them. */
export function cellLinesHeight(lines: LayoutLine[]): number {
  return lines.reduce((sum, l) => sum + (l.spaceBefore ?? 0) + l.height + (l.spaceAfter ?? 0), 0);
}

/** The row of `[first, end)` that holds this table-logical y. */
function rowAt(y: number, first: number, end: number, rowYOffsets: number[]): number {
  let row = first;
  while (row + 1 < end && y >= rowYOffsets[row + 1]) row++;
  return row;
}

/**
 * Per-line placement for a merged cell: which spanned row the line
 * belongs to and the line's absolute Y in table-logical coordinates.
 */
export interface MergedCellLineLayout {
  ownerRow: number;
  runLineY: number;
  /** The line may reach into the rows below the one that owns it. */
  acrossRows?: true;
}

/**
 * Distribute a merged cell's lines across the rows it spans, using a
 * content-flow model: a line occupies the next free slot in the current
 * row; if it does not fit, advance to the next row and start from that
 * row's top padding. This lines up well with a user's expectation that
 * N lines merged into N rows show one line per row, and cleanly answers
 * "which page does this line belong to" even when `rowHeights` have slack
 * (previously the center-in-range heuristic collapsed late lines into
 * an earlier row whenever the rows were taller than the lines).
 *
 * Returned positions are in table-logical Y (relative to the table's
 * top-left). Callers add their page origin to draw or to anchor a cursor.
 * For `rowSpan <= 1` the result matches the old `cellY + padding + line.y`
 * formula so non-merged cells render unchanged.
 *
 * Lines marked `acrossRows` (Word's and Hangul's tables) follow each other from
 * the cell's top instead, wherever its rows end.
 *
 * This is the top-aligned case only: placement consumers call
 * `computeCellLineLayouts`, which also honors vertical alignment.
 */
export function computeMergedCellLineLayouts(
  cellLines: LayoutTableCell['lines'],
  cellTopRow: number,
  rowSpan: number,
  cellPadding: number,
  rowYOffsets: number[],
  rowHeights: number[],
): MergedCellLineLayout[] {
  const numRows = rowYOffsets.length;
  const spanEnd = Math.min(cellTopRow + rowSpan, numRows);
  const result: MergedCellLineLayout[] = [];
  let currentRow = cellTopRow;
  let yInRow = cellPadding;

  for (const line of cellLines) {
    const before = line.spaceBefore ?? 0;
    if (line.acrossRows) {
      const runLineY = rowYOffsets[cellTopRow] + cellPadding + line.y;
      result.push({ ownerRow: rowAt(runLineY, cellTopRow, spanEnd, rowYOffsets), runLineY, acrossRows: true });
      continue;
    }
    if (
      rowSpan > 1 &&
      currentRow + 1 < spanEnd &&
      yInRow + before + line.height > rowHeights[currentRow] - cellPadding
    ) {
      currentRow++;
      yInRow = cellPadding;
    }
    result.push({
      ownerRow: currentRow,
      runLineY: rowYOffsets[currentRow] + yInRow + before,
    });
    yInRow += before + line.height + (line.spaceAfter ?? 0);
  }
  return result;
}

/** How far below the top of its cell, padding aside, a middle- or bottom-aligned cell has its first line. */
export function alignedDrop(
  cellLines: LayoutTableCell['lines'],
  cell: Pick<TableCell, 'rowSpan' | 'style'> | undefined,
  cellTopRow: number,
  rowHeights: readonly number[],
): number {
  const verticalAlign = cell?.style?.verticalAlign ?? 'top';
  if (verticalAlign === 'top') return 0;
  let cellHeight = 0;
  for (const height of rowHeights.slice(cellTopRow, cellTopRow + Math.max(cell?.rowSpan ?? 1, 1))) cellHeight += height;
  // Only a row of an exact height is lower than its content, which then starts
  // at the top: what is cut off is its end.
  const spare = Math.max(0, cellHeight - cellPaddingY(cell) * 2 - cellLinesHeight(cellLines));
  return verticalAlign === 'middle' ? spare / 2 : spare;
}

/**
 * Where every line of a cell is placed — the one answer the painters
 * (Canvas and PDF) and every geometry consumer (caret, selection, peer
 * cursor, click hit-testing, nested-table offsets) share, so what is
 * hit-tested is what is painted.
 *
 * - A top-aligned cell flows its lines row by row
 *   (`computeMergedCellLineLayouts`); for `rowSpan <= 1` that is plain
 *   `padding + line.y`.
 * - A middle- or bottom-aligned cell is aligned once across its whole span
 *   (`cellHeight` is the sum of the spanned rows), and each line is owned by
 *   the spanned row its top falls in.
 *
 * `cell` may be undefined (missing data): the cell is then a top-aligned,
 * single-row cell with the default padding.
 */
export function computeCellLineLayouts(
  cellLines: LayoutTableCell['lines'],
  cell: Pick<TableCell, 'rowSpan' | 'style'> | undefined,
  cellTopRow: number,
  rowYOffsets: number[],
  rowHeights: number[],
): MergedCellLineLayout[] {
  const padding = cellPaddingY(cell);
  const rowSpan = cell?.rowSpan ?? 1;
  const verticalAlign = cell?.style?.verticalAlign ?? 'top';
  if (verticalAlign === 'top') {
    return computeMergedCellLineLayouts(
      cellLines, cellTopRow, rowSpan, padding, rowYOffsets, rowHeights,
    );
  }

  const spanEnd = Math.max(
    cellTopRow + 1,
    Math.min(cellTopRow + Math.max(rowSpan, 1), rowYOffsets.length),
  );
  const textYOffset = padding + alignedDrop(cellLines, cell, cellTopRow, rowHeights);
  const cellY = rowYOffsets[cellTopRow] ?? 0;

  return cellLines.map((line) => {
    const runLineY = cellY + textYOffset + line.y;
    return { ownerRow: rowAt(runLineY, cellTopRow, spanEnd, rowYOffsets), runLineY };
  });
}

/**
 * The part of a table that sits on a page, from the first of its lines there
 * to the last, in table-logical px. A merged cell's box is cut to this, not
 * to one pass: it closes at the page break, but no rule crosses the cell
 * where a split row starts a new pass in the middle of the page.
 */
export function tableExtentOnPage(
  page: LayoutPage,
  plIndex: number,
  layoutTable: Pick<LayoutTable, 'rowYOffsets' | 'rowHeights'>,
): { top: number; bottom: number } {
  const { blockIndex } = page.lines[plIndex];
  let first = plIndex;
  let last = plIndex;
  while (page.lines[first - 1]?.blockIndex === blockIndex) first--;
  while (page.lines[last + 1]?.blockIndex === blockIndex) last++;
  const topOf = (pl: PageLine) => layoutTable.rowYOffsets[pl.lineIndex] + (pl.rowSplitOffset ?? 0);
  const end = page.lines[last];
  return {
    top: topOf(page.lines[first]),
    bottom: topOf(end) + (end.rowSplitHeight ?? layoutTable.rowHeights[end.lineIndex]),
  };
}

/**
 * What one table pass could show: it paints rows up to `rowEnd` (exclusive),
 * and nothing below `reach` (table-logical px), where its clip ends.
 */
export interface TableBand {
  rowEnd: number;
  reach: number;
}

/**
 * The passes of this table painted before the one that starts at
 * `pages[pageIndex].lines[plIndex]`, on this page and earlier ones, back to
 * the last that could hold a cell this pass paints (`renderStartRow`). All
 * of them count, not just the nearest: a line can fit whole below an unsplit
 * row and still hang past the split fragment that follows on the same page.
 *
 * A split fragment is clipped to its own height. Any other pass shows
 * content down to `marginBottom` above the page edge: the page's margin on
 * canvas, 0 for a PDF page, which only the paper's edge cuts.
 */
export function tableBandsBefore(
  pages: LayoutPage[],
  pageIndex: number,
  plIndex: number,
  rowYOffsets: number[],
  renderStartRow: number,
  marginBottom: number,
): TableBand[] {
  const bands: TableBand[] = [];
  const blockIndex = pages[pageIndex].lines[plIndex].blockIndex;
  for (let p = pageIndex; p >= 0; p--) {
    const page = pages[p];
    let i = p === pageIndex ? plIndex - 1 : page.lines.length - 1;
    while (i >= 0) {
      const pl = page.lines[i];
      const rowEnd = pl.lineIndex + 1;
      if (pl.blockIndex !== blockIndex || rowEnd <= renderStartRow) return bands;
      const rowTop = rowYOffsets[pl.lineIndex];
      i--;
      if (pl.rowSplitOffset !== undefined) {
        bands.push({ rowEnd, reach: rowTop + pl.rowSplitOffset + (pl.rowSplitHeight ?? 0) });
        continue;
      }
      bands.push({
        rowEnd,
        reach: rowTop + (page.height - marginBottom - pl.y),
      });
      // The unsplit rows above it on this page belong to the same pass.
      while (
        i >= 0
        && page.lines[i].blockIndex === blockIndex
        && page.lines[i].rowSplitOffset === undefined
      ) i--;
    }
  }
  return bands;
}

/**
 * Whether a table pass over rows `[pageStart, rowEnd)` paints this line: the
 * rows own it, or it straddles into them from a row above and no `earlier`
 * pass had room to show it to its end. Only a middle/bottom-aligned merged
 * cell, or one of Word's or Hangul's, can straddle; others flow their lines row
 * by row. Every
 * layer of a line (run background, text, nested table, list marker) must ask
 * this, so a slice is never half painted.
 */
export function isLineInBand(
  placed: MergedCellLineLayout,
  lineHeight: number,
  cell: Pick<TableCell, 'style'> | undefined,
  rowYOffsets: number[],
  pageStart: number,
  rowEnd: number,
  earlier: TableBand[],
): boolean {
  if (placed.ownerRow >= rowEnd) return false;
  if (placed.ownerRow >= pageStart) return true;
  if (!placed.acrossRows && (cell?.style?.verticalAlign ?? 'top') === 'top') return false;
  const bottom = placed.runLineY + lineHeight;
  if (bottom <= rowYOffsets[pageStart]) return false;
  // Under half a pixel is not a visible cut, but repeating it would be.
  return !earlier.some((b) => b.rowEnd > placed.ownerRow && bottom <= b.reach + 0.5);
}

/**
 * Return the block index that owns the given line index, using the
 * pre-computed `blockBoundaries` array (each entry is the first line
 * index of the corresponding block).
 *
 * Pure function over `blockBoundaries`; safe to call from either
 * the Canvas renderer or the PDF painter when walking a cell's lines.
 */
export function getBlockIndexForLine(
  blockBoundaries: number[],
  lineIndex: number,
): number {
  for (let bi = blockBoundaries.length - 1; bi >= 0; bi--) {
    if (lineIndex >= blockBoundaries[bi]) return bi;
  }
  return 0;
}

/**
 * Compute the row range + origin for a table block rooted at a given
 * PageLine on a page. Used by both the Canvas renderer (background
 * pre-pass and content pass) and the PDF painter so their row-range
 * logic stays in lockstep.
 *
 * - `endRowIndex` extends forward over every consecutive PageLine that
 *   belongs to the same table block on this page (a single page can
 *   host any number of rows from the same table).
 * - `renderStartRow` extends backward over rowSpan owners whose
 *   logical top row started on a previous page — the owner must be
 *   visited even though its PageLine is off-page, so the merged cell
 *   gets drawn on the current page.
 */
export function computeTableRangeForPageLine(
  page: LayoutPage,
  layoutBlock: LayoutBlock,
  pl: PageLine,
  plIndex: number,
): { pageStartRow: number; renderStartRow: number; endRowIndex: number } {
  const pageStartRow = pl.lineIndex;
  let endRowIndex = pageStartRow + 1;
  // Split fragments render only their own row — don't extend to
  // subsequent rows, which would incorrectly include them in the
  // clipped split pass.
  if (pl.rowSplitOffset === undefined) {
    for (let k = plIndex + 1; k < page.lines.length; k++) {
      const nextPl = page.lines[k];
      if (nextPl.blockIndex === pl.blockIndex) {
        // Stop before split fragments — they get their own render pass
        if (nextPl.rowSplitOffset !== undefined) break;
        endRowIndex = nextPl.lineIndex + 1;
      } else {
        break;
      }
    }
  }
  let renderStartRow = pageStartRow;
  const tableData = layoutBlock.block.tableData;
  if (tableData) {
    for (let r = 0; r < pageStartRow; r++) {
      for (let c = 0; c < tableData.rows[r].cells.length; c++) {
        const cell = tableData.rows[r].cells[c];
        const rs = cell.rowSpan ?? 1;
        if (rs > 1 && r + rs > pageStartRow) {
          renderStartRow = Math.min(renderStartRow, r);
        }
      }
    }
  }
  return { pageStartRow, renderStartRow, endRowIndex };
}

/**
 * The table-logical band a cell's content is cut to, or `undefined` when all of
 * it shows. Only a row of an exact height can be lower than its content.
 */
export function cellContentClip(
  layoutTable: Pick<LayoutTable, 'rowYOffsets' | 'rowHeights'>,
  tableData: TableData,
  row: number,
  cell: TableCell,
  lines: LayoutLine[],
): { top: number; bottom: number } | undefined {
  const { rowYOffsets, rowHeights } = layoutTable;
  const end = Math.min(row + Math.max(cell.rowSpan ?? 1, 1), rowHeights.length);
  let exact = false;
  for (let r = row; r < end; r++) exact ||= tableData.rows[r]?.exactHeight === true;
  if (!exact) return undefined;
  const top = rowYOffsets[row];
  const bottom = rowYOffsets[end - 1] + rowHeights[end - 1];
  return top + cellPaddingY(cell) + cellLinesHeight(lines) > bottom + 0.01 ? { top, bottom } : undefined;
}

/**
 * Compute the table-local rectangle of a cell at `(row, col)` honoring
 * its `colSpan` / `rowSpan`. The returned `{x, y, w, h}` is in
 * table-logical pixels (relative to the table's top-left); callers add
 * their page origin to translate into rendering coordinates. Returns a
 * zero-sized rect if the cell is out of bounds.
 *
 * This mirrors the per-cell math in `renderTableBackgrounds` /
 * `renderTableContent` so both Canvas and PDF backends place borders
 * and backgrounds at byte-identical coordinates.
 */
export function cellOriginPx(
  layoutTable: LayoutTable,
  tableData: TableData,
  row: number,
  col: number,
): { x: number; y: number; w: number; h: number } {
  const numCols = layoutTable.columnPixelWidths.length;
  const numRows = layoutTable.rowHeights.length;
  const cell = tableData.rows[row]?.cells[col];
  const colSpan = cell?.colSpan ?? 1;
  const rowSpan = cell?.rowSpan ?? 1;

  let w = 0;
  for (let s = 0; s < colSpan && col + s < numCols; s++) {
    w += layoutTable.columnPixelWidths[col + s];
  }
  let h = 0;
  for (let s = 0; s < rowSpan && row + s < numRows; s++) {
    h += layoutTable.rowHeights[row + s];
  }
  return {
    x: layoutTable.columnXOffsets[col] ?? 0,
    y: layoutTable.rowYOffsets[row] ?? 0,
    w,
    h,
  };
}

/**
 * True when the cell at `(row, col)` in `layoutTable` is covered by a
 * merge from another cell (i.e. it is not a merge owner and should be
 * skipped during background/border/content passes). Mirrors the
 * `if (layoutCell.merged) continue;` short-circuit used throughout the
 * Canvas renderer.
 */
export function isCellCovered(
  layoutTable: LayoutTable,
  row: number,
  col: number,
): boolean {
  return layoutTable.cells[row]?.[col]?.merged === true;
}
