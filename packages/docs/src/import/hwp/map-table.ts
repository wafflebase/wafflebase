/**
 * HWP table → Docs table block.
 *
 * HWP lists only owning cells with explicit `row`/`col`/spans; the model
 * wants every row aligned to the grid with covered positions as
 * `colSpan: 0` placeholders (horizontal *and* vertical, as
 * `DocxImporter.convertTable` builds them), then `normalizeTableMerges`
 * repairs anything a malformed file got wrong.
 */
import type { Block, BorderStyle, CellStyle, TableCell, TableData, TableRow } from '../../model/types.js';
import {
  DEFAULT_BLOCK_STYLE,
  DEFAULT_CELL_STYLE,
  generateBlockId,
  normalizeTableMerges,
} from '../../model/types.js';
import { MAX_TABLE_COLUMNS, normalizeCellPadding } from '../../model/numeric-attrs.js';
import { normalizeRowHeight } from '../../model/row-height.js';
import { hwpUnitToPx } from '../units.js';
import type { HwpBorder, HwpBorderFill, HwpLineType, HwpParagraph, HwpTable } from './ir.js';

/** Largest row count materialized for one table (columns use MAX_TABLE_COLUMNS). */
const MAX_TABLE_ROWS = 10_000;

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function emptyParagraph(): Block {
  return {
    id: generateBlockId(),
    type: 'paragraph',
    inlines: [{ text: '', style: {} }],
    style: { ...DEFAULT_BLOCK_STYLE },
  };
}

function makeCoveredCell(): TableCell {
  return { blocks: [emptyParagraph()], style: { ...DEFAULT_CELL_STYLE }, colSpan: 0 };
}

/**
 * HWP line type → the closest model border kind. Dot and circle chains read
 * as dotted, every dash variant as dashed, the two-line stacks as double;
 * wave lines have no model counterpart and stay solid.
 */
export function mapBorderKind(type: HwpLineType): BorderStyle['style'] {
  switch (type) {
    case 'none':
      return 'none';
    case 'dot':
    case 'circle':
      return 'dotted';
    case 'dash':
    case 'longDash':
    case 'dashDot':
    case 'dashDotDot':
      return 'dashed';
    case 'double':
    case 'thinThick':
    case 'thickThin':
    case 'thinThickThin':
      return 'double';
    default:
      return 'solid';
  }
}

/** HWP border (mm) → model border (px). */
export function mapBorder(border: HwpBorder | undefined): BorderStyle | undefined {
  if (!border) return undefined;
  if (border.type === 'none') return { width: 0, color: border.color ?? '#000000', style: 'none' };
  const px = (border.widthMm * 96) / 25.4;
  const style = mapBorderKind(border.type);
  // HWP's width is the whole double stack (rhwp splits it into two lines
  // and a gap); the model's double draws two lines of `width` each, so
  // take a third, floored so a hairline double stays visible.
  const width = style === 'double' ? Math.max(px / 3, 0.5) : px;
  return {
    width: Number.isFinite(width) && width > 0 ? round2(width) : 1,
    color: border.color ?? '#000000',
    style,
  };
}

/** Border fill → the cell-style fields it determines. */
export function mapBorderFill(bf: HwpBorderFill | undefined): Partial<CellStyle> {
  if (!bf) return {};
  const out: Partial<CellStyle> = {
    borderTop: mapBorder(bf.top),
    borderBottom: mapBorder(bf.bottom),
    borderLeft: mapBorder(bf.left),
    borderRight: mapBorder(bf.right),
  };
  if (bf.fillColor) out.backgroundColor = bf.fillColor;
  return out;
}

export interface TableMapContext {
  borderFills: HwpBorderFill[];
  /** Map a cell's paragraphs at the given table depth (never empty). */
  mapCellParagraphs: (paragraphs: HwpParagraph[], depth: number) => Block[];
}

/**
 * Per-column widths (HWPUNIT) from cell widths: single-span cells fix their
 * column; multi-span cells share what is left of their width across the
 * columns still unknown. Anything unresolved takes the mean known width.
 */
export function deriveColumnWidths(table: HwpTable, colCount: number): number[] {
  const widths: (number | undefined)[] = new Array(colCount).fill(undefined);
  for (const cell of table.cells) {
    if (cell.colSpan === 1 && cell.col < colCount && cell.width > 0 && widths[cell.col] === undefined) {
      widths[cell.col] = cell.width;
    }
  }
  const spanned = table.cells
    .filter((c) => c.colSpan > 1 && c.width > 0 && c.col < colCount)
    .sort((a, b) => a.colSpan - b.colSpan);
  for (let pass = 0; pass < 2; pass++) {
    for (const cell of spanned) {
      const end = Math.min(colCount, cell.col + cell.colSpan);
      let known = 0;
      const unknown: number[] = [];
      for (let c = cell.col; c < end; c++) {
        if (widths[c] === undefined) unknown.push(c);
        else known += widths[c]!;
      }
      if (unknown.length === 0) continue;
      const share = (cell.width - known) / unknown.length;
      if (share > 0) for (const c of unknown) widths[c] = share;
    }
  }
  const knownWidths = widths.filter((w): w is number => w !== undefined && w > 0);
  const fallback = knownWidths.length
    ? knownWidths.reduce((a, b) => a + b, 0) / knownWidths.length
    : 1;
  return widths.map((w) => (w !== undefined && w > 0 ? w : fallback));
}

