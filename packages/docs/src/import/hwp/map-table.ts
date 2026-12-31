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
import { visiblePart } from '../../model/image-crop.js';
import { normalizeRowHeight } from '../../model/row-height.js';
import { hwpUnitToPx } from '../units.js';
import { columnRuns } from './cell-columns.js';
import type { HwpImportReport } from './report.js';
import type { HwpBorder, HwpBorderFill, HwpCellZone, HwpLineType, HwpParagraph, HwpTable, HwpTableCell } from './ir.js';

/** Largest row count materialized for one table (columns use MAX_TABLE_COLUMNS). */
const MAX_TABLE_ROWS = 10_000;

/** Zones applied to one table, the last ones: each looks at every cell. */
const MAX_CELL_ZONES = 200;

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
  if (bf.diagonal?.slash) out.borderDiagonalUp = mapBorder(bf.diagonal.line);
  if (bf.diagonal?.backSlash) out.borderDiagonalDown = mapBorder(bf.diagonal.line);
  if (bf.fillColor) out.backgroundColor = bf.fillColor;
  return out;
}

/** Of a cell that names no border fill: left out, the editor would draw its own lines. */
const NO_LINES: HwpBorderFill = {
  left: { type: 'none', widthMm: 0 }, right: { type: 'none', widthMm: 0 },
  top: { type: 'none', widthMm: 0 }, bottom: { type: 'none', widthMm: 0 },
};

interface PlacedCell { source: HwpTableCell; style: CellStyle; filled: boolean; row: number; col: number; endRow: number; endCol: number }

/**
 * Lay a cell zone over the cells it covers. Its lines go around the zone and
 * replace theirs, on both sides since either neighbour may be drawn last; a
 * side without a line changes nothing (rhwp (MIT) `apply_cellzone_border_fill`).
 */
function applyZone(zone: HwpCellZone, fill: HwpBorderFill, cells: PlacedCell[]): void {
  const { startRow, startCol } = zone;
  // The last address names a cell, which may span more than itself.
  const last = cells.find((c) => c.row === zone.endRow && c.col === zone.endCol);
  const endRow = last?.endRow ?? zone.endRow + 1;
  const endCol = last?.endCol ?? zone.endCol + 1;
  if (endRow <= startRow || endCol <= startCol) return;
  const { borderTop, borderBottom, borderLeft, borderRight } = mapBorderFill(fill);
  const drawn = (b: BorderStyle | undefined) => b !== undefined && b.style !== 'none';
  for (const c of cells) {
    const { style } = c;
    const inRows = c.row >= startRow && c.endRow <= endRow;
    const inCols = c.col >= startCol && c.endCol <= endCol;
    if (inCols && drawn(borderTop)) {
      if (c.row === startRow) style.borderTop = borderTop;
      if (c.endRow === startRow) style.borderBottom = borderTop;
    }
    if (inCols && drawn(borderBottom)) {
      if (c.endRow === endRow) style.borderBottom = borderBottom;
      if (c.row === endRow) style.borderTop = borderBottom;
    }
    if (inRows && drawn(borderLeft)) {
      if (c.col === startCol) style.borderLeft = borderLeft;
      if (c.endCol === startCol) style.borderRight = borderLeft;
    }
    if (inRows && drawn(borderRight)) {
      if (c.endCol === endCol) style.borderRight = borderRight;
      if (c.col === endCol) style.borderLeft = borderRight;
    }
    // The zone's fill lies under the cells' own.
    if (inRows && inCols && fill.fillColor && !c.filled) style.backgroundColor = fill.fillColor;
  }
}

export interface TableMapContext {
  borderFills: HwpBorderFill[];
  report: Pick<HwpImportReport, 'cellCenterLinesDropped'>;
  /** Width (px) of the text the table stands in. */
  width: number;
  /** Width (px) a table may take: more than `width` where it may run into the margin. */
  maxWidth: number;
  /** Left edge (px) in that text of a table `tableWidth` px wide. */
  placeTable: (tableWidth: number) => number;
  /** Map a cell's paragraphs at the given table depth, in text `width` px wide with `padding` px at each side (never empty). */
  mapCellParagraphs: (paragraphs: HwpParagraph[], depth: number, width: number, padding: number) => Block[];
}

/** The most common of `values`, the largest of equals. */
function mostCommon(values: number[]): number {
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = values[0];
  for (const [v, n] of counts) {
    const most = counts.get(best)!;
    if (n > most || (n === most && v > best)) best = v;
  }
  return best;
}

