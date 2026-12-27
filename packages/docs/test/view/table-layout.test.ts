import { describe, it, expect } from 'vitest';
import { computeTableLayout } from '../../src/view/table-layout.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { capIndents } from '../../src/view/reflow.js';
import { computeMergedCellLineLayouts } from '../../src/view/table-renderer.js';
import { createTableBlock, DEFAULT_BLOCK_STYLE } from '../../src/model/types.js';
import type { Block } from '../../src/model/types.js';
import { stubMeasurer } from './_stub-measurer.js';
import { ptToPx } from '../../src/view/theme.js';
import { docsSingleLineMetrics } from '../../src/view/font-metrics.js';

const stubCtx = () => stubMeasurer(7);

describe('computeTableLayout', () => {
  it('should compute column pixel widths from ratios', () => {
    const block = createTableBlock(2, 3);
    const result = computeTableLayout(block.tableData!, 'test-table', stubCtx(), 300);
    expect(result.columnPixelWidths).toHaveLength(3);
    expect(result.columnPixelWidths[0]).toBeCloseTo(100);
  });

  it('should compute row heights based on cell content', () => {
    const block = createTableBlock(2, 2);
    block.tableData!.rows[0].cells[0].blocks[0].inlines = [{ text: 'Hello', style: {} }];
    const result = computeTableLayout(block.tableData!, 'test-table', stubCtx(), 200);
    expect(result.rowHeights[0]).toBeGreaterThan(0);
    expect(result.rowHeights[1]).toBeGreaterThan(0);
  });

  it('should mark merged cells', () => {
    const block = createTableBlock(2, 2);
    const td = block.tableData!;
    td.rows[0].cells[0].colSpan = 2;
    td.rows[0].cells[1].colSpan = 0;
    td.rows[0].cells[1].blocks = [];
    const result = computeTableLayout(td, 'test-table', stubCtx(), 200);
    expect(result.cells[0][0].merged).toBe(false);
    expect(result.cells[0][1].merged).toBe(true);
  });

  it('should compute cumulative X and Y offsets', () => {
    const block = createTableBlock(2, 2);
    block.tableData!.columnWidths = [0.4, 0.6];
    const result = computeTableLayout(block.tableData!, 'test-table', stubCtx(), 100);
    expect(result.columnXOffsets[0]).toBe(0);
    expect(result.columnXOffsets[1]).toBeCloseTo(40);
    expect(result.rowYOffsets[0]).toBe(0);
    expect(result.rowYOffsets[1]).toBeGreaterThan(0);
  });

  it('offsets every column by the indent of the table block', () => {
    const block = createTableBlock(1, 2);
    block.tableData!.columnWidths = [0.2, 0.3];
    block.style.marginLeft = 25;
    const lay = (blocks: Block[]) => computeLayout(
      blocks, stubCtx(), 100, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS,
    ).layout.blocks[0].layoutTable!;
    expect(lay([block]).columnXOffsets).toEqual([25, 45]);
    expect(lay([block]).totalWidth).toBeCloseTo(50);
    // The reflowed column has no page to place a table on.
    const [filled] = capIndents([block], 100);
    expect(lay([filled]).columnXOffsets).toEqual([0, 40]);
    expect(lay([filled]).totalWidth).toBeCloseTo(100);
    expect(block.tableData!.columnWidths).toEqual([0.2, 0.3]);
    const plain = createTableBlock(1, 3);
    expect(capIndents([plain], 100)[0]).toBe(plain);
  });

  it('should apply user-specified rowHeights as minimum', () => {
    const block = createTableBlock(2, 2);
    block.tableData!.rowHeights = [60, undefined];
    const result = computeTableLayout(block.tableData!, 'test-table', stubCtx(), 200);
    expect(result.rowHeights[0]).toBeGreaterThanOrEqual(60);
    // Row 1 should use content-based height (at least MIN_ROW_HEIGHT = 20)
    expect(result.rowHeights[1]).toBeGreaterThanOrEqual(20);
  });

  it('should not shrink row below content height even with smaller rowHeights', () => {
    const block = createTableBlock(2, 2);
    // Add enough text to make content taller than 5px
    block.tableData!.rows[0].cells[0].blocks[0].inlines = [{ text: 'Hello World Long Text', style: {} }];
    block.tableData!.rowHeights = [5, undefined]; // 5px is less than content
    const result = computeTableLayout(block.tableData!, 'test-table', stubCtx(), 50); // narrow width forces wrapping
    // Row height should be content-based, not 5px
    expect(result.rowHeights[0]).toBeGreaterThan(5);
  });

  it('should grow rows when staggered rowSpan merges redistribute content', () => {
    // 3x3 table with staggered merges:
    //   Col 0: normal row 0, merged rows 1-2
    //   Col 1: merged rows 0-1, normal row 2
    //   Col 2: normal row 0, merged rows 1-2
    const block = createTableBlock(3, 3);
    const td = block.tableData!;

    // (0,1): rowSpan=2, two blocks
    td.rows[0].cells[1].rowSpan = 2;
    td.rows[0].cells[1].blocks = [
      { id: 'b1', type: 'paragraph', inlines: [{ text: '1x2', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } },
      { id: 'b2', type: 'paragraph', inlines: [{ text: '2x2', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } },
    ];
    // (1,1): covered
    td.rows[1].cells[1].colSpan = 0;
    td.rows[1].cells[1].blocks = [{ id: 'b3', type: 'paragraph', inlines: [{ text: '', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }];

    // (1,0): rowSpan=2, two blocks
    td.rows[1].cells[0].rowSpan = 2;
    td.rows[1].cells[0].blocks = [
      { id: 'b4', type: 'paragraph', inlines: [{ text: '2x1', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } },
      { id: 'b5', type: 'paragraph', inlines: [{ text: '3x1', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } },
    ];
    // (2,0): covered
    td.rows[2].cells[0].colSpan = 0;
    td.rows[2].cells[0].blocks = [{ id: 'b6', type: 'paragraph', inlines: [{ text: '', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }];

    // (1,2): rowSpan=2, two blocks
    td.rows[1].cells[2].rowSpan = 2;
    td.rows[1].cells[2].blocks = [
      { id: 'b7', type: 'paragraph', inlines: [{ text: '2x3', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } },
      { id: 'b8', type: 'paragraph', inlines: [{ text: '3x3', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } },
    ];
    // (2,2): covered
    td.rows[2].cells[2].colSpan = 0;
    td.rows[2].cells[2].blocks = [{ id: 'b9', type: 'paragraph', inlines: [{ text: '', style: {} }], style: { ...DEFAULT_BLOCK_STYLE } }];

    const result = computeTableLayout(td, 'test-table', stubCtx(), 300);

    // Every redistributed line must fit within its owner row.
    const mergedCell = result.cells[1][0];
    const padding = td.rows[1].cells[0].style?.padding ?? 4;
    const lineLayouts = computeMergedCellLineLayouts(
      mergedCell.lines,
      1,
      td.rows[1].cells[0].rowSpan ?? 1,
      padding,
      result.rowYOffsets,
      result.rowHeights,
    );

    for (let i = 0; i < mergedCell.lines.length; i++) {
      const { ownerRow, runLineY } = lineLayouts[i];
      const lineBottom =
        runLineY - result.rowYOffsets[ownerRow] + mergedCell.lines[i].height + padding;
      expect(lineBottom).toBeLessThanOrEqual(result.rowHeights[ownerRow]);
    }

    // totalHeight must equal sum of all row heights
    const sumRowHeights = result.rowHeights.reduce((s, h) => s + h, 0);
    expect(result.totalHeight).toBe(sumRowHeights);
  });

  it('shifts runs when cell paragraph has marginLeft', () => {
    const block = createTableBlock(1, 1);
    const cellBlock = block.tableData!.rows[0].cells[0].blocks[0];
    cellBlock.inlines = [{ text: 'Hi', style: {} }];
    cellBlock.style = { ...DEFAULT_BLOCK_STYLE, marginLeft: 36 };
    const result = computeTableLayout(block.tableData!, 'tbl', stubCtx(), 200);
    const firstRun = result.cells[0][0].lines[0].runs[0];
    expect(firstRun.x).toBeGreaterThanOrEqual(36);
  });

  it('honors textIndent on first line of cell paragraph', () => {
    const block = createTableBlock(1, 1);
    const cellBlock = block.tableData!.rows[0].cells[0].blocks[0];
    cellBlock.inlines = [{ text: 'A B', style: {} }];
    cellBlock.style = { ...DEFAULT_BLOCK_STYLE, textIndent: 24 };
    const result = computeTableLayout(block.tableData!, 'tbl', stubCtx(), 200);
    const firstRun = result.cells[0][0].lines[0].runs[0];
    expect(firstRun.x).toBeGreaterThanOrEqual(24);
  });

  it('uses block lineHeight inside cell', () => {
    const baseBlock = createTableBlock(1, 1);
    baseBlock.tableData!.rows[0].cells[0].blocks[0].inlines = [{ text: 'X', style: { fontSize: 10 } }];
    const baseHeight = computeTableLayout(baseBlock.tableData!, 'tbl', stubCtx(), 200)
      .cells[0][0].lines[0].height;

    const tallBlock = createTableBlock(1, 1);
    const tallCell = tallBlock.tableData!.rows[0].cells[0].blocks[0];
    tallCell.inlines = [{ text: 'X', style: { fontSize: 10 } }];
    tallCell.style = { ...DEFAULT_BLOCK_STYLE, lineHeight: 3 };
    const tallHeight = computeTableLayout(tallBlock.tableData!, 'tbl', stubCtx(), 200)
      .cells[0][0].lines[0].height;

    expect(tallHeight).toBeGreaterThan(baseHeight * 1.5);
  });

  it('floors cell paragraph lineHeight at 1.0 to prevent overlap', () => {
    // DOCX's <w:spacing w:line="N" w:lineRule="exact|atLeast"/> can land in
    // block.style.lineHeight as a sub-1.0 multiplier (the import path
    // unconditionally divides line by 240). Honoring it literally collapses
    // each line below the font's natural height, causing characters from
    // adjacent lines to overlap. Clamp to >= 1.0 so text stays legible.
    const block = createTableBlock(1, 1);
    const cellBlock = block.tableData!.rows[0].cells[0].blocks[0];
    cellBlock.inlines = [{ text: 'X', style: { fontSize: 12 } }];
    cellBlock.style = { ...DEFAULT_BLOCK_STYLE, lineHeight: 0.7 };
    const result = computeTableLayout(block.tableData!, 'tbl', stubCtx(), 200);
    const lineHeight = result.cells[0][0].lines[0].height;
    // 12pt -> 16px. At lineHeight 0.7 the raw value is 11.2px (overlap);
    // the floor lifts it back to at least the font's pixel height.
    expect(lineHeight).toBeGreaterThanOrEqual(16);
  });

  it('applies heading defaults to font size inside cell', () => {
    const baseBlock = createTableBlock(1, 1);
    baseBlock.tableData!.rows[0].cells[0].blocks[0].inlines = [{ text: 'Heading', style: {} }];
    const baseHeight = computeTableLayout(baseBlock.tableData!, 'tbl', stubCtx(), 400,
      undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS)
      .cells[0][0].lines[0].height;

    const headingBlock = createTableBlock(1, 1);
    const headingCell = headingBlock.tableData!.rows[0].cells[0].blocks[0];
    headingCell.type = 'heading';
    headingCell.headingLevel = 1;
    headingCell.inlines = [{ text: 'Heading', style: {} }];
    const headingHeight = computeTableLayout(headingBlock.tableData!, 'tbl', stubCtx(), 400,
      undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS)
      .cells[0][0].lines[0].height;

    expect(headingHeight).toBeGreaterThan(baseHeight);
    // And the *leading* resolves from the style too, not from the block's
    // sentinel 1.5 — `table-layout.ts` is the one `assignLineHeights` caller
    // that does not hand it a pre-resolved `BlockSpacing`, so this is the
    // regression guard for that branch. 20pt -> 26.67px, x 1.15 single lines.
    const arial = docsSingleLineMetrics('Arial');
    expect(headingHeight).toBeCloseTo(ptToPx(20) * 1.15 * (arial.above + arial.below), 5);
  });

  /**
   * Step 5d publishes a usable row height, and the geometry *derived from the
   * same line heights* has to be usable with it. A cell height is
   * `lines.reduce((s, l) => s + l.height, 0) + padding * 2` and a line's `y`
   * is the running sum of the heights before it, so one non-finite line height
   * leaves the row finite while the cell and every line in it stay `NaN` —
   * the renderers, the hit-tests and `computeMergedCellLineLayouts` all read
   * those, so a half-repaired row is a blank cell inside a visible row.
   */
  it('publishes finite cell geometry when a line height cannot be measured', () => {
    // Two of the three inputs 5d names, each reaching the sum a different
    // way: an unbanded run size through `getLineMaxFontSizePx`, and an
    // unbanded line-spacing multiple through `assignLineHeights`. (A `NaN`
    // font size is not one of them — `getLineMaxFontSizePx`'s `size > max`
    // is false for it, so it already falls back to the block's own size.)
    const poison = (cellBlock: Block, kind: 'fontSize' | 'lineHeight') => {
      if (kind === 'fontSize') {
        cellBlock.inlines = [{ text: 'X', style: { fontSize: Infinity } }];
      } else {
        cellBlock.inlines = [{ text: 'X', style: {} }];
        cellBlock.style = { ...DEFAULT_BLOCK_STYLE, lineHeight: NaN };
      }
    };

    for (const kind of ['fontSize', 'lineHeight'] as const) {
      const block = createTableBlock(1, 1);
      poison(block.tableData!.rows[0].cells[0].blocks[0], kind);

      const result = computeTableLayout(block.tableData!, 'tbl', stubCtx(), 200);

      expect(Number.isFinite(result.rowHeights[0])).toBe(true);
      expect(Number.isFinite(result.totalHeight)).toBe(true);
      const cell = result.cells[0][0];
      expect(Number.isFinite(cell.height)).toBe(true);
      for (const line of cell.lines) {
        expect(Number.isFinite(line.height)).toBe(true);
        expect(Number.isFinite(line.y)).toBe(true);
      }
      // The row still fits the geometry it publishes: the substitute is
      // derived from the repaired cells the way step 4 derives a healthy one.
      expect(result.rowHeights[0]).toBeGreaterThanOrEqual(cell.height);
    }
  });

  /**
   * The row height 5d publishes is now derived from the repaired cells, so
   * the cell repair may not itself hand back a non-finite height — and line
   * heights that are each finite can still sum past `Number.MAX_VALUE`.
   */
  it('publishes finite cell geometry when the line heights sum past MAX_VALUE', () => {
    const block = createTableBlock(1, 1);
    const cell = block.tableData!.rows[0].cells[0];
    // A multiplier of exactly 1 keeps each line finite (1.5 x 6e307 is
    // already `Infinity`, which the per-line branch would catch instead), so
    // it is the *sum* of the three that overflows.
    cell.blocks = [0, 1, 2].map((i) => ({
      id: `huge${i}`,
      type: 'paragraph' as const,
      style: { ...DEFAULT_BLOCK_STYLE, lineHeight: 1 },
      inlines: [{ text: 'X', style: { fontSize: 6e307 } }],
    }));

    const result = computeTableLayout(block.tableData!, 'tbl', stubCtx(), 200);

    const laidOut = result.cells[0][0];
    expect(laidOut.lines.length).toBeGreaterThan(1);
    expect(Number.isFinite(laidOut.height)).toBe(true);
    expect(Number.isFinite(result.rowHeights[0])).toBe(true);
    expect(Number.isFinite(result.totalHeight)).toBe(true);
    for (const line of laidOut.lines) {
      expect(Number.isFinite(line.height)).toBe(true);
      expect(Number.isFinite(line.y)).toBe(true);
    }
  });

  /**
   * The same poison inside a `rowSpan > 1` cell leaves *every* row height
   * finite — step 4 skips such a cell in its `rowSpan === 1` pass, and its
   * `cell.height > spannedHeight` test is false for `NaN` — so nothing about
   * the row heights reveals that the cell's own geometry is unusable. The
   * repair cannot be conditioned on a broken row height.
   */
  it('publishes finite geometry for a row-spanning cell as well', () => {
    const block = createTableBlock(2, 1);
    const td = block.tableData!;
    td.rows[0].cells[0].rowSpan = 2;
    td.rows[0].cells[0].blocks[0].inlines = [
      { text: 'X', style: { fontSize: Infinity } },
    ];
    td.rows[1].cells[0].blocks[0].inlines = [{ text: 'plain', style: {} }];

    const result = computeTableLayout(td, 'tbl', stubCtx(), 200);

    const cell = result.cells[0][0];
    expect(Number.isFinite(cell.height)).toBe(true);
    for (const line of cell.lines) {
      expect(Number.isFinite(line.height)).toBe(true);
      expect(Number.isFinite(line.y)).toBe(true);
    }
    expect(Number.isFinite(result.totalHeight)).toBe(true);
  });
});
