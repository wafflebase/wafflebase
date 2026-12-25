// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { applyListLabels, type ListLabel } from '../../src/import/docx-numbering.js';
import { listMarkerText } from '../../src/model/list-geometry.js';
import { DEFAULT_BLOCK_STYLE, type Block } from '../../src/model/types.js';
import { computeListCounters } from '../../src/view/layout.js';

/** A repeatable stream of pseudo-random integers below `n`. */
function random(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return Math.floor((s / 2147483648) * n);
  };
}

/** What the table cell painter counts: `1.` per level, reset by other blocks. */
function cellCounters(blocks: Block[]): Map<string, string> {
  const out = new Map<string, string>();
  let counts: number[] = [];
  for (const b of blocks) {
    if (b.type !== 'list-item') { counts = []; continue; }
    const level = b.listLevel ?? 0;
    counts.length = Math.min(counts.length, level + 1);
    if (b.listKind === 'unordered') { delete counts[level]; continue; }
    counts[level] = (counts[level] ?? 0) + 1;
    out.set(b.id, `${counts[level]}.`);
  }
  return out;
}

function randomList(seed: number) {
  const pick = random(seed);
  const counts: number[] = [];
  const blocks: Block[] = [];
  const labels = new Map<Block, ListLabel>();
  for (let i = 0; i < 14; i++) {
    const block: Block = { id: `b${i}`, type: 'paragraph', inlines: [{ text: 'x', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } };
    blocks.push(block);
    const kind = pick(10);
    if (kind === 0) continue;
    const level = pick(3);
    if (kind === 1) {
      labels.set(block, { level, text: '•', bullet: '•', suffix: '\t', value: 1, style: {} });
      continue;
    }
    counts.length = Math.min(counts.length, level + 1);
    const value = pick(8) === 0 ? 1 + pick(3) : (counts[level] ?? 0) + 1;
    counts[level] = value;
    const asText = kind <= 3;
    labels.set(block, {
      level, value, suffix: ' ', style: {},
      text: asText ? `(${level}-${value})` : `${value}.`,
      scheme: asText ? undefined : 'arabicPeriod',
    });
  }
  return { blocks, labels };
}

describe('applyListLabels', () => {
  it.each([['body', false], ['table cell', true]])('paints the label Word shows, whatever surrounds it (%s)', (_name, inCell) => {
    for (let seed = 1; seed <= 500; seed++) {
      const { blocks, labels } = randomList(seed);
      applyListLabels(blocks, labels, inCell);
      const counters = inCell ? cellCounters(blocks) : computeListCounters(blocks);
      const shown = blocks.map((b) => b.type !== 'list-item' ? b.inlines.map((i) => i.text).join('')
        : `${b.listKind === 'ordered' ? counters.get(b.id) : listMarkerText(b)} x`);
      const expected = blocks.map((b) => (labels.has(b) ? `${labels.get(b)!.text} x` : 'x'));
      expect(shown, `seed ${seed}`).toEqual(expected);
    }
  });
});
