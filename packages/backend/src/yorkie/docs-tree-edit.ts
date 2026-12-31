/**
 * Surgical edits on a docs Yorkie `Tree`, for the granular `/api/v1` edit
 * routes (docs/design/remote-mcp.md, "Granular edit routes").
 *
 * `writeDocsRoot` is a wipe-and-rewrite: fine for the CLI's import, but an
 * agent making a small edit must not clobber what collaborators typed in the
 * meantime. Every helper here touches only the nodes it names, with the same
 * `editByPath` / `editBulkByPath` shapes the editor's own `YorkieDocStore`
 * uses (`insertBlocksAfter`, `deleteBlock`, `insertText`/`deleteText`), so a
 * live editor merges the change like any peer's.
 *
 * Paths are resolved against the live tree, not the `readDocsRoot` model: the
 * tree's top-level children are an optional `header`, the body `block`s, and
 * the optional `footer` and other regions, and a path is a child index in that
 * list.
 *
 * Scope: the document body, including blocks inside table cells for text
 * replacement. Header and footer are page chrome and are left alone.
 *
 * Caller must invoke the mutating helpers inside `doc.update(root => …)`.
 */
import { Tree, type TreeNode } from '@yorkie-js/sdk';
import {
  getBlockText,
  getCellText,
  treeNodeToBlock,
  type DocsTreeNode,
  isRegionKey,
  resolvePageSetup,
  sectionAfterRemoval,
  serializeBlockStyleAttrs,
} from '@wafflebase/docs';
import { buildBlockNode, readPageSetup, type DocsYorkieRoot } from './docs-tree';
import type { DocsBlock } from './yorkie.types';

/** A referenced block id is not a top-level body block. */
export class DocsBlockNotFoundError extends Error {
  constructor(readonly blockId: string) {
    super(`Block '${blockId}' not found`);
  }
}

/** Deleting the block would leave the document body empty. */
export class DocsLastBlockError extends Error {
  constructor() {
    super('Cannot delete the only block in the document');
  }
}

/** More matches than the caller allows; nothing was changed. */
export class TooManyReplacementsError extends Error {
  constructor(readonly limit: number) {
    super(
      `More than ${limit} matches; narrow the search text or replace ` +
        'in smaller steps',
    );
  }
}

export interface DocsBlockSummary {
  id: string;
  type: DocsBlock['type'];
  /** Plain text. A table's cells are joined by `\t`, its rows by `\n`. */
  text: string;
  headingLevel?: number;
  listKind?: 'ordered' | 'unordered';
  listLevel?: number;
}

type Node = DocsTreeNode;

function liveTree(root: DocsYorkieRoot): Tree | undefined {
  const tree = root.content;
  if (!tree || typeof tree.getRootTreeNode !== 'function') return undefined;
  return tree;
}

function topChildren(tree: Tree): Node[] {
  return (tree.getRootTreeNode() as Node).children ?? [];
}

function blockIdOf(node: Node): string | undefined {
  const id = node.attributes?.id;
  return typeof id === 'string' ? id : undefined;
}

/** Index of the top-level body block `blockId`, or -1. */
function findBodyBlock(children: Node[], blockId: string): number {
  return children.findIndex(
    (c) => c.type === 'block' && blockIdOf(c) === blockId,
  );
}

/**
 * The top-level body blocks with stable ids, plain text and type details.
 */
export function listDocsBlocks(root: DocsYorkieRoot): DocsBlockSummary[] {
  const tree = liveTree(root);
  if (!tree) return [];
  return topChildren(tree)
    .filter((c) => c.type === 'block')
    .map((c) => summarize(treeNodeToBlock(c)));
}

function summarize(block: DocsBlock): DocsBlockSummary {
  const text =
    block.type === 'table'
      ? (block.tableData?.rows ?? [])
          .map((r) => r.cells.map((cell) => getCellText(cell)).join('\t'))
          .join('\n')
      : getBlockText(block);
  const summary: DocsBlockSummary = {
    id: block.id,
    type: block.type,
    text: text.replace(/￼/g, ''),
  };
  if (block.type === 'heading' && block.headingLevel !== undefined) {
    summary.headingLevel = block.headingLevel;
  }
  if (block.type === 'list-item') {
    summary.listKind = block.listKind ?? 'unordered';
    summary.listLevel = block.listLevel ?? 0;
  }
  return summary;
}

