import type { Block, PageSetup, TableData } from '../model/types.js';
import { MAX_TABLE_NESTING_DEPTH } from '../model/table-nesting.js';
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

/** A table whose rows grow with their text again: in a narrow column it wraps more. */
function growingRows(tableData: TableData, depth = 0): TableData {
  if (depth >= MAX_TABLE_NESTING_DEPTH) return tableData;
  let changed = false;
  const rows = tableData.rows.map((row) => {
    const cells = row.cells.map((cell) => {
      const blocks = cell.blocks.map((block) => {
        const inner = block.tableData && growingRows(block.tableData, depth + 1);
        return inner === block.tableData ? block : { ...block, tableData: inner };
      });
      return blocks.every((block, i) => block === cell.blocks[i]) ? cell : { ...cell, blocks };
    });
    if (!row.exactHeight && cells.every((cell, i) => cell === row.cells[i])) return row;
    changed = true;
    return { ...row, cells, exactHeight: undefined };
  });
  return changed ? { ...tableData, rows } : tableData;
}

/** A table with a width or a place of its own on the page, as wide as the column. */
function fillColumn(original: Block): Block {
  const tableData = growingRows(original.tableData!);
  const block = tableData === original.tableData ? original : { ...original, tableData };
  const { columnWidths } = tableData;
  const sum = columnWidths.reduce((total, ratio) => total + ratio, 0);
  if (!block.style.marginLeft && (Math.abs(sum - 1) < 0.001 || !(sum > 0))) return block;
  return {
    ...block,
    style: { ...block.style, marginLeft: 0 },
    tableData: { ...block.tableData!, columnWidths: columnWidths.map((ratio) => ratio / (sum || 1)) },
  };
}

/**
 * A picture placed on the page stands in the line here, where there is no page
 * to place it on.
 */
function inlineFloats(block: Block): Block {
  if (block.tableData) {
    const { tableData } = block;
    let changed = false;
    const rows = tableData.rows.map((row) => ({
      ...row,
      cells: row.cells.map((cell) => {
        const blocks = cell.blocks.map(inlineFloats);
        if (blocks.every((b, i) => b === cell.blocks[i])) return cell;
        changed = true;
        return { ...cell, blocks };
      }),
    }));
    return changed ? { ...block, tableData: { ...tableData, rows } } : block;
  }
  if (!block.inlines.some((inline) => inline.style.image?.float)) return block;
  return {
    ...block,
    inlines: block.inlines.map((inline) => {
      if (!inline.style.image?.float) return inline;
      const { float: _, ...image } = inline.style.image;
      return { ...inline, style: { ...inline.style, image } };
    }),
  };
}

/**
 * `blocks` with indents a page has room for, but the column does not, cut
 * down, and pictures in the line (`inlineFloats`). Copies the few blocks it changes and shares the rest; the document
 * keeps its own.
 */
export function capIndents(blocks: Block[], contentWidth: number): Block[] {
  const max = contentWidth * MAX_INDENT_SHARE;
  return blocks.map(inlineFloats).map((block) => {
    if (block.tableData) return fillColumn(block);
    const { marginLeft, textIndent } = blockTextIndents(block);
    const marginRight = block.style.marginRight ?? 0;
    if (marginLeft >= 0 && marginLeft <= max && textIndent <= max && marginRight >= 0 && marginRight <= max) return block;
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
