import { describe, expect, it } from 'vitest';
import { DEFAULT_PAGE_SETUP, normalizeBlockStyle, type Block } from '@wafflebase/docs';
import { paginateForCli } from '../src/docs/paginate.js';

const paras = (count: number): Block[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `p${i}`,
    type: 'paragraph',
    inlines: [{ text: 'text', style: {} }],
    style: normalizeBlockStyle({}),
  }));
const measurer = { measureWidth: (text: string) => text.length * 8 };

describe('paginateForCli', () => {
  it('moves the body below a header taller than the margin, as the editor does', () => {
    const firstLineY = (lines: number) =>
      paginateForCli(
        { blocks: paras(1), header: { marginFromEdge: 48, blocks: paras(lines) } },
        measurer,
      ).pages[0].lines[0].y;
    expect(firstLineY(1)).toBe(DEFAULT_PAGE_SETUP.margins.top);
    expect(firstLineY(8)).toBeGreaterThan(DEFAULT_PAGE_SETUP.margins.top + 50);
  });
});