export type DocsInsertPosition =
  | { afterBlockId: string }
  | { position: 'start' | 'end' };

/**
 * Insert `blocks` as body blocks at one spot, as a single tree operation (one
 * change, one undo unit — the editor's multi-block paste does the same).
 * Never touches existing blocks. Returns the inserted ids.
 */
export function insertDocsBlocks(
  root: DocsYorkieRoot,
  blocks: DocsBlock[],
  where: DocsInsertPosition,
): string[] {
  const ids = blocks.map((b) => b.id);
  if (blocks.length === 0) return ids;
  // Inserted at body top level, so no table has been entered yet.
  const nodes = blocks.map((b) => buildBlockNode(b, 0));

  const tree = liveTree(root);
  if (!tree) {
    if ('afterBlockId' in where) {
      throw new DocsBlockNotFoundError(where.afterBlockId);
    }
    root.content = new Tree({ type: 'doc', children: nodes });
    return ids;
  }

  const children = topChildren(tree);
  let index: number;
  if ('afterBlockId' in where) {
    const at = findBodyBlock(children, where.afterBlockId);
    if (at === -1) throw new DocsBlockNotFoundError(where.afterBlockId);
    index = at + 1;
  } else if (where.position === 'start') {
    index = children[0]?.type === 'header' ? 1 : 0;
  } else {
    // Behind the body come the footer and the other regions.
    const after = children.findIndex(
      (c) => c.type !== 'header' && isRegionKey(c.type),
    );
    index = after === -1 ? children.length : after;
  }
  tree.editBulkByPath([index], [index], nodes as TreeNode[]);
  return ids;
}

/** Remove one top-level body block. */
export function deleteDocsBlock(root: DocsYorkieRoot, blockId: string): void {
  const tree = liveTree(root);
  if (!tree) throw new DocsBlockNotFoundError(blockId);
  const children = topChildren(tree);
  const at = findBodyBlock(children, blockId);
  if (at === -1) throw new DocsBlockNotFoundError(blockId);
  // The editor assumes a body always has a block to put the caret in.
  if (children.filter((c) => c.type === 'block').length <= 1) {
    throw new DocsLastBlockError();
  }
  // The section it starts goes on with the next block, as in the editor.
  const blocks = children.map((child) =>
    child.type === 'block'
      ? treeNodeToBlock(child)
      : { type: 'paragraph' as const, style: {} },
  );
  const setup = root.pageSetup && readPageSetup(root.pageSetup);
  const after = children[at].attributes?.pageOrientation
    ? sectionAfterRemoval(blocks, resolvePageSetup(setup), at)
    : undefined;
  if (after && children[after.index].type === 'block') {
    tree.styleByPath([after.index], serializeBlockStyleAttrs(after.style));
  }
  tree.editByPath([at], [at + 1]);
}

// ---------------------------------------------------------------------------
// Text replacement
// ---------------------------------------------------------------------------

interface InlineSeg {
  /** Child index of the inline element inside its block node. */
  child: number;
  start: number;
  end: number;
  /** Image, page-number and footnote runs: never edited by text replacement. */
  structural: boolean;
}

interface TextBlock {
  path: number[];
  segs: InlineSeg[];
  text: string;
}

