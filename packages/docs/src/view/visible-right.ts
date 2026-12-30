import { hangulPaging } from './header-footer-layout.js';
import type { LayoutBlock } from './layout.js';
import type { PageLine } from './pagination.js';

/** Room for the outer half of a table's border. */
const BORDER_ROOM = 2;

/**
 * How far right a region shows: to its content's edge, or to that of a table
 * or paragraph set further right. The left has no such bound, as an indent may
 * put text in the margin; past the right are the spaces a line ends with,
 * whose underline and highlight must not show.
 */
export function visibleRight(
  contentX: number, contentWidth: number, blocks: Iterable<Pick<LayoutBlock, 'block' | 'layoutTable'>>,
): number {
  let width = contentWidth;
  for (const { block, layoutTable: t } of blocks) {
    if (t) width = Math.max(width, (t.columnXOffsets[0] ?? 0) + t.totalWidth + BORDER_ROOM);
    else width = Math.max(width, contentWidth - (block.style.marginRight ?? 0));
  }
  return contentX + width;
}

/**
 * How far down the body of a page shows: to `bottom`, or to the end of what
 * Hangul lets hang into the margin, which is the last line with its descent and
 * a text box that stays with its line. A row that goes on on the next page ends
 * with the body.
 */
export function hangingBottom(
  bottom: number, lines: readonly PageLine[], blocks: readonly Pick<LayoutBlock, 'block'>[],
): number {
  return lines.reduce((lowest, { blockIndex, y, line, rowSplitHeight }) => {
    const block = blocks[blockIndex]?.block;
    const hangs = block?.tableData ? block.tableData.anchorHeight !== undefined && rowSplitHeight === undefined : block && hangulPaging(block);
    return hangs ? Math.max(lowest, y + Math.max(line.height, line.textHeight ?? 0)) : lowest;
  }, bottom);
}
