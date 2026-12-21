import type { Block, BlockType, HeadingLevel } from './types.js';
import { isRuleBlock, unlistedBlockType } from './types.js';
import type { Doc } from './document.js';

/**
 * The selection-wide block-type commands, shared by the three editors that
 * carry them — `editor.ts`'s `EditorAPI`, `TextEditor`'s chords, and
 * `text-box-editor.ts` — so the toolbar and the keyboard give the same answer
 * for the same selection in every host.
 *
 * `forEachBlock` is the caller's own selection walker (the caret's block
 * when nothing is selected). Each helper writes once per covered block, so
 * callers must wrap the call in one undo unit (`doc.batch()` /
 * `withUndoUnit`) — issue #1045. Horizontal rules and page breaks carry no
 * text and are stepped over.
 */
export type BlockWalker = (fn: (block: Block) => void) => void;

export type BlockTypeOpts = {
  headingLevel?: HeadingLevel;
  listKind?: 'ordered' | 'unordered';
  listLevel?: number;
};

/** Set every covered block's type. */
export function setBlocksType(
  doc: Pick<Doc, 'setBlockType'>,
  forEachBlock: BlockWalker,
  type: BlockType,
  opts?: BlockTypeOpts,
): void {
  forEachBlock((block) => {
    if (isRuleBlock(block)) return;
    doc.setBlockType(block.id, type, opts);
  });
}

/**
 * Toggle a list over every covered block: a block already in a `kind` list
 * leaves it (back to the heading it was bulleted from, if any); any other
 * block joins one at its current level.
 */
export function toggleBlocksList(
  doc: Pick<Doc, 'setBlockType'>,
  forEachBlock: BlockWalker,
  kind: 'ordered' | 'unordered',
): void {
  forEachBlock((block) => {
    if (isRuleBlock(block)) return;
    if (block.type === 'list-item' && block.listKind === kind) {
      const exit = unlistedBlockType(block);
      doc.setBlockType(block.id, exit.type, exit.opts);
    } else {
      doc.setBlockType(block.id, 'list-item', {
        listKind: kind,
        listLevel: block.listLevel ?? 0,
      });
    }
  });
}

/**
 * Whether every covered block is already a heading at `level` — the
 * heading chord toggles back to a paragraph only then, like Google Docs;
 * a mixed selection all becomes the heading.
 */
export function allBlocksAtHeadingLevel(
  forEachBlock: BlockWalker,
  level: HeadingLevel,
): boolean {
  let all = true;
  forEachBlock((block) => {
    if (isRuleBlock(block)) return;
    if (block.type !== 'heading' || block.headingLevel !== level) all = false;
  });
  return all;
}
