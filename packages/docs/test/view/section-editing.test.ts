// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { DEFAULT_BLOCK_STYLE, DEFAULT_PAGE_SETUP, createBlock, type Block } from '../../src/model/types.js';
import { ownMarginChange, sectionAfterRemoval } from '../../src/view/section-setup.js';

const LANDSCAPE = { pageOrientation: 'landscape', pageTop: 50, pageBottom: 50, pageLeft: 100, pageRight: 56 } as const;
const para = (style: Partial<Block['style']> = {}): Block => ({ ...createBlock('paragraph'), style: { ...DEFAULT_BLOCK_STYLE, ...style } });

describe('a margin dragged on the ruler', () => {
  const drag = (blocks: Block[], first: number, side: 'top' | 'left', px: number) => ownMarginChange(blocks, DEFAULT_PAGE_SETUP, first, side, px);

  it('is written to the section the page is of', () => {
    const blocks = [para(), para(LANDSCAPE), para()];
    expect(drag(blocks, 0, 'left', 120)).toBeUndefined();
    expect(drag(blocks, 2, 'left', 120)).toEqual({ index: 1, style: { pageLeft: 120, pageRight: 56 } });
    expect(drag(blocks, 2, 'top', 70)).toEqual({ index: 1, style: { pageTop: 70, pageBottom: 50 } });
  });

  it('goes to the document where only the top and bottom are the section\'s own', () => {
    const blocks = [para(), para({ pageTop: 40, pageBottom: 40 })];
    expect(drag(blocks, 1, 'left', 120)).toBeUndefined();
    expect(drag(blocks, 1, 'top', 70)).toEqual({ index: 1, style: { pageTop: 70, pageBottom: 40 } });
  });

  it('is refused where it would leave no room for text', () => {
    expect(drag([para(LANDSCAPE)], 0, 'left', 900)).toBe('none');
  });
});

describe('the section of a removed block', () => {
  const after = (blocks: Block[], index: number) => sectionAfterRemoval(blocks, DEFAULT_PAGE_SETUP, index);

  it('goes on with the next block, which keeps margins of its own', () => {
    expect(after([para(), para(LANDSCAPE), para()], 1)).toMatchObject({ index: 2, style: LANDSCAPE });
    expect(after([para(), para(LANDSCAPE), para({ pageTop: 80, pageBottom: 80 })], 1)).toMatchObject({
      index: 2, style: { pageOrientation: 'landscape', pageTop: 80, pageLeft: 100 },
    });
  });

  it('ends with it when the next block starts one', () => {
    const back = { pageOrientation: 'portrait', pageTop: 96, pageBottom: 96, pageLeft: 96, pageRight: 96 } as const;
    // Nothing would change there any more.
    expect(after([para(), para(LANDSCAPE), para(back)], 1)).toEqual({ index: 2, style: { pageOrientation: undefined } });
    expect(after([para(), para(LANDSCAPE), para({ ...back, pageLeft: 40 })], 1)).toBeUndefined();
  });

  it('is of no concern where it started none, or was the last', () => {
    expect(after([para(), para(), para()], 1)).toBeUndefined();
    expect(after([para(), para(LANDSCAPE)], 1)).toBeUndefined();
  });
});