/**
 * Per-column widths (HWPUNIT) from cell widths. A cell says how far apart the
 * two column boundaries at its sides are, so boundaries are solved, not
 * columns: a column that is never a cell of its own still has both. They go
 * left to right, as Hangul adds up a row; where rows disagree most of them
 * win, but the right edge is the widest row's: Hangul stretches the others to it. A boundary no cell reaches splits its surroundings evenly, and one past
 * the last known takes the mean known width.
 */
export function deriveColumnWidths(table: HwpTable, colCount: number): number[] {
  const endingAt: HwpTableCell[][] = Array.from({ length: colCount + 1 }, () => []);
  const startingAt: HwpTableCell[][] = Array.from({ length: colCount + 1 }, () => []);
  const endOf = (cell: HwpTableCell) => cell.col + Math.max(1, cell.colSpan);
  for (const cell of table.cells) {
    if (!(cell.width > 0) || cell.col < 0 || endOf(cell) > colCount) continue;
    endingAt[endOf(cell)].push(cell);
    startingAt[cell.col].push(cell);
  }

  const edges: (number | undefined)[] = new Array(colCount + 1).fill(undefined);
  edges[0] = 0;
  // One pass solves a whole grid; more are for one with cells missing.
  for (let solved = true; solved; ) {
    solved = false;
    for (let e = 1; e <= colCount; e++) {
      if (edges[e] !== undefined) continue;
      const places: number[] = [];
      for (const cell of endingAt[e]) {
        const start = edges[cell.col];
        if (start !== undefined) places.push(start + cell.width);
      }
      for (const cell of startingAt[e]) {
        const end = edges[endOf(cell)];
        if (end !== undefined) places.push(end - cell.width);
      }
      if (places.length === 0) continue;
      edges[e] = e === colCount ? places.reduce((a, b) => Math.max(a, b)) : mostCommon(places);
      solved = true;
    }
  }

  let last = 0;
  for (let e = 1; e <= colCount; e++) {
    const x = edges[e];
    if (x === undefined) continue;
    // A malformed file can put a boundary left of the one before it.
    const right = Math.max(x, edges[last]! + (e - last));
    const step = (right - edges[last]!) / (e - last);
    for (let i = last + 1; i < e; i++) edges[i] = edges[last]! + step * (i - last);
    edges[e] = right;
    last = e;
  }
  const mean = last > 0 ? edges[last]! / last : 1;
  for (let e = last + 1; e <= colCount; e++) edges[e] = edges[e - 1]! + mean;
  return Array.from({ length: colCount }, (_, c) => edges[c + 1]! - edges[c]!);
}

/** Hangul shows a picture wider than its cell in full size, as far as the edge of the cell. */
function cutAtCellEdge(blocks: Block[], width: number, padding: number): void {
  for (const { type, style, inlines } of blocks) {
    if (type === 'table' || !((style.marginRight ?? 0) < -padding)) continue;
    const inner = width - style.marginLeft - style.textIndent;
    // Pictures are whole pixels wide.
    const room = Math.max(1, Math.floor(inner + padding));
    const picture = Math.max(0, ...inlines.map(({ style: { image } }) => (image && !image.float ? image.width : 0)));
    // Below 0 for the picture, or by the paragraph's own margin, which other pictures may need.
    const own = Math.abs(inner - picture - style.marginRight!) > 0.05;
    const cut = picture > room;
    let widest = 0;
    for (const { style: { image } } of inlines) {
      // The edges of a crop are those of the picture before it is turned.
      if (!image || image.float) continue;
      if (image.rotation || image.width <= room) {
        widest = Math.max(widest, image.width);
        continue;
      }
      const shown = visiblePart(image)?.width ?? 1;
      image.cropRight = (image.cropRight ?? 0) + shown * (1 - room / image.width);
      image.width = room;
      widest = Math.max(widest, room);
    }
    if (!own || (cut && (style.alignment === 'center' || style.alignment === 'right'))) style.marginRight = round2(inner - widest);
  }
}

/** Height (px) a cell needed when Hangul laid it out; NaN when the file does not say. */
function laidOutHeight({ paragraphs, padding }: HwpTableCell): number {
  let bottom = -Infinity;
  for (const { parts } of columnRuns(paragraphs)) {
    const top = bottom;
    for (const part of parts) {
      let end = top;
      for (const { laidOutBottom } of part) {
        // As in `laidOutBottom`: a cell cut by a page starts over.
        if (laidOutBottom === undefined || laidOutBottom < end) return NaN;
        end = laidOutBottom;
      }
      bottom = Math.max(bottom, end);
    }
  }
  return paragraphs.length ? hwpUnitToPx(bottom + (padding?.[2] ?? 0) + (padding?.[3] ?? 0)) : NaN;
}

