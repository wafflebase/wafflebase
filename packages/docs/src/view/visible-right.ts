import type { LayoutBlock } from './layout.js';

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
