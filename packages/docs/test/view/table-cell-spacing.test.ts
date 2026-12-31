import { describe, it, expect } from 'vitest';
import { computeTableLayout, findRowSplitHeight } from '../../src/view/table-layout.js';
import { computeCellLineLayouts } from '../../src/view/table-geometry.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS, SLIDES_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { createTableBlock, DEFAULT_BLOCK_STYLE, type Block, type TableData } from '../../src/model/types.js';
import { stubMeasurer } from './_stub-measurer.js';

/** A paragraph of exact 20 px lines. */
const para = (id: string, marginTop: number, marginBottom: number): Block => ({
  id,
  type: 'paragraph',
  inlines: [{ text: id, style: {} }],
  style: {
    ...DEFAULT_BLOCK_STYLE, lineHeightPt: 15,
    marginTop, marginBottom, authoredMarginTop: true, authoredMarginBottom: true,
  },
});

const table = (blocks: Block[], rows = 1): TableData => {
  const data = createTableBlock(rows, 1).tableData!;
  data.rows[0].cells[0].blocks = blocks;
  return data;
};
const lay = (data: TableData, opts = DOCS_LAYOUT_OPTIONS) =>
  computeTableLayout(data, 't', stubMeasurer(7), 300, undefined, undefined, undefined, opts);
const tops = (data: TableData, layout = lay(data)) =>
  computeCellLineLayouts(layout.cells[0][0].lines, data.rows[0].cells[0], 0, layout.rowYOffsets, layout.rowHeights)
    .map((l) => l.runLineY);

describe('paragraph spacing in table cells', () => {
  it('counts the space around every paragraph, the first and last included', () => {
    const data = table([para('a', 12, 5), para('b', 3, 7)]);
    const layout = lay(data);
    expect(tops(data, layout)).toEqual([4 + 12, 4 + 12 + 20 + 5 + 3]);
    expect(layout.rowHeights[0]).toBe(4 + 12 + 20 + 5 + 3 + 20 + 7 + 4);
  });

  it('counts it once per paragraph, not once per line', () => {
    const block = para('a', 10, 10);
    block.inlines = [{ text: 'word '.repeat(12), style: {} }];
    const data = table([block]);
    const layout = lay(data);
    const { lines } = layout.cells[0][0];
    expect(lines.length).toBeGreaterThan(1);
    expect(layout.rowHeights[0]).toBe(8 + 20 + lines.length * 20);
  });

  it('aligns the text together with its spacing', () => {
    const data = table([para('a', 10, 6)]);
    data.rowHeights = [100];
    data.rows[0].cells[0].style.verticalAlign = 'bottom';
    expect(tops(data)).toEqual([100 - 4 - 6 - 20]);
    data.rows[0].cells[0].style.verticalAlign = 'middle';
    expect(tops(data)).toEqual([(100 - 36) / 2 + 10]);
  });

  it('fits a merged cell, spacing included, inside its rows', () => {
    const data = table([para('a', 10, 10), para('b', 10, 10), para('c', 10, 10)], 2);
    data.rows[0].cells[0].rowSpan = 2;
    data.rows[1].cells[0].colSpan = 0;
    const layout = lay(data);
    const placed = tops(data, layout);
    // All three land in the second row: its top (20), padding 4, space 10.
    expect(placed).toEqual([34, 74, 114]);
    expect(layout.rowHeights).toEqual([20, 4 + 3 * 40 + 4]);
  });

  it('splits a row at a line end below the spacing', () => {
    const data = table([para('a', 12, 5), para('b', 3, 7)]);
    expect(findRowSplitHeight(lay(data), 0, 50, data)).toBe(4 + 12 + 20);
    expect(findRowSplitHeight(lay(data), 0, 30, data)).toBe(0);
  });

  it('stays finite and bounded for spacing no one can author', () => {
    for (const bad of [Infinity, NaN, 1e9, -50]) {
      const layout = lay(table([para('a', bad, bad)]));
      expect(layout.rowHeights[0]).toBeGreaterThanOrEqual(28);
      expect(layout.rowHeights[0]).toBeLessThan(10000);
    }
  });

  /** Two columns whose lines end at 36, 56, 76 and at 24, 44, 64. */
  const uneven = (first: Block[], second: Block[]) => {
    const data = createTableBlock(1, 2).tableData!;
    data.rows[0].cells[0].blocks = first;
    data.rows[0].cells[1].blocks = second;
    return data;
  };
  const lines = (id: string, before: number, n = 3) =>
    Array.from({ length: n }, (_, i) => para(`${id}${i}`, i ? 0 : before, 0));

  it('never splits a row through a line of another column', () => {
    const data = uneven(lines('a', 12), lines('b', 0));
    expect(findRowSplitHeight(lay(data), 0, 50, data)).toBe(0);
    // A gap both columns share is a place to split.
    data.rows[0].cells[0].blocks[1].style.marginTop = 20;
    expect(findRowSplitHeight(lay(data), 0, 50, data)).toBe(44);
  });

  it('cuts a row no page can hold where the fewest lines are lost', () => {
    const data = uneven(lines('a', 12), lines('b', 0));
    expect(findRowSplitHeight(lay(data), 0, 50, data, 25)).toBe(36);
  });

  it('closes the gap between list items, as the body does', () => {
    const item = (id: string): Block => ({
      ...para(id, 0, 0), type: 'list-item', listKind: 'unordered', listLevel: 0,
      style: { ...DEFAULT_BLOCK_STYLE, lineHeightPt: 15 },
    });
    const block = createTableBlock(1, 1);
    block.tableData = table([item('a'), item('b')]);
    const registry = { normal: { block: { marginTop: 6, marginBottom: 6 } } };
    const { layout } = computeLayout(
      [block], stubMeasurer(7), 300, undefined, undefined, undefined, registry, DOCS_LAYOUT_OPTIONS,
    );
    const [a, b] = layout.blocks[0].layoutTable!.cells[0][0].lines;
    expect([a.spaceBefore, a.spaceAfter, b.spaceBefore, b.spaceAfter]).toEqual([6, undefined, undefined, 6]);
  });

  it('leaves slides tables as they were', () => {
    expect(lay(table([para('a', 12, 5)]), SLIDES_LAYOUT_OPTIONS).rowHeights[0]).toBe(28);
  });
});

