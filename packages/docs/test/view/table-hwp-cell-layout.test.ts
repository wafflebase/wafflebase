import { describe, it, expect } from 'vitest';
import { computeTableLayout } from '../../src/view/table-layout.js';
import { DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { createTableBlock, DEFAULT_BLOCK_STYLE } from '../../src/model/types.js';
import type { Block, TableData } from '../../src/model/types.js';
import { stubMeasurer } from './_stub-measurer.js';
import { ptToPx, Theme } from '../../src/view/theme.js';

/**
 * `TableData.cellLayout: 'hwp'` — Hangul's cell metrics, set by the HWP
 * importer. Every case also checks that a table without the flag keeps the
 * editor's own rules.
 */

/** Hangul's default margins of a cell: 1.8 mm beside the text, 0.5 mm above and below. */
const PAD = 1.88;
const MARGINS = { padding: 6.8, paddingY: PAD };

function para(text: string, fontSize: number, lineHeight = 1): Block {
  return {
    id: `p-${Math.random().toString(36).slice(2)}`,
    type: 'paragraph',
    inlines: [{ text, style: { fontSize } }],
    style: { ...DEFAULT_BLOCK_STYLE, lineHeight, marginBottom: 0 },
  };
}

function layout(td: TableData) {
  return computeTableLayout(td, 'tbl', stubMeasurer(7), 400,
    undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS);
}

function withFlag(td: TableData, on: boolean): TableData {
  const copy = structuredClone(td);
  if (on) copy.cellLayout = 'hwp';
  return copy;
}

describe("cellLayout 'hwp'", () => {
  it('keeps a stored spacer row height below the 20 px minimum', () => {
    // Hangul spacer row: 665 HU (8.87 px) holding an empty 1 pt paragraph.
    const block = createTableBlock(2, 1);
    const td = block.tableData!;
    td.rows[0].cells[0].blocks = [para('', 1)];
    Object.assign(td.rows[0].cells[0].style, MARGINS);
    td.rows[1].cells[0].blocks = [para('', 1)];
    Object.assign(td.rows[1].cells[0].style, MARGINS);
    td.rowHeights = [8.87, undefined];

    const hwp = layout(withFlag(td, true));
    expect(hwp.rowHeights[0]).toBeCloseTo(8.87, 5);
    // A row without a stored height keeps the editor's floor.
    expect(hwp.rowHeights[1]).toBe(20);

    expect(layout(withFlag(td, false)).rowHeights[0]).toBe(20);
  });

  it("drops the line-spacing gap below a cell's last line", () => {
    const block = createTableBlock(1, 1);
    const td = block.tableData!;
    Object.assign(td.rows[0].cells[0].style, MARGINS);
    td.rows[0].cells[0].blocks = [para('one', 12, 1.5), para('two', 12, 1.5)];

    const plain = layout(withFlag(td, false)).cells[0][0];
    const hwp = layout(withFlag(td, true)).cells[0][0];
    const [first, last] = hwp.lines;

    // The first line keeps its full pitch; the last keeps only its font
    // height (12 pt = 16 px).
    expect(first.height).toBeCloseTo(plain.lines[0].height, 5);
    expect(last.height).toBeCloseTo(ptToPx(12), 5);
    expect(last.height).toBeLessThan(plain.lines[1].height);
    expect(hwp.height).toBeCloseTo(first.height + ptToPx(12) + PAD * 2, 5);
    expect(plain.height).toBeCloseTo(plain.lines[0].height + plain.lines[1].height + PAD * 2, 5);
  });

  it('trims to the font size, not the squeezed CJK glyph box', () => {
    // An imported Hangul paragraph: 13 pt Malgun Gothic (Noto Sans KR
    // metrics, single line 1.8824 em) at 160 %, stored as 1.6 / 1.8824 =
    // 0.85. The glyph box is squeezed to the whole 1.6 em pitch, so it holds
    // Hangul's line gap; the last line keeps only the 13 pt font height.
    const hangul = (): Block => ({
      ...para('현행', 13, 0.85),
      inlines: [{ text: '현행', style: { fontSize: 13, fontFamily: '맑은 고딕' } }],
    });
    const block = createTableBlock(1, 1);
    const td = block.tableData!;
    Object.assign(td.rows[0].cells[0].style, MARGINS);
    td.rows[0].cells[0].blocks = [hangul()];

    const size = ptToPx(13);
    const plain = layout(withFlag(td, false)).cells[0][0].lines[0];
    const hwp = layout(withFlag(td, true)).cells[0][0].lines[0];
    expect(plain.textHeight).toBeCloseTo(plain.height, 5);
    expect(plain.height).toBeCloseTo(size * 1.6, 1);
    expect(hwp.height).toBeCloseTo(size, 5);
    // The font-relative baseline (`above` 1.3772 × 0.85 = 1.17 em) would
    // not even fit the trimmed line; Hangul's sits at 0.85 em.
    expect(plain.baseline!).toBeGreaterThan(size);
    expect(hwp.baseline).toBeCloseTo(size * 0.85, 5);
    expect(hwp.textHeight).toBeCloseTo(size, 5);
  });

  it("hangs every line's glyphs at Hangul's 0.85 em baseline", () => {
    // The sample's title cell: 16 pt then 22 pt Hangul lines at 140 %
    // (stored 1.4 / 1.8824). rhwp's SVG puts their baselines 18.13 px and
    // 24.93 px below each line top (0.85 × the font size), not where the
    // font-relative rule hangs them (`above` × squeeze ≈ 1.02 em).
    const hangul = (text: string, pt: number): Block => ({
      ...para(text, pt, 1.4 / 1.8824),
      inlines: [{ text, style: { fontSize: pt, fontFamily: '맑은 고딕' } }],
    });
    const block = createTableBlock(1, 1);
    const td = block.tableData!;
    Object.assign(td.rows[0].cells[0].style, MARGINS);
    td.rows[0].cells[0].blocks = [hangul('국민의', 16), hangul('계획', 22)];

    const plain = layout(withFlag(td, false)).cells[0][0];
    const hwp = layout(withFlag(td, true)).cells[0][0];
    const [first, last] = hwp.lines;
    expect(first.baseline).toBeCloseTo(ptToPx(16) * 0.85, 5);
    expect(last.baseline).toBeCloseTo(ptToPx(22) * 0.85, 5);
    // Line heights are untouched: the first keeps its 140 % pitch.
    expect(first.height).toBeCloseTo(plain.lines[0].height, 5);
    expect(first.height).toBeCloseTo(ptToPx(16) * 1.4, 1);
    // Tables without the flag keep the font's own baseline.
    expect(plain.lines[0].baseline!).toBeGreaterThan(ptToPx(16));
  });

  it('lets a centred merged cell span short rows without growing them', () => {
    // Two text lines merged over a tall row and a short spacer row: painted
    // centred across both, so the spacer row must not be grown to hold the
    // second line.
    const build = (verticalAlign: 'top' | 'middle'): TableData => {
      const block = createTableBlock(2, 2);
      const td = block.tableData!;
      const merged = td.rows[0].cells[0];
      merged.rowSpan = 2;
      merged.style = { ...merged.style, ...MARGINS, verticalAlign };
      merged.blocks = [para('one', 12, 1.5), para('two', 12, 1.5)];
      td.rows[1].cells[0].colSpan = 0;
      for (const r of [0, 1]) {
        td.rows[r].cells[1].blocks = [para('', 1)];
        Object.assign(td.rows[r].cells[1].style, MARGINS);
      }
      td.rowHeights = [40, 8];
      return td;
    };

    const middle = layout(withFlag(build('middle'), true));
    expect(middle.rowHeights).toEqual([40, 8]);
    // The span (48 px) holds the content, so nothing grows.
    expect(middle.cells[0][0].height).toBeLessThanOrEqual(48);

    // Top-aligned merged cells are painted row by row, so they still grow.
    expect(layout(withFlag(build('top'), true)).rowHeights[1]).toBeGreaterThan(8);
    // And without the flag the editor's rules apply unchanged.
    expect(layout(withFlag(build('middle'), false)).rowHeights[1]).toBeGreaterThan(8);
  });

  it('trims an empty cell the way it trims an empty paragraph', () => {
    // A cell with no blocks lays out one placeholder line. Under the flag it
    // is the cell's last line like any other: it keeps the default font
    // height and drops the gap below, matching a cell holding one empty
    // default-size paragraph.
    const block = createTableBlock(1, 2);
    const td = block.tableData!;
    td.rows[0].cells[0].blocks = [];
    td.rows[0].cells[1].blocks = [para('', Theme.defaultFontSize, 1.5)];
    for (const cell of td.rows[0].cells) Object.assign(cell.style, MARGINS);

    const size = ptToPx(Theme.defaultFontSize);
    const hwp = layout(withFlag(td, true));
    const [empty, paragraph] = hwp.cells[0];
    expect(empty.lines).toHaveLength(1);
    expect(empty.lines[0].height).toBeCloseTo(size, 5);
    expect(empty.lines[0].maxFontSizePx).toBeCloseTo(size, 5);
    expect(empty.height).toBeCloseTo(size + PAD * 2, 5);
    expect(empty.height).toBeCloseTo(paragraph.height, 5);
    expect(empty.blockBoundaries).toEqual([0]);

    // Without the flag the placeholder keeps its full default line.
    const plain = layout(withFlag(td, false)).cells[0][0];
    expect(plain.lines[0].height).toBeCloseTo(size * 1.5, 5);
    expect(plain.lines[0].maxFontSizePx).toBeUndefined();
    expect(plain.height).toBeCloseTo(size * 1.5 + PAD * 2, 5);
  });
});
