import { describe, it, expect } from 'vitest';
import { visibleRight } from '../../src/view/visible-right.js';
import type { LayoutTable } from '../../src/view/table-layout.js';
import { createBlock } from '../../src/model/types.js';

describe('how far right a page region shows', () => {
  const table = (indent: number, totalWidth: number) =>
    ({ block: createBlock(), layoutTable: { columnXOffsets: [indent], totalWidth } as LayoutTable });

  it('ends at the content unless something is set past it', () => {
    expect(visibleRight(100, 600, [{ block: createBlock(), layoutTable: undefined }, table(0, 300)])).toBe(700);
  });

  it('counts the indent of a table', () => {
    expect(visibleRight(100, 600, [table(50, 600)])).toBe(752);
    expect(visibleRight(100, 600, [table(-50, 600)])).toBe(700);
  });

  it('follows a negative right indent', () => {
    const block = createBlock();
    block.style.marginRight = -30;
    expect(visibleRight(100, 600, [{ block, layoutTable: undefined }])).toBe(730);
  });
});
