/**
 * `tbl ` control → `HwpTable` (spec §4.3.9.1, 표 74–82).
 *
 * Child layout of the CTRL_HEADER: optional caption LIST_HEADER (+ its
 * paragraphs), the TABLE record, then one LIST_HEADER per cell, each
 * followed by the cell's paragraphs.
 *
 * Ported from rhwp (MIT) `src/parser/control.rs` `parse_table_control`.
 */
import type { HwpCellZone, HwpParagraph, HwpTable, HwpTableCell } from '../ir.js';
import { HwpImportError } from '../limits.js';
import { readCommonObjAttr, splitLists, type BodyEnv, type SubList } from './body-common.js';
import { ByteReader, TAG, type HwpRecordNode } from './records.js';

const CAPTION_SIDES = ['left', 'right', 'top', 'bottom'] as const;

export function parseTable(node: HwpRecordNode, env: BodyEnv, depth: number): HwpTable {
  const r = new ByteReader(node.data);
  r.skip(4);
  const common = readCommonObjAttr(r);
  const table: HwpTable = {
    kind: 'table',
    rowCount: 0,
    colCount: 0,
    cells: [],
    placement: common.placement,
    width: common.width || undefined,
    height: common.height || undefined,
    outerMargin: common.outerMargin,
  };
  if (common.position) table.position = common.position;

  const children = node.children;
  const tableIdx = children.findIndex((c) => c.tag === TAG.TABLE);
  let tablePadding: [number, number, number, number] | undefined;
  let repeatHeader = false;
  if (tableIdx >= 0) {
    const t = new ByteReader(children[tableIdx].data);
    // Attribute bits 0–1: page-break policy (0 none, 1 cell, 2 split); bit 2:
    // the header cells repeat on every page.
    const tableAttr = t.u32();
    repeatHeader = (tableAttr & 0x4) !== 0;
    const pageBreakBits = tableAttr & 0x3;
    table.pageBreak = pageBreakBits === 0 ? 'none' : pageBreakBits === 1 ? 'cell' : 'split';
    table.rowCount = t.u16();
    table.colCount = t.u16();
    t.i16(); // cell spacing
    // Default inner padding (left/right/top/bottom) for cells that do not
    // set their own ("안 여백 지정" off).
    tablePadding = [t.i16(), t.i16(), t.i16(), t.i16()];
    t.skip(table.rowCount * 2); // cells per row
    const borderFill = t.u16();
    if (borderFill > 0) table.borderFillId = borderFill - 1;
    // Cell zones, in rhwp's (MIT) field order: rows before columns.
    const zones: HwpCellZone[] = [];
    for (let left = t.remaining >= 2 ? t.u16() : 0; left > 0 && t.remaining >= 10; left--) {
      const [startRow, startCol, endRow, endCol, fill] = [t.u16(), t.u16(), t.u16(), t.u16(), t.u16()];
      if (fill > 0) zones.push({ startRow, startCol, endRow, endCol, borderFillId: fill - 1 });
    }
    if (zones.length > 0) table.zones = zones;
  }

  const lists = splitLists(children);
  const before = tableIdx < 0 ? [] : splitLists(children.slice(0, tableIdx));
  const caption = before[0];
  if (caption) {
    table.caption = parseCaption(caption, env, depth);
    // After the list header: side (bits 0–1), width, gap (rhwp (MIT) `parse_caption`).
    const c = new ByteReader(caption.header.data);
    c.skip(8);
    if (c.remaining >= 10) {
      table.captionSide = CAPTION_SIDES[c.u32() & 3];
      c.u32(); // width
      table.captionGap = c.i16();
    }
  }
  const cellLists = tableIdx < 0 ? lists : splitLists(children.slice(tableIdx + 1));
  for (const list of cellLists) {
    if (table.cells.length >= env.read.limits.maxTableCells) {
      throw new HwpImportError('limit', 'Table has too many cells');
    }
    table.cells.push(parseCell(list, env, depth, repeatHeader, tablePadding));
  }
  // The mapper allocates rowCount × colCount grid slots, grown to cover
  // every span. Like the HWPX reader (rhwp (MIT) `clamp_declared_row_count`),
  // don't trust a declared count beyond the cells actually stored, then
  // bound the grid: a ~1 KB file could otherwise ask for millions of slots.
  const usedRows = table.cells.reduce((m, c) => Math.max(m, c.row + c.rowSpan), 0);
  const usedCols = table.cells.reduce((m, c) => Math.max(m, c.col + c.colSpan), 0);
  if (table.rowCount > usedRows) table.rowCount = usedRows;
  if (table.colCount > usedCols) table.colCount = usedCols;
  const gridRows = Math.max(table.rowCount, usedRows);
  const gridCols = Math.max(table.colCount, usedCols);
  if (gridRows * gridCols > env.read.limits.maxTableCells) {
    throw new HwpImportError('limit', `Table too large (${gridRows}×${gridCols})`);
  }
  return table;
}

export function parseCaption(list: SubList, env: BodyEnv, depth: number): HwpParagraph[] | undefined {
  const paragraphs = env.parseParagraphs(list.paragraphs, depth + 1);
  return paragraphs.length > 0 ? paragraphs : undefined;
}

function parseCell(
  list: SubList,
  env: BodyEnv,
  depth: number,
  repeatHeader: boolean,
  tablePadding?: [number, number, number, number],
): HwpTableCell {
  const r = new ByteReader(list.header.data);
  r.u16(); // paragraph count
  const attr = r.u32();
  const cellFlags = r.u16(); // width ref / cell flags
  const col = r.u16();
  const row = r.u16();
  const colSpan = Math.max(1, r.u16());
  const rowSpan = Math.max(1, r.u16());
  const width = r.u32();
  // A file can hold a height below 0, which is none.
  const height = Math.max(0, r.i32());
  const ownPadding: [number, number, number, number] = [r.i16(), r.i16(), r.i16(), r.i16()];
  // Bit 0 ("안 여백 지정"): the cell uses its own margins. When it is off,
  // Hangul still stores a value here but lays the cell out with the
  // table's default padding — matches HWPX `hasMargin="0"` → `inMargin`.
  // Ported from rhwp (MIT) `Cell::use_cell_padding_axis`.
  const padding = (cellFlags & 0x0001) === 0 && tablePadding ? tablePadding : ownPadding;
  const borderFill = r.u16();
  // 표 67 documents bits 5–6; real files store the vertical align in 21–22.
  const v = (attr >>> 21) & 3;
  const cell: HwpTableCell = {
    row,
    col,
    rowSpan,
    colSpan,
    width,
    height,
    verticalAlign: v === 1 ? 'middle' : v === 2 ? 'bottom' : 'top',
    padding,
    paragraphs: env.parseParagraphs(list.paragraphs, depth + 1),
  };
  // Likewise in the upper half: bits 3–4 of 표 67, 1 = letter spacing keeps one line.
  if (((attr >>> 19) & 3) === 1) cell.oneLine = true;
  // Bit 2 ("제목 셀").
  if (repeatHeader && (cellFlags & 0x0004) !== 0) cell.repeats = true;
  if (borderFill > 0) cell.borderFillId = borderFill - 1;
  return cell;
}