describe('blanks behind the text of a justified Hangul cell', () => {
  it('leave the text as wide as it is', () => {
    const block = para('가나' + ' '.repeat(40), 0, 0);
    Object.assign(block.style, { alignment: 'justify', hangulWidths: true, breakCjk: true });
    const data = table([block]);
    data.cellLayout = 'hwp';
    const { lines } = computeTableLayout(data, 't', stubMeasurer(7), 150, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS).cells[0][0];
    expect(lines.length).toBeGreaterThan(1);
    expect(lines[0].runs[0].inline.style.letterSpacing ?? 0).toBeLessThan(10);
  });
});

describe('indents wider than a Hangul cell', () => {
  const lines = (style: Partial<Block['style']>, cellLayout?: 'hwp') => {
    const block = para('가나다라마바사아자차', 0, 0);
    Object.assign(block.style, style);
    const data = table([block]);
    data.cellLayout = cellLayout;
    // 60 px of text room; the stub makes every character 7 px.
    const layout = computeTableLayout(
      data, 't', stubMeasurer(7), 60 + 2 * data.rows[0].cells[0].style.padding!,
      undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS,
    );
    return layout.cells[0][0].lines.flatMap((l) => l.runs.map((r) => [r.x, r.x + r.width]));
  };

  it('keeps wrapped lines inside the cell', () => {
    for (const breakCjk of [true, undefined]) {
      for (const alignment of ['left', 'center', 'right', 'justify'] as const) {
        for (const textIndent of [-84, 0, 84]) {
          const runs = lines({ marginLeft: 84, textIndent, alignment, breakCjk }, 'hwp');
          expect(runs.length).toBeGreaterThan(1);
          for (const [left, right] of runs) {
            expect(left).toBeGreaterThanOrEqual(0);
            expect(right).toBeLessThanOrEqual(60);
          }
        }
      }
    }
  });

  it('takes a paragraph of any number of runs', () => {
    const block = para('', 0, 0);
    block.inlines = Array.from({ length: 200_000 }, () => ({ text: '', style: {} }));
    const data = table([block]);
    data.cellLayout = 'hwp';
    expect(() => computeTableLayout(data, 't', stubMeasurer(7), 200)).not.toThrow();
  });

  it('leaves indents that fit, and other tables, alone', () => {
    expect(lines({ marginLeft: 20, textIndent: -20, breakCjk: true }, 'hwp')[1][0]).toBe(20);
    expect(lines({ marginLeft: 84, textIndent: -84 })[1][0]).toBe(84);
  });
});

describe('vertical cell padding', () => {
  it('replaces the padding above and below, not beside, the text', () => {
    const data = table([para('a', 0, 0)]);
    data.rows[0].cells[0].style.paddingY = 0;
    const layout = lay(data);
    expect(layout.rowHeights[0]).toBe(20);
    expect(tops(data, layout)).toEqual([0]);
    data.rows[0].cells[0].style.padding = 50;
    expect(lay(data).rowHeights[0]).toBe(20);
  });

  it('leaves a row as low as its text, which Word has no floor for', () => {
    const small = para('a', 0, 0);
    small.style.lineHeightPt = 7.5; // 10 px
    const data = table([small], 2);
    data.rows[1].cells[0].blocks = [small];
    for (const row of data.rows) row.cells[0].style.paddingY = 0;
    expect(lay(data).rowHeights).toEqual([20, 20]);
    data.cellLayout = 'word';
    expect(lay(data).rowHeights).toEqual([10, 10]);
    data.rowHeights = [undefined, 14];
    expect(lay(data).rowHeights).toEqual([10, 14]);
  });

  it('spreads a merged cell over what stored row heights leave short', () => {
    const data = table([para('a', 0, 0), para('b', 0, 0), para('c', 0, 0)], 2);
    data.rows[0].cells[0].rowSpan = 2;
    data.rows[0].cells[0].style.paddingY = 0;
    data.rows[1].cells[0].colSpan = 0;
    data.rowHeights = [40, 40];
    data.cellLayout = 'word';
    expect(lay(data).rowHeights).toEqual([40, 40]);
  });

  it('is used where a nested table splits', () => {
    const inner = createTableBlock(1, 1);
    inner.tableData = table([para('a', 0, 0), para('b', 0, 0)]);
    inner.tableData.rows[0].cells[0].style.paddingY = 0;
    const data = table([inner]);
    data.rows[0].cells[0].style.paddingY = 0;
    expect(findRowSplitHeight(lay(data), 0, 30, data)).toBe(20);
  });
});
