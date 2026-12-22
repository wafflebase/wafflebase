/**
 * `fake-table` — a table faked out of separate text boxes: three or more
 * aligned boxes in a row or a column whose text lines up only by blank-line
 * padding or by holding the same number of short lines. It looks like a
 * table until one cell wraps, and it reads as loose boxes to a screen reader
 * and a PPTX export. A real table element keeps rows aligned by itself.
 *
 * A heuristic tuned for few false positives over recall:
 *
 * - A group is ≥ 3 text-bearing elements whose tops (a row) or lefts (a
 *   column) agree within 12 px, whose heights (row) or widths (column)
 *   agree within 20%, and which do not overlap. Footer-like text is out.
 * - `warning` when at least two of them pad with blank lines: two or more
 *   empty paragraphs between lines of text — "Name\n\nAlice\n\nBob".
 * - `info` when every one holds the same number (≥ 3) of short (≤ 30
 *   characters) non-empty paragraphs and none is a bulleted list — three
 *   cards of bullets are a layout, not a table.
 *
 * One finding per group, on its first element; an element reported in a
 * row group is not reported again in a column group.
 */
import type { Block } from '@wafflebase/docs';
import type { Slide } from '../../model/presentation';
import {
  hasText,
  intersection,
  isFooterLike,
  textTarget,
  type DeckContext,
  type PlacedElement,
} from '../context';
import type { Finding } from '../types';

const ALIGN_TOLERANCE = 12;
const SIZE_TOLERANCE = 0.2;
const MIN_GROUP = 3;
const MIN_LINES = 3;
const SHORT_LINE = 30;

type Axis = 'row' | 'column';

export function checkFakeTable(
  slide: Slide,
  slideIndex: number,
  placed: PlacedElement[],
  ctx: DeckContext,
): Finding[] {
  const candidates = placed.filter((p) => hasText(p.el) && !isFooterLike(p, ctx));
  if (candidates.length < MIN_GROUP) return [];
  const reported = new Set<string>();
  const findings: Finding[] = [];
  for (const axis of ['row', 'column'] as const) {
    for (const group of alignedGroups(candidates, axis)) {
      if (group.some((p) => reported.has(p.el.id))) continue;
      const verdict = judge(group);
      if (!verdict) continue;
      for (const p of group) reported.add(p.el.id);
      findings.push({
        rule: 'fake-table',
        severity: verdict.severity,
        slideId: slide.id,
        slideIndex,
        elementId: group[0].el.id,
        message:
          `${group.length} text boxes aligned in a ${axis} ${verdict.why}; ` +
          `they look like a hand-built table — use a table element instead`,
      });
    }
  }
  return findings;
}

/** Maximal groups of ≥ 3 aligned, similar-sized, non-overlapping elements. */
function alignedGroups(items: PlacedElement[], axis: Axis): PlacedElement[][] {
  const pos = (p: PlacedElement) => (axis === 'row' ? p.box.y : p.box.x);
  const size = (p: PlacedElement) => (axis === 'row' ? p.box.h : p.box.w);
  const along = (p: PlacedElement) => (axis === 'row' ? p.box.x : p.box.y);
  const sorted = [...items].sort((a, b) => pos(a) - pos(b) || along(a) - along(b));
  const used = new Set<PlacedElement>();
  const groups: PlacedElement[][] = [];
  for (const anchor of sorted) {
    if (used.has(anchor)) continue;
    const group = [anchor];
    for (const other of sorted) {
      if (other === anchor || used.has(other)) continue;
      if (Math.abs(pos(other) - pos(anchor)) > ALIGN_TOLERANCE) continue;
      const big = Math.max(size(other), size(anchor));
      if (big <= 0 || Math.abs(size(other) - size(anchor)) > big * SIZE_TOLERANCE) continue;
      if (group.some((g) => intersection(g.box, other.box))) continue;
      group.push(other);
    }
    if (group.length < MIN_GROUP) continue;
    for (const g of group) used.add(g);
    groups.push(group.sort((a, b) => along(a) - along(b)));
  }
  return groups;
}

function judge(
  group: PlacedElement[],
): { severity: Finding['severity']; why: string } | undefined {
  const bodies = group.map((p) => textTarget(p.el)?.body.blocks ?? []);
  const padded = bodies.filter((b) => innerBlankRuns(b) >= 2).length;
  if (padded >= 2) {
    return { severity: 'warning', why: 'line their rows up with blank-line padding' };
  }
  const lines = bodies.map(nonEmpty);
  const n = lines[0].length;
  const tabular =
    n >= MIN_LINES &&
    lines.every((l) => l.length === n) &&
    bodies.every((b) => b.every((blk) => blk.type !== 'list-item')) &&
    lines.every((l) => l.every((t) => t.length <= SHORT_LINE));
  if (tabular) {
    return { severity: 'info', why: `each hold ${n} short lines that line up as rows` };
  }
  return undefined;
}

function blockText(b: Block): string {
  return (b.inlines ?? []).map((i) => i.text ?? '').join('');
}

function nonEmpty(blocks: Block[]): string[] {
  return blocks.map(blockText).filter((t) => t.trim() !== '');
}

/** Empty paragraphs sitting between lines of text (leading/trailing ones don't pad rows). */
function innerBlankRuns(blocks: Block[]): number {
  const texts = blocks.map((b) => blockText(b).trim());
  const first = texts.findIndex((t) => t !== '');
  let last = -1;
  for (let i = texts.length - 1; i >= 0; i--) {
    if (texts[i] !== '') {
      last = i;
      break;
    }
  }
  if (first < 0) return 0;
  let blanks = 0;
  for (let i = first; i <= last; i++) if (texts[i] === '') blanks++;
  return blanks;
}
