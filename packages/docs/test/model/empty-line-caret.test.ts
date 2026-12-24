import { describe, expect, it } from 'vitest';
import { blockTextIndents, emptyLineCaretX } from '../../src/model/list-geometry.js';
import { createBlock } from '../../src/model/types.js';

describe('emptyLineCaretX', () => {
  it('stands where an authored list item will put its text', () => {
    const block = createBlock('list-item');
    block.marker = { marginLevel: 0 };
    block.style = { ...block.style, marginLeft: 0, textIndent: 0 };
    // No gutter was authored, so the text starts one em after the marker.
    expect(blockTextIndents(block).textIndent).toBeGreaterThan(0);
    expect(emptyLineCaretX(block)).toBe(blockTextIndents(block).textIndent);
  });

  it('keeps the margin for an ordinary paragraph', () => {
    const block = createBlock('paragraph');
    block.style = { ...block.style, marginLeft: 30, textIndent: 0 };
    expect(emptyLineCaretX(block)).toBe(30);
  });
});
