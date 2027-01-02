import { blockListsOf } from './footnotes.js';
import type { Block, Document } from './types.js';

function usesHangulWidths(blocks: Block[]): boolean {
  // `false` too says that it was: its lines break by the faces of such a PDF.
  return blocks.some((block) => block.style?.hangulWidths !== undefined
    || block.tableData?.rows.some((row) => row.cells.some((cell) => usesHangulWidths(cell.blocks ?? []))));
}

/** The document, or a part of it, was imported from Hangul (`BlockStyle.hangulWidths`). */
export function isFromHangul(doc: Document): boolean {
  return blockListsOf(doc).some(usesHangulWidths);
}
