import type { Block, PageSetup } from '../model/types.js';
import { blockTextIndents } from '../model/list-geometry.js';

/**
 * How the document is laid out on screen: on its pages, or reflowed into one
 * column as wide as the viewport. View-local, like zoom: a reflowed document
 * still has its pages for every peer and every export.
 */
export type DocViewMode = 'pages' | 'reflow';

/** Space around the reflowed column, in screen px at every text scale. */
const REFLOW_PADDING = 16;
/** Below the last line, so it scrolls clear of controls floating there. */
const REFLOW_BOTTOM = 96;
/** The largest share of the column an indent may take. */
const MAX_INDENT_SHARE = 0.3;

/**
 * The page the column is laid out on: exactly as wide as the viewport at
 * `scale`, so scaling the text re-wraps it. Its height is only the least the
 * page may be (`paginateLayout`'s `continuous`).
 */
export function reflowPageSetup(
  viewport: { width: number; height: number },
  scale: number,
): PageSetup {
  // A container that is not laid out yet still needs a column to measure in.
  const width = Math.max(viewport.width, REFLOW_PADDING * 4) / scale;
  const side = REFLOW_PADDING / scale;
  return {
    paperSize: { name: 'Reflow', width, height: Math.max(viewport.height, 1) / scale },
    orientation: 'portrait',
    margins: { top: side, right: side, bottom: REFLOW_BOTTOM / scale, left: side },
  };
}

/** A table with a width or a place of its own on the page, as wide as the column. */
function fillColumn(block: Block): Block {
  const { columnWidths } = block.tableData!;
  const sum = columnWidths.reduce((total, ratio) => total + ratio, 0);
  if (!block.style.marginLeft && (Math.abs(sum - 1) < 0.001 || !(sum > 0))) return block;
  return {
    ...block,
    style: { ...block.style, marginLeft: 0 },
    tableData: { ...block.tableData!, columnWidths: columnWidths.map((ratio) => ratio / (sum || 1)) },
  };
}

/**
 * `blocks` with indents a page has room for, but the column does not, cut
 * down. Copies the few blocks it changes and shares the rest; the document
 * keeps its own.
 */
export function capIndents(blocks: Block[], contentWidth: number): Block[] {
  const max = contentWidth * MAX_INDENT_SHARE;
  return blocks.map((block) => {
    if (block.tableData) return fillColumn(block);
    const { marginLeft, textIndent } = blockTextIndents(block);
    const marginRight = block.style.marginRight ?? 0;
    if (marginLeft <= max && textIndent <= max && marginRight >= 0 && marginRight <= max) return block;
    const own = block.style.marginLeft ?? 0;
    return {
      ...block,
      style: {
        ...block.style,
        marginLeft: Math.max(0, own - Math.max(0, marginLeft - max)),
        textIndent: Math.min(block.style.textIndent ?? 0, max),
        marginRight: Math.min(max, Math.max(0, marginRight)),
      },
    };
  });
}
