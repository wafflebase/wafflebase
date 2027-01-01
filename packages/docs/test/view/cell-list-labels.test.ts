import { describe, expect, it } from 'vitest';
import { cellListLabels } from '../../src/view/layout.js';
import { DEFAULT_BLOCK_STYLE, type Block, type BlockMarker } from '../../src/model/types.js';

let ids = 0;
const block = (extra: Partial<Block> = {}): Block =>
  ({ id: `b${ids++}`, type: 'paragraph', inlines: [{ text: '', style: {} }], style: { ...DEFAULT_BLOCK_STYLE }, ...extra });
const item = (listLevel = 0, marker?: BlockMarker): Block => block({ type: 'list-item', listKind: 'ordered', listLevel, marker });
const bullet = (listLevel = 0): Block => block({ type: 'list-item', listKind: 'unordered', listLevel });
const labels = (blocks: Block[]) => {
  const map = cellListLabels(blocks);
  return blocks.map((b) => map.get(b.id) ?? '');
};

describe('cellListLabels', () => {
  it('counts 1. at every level, over deeper bullets', () => {
    expect(labels([item(), item(1), item(1), bullet(1), item(1), item(), bullet(), item(), block(), item()]))
      .toEqual(['1.', '1.', '2.', '', '1.', '2.', '', '1.', '', '1.']);
  });

  it('takes the start of an item that has one, and no scheme without it', () => {
    const on = { numbering: 'arabicPeriod', startAt: 3 };
    expect(labels([item(), block(), item(0, on), item(0, on), item()])).toEqual(['1.', '', '3.', '4.', '1.']);
    expect(labels([item(), item(0, { numbering: 'alphaUcPeriod' })])).toEqual(['1.', '2.']);
    // As the DOCX export numbers them.
    expect(labels([item(0, { numbering: 'arabicPeriod' }), item(0, { numbering: 'arabicPeriod', startAt: 1 })])).toEqual(['1.', '1.']);
    expect(labels([item(NaN), item(1e9)])).toEqual(['1.', '1.']);
  });
});
