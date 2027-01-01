/** The numbers Hangul gives to list items, kept where the editor would count otherwise. */

import { normalizeListLevel } from '../../model/list-level.js';
import type { Block } from '../../model/types.js';
import { eachParagraph } from './bold-face.js';
import type { HwpDocument } from './ir.js';

/**
 * Set `HwpParagraph.number` of each numbered paragraph of the text. Hangul counts by the
 * numbering a paragraph refers to, through anything between two of its
 * paragraphs; a list that starts over has a numbering of its own.
 */
export function numberParagraphs(ir: HwpDocument): void {
  const counts = new Map<number | undefined, number[]>();
  for (const { paragraphs } of ir.sections) {
    eachParagraph(paragraphs, (p) => {
      const ps = ir.paraShapes[p.paraShapeId];
      if (ps?.headingType !== 'number') return;
      const { headingRefId: id, headingLevel: level } = ps;
      const own = counts.get(id) ?? [];
      const start = (id === undefined ? undefined : ir.numberings[id]?.levels[level]?.start) || 1;
      const n = own[level] === undefined ? start : own[level] + 1;
      own[level] = n;
      own.length = level + 1;
      counts.set(id, own);
      p.number = n;
    });
  }
}

/** What the editor writes at a level of a list without a numbering of its own. */
const BUILT_IN = ['arabicPeriod', 'alphaLcPeriod', 'romanLcPeriod'];

/**
 * Give the items of a container (the body, a table cell) and of the tables in
 * it their number of `numbers`, by block id. The editor ends a list at every
 * paragraph that is none of its items, so one that goes on behind it needs a
 * start of its own; items that get the right number anyway are left alone.
 * Counts as `computeListCounters` and, in a cell, `cellListLabels` do.
 */
export function keepNumbers(blocks: readonly Block[], numbers: ReadonlyMap<string, number>, inCell = false): void {
  if (numbers.size === 0) return;
  /** Of each level: the list with a start of its own, and the one without. */
  const started: ({ startAt: number; n: number } | undefined)[] = [];
  const counts: number[] = [];
  for (const block of blocks) {
    for (const { cells } of block.tableData?.rows ?? []) for (const cell of cells) keepNumbers(cell.blocks, numbers, true);
    const level = normalizeListLevel(block.listLevel);
    started.length = Math.min(started.length, level + 1);
    const before = started[level];
    started[level] = undefined;
    if (block.type !== 'list-item' || block.listKind !== 'ordered') {
      counts.length = inCell && block.type === 'list-item' ? Math.min(counts.length, level) : 0;
      continue;
    }
    const number = numbers.get(block.id);
    const next = (counts[level] ?? 0) + 1;
    const goesOn = before !== undefined && before.n + 1 === number;
    if (number === undefined || (!goesOn && next === number)) {
      counts[level] = next;
      counts.length = level + 1;
      continue;
    }
    const startAt = goesOn ? before.startAt : number;
    started[level] = { startAt, n: number };
    counts.length = 0;
    block.marker = { ...block.marker, numbering: inCell ? BUILT_IN[0] : BUILT_IN[level % BUILT_IN.length], startAt };
  }
}