/** Map an HWP table at nesting `depth` (0 = not inside another table). */
export function mapTable(table: HwpTable, ctx: TableMapContext, depth: number): Block {
  // Grid extents: the declared counts, grown to cover every cell's span.
  let rowCount = Math.max(0, table.rowCount | 0);
  let colCount = Math.max(0, table.colCount | 0);
  for (const cell of table.cells) {
    rowCount = Math.max(rowCount, cell.row + Math.max(1, cell.rowSpan));
    colCount = Math.max(colCount, cell.col + Math.max(1, cell.colSpan));
  }
  rowCount = Math.min(Math.max(1, rowCount), MAX_TABLE_ROWS);
  colCount = Math.min(Math.max(1, colCount), MAX_TABLE_COLUMNS);

  const grid: (TableCell | undefined)[][] = Array.from({ length: rowCount }, () =>
    new Array<TableCell | undefined>(colCount).fill(undefined),
  );
  const rowHeights: (number | undefined)[] = new Array(rowCount).fill(undefined);
  let hasRowHeight = false;

  const tableFill = table.borderFillId !== undefined ? ctx.borderFills[table.borderFillId] : undefined;
  for (const cell of table.cells) {
    const r = cell.row;
    const c = cell.col;
    if (r < 0 || c < 0 || r >= rowCount || c >= colCount || grid[r][c]) continue;
    const colSpan = Math.max(1, Math.min(cell.colSpan || 1, colCount - c));
    const rowSpan = Math.max(1, Math.min(cell.rowSpan || 1, rowCount - r));
    const fill =
      (cell.borderFillId !== undefined ? ctx.borderFills[cell.borderFillId] : undefined) ?? tableFill;
    // The model holds one padding per cell. HWP's defaults are 1.8 mm
    // left/right but 0.5 mm top/bottom, and its row heights are exactly
    // line height + top + bottom margin — collapsing to the max (as DOCX
    // does) inflates every row by ~10 px and drifts pagination by pages.
    // Keep the vertical margin so rows match Hangul's heights.
    const padding = cell.padding
      ? normalizeCellPadding(round2(hwpUnitToPx(Math.max(cell.padding[2], cell.padding[3]))))
      : undefined;
    const style: CellStyle = {
      ...DEFAULT_CELL_STYLE,
      ...mapBorderFill(fill),
      verticalAlign: cell.verticalAlign,
      padding: padding ?? DEFAULT_CELL_STYLE.padding,
    };
    const blocks = ctx.mapCellParagraphs(cell.paragraphs, depth + 1);
    grid[r][c] = {
      blocks: blocks.length ? blocks : [emptyParagraph()],
      style,
      colSpan: colSpan > 1 ? colSpan : undefined,
      rowSpan: rowSpan > 1 ? rowSpan : undefined,
    };
    for (let dr = 0; dr < rowSpan; dr++) {
      for (let dc = 0; dc < colSpan; dc++) {
        if (dr === 0 && dc === 0) continue;
        if (!grid[r + dr][c + dc]) grid[r + dr][c + dc] = makeCoveredCell();
      }
    }
    if (rowSpan === 1 && cell.height > 0) {
      const px = normalizeRowHeight(round2(hwpUnitToPx(cell.height)));
      if (px !== undefined) {
        rowHeights[r] = Math.max(rowHeights[r] ?? 0, px);
        hasRowHeight = true;
      }
    }
  }

  // Holes (a malformed file left a grid position unowned) become plain cells
  // so every position stays reachable.
  // "셀 단위로 나눔" breaks only between rows: every row is unsplittable.
  const rowsCantSplit = table.pageBreak === 'cell';
  const rows: TableRow[] = grid.map((cells) => ({
    cells: cells.map(
      (cell) => cell ?? { blocks: [emptyParagraph()], style: { ...DEFAULT_CELL_STYLE } },
    ),
    ...(rowsCantSplit ? { cantSplit: true } : {}),
  }));

  const rawWidths = deriveColumnWidths(table, colCount);
  const total = rawWidths.reduce((a, b) => a + b, 0) || 1;
  // Hangul's cell metrics: its stored row heights are exact results, not
  // the editor's 20 px-floored minimums, and a cell ends at its last
  // line's text (see TableData.cellLayout).
  const tableData: TableData = {
    rows,
    columnWidths: rawWidths.map((w) => w / total),
    cellLayout: 'hwp',
  };
  if (hasRowHeight) tableData.rowHeights = rowHeights;
  // Hangul never splits a treat-as-char table (it is one character on one
  // line) nor a "나누지 않음" one: it moves the whole table to the next page,
  // splitting only when it is taller than a page. See
  // docs/design/docs/docs-hwp-import.md "Table page breaks".
  if (table.placement === 'inline' || table.pageBreak === 'none') {
    tableData.keepTogether = true;
  }
  normalizeTableMerges(tableData);

  return {
    id: generateBlockId(),
    type: 'table',
    inlines: [],
    style: { ...DEFAULT_BLOCK_STYLE },
    tableData,
  };
}