/** Of a row that takes no room (px): zero would leave its height to the layout. */
const NO_ROW_HEIGHT = 0.01;

/**
 * The same for a table without any layout, as other programs and our own export
 * write it: only a row that has no cell to itself gets what is left, since how
 * far the others grow is not known.
 */
function sizeRowsOfMergedCells(rowHeights: (number | undefined)[], cells: PlacedCell[]): void {
  const open = new Set(rowHeights.keys());
  for (const { row, endRow } of cells) if (endRow - row === 1) open.delete(row);
  if (open.size === 0) return;
  /** Rows of a cell whose height is known, which adds none to them. */
  const covered = new Set<number>();
  for (const { source, row, endRow } of [...cells].sort((a, b) => a.endRow - b.endRow || b.row - a.row)) {
    let last = endRow - 1;
    while (last >= row && !open.has(last)) last--;
    if (last < row || !(source.height > 0)) continue;
    for (let r = row; r < endRow; r++) covered.add(r);
    let rest = hwpUnitToPx(source.height);
    for (let r = row; r < endRow; r++) rest -= rowHeights[r] ?? 0;
    // Less is the rounding of the heights.
    rowHeights[last] = rest < 0.1 ? NO_ROW_HEIGHT : normalizeRowHeight(round2(rest));
    open.delete(last);
  }
  // Without a height the layout would give them its least one, on top of the cell's.
  for (const r of open) if (covered.has(r)) rowHeights[r] ??= NO_ROW_HEIGHT;
}

/**
 * A merged cell's height counts too: what its rows, grown to their content,
 * leave of it goes to the last one. Only the file's own layout tells how far
 * they had grown, as some of these heights are out of date and far too great.
 * A row left with nothing is none in Hangul, not one of the editor's least height.
 */
