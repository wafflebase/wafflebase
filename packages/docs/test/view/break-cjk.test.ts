import { describe, it, expect } from 'vitest';
import { layoutBlock } from '../../src/view/layout.js';
import { DEFAULT_BLOCK_STYLE, type Block } from '../../src/model/types.js';
import { parseBlockStyleAttrs, serializeBlockStyleAttrs } from '../../src/model/crdt-attrs.js';
import { stubMeasurer } from './_stub-measurer.js';

const lines = (text: string, breakCjk?: boolean) => {
  const block: Block = {
    id: 'b', type: 'paragraph', inlines: [{ text, style: {} }],
    style: { ...DEFAULT_BLOCK_STYLE, ...(breakCjk ? { breakCjk } : {}) },
  };
  return layoutBlock(block, stubMeasurer(10), 40).map((l) => l.runs.map((r) => r.text).join(''));
};

describe('BlockStyle.breakCjk', () => {
  it('fills a line up to its last syllable', () => {
    expect(lines('가나 다라마')).toEqual(['가나 ', '다라마']);
    expect(lines('가나 다라마', true)).toEqual(['가나 다', '라마']);
  });

  it('keeps a closing mark with the syllable before it', () => {
    expect(lines('가나다라.', true)).toEqual(['가나다', '라.']);
    expect(lines('ab cdef', true)).toEqual(['ab ', 'cdef']);
  });

  it('survives the document tree, and only as true', () => {
    const attrs = serializeBlockStyleAttrs({ ...DEFAULT_BLOCK_STYLE, breakCjk: true });
    expect(parseBlockStyleAttrs(attrs).breakCjk).toBe(true);
    expect(serializeBlockStyleAttrs(DEFAULT_BLOCK_STYLE)).not.toHaveProperty('breakCjk');
    expect(parseBlockStyleAttrs({ breakCjk: 'x' })).not.toHaveProperty('breakCjk');
  });
});
