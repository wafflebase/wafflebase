import { describe, it, expect } from 'vitest';
import { computeTableLayout, type LayoutTable } from '../../src/view/table-layout.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { computeCellLineLayouts } from '../../src/view/table-geometry.js';
import { createTableBlock, DEFAULT_BLOCK_STYLE } from '../../src/model/types.js';
import type { Block, TableData } from '../../src/model/types.js';
import { stubMeasurer } from './_stub-measurer.js';
import { advanceWidth, type TextMeasurer } from '../../src/view/measurer.js';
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
    // Hangul also stores 0 ("as low as the content"), which the model keeps as
    // no height: the 1 pt line and the margins, not the editor's floor.
    expect(hwp.rowHeights[1]).toBeCloseTo(ptToPx(1) + PAD * 2, 5);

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

  it('sets lines closer than their font is high, but ends with a whole one', () => {
    // 90 %: Hangul's lines are a font size high with a negative gap between.
    const tight = (text: string): Block => {
      const block = para(text, 10);
      block.style.lineHeightPt = 9;
      return block;
    };
    const td = createTableBlock(1, 1).tableData!;
    Object.assign(td.rows[0].cells[0].style, MARGINS);
    td.rows[0].cells[0].blocks = [tight('one'), tight('two')];
    const { lines, height } = layout(withFlag(td, true)).cells[0][0];
    expect(lines[1].y).toBeCloseTo(ptToPx(9), 5);
    expect(height).toBeCloseTo(ptToPx(9) + ptToPx(10) + PAD * 2, 5);
    for (const line of lines) expect(line.baseline).toBeCloseTo(ptToPx(10) * 0.85, 5);
    // Another table's last line is as high as its paragraph asks.
    expect(layout(withFlag(td, false)).cells[0][0].lines[1].height).toBeCloseTo(ptToPx(9), 5);
  });

  it('hangs the text of a line without a height of its own below its top', () => {
    // 0 %: the next line starts where this one does, and its text stands all the same.
    const flat = (text: string): Block => {
      const block = para(text, 10);
      block.style.lineHeightPt = 0.01;
      return block;
    };
    const td = createTableBlock(1, 1).tableData!;
    Object.assign(td.rows[0].cells[0].style, MARGINS);
    td.rows[0].cells[0].blocks = [flat('one'), flat('')];
    const { lines, height } = layout(withFlag(td, true)).cells[0][0];
    expect(lines[0].baseline).toBeCloseTo(ptToPx(10) * 0.85, 5);
    expect(height).toBeCloseTo(ptToPx(10) + PAD * 2, 1);
  });

  it('keeps the room around a nested table, below the last one too', () => {
    const nested = () => {
      const table = createTableBlock(1, 1);
      table.tableData!.rowHeights = [30];
      Object.assign(table.style, { marginTop: 4, marginBottom: 9, authoredMarginTop: true, authoredMarginBottom: true });
      return table;
    };
    const td = createTableBlock(1, 1).tableData!;
    Object.assign(td.rows[0].cells[0].style, MARGINS);
    td.rows[0].cells[0].blocks = [para('one', 12), nested(), para('two', 12), nested()];
    const { lines, height } = layout(withFlag(td, true)).cells[0][0];
    expect(lines[1].y).toBeCloseTo(lines[0].height + 4, 5);
    expect(lines[2].y).toBeCloseTo(lines[1].y + 30 + 9, 5);
    expect(height).toBeCloseTo(lines[3].y + 30 + 9 + PAD * 2, 5);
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

  it('lets a merged cell span short rows without growing them', () => {
    // Two text lines merged over a tall row and a short spacer row: painted
    // across both, so the spacer row must not be grown to hold the second.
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

    for (const align of ['top', 'middle'] as const) {
      const table = layout(withFlag(build(align), true));
      expect(table.rowHeights).toEqual([40, 8]);
      // The span (48 px) holds the content, so nothing grows.
      expect(table.cells[0][0].height).toBeLessThanOrEqual(48);
    }
    // Without the flag the editor's rules apply unchanged.
    expect(layout(withFlag(build('middle'), false)).rowHeights[1]).toBeGreaterThan(8);
  });

  it('grows the rows of short merged cells before those of long ones over them', () => {
    // Two columns of cells two rows high, one row apart, beside a cell over all of them.
    const block = createTableBlock(7, 3);
    const td = block.tableData!;
    const cover = (r: number, c: number, rows: number) => {
      td.rows[r].cells[c].rowSpan = rows;
      for (let i = r + 1; i < r + rows; i++) td.rows[i].cells[c].colSpan = 0;
    };
    for (const row of td.rows) for (const cell of row.cells) {
      Object.assign(cell.style, MARGINS);
      cell.blocks = [para('', 12)];
    }
    cover(0, 0, 7);
    td.rows[0].cells[0].blocks = [1, 2, 3].map((n) => para(`${n}`, 12, 1));
    for (const r of [0, 2, 4]) cover(r, 1, 2);
    for (const r of [1, 3, 5]) cover(r, 2, 2);
    const own = ptToPx(12) + PAD * 2;
    const total = (table: LayoutTable) => table.rowHeights.reduce((a, b) => a + b, 0);
    td.rowHeights = td.rows.map(() => 0.01);
    expect(total(layout(withFlag(td, true)))).toBeCloseTo(own * 4, 0);
    // Other tables keep the heights they had.
    expect(total(layout(withFlag(td, false)))).toBeGreaterThan(own * 4 + 1);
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

  describe('text of a narrow or aligned cell', () => {
    /** The visible runs of a cell with `inner` px of text room; characters are 7 px wide. */
    const lines = (block: Block, inner: number, hwp = true, measurer: TextMeasurer = stubMeasurer(7)) => {
      const td = createTableBlock(1, 1).tableData!;
      Object.assign(td.rows[0].cells[0].style, MARGINS);
      td.rows[0].cells[0].blocks = [block];
      const cell = computeTableLayout(withFlag(td, hwp), 'tbl', measurer, inner + 2 * MARGINS.padding,
        undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS).cells[0][0];
      return cell.lines.map((line) => line.runs.filter((run) => run.text !== '\n'));
    };
    const texts = (block: Block, inner: number, hwp = true) =>
      lines(block, inner, hwp).map((runs) => runs.map((run) => run.text).join(''));

    it('stacks one character per line when no two fit', () => {
      for (const breakCjk of [undefined, true]) {
        const block = para('가나다', 10);
        block.style.breakCjk = breakCjk;
        expect(texts(block, 10)).toEqual(['가', '나', '다']);
        // Not even one fits, and the text still ends.
        expect(texts(block, 3)).toEqual(['가', '나', '다']);
      }
      // Two fit.
      expect(texts(para('가나다', 10), 14)).toEqual(['가나', '다']);
      expect(texts(para('가나다', 10), 10, false)).toEqual(['가나', '다']);
    });

    it('keeps a surrogate pair in one piece', () => {
      expect(texts(para('\u{20000}\u{20001}가', 10), 10)).toEqual(['\u{20000}', '\u{20001}', '가']);
    });

    it('lets the spaces of a stacked word hang instead of taking lines', () => {
      expect(texts(para('가 나  다', 10), 10)).toEqual(['가 ', '나  ', '다']);
    });

    it('aligns the ink, without the letter spacing after the last character', () => {
      const spaced = (alignment: Block['style']['alignment'], letterSpacing: number, hwp = true) => {
        const block = para('가나', 10);
        block.style.alignment = alignment;
        block.inlines[0].style.letterSpacing = letterSpacing;
        return lines(block, 100, hwp, {
          measureWidth: (text, font) => advanceWidth(text.length * 7, text, font),
        })[0][0].x;
      };
      // 7 + 4 + 7 px of ink; 3 pt are 4 px.
      expect(spaced('center', 3)).toBeCloseTo((100 - 18) / 2, 5);
      expect(spaced('right', 3)).toBeCloseTo(100 - 18, 5);
      expect(spaced('left', 3)).toBe(0);
      expect(spaced('center', 3, false)).toBeCloseTo((100 - 22) / 2, 5);
    });

    it('does not justify a line that ends in a manual break', () => {
      const block = para('가 나\n다 라 마 바 사 아', 10);
      block.style.alignment = 'justify';
      const [broken, wrapped] = lines(block, 60);
      expect(broken.map((run) => run.x)).toEqual([0, 14]);
      // A line that wraps by itself still fills the cell.
      expect(wrapped.at(-1)!.x + 7).toBeCloseTo(60, 5);
      expect(lines(block, 60, false)[0][1].x).toBeGreaterThan(14);
    });

    it('spreads distributed text over the cell, the last line too', () => {
      const block = para('가나다', 10);
      Object.assign(block.style, { alignment: 'justify', justifyKind: 'distribute' });
      for (const hwp of [true, false]) {
        const [[run]] = lines(block, 60, hwp);
        expect(run.charOffsets.at(-1)).toBeCloseTo(60, 5);
        expect(run.charOffsets[1] - run.charOffsets[0]).toBeGreaterThan(20);
      }
    });

    it('fills the last line of divided text between its words', () => {
      const ends = (text: string, style = {}) => {
        const block = para(text, 10);
        Object.assign(block.style, { alignment: 'justify', justifyKind: 'divide', hangulWidths: true }, style);
        const [line] = lines(block, 60);
        return line.at(-1)!.x + line.at(-1)!.width;
      };
      expect(ends('가 나')).toBeCloseTo(60, 5);
      expect(ends('가 나', { justifyKind: undefined })).toBeLessThan(40);
      // Nothing to widen, or the blanks at the end take the room.
      expect(ends('가나')).toBeLessThan(40);
      expect(ends('가 나   ')).toBeLessThan(50);
      // Two looks in one word are no gap.
      const block = para('가나', 10);
      block.inlines = [...para('가', 10).inlines, { text: '나', style: { ...block.inlines[0].style, bold: true } }];
      Object.assign(block.style, { alignment: 'justify', justifyKind: 'divide', hangulWidths: true });
      expect(lines(block, 60)[0].at(-1)!.x).toBeLessThan(20);
    });

    it('ends filled text where its last character ends, not its letter spacing', () => {
      const end = (text: string, letterSpacing: number, style: object, glyph = 7) => {
        const block = para(text, 10);
        Object.assign(block.style, { alignment: 'justify', hangulWidths: true }, style);
        block.inlines[0].style.letterSpacing = letterSpacing;
        const last = lines(block, glyph === 7 ? 60 : 100, true, {
          measureWidth: (run, font) => advanceWidth(run.length * glyph, run, font),
        })[0].filter((run) => run.text.trim()).at(-1)!;
        return last.x + last.charOffsets[last.text.trimEnd().length - 1] - ptToPx(letterSpacing);
      };
      for (const spacing of [-1.6, 0, 1.6]) {
        expect(end('가 나', spacing, { justifyKind: 'divide' })).toBeCloseTo(60, 5);
        expect(end('가 나 다 라 마 바 사 아 자 차 카 타', spacing, {})).toBeCloseTo(60, 5);
      }
      // The spread adds nothing after the last character, but leaves its own.
      expect(end('가나다', -1.6, { justifyKind: 'distribute' })).toBeCloseTo(60, 5);
      // What a glyph narrower than Hangul's lacks is no letter spacing.
      expect(end('가 나 다 라 마 바 사 아 자 차 카 타', 0, {}, 12.5)).toBeCloseTo(100, 5);
    });

    it('widens a space in a run of its own once', () => {
      const block = para('가 나', 10);
      const { style } = block.inlines[0];
      block.inlines = [{ text: '가 나', style }, { text: ' 다', style: { ...style, bold: true } }];
      Object.assign(block.style, { alignment: 'justify', justifyKind: 'divide', hangulWidths: true });
      const [line] = lines(block, 90);
      const at = (char: string) => line.find((run) => run.text.includes(char))!.x;
      expect(at('다') - at('나')).toBeCloseTo(at('나') - at('가'), 5);
    });

    it('keeps a right margin wider than the cell from leaving no room', () => {
      const block = para('가나다', 10);
      block.style.marginRight = 500;
      expect(texts(block, 60)).toEqual(['가나다']);
    });
  });

  it('counts paragraph spacing, but not below the last paragraph', () => {
    const td = createTableBlock(1, 1).tableData!;
    Object.assign(td.rows[0].cells[0].style, MARGINS);
    const spaced = (text: string) => {
      const block = para(text, 12, 1.5);
      Object.assign(block.style, {
        marginTop: 4, marginBottom: 3, authoredMarginTop: true, authoredMarginBottom: true,
      });
      return block;
    };
    td.rows[0].cells[0].blocks = [spaced('one'), spaced('two')];
    const { lines, height } = layout(withFlag(td, true)).cells[0][0];
    expect(lines[0].y).toBe(4);
    expect(lines[1].y).toBeCloseTo(4 + lines[0].height + 3 + 4, 5);
    expect(height).toBeCloseTo(lines[1].y + ptToPx(12) + PAD * 2, 5);
  });

  it('runs the lines of a top-aligned merged cell on through its rows', () => {
    const td = createTableBlock(2, 2).tableData!;
    for (const row of td.rows) for (const cell of row.cells) Object.assign(cell.style, MARGINS);
    td.rows[0].cells[0].rowSpan = 2;
    td.rows[0].cells[0].blocks = [para('one', 12), para('two', 12)];
    td.rows[1].cells[0].colSpan = 0;
    td.rowHeights = [24, 40];
    const place = (on: boolean) => {
      const flagged = withFlag(td, on);
      const table = layout(flagged);
      const { lines } = table.cells[0][0];
      const placed = computeCellLineLayouts(
        lines, flagged.rows[0].cells[0], 0, table.rowYOffsets, table.rowHeights);
      return { pitch: placed[1].runLineY - placed[0].runLineY, height: lines[0].height, rows: table.rowHeights };
    };
    const hwp = place(true);
    // The second line crosses the row border instead of waiting for the next row.
    expect(hwp.pitch).toBeCloseTo(hwp.height, 5);
    expect(hwp.rows).toEqual([24, 40]);
    const plain = place(false);
    expect(plain.pitch).toBeGreaterThan(plain.height);
  });
});

describe('the pitch of Hangul lines in more than one font', () => {
  /** Two lines, the second in a face with a much higher single line. */
  const heights = (hangulWidths: boolean, sizes = [10, 10]) => {
    const block: Block = {
      ...para('', 10, 1.6 / 1.15),
      inlines: [
        { text: 'ab\n', style: { fontSize: sizes[0], fontFamily: 'Arial' } },
        { text: 'cd', style: { fontSize: sizes[1], fontFamily: 'Noto Sans KR' } },
      ],
    };
    if (hangulWidths) block.style.hangulWidths = true;
    return computeLayout([block], stubMeasurer(7), 400, undefined, undefined, undefined, undefined,
      DOCS_LAYOUT_OPTIONS).layout.blocks[0].lines.map((line) => line.height);
  };

  it('goes by the size alone, whatever face a line is in', () => {
    const [first, second] = heights(true);
    expect(second).toBeCloseTo(first, 5);
    expect(first / ptToPx(10)).toBeCloseTo(1.6, 1);
  });

  it('goes by the size of each line', () => {
    const [small, large] = heights(true, [10, 20]);
    expect(large).toBeCloseTo(small * 2, 5);
  });

  it('is that of the face for other paragraphs', () => {
    const [first, second] = heights(false);
    expect(second).toBeGreaterThan(first * 1.2);
  });
});
