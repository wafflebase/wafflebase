import { blockListsOf, type Block, type Document } from '@wafflebase/docs';

/**
 * Every block of a document: the body, headers, footers and footnotes, and
 * what is inside table cells.
 */
export function eachBlock(doc: Document, visit: (block: Block) => void): void {
  const walk = (blocks: Block[]) => {
    for (const block of blocks) {
      visit(block);
      for (const row of block.tableData?.rows ?? []) {
        for (const cell of row.cells) walk(cell.blocks ?? []);
      }
    }
  };
  for (const blocks of blockListsOf(doc)) walk(blocks);
}