function growRowsToMergedCells(rowHeights: (number | undefined)[], cells: PlacedCell[]): void {
  if (cells.every(({ source }) => source.paragraphs.every((p) => p.laidOutBottom === undefined))) {
    sizeRowsOfMergedCells(rowHeights, cells);
    return;
  }
  const laid = rowHeights.map((h) => h ?? 0);
  // One cell the file says nothing of makes its row NaN on purpose, also beside
  // known ones: how far the row had grown is then not known, and a merged cell
  // over it is left alone rather than given a guess.
  for (const { source, row, endRow } of cells) {
    if (endRow - row === 1) laid[row] = Math.max(laid[row], laidOutHeight(source));
  }
  // Cells that end higher up settle their rows first, the shorter ones before.
  const merged = cells.filter((c) => c.endRow - c.row > 1).sort((a, b) => a.endRow - b.endRow || b.row - a.row);
  for (const { source, row, endRow } of merged) {
    const last = endRow - 1;
    let sum = 0;
    for (let r = row; r < endRow; r++) sum += laid[r];
    const stored = hwpUnitToPx(source.height);
    const content = laidOutHeight(source);
    const rest = Math.max(stored, content) - sum;
    if (Number.isNaN(rest)) continue;
    // Less is the rounding of the heights.
    if (rest >= 0.1) {
      laid[last] += rest;
      // The layout itself grows rows to the content.
      if (stored > content) rowHeights[last] = normalizeRowHeight(round2(laid[last]));
    }
    for (let r = row; r < endRow; r++) if (laid[r] === 0) rowHeights[r] ??= NO_ROW_HEIGHT;
  }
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

  const rawWidths = deriveColumnWidths(table, colCount);
  const total = rawWidths.reduce((a, b) => a + b, 0) || 1;
  // Hangul's own width, unless it does not fit or no column has one: each is
  // then 1 wide.
  const tableWidth = total > colCount ? Math.min(ctx.maxWidth, hwpUnitToPx(total)) : ctx.width;
  const columnWidths = rawWidths.map((w) => (w / total) * (tableWidth / ctx.width));

  const grid: (TableCell | undefined)[][] = Array.from({ length: rowCount }, () =>
    new Array<TableCell | undefined>(colCount).fill(undefined),
  );
  const rowHeights: (number | undefined)[] = new Array(rowCount).fill(undefined);
  const placed: PlacedCell[] = [];

  for (const cell of table.cells) {
    const r = cell.row;
    const c = cell.col;
    if (r < 0 || c < 0 || r >= rowCount || c >= colCount || grid[r][c]) continue;
    const colSpan = Math.max(1, Math.min(cell.colSpan || 1, colCount - c));
    const rowSpan = Math.max(1, Math.min(cell.rowSpan || 1, rowCount - r));
    // Not the table's own, which Hangul does not draw in a cell that has none.
    const fill = cell.borderFill ?? (cell.borderFillId !== undefined ? ctx.borderFills[cell.borderFillId] : undefined) ?? NO_LINES;
    if (fill?.centerLine) ctx.report.cellCenterLinesDropped++;
    // Per axis the mean of the two sides, which keeps their sum: HWP's row
    // heights are exactly line height + top + bottom margin.
    const px = (a: number, b: number) =>
      normalizeCellPadding(round2(hwpUnitToPx((a + b) / 2))) ?? DEFAULT_CELL_STYLE.padding;
    const style: CellStyle = {
      ...DEFAULT_CELL_STYLE,
      ...mapBorderFill(fill),
      verticalAlign: cell.verticalAlign,
      ...(cell.padding && { padding: px(cell.padding[0], cell.padding[1]), paddingY: px(cell.padding[2], cell.padding[3]) }),
    };
    const cellWidth = columnWidths.slice(c, c + colSpan).reduce((a, b) => a + b, 0) * ctx.width;
    const innerWidth = Math.max(1, cellWidth - (style.padding ?? 0) * 2);
    const gap = Math.min(hwpUnitToPx(cell.gapAfter ?? 0), innerWidth - 1);
    const blocks = ctx.mapCellParagraphs(cell.paragraphs, depth + 1, innerWidth - gap, style.padding ?? 0);
    cutAtCellEdge(blocks, innerWidth - gap, style.padding ?? 0);
    if (gap > 0) {
      for (const { style: own, tableData } of blocks) {
        // The columns of a table are shares of the whole cell, which has no margin for it.
        if (tableData) tableData.columnWidths = tableData.columnWidths.map((share) => share * (1 - gap / innerWidth));
        else own.marginRight = round2((own.marginRight ?? 0) + gap);
      }
    }
    if (cell.oneLine) for (const block of blocks) if (block.type !== 'table') block.style.oneLine = true;
    grid[r][c] = {
      blocks: blocks.length ? blocks : [emptyParagraph()],
      style,
      colSpan: colSpan > 1 ? colSpan : undefined,
      rowSpan: rowSpan > 1 ? rowSpan : undefined,
    };
    placed.push({ source: cell, style, filled: style.backgroundColor !== undefined, row: r, col: c, endRow: r + rowSpan, endCol: c + colSpan });
    for (let dr = 0; dr < rowSpan; dr++) {
      for (let dc = 0; dc < colSpan; dc++) {
        if (dr === 0 && dc === 0) continue;
        if (!grid[r + dr][c + dc]) grid[r + dr][c + dc] = makeCoveredCell();
      }
    }
    if (rowSpan === 1 && cell.height > 0) {
      const px = normalizeRowHeight(round2(hwpUnitToPx(cell.height)));
      if (px !== undefined) rowHeights[r] = Math.max(rowHeights[r] ?? 0, px);
    }
  }
  growRowsToMergedCells(rowHeights, placed);

  for (const zone of table.zones?.slice(-MAX_CELL_ZONES) ?? []) {
    const fill = ctx.borderFills[zone.borderFillId];
    if (fill) applyZone(zone, fill, placed);
  }

  // Holes (a malformed file left a grid position unowned) become plain cells
  // so every position stays reachable.
  // "셀 단위로 나눔" breaks only between rows: every row is unsplittable.
  const rowsCantSplit = table.pageBreak === 'cell';
  let headerRows = 0;
  while (headerRows < rowCount && placed.some((c) => c.row === headerRows && c.source.repeats)) headerRows++;
  const rows: TableRow[] = grid.map((cells, r) => ({
    cells: cells.map(
      (cell) => cell ?? { blocks: [emptyParagraph()], style: { ...DEFAULT_CELL_STYLE } },
    ),
    ...(rowsCantSplit ? { cantSplit: true } : {}),
    // A table of header rows only has nothing to repeat them over.
    ...(r < headerRows && headerRows < rowCount ? { repeatHeader: true } : {}),
  }));

  // Hangul's cell metrics: its stored row heights are exact results, not
  // the editor's 20 px-floored minimums, and a cell ends at its last
  // line's text (see TableData.cellLayout).
  const tableData: TableData = {
    rows,
    columnWidths,
    cellLayout: 'hwp',
  };
  if (rowHeights.some((h) => h !== undefined)) tableData.rowHeights = rowHeights;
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
    style: {
      ...DEFAULT_BLOCK_STYLE,
      marginLeft: round2(Math.max(0, Math.min(ctx.width - tableWidth, ctx.placeTable(tableWidth)))),
    },
    tableData,
  };
}
