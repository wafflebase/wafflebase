import type { BorderStyle, TableCell, TableData } from '../model/types.js';
import type { LayoutLine } from './layout.js';
import { ptToPx } from './theme.js';

/** Widest border (pt) that takes room: Word's own ceiling (`w:sz` 96). */
const MAX_BORDER_PT = 12;

/** The height a border takes from its row, in px. Its width is in points. */
function borderRoom(border: BorderStyle | undefined): number {
  if (!border || border.style === 'none' || !(border.width > 0)) return 0;
  return ptToPx(Math.min(border.width, MAX_BORDER_PT) * (border.style === 'double' ? 3 : 1));
}

function widestBorder(cells: TableCell[] | undefined, side: 'borderTop' | 'borderBottom'): number {
  return Math.max(0, ...(cells ?? []).map((cell) =>
    cell.colSpan === 0 ? 0 : borderRoom(cell.style?.[side])));
}

/**
 * The room above the content of a row of a Word table for the border over it:
 * its own or the one of the row above, whichever is wider. Word starts the
 * text of the whole row below it.
 */
export function rowBorderRoom({ rows }: TableData, row: number): number {
  return Math.max(
    widestBorder(rows[row]?.cells, 'borderTop'),
    widestBorder(rows[row - 1]?.cells, 'borderBottom'),
  );
}

/** Start a cell's content lower by `room`. */
export function pushContentDown(lines: LayoutLine[], room: number): void {
  if (!lines[0] || !(room > 0)) return;
  lines[0].spaceBefore = (lines[0].spaceBefore ?? 0) + room;
  for (const line of lines) line.y += room;
}
