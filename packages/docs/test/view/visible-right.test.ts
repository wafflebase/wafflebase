import { describe, it, expect } from 'vitest';
import { hangingBottom, visibleRight } from '../../src/view/visible-right.js';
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

describe('how far down the body of a page shows', () => {
  const at = (y: number, height: number, more = {}) =>
    ({ blockIndex: 0, lineIndex: 0, line: { runs: [], y: 0, height, width: 0 }, x: 0, y, pageIndex: 1, ...more });
  const hangul = createBlock();
  Object.assign(hangul.style, { hangulWidths: true, spacingOverflow: true });
  const table = (anchorHeight?: number) => {
    const block = createBlock();
    block.tableData = { rows: [], columnWidths: [1], anchorHeight };
    return { block };
  };

  it('takes in the descent of a line of Hangul on the edge, and of no other', () => {
    expect(hangingBottom(100, [at(85, 20)], [{ block: hangul }])).toBe(105);
    expect(hangingBottom(100, [at(60, 20)], [{ block: hangul }])).toBe(100);
    expect(hangingBottom(100, [at(85, 20)], [{ block: createBlock() }])).toBe(100);
  });

  it('takes in a box that stays with its line, not a row that goes on', () => {
    expect(hangingBottom(100, [at(85, 40)], [table(13)])).toBe(125);
    expect(hangingBottom(100, [at(85, 40)], [table()])).toBe(100);
    expect(hangingBottom(100, [at(85, 40, { rowSplitOffset: 0, rowSplitHeight: 15 })], [table(13)])).toBe(100);
  });
});