/** Every text-bearing body block in document order, table cells included. */
function collectTextBlocks(tree: Tree): TextBlock[] {
  const out: TextBlock[] = [];
  const visitBlock = (node: Node, path: number[]): void => {
    if (node.attributes?.type === 'table') {
      (node.children ?? []).forEach((row, r) => {
        if (row.type !== 'row') return;
        (row.children ?? []).forEach((cell, c) => {
          if (cell.type !== 'cell') return;
          (cell.children ?? []).forEach((b, i) => {
            if (b.type === 'block') visitBlock(b, [...path, r, c, i]);
          });
        });
      });
      return;
    }
    const segs: InlineSeg[] = [];
    let text = '';
    (node.children ?? []).forEach((child, i) => {
      if (child.type !== 'inline') return;
      const value = (child.children ?? [])
        .filter((t) => t.type === 'text')
        .map((t) => t.value ?? '')
        .join('');
      const attrs = child.attributes ?? {};
      segs.push({
        child: i,
        start: text.length,
        end: text.length + value.length,
        structural:
          'image.src' in attrs || 'pageNumber' in attrs || 'footnote' in attrs,
      });
      text += value;
    });
    if (text.length > 0) out.push({ path, segs, text });
  };
  topChildren(tree).forEach((child, i) => {
    if (child.type === 'block') visitBlock(child, [i]);
  });
  return out;
}

function overlapping(segs: InlineSeg[], s: number, e: number): InlineSeg[] {
  return segs.filter((g) => g.start < e && g.end > s);
}

/**
 * Non-overlapping occurrences of `find` in `text`, left to right.
 */
function findAll(text: string, find: string, limit: number): number[] {
  const out: number[] = [];
  let from = 0;
  while (out.length < limit) {
    const at = text.indexOf(find, from);
    if (at === -1) break;
    out.push(at);
    from = at + find.length;
  }
  return out;
}

/**
 * Replace plain-text occurrences of `find` within single blocks (a match may
 * span inline style runs, never a block boundary). The replacement takes the
 * style of the first matched character: it is inserted into that run, and
 * the matched characters are deleted run by run, so no run's style is
 * rewritten and neighbouring runs are untouched. Runs the deletion empties
 * are removed, keeping at least one per block (as `deleteText` does).
 *
 * `all: false` replaces the first occurrence in document order only. More
 * than `maxReplacements` matches throws before anything is changed.
 * Returns the number of replacements made.
 */
export function replaceDocsText(
  root: DocsYorkieRoot,
  find: string,
  replace: string,
  opts: { all: boolean; maxReplacements: number },
): number {
  const tree = liveTree(root);
  if (!tree || find.length === 0) return 0;

  const plan: { block: TextBlock; starts: number[] }[] = [];
  let total = 0;
  const wanted = opts.all ? opts.maxReplacements + 1 : 1;
  for (const block of collectTextBlocks(tree)) {
    if (total >= wanted) break;
    const starts = findAll(block.text, find, Number.MAX_SAFE_INTEGER).filter(
      (s) =>
        !overlapping(block.segs, s, s + find.length).some((g) => g.structural),
    );
    const take = starts.slice(0, wanted - total);
    if (take.length > 0) {
      plan.push({ block, starts: take });
      total += take.length;
    }
  }
  if (total > opts.maxReplacements) {
    throw new TooManyReplacementsError(opts.maxReplacements);
  }

  for (const { block, starts } of plan) {
    let inlineCount = block.segs.length;
    // Right to left, so earlier offsets and child indices stay valid.
    for (let m = starts.length - 1; m >= 0; m--) {
      const s = starts[m];
      const e = s + find.length;
      const segs = overlapping(block.segs, s, e);
      const p = block.path;
      for (let k = segs.length - 1; k >= 0; k--) {
        const g = segs[k];
        const a = Math.max(s, g.start) - g.start;
        const b = Math.min(e, g.end) - g.start;
        if (k === 0 && replace.length > 0) {
          tree.editByPath([...p, g.child, a], [...p, g.child, b], {
            type: 'text',
            value: replace,
          });
        } else {
          tree.editByPath([...p, g.child, a], [...p, g.child, b]);
        }
      }
      // Drop runs the deletion emptied. `segs[0]` keeps the replacement
      // unless it was empty; the rest are emptied only when fully covered.
      for (let k = segs.length - 1; k >= 0; k--) {
        const g = segs[k];
        const covered = g.start >= s && g.end <= e;
        const emptied = covered && (k > 0 || replace.length === 0);
        if (emptied && inlineCount > 1) {
          tree.editByPath([...p, g.child], [...p, g.child + 1]);
          inlineCount--;
        }
      }
    }
  }
  return total;
}
