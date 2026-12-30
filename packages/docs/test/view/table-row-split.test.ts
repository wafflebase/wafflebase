import { describe, it, expect } from 'vitest';
import { computeTableLayout, findRowSplitHeight } from '../../src/view/table-layout.js';
import { createTableBlock, DEFAULT_PAGE_SETUP, getEffectiveDimensions, DEFAULT_BLOCK_STYLE } from '../../src/model/types.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { paginateLayout } from '../../src/view/pagination.js';
import { collectTableRenderRanges } from '../../src/view/doc-canvas.js';
import { stubMeasurer } from './_stub-measurer.js';

const stubCtx = () => stubMeasurer(7);

describe('findRowSplitHeight', () => {
  it('returns safe split height for a single-cell row', () => {
    const block = createTableBlock(1, 1);
    const td = block.tableData!;
    td.rows[0].cells[0].blocks[0].inlines = [
      { text: 'Line 1 text here', style: {} },
      { text: ' and more text', style: {} },
    ];
    const ctx = stubCtx();
    const layout = computeTableLayout(td, 'tbl', ctx, 200);
    const splitH = findRowSplitHeight(layout, 0, 100);

    // Should find a split point within available height
    expect(splitH).toBeGreaterThan(0);
    expect(splitH).toBeLessThanOrEqual(100);
  });

  it('ends below the lines of a middle- or bottom-aligned cell where they are drawn', () => {
    const splitAt = (verticalAlign: 'top' | 'middle' | 'bottom', available: number) => {
      const td = createTableBlock(1, 1).tableData!;
      const [cell] = td.rows[0].cells;
      cell.style.verticalAlign = verticalAlign;
      cell.blocks[0].inlines = [{ text: 'a\nb\nc', style: {} }];
      const lines = computeTableLayout(td, 'tbl', stubCtx(), 200);
      td.rowHeights = [lines.rowHeights[0] + 40];
      return findRowSplitHeight(computeTableLayout(td, 'tbl', stubCtx(), 200), 0, available, td);
    };
    const top = splitAt('top', 60);
    expect(top).toBeGreaterThan(0);
    expect(splitAt('middle', 80)).toBeCloseTo(top + 20, 5);
    expect(splitAt('bottom', 100)).toBeCloseTo(top + 40, 5);
  });

  it('returns 0 for out-of-bounds row index', () => {
    const block = createTableBlock(1, 1);
    const td = block.tableData!;
    td.rows[0].cells[0].blocks[0].inlines = [{ text: 'hello', style: {} }];
    const ctx = stubCtx();
    const layout = computeTableLayout(td, 'tbl', ctx, 200);
    expect(findRowSplitHeight(layout, 5, 100)).toBe(0);
  });

  it('handles multi-column rows with different line heights', () => {
    const block = createTableBlock(1, 2);
    const td = block.tableData!;
    td.rows[0].cells[0].blocks[0].inlines = [{ text: 'A', style: {} }];
    td.rows[0].cells[1].blocks[0].inlines = [{ text: 'B', style: {} }];
    const ctx = stubCtx();
    const layout = computeTableLayout(td, 'tbl', ctx, 200);
    const splitH = findRowSplitHeight(layout, 0, 100);

    // Should return a safe height (min of per-cell breakpoints)
    expect(splitH).toBeGreaterThanOrEqual(0);
  });

  it('returns 0 when no line fits in available height', () => {
    const block = createTableBlock(1, 1);
    const td = block.tableData!;
    td.rows[0].cells[0].blocks[0].inlines = [{ text: 'hello', style: {} }];
    const ctx = stubCtx();
    const layout = computeTableLayout(td, 'tbl', ctx, 200);
    // Available height smaller than padding + first line
    const splitH = findRowSplitHeight(layout, 0, 1);
    expect(splitH).toBe(0);
  });
});

describe('paginateLayout — row splitting', () => {
  const stubCtxWide = () => stubMeasurer(7);

  it('splits a tall single-row table across pages', () => {
    // DEFAULT_PAGE_SETUP: 1056px tall, 96px top/bottom margins → 864px content height
    const setup = DEFAULT_PAGE_SETUP;
    const { width, height: pageHeight } = getEffectiveDimensions(setup);
    const contentHeight = pageHeight - setup.margins.top - setup.margins.bottom;
    const contentWidth = width - setup.margins.left - setup.margins.right;

    // Build a 1×1 table whose single cell has enough paragraph blocks to
    // exceed one page's content height (each paragraph ~24px → need > 36 paragraphs)
    const tableBlock = createTableBlock(1, 1);
    const td = tableBlock.tableData!;
    const cell = td.rows[0].cells[0];

    // Add 40 paragraph blocks (each will produce ~24px lines at 7px/char width)
    cell.blocks = [];
    for (let i = 0; i < 40; i++) {
      cell.blocks.push({
        id: `p${i}`,
        type: 'paragraph',
        inlines: [{ text: `Paragraph line number ${i} with some text content`, style: {} }],
        style: { alignment: 'left', lineHeight: 1.5, marginTop: 0, marginBottom: 8, textIndent: 0, marginLeft: 0 },
      });
    }

    const ctx = stubCtxWide();
    const { layout } = computeLayout([tableBlock], ctx, contentWidth);
    const result = paginateLayout(layout, setup);

    // Should span at least 2 pages due to tall row
    expect(result.pages.length).toBeGreaterThanOrEqual(2);

    // First page must have at least one PageLine for the row with rowSplitOffset === 0
    const firstPageLines = result.pages[0].lines.filter(
      (pl) => pl.rowSplitOffset !== undefined,
    );
    expect(firstPageLines.length).toBeGreaterThan(0);
    const firstFragment = firstPageLines[0];
    expect(firstFragment.rowSplitOffset).toBe(0);
    expect(firstFragment.rowSplitHeight).toBeDefined();
    expect(firstFragment.rowSplitHeight).toBeGreaterThan(0);
    expect(firstFragment.rowSplitHeight).toBeLessThanOrEqual(contentHeight);

    // Second page must have a PageLine for the same row with rowSplitOffset > 0
    const secondPageLines = result.pages[1].lines.filter(
      (pl) => pl.rowSplitOffset !== undefined && pl.rowSplitOffset > 0,
    );
    expect(secondPageLines.length).toBeGreaterThan(0);
  });

  // The fragment loop's termination claim (`pagination.ts`, and §1.5 of
  // `tables/docs-table-row-splitting.md`) has two halves, and this is the
  // *other* one: "a `contentHeight` too small to make progress".
  // `paginateLayout` is handed a `PageSetup` by its caller, and only the
  // callers that route through `resolvePageSetup` are guaranteed to leave a
  // usable content box. Here the page budget is negative (100 px tall,
  // 200 px margins), so a row must be placed once and the loop must stop
  // rather than walk `consumed` backwards forever.
  //
  // Deliberately *not* the bound's own test: a negative budget takes the
  // `fragHeight = remaining` default and never reaches `MAX_ROW_PAGE_SPAN`,
  // which is why review found it non-discriminating for the bound. The case
  // is kept because nothing else covers this half. What it does discriminate
  // are the two guards that handle a non-positive page budget — the
  // `pageAvail > 0` condition and the `fragHeight > 0` floor below it: with
  // both removed this row is split into 200 fragments instead of one
  // (verified), the bound being all that stops it walking `consumed`
  // backwards forever.
  it('terminates on a page setup that leaves no content height', () => {
    const setup = {
      paperSize: { name: 'Tiny', width: 816, height: 100 },
      orientation: 'portrait' as const,
      margins: { top: 200, bottom: 200, left: 96, right: 96 },
    };
    const tableBlock = createTableBlock(2, 1);
    const td = tableBlock.tableData!;
    td.rows[0].cells[0].blocks[0].inlines = [{ text: 'first row', style: {} }];
    td.rows[1].cells[0].blocks[0].inlines = [{ text: 'second row', style: {} }];

    const { layout } = computeLayout([tableBlock], stubCtxWide(), 600);
    const result = paginateLayout(layout, setup);
    const rowHeights = layout.blocks[0].layoutTable!.rowHeights;

    // Every row is placed exactly once, at the height the layout published.
    for (const ri of [0, 1]) {
      const fragments = result.pages
        .flatMap((p) => p.lines)
        .filter((pl) => pl.lineIndex === ri);
      expect(fragments).toHaveLength(1);
      expect(fragments[0].line.height).toBe(rowHeights[ri]);
    }
  });

  // A row height no number of pages can hold is what `MAX_ROW_PAGE_SPAN`
  // exists for: `computeTableLayout` derives a row's height from its cells'
  // *content*, so one poisoned `fontSize` or `lineHeight` publishes a height
  // asking for a million pages — a `PageLine` allocated per page. The layout's
  // height is set directly here because reaching it through content would mean
  // measuring ~18,000 lines.
  it('bounds a row no number of pages can hold at MAX_ROW_PAGE_SPAN fragments', () => {
    const setup = DEFAULT_PAGE_SETUP;
    const { width, height: pageHeight } = getEffectiveDimensions(setup);
    const contentHeight = pageHeight - setup.margins.top - setup.margins.bottom;
    const contentWidth = width - setup.margins.left - setup.margins.right;

    const tableBlock = createTableBlock(1, 1);
    tableBlock.tableData!.rows[0].cells[0].blocks[0].inlines = [
      { text: 'poisoned row', style: {} },
    ];
    const { layout } = computeLayout([tableBlock], stubCtxWide(), contentWidth);
    const tl = layout.blocks[0].layoutTable!;
    // 500 pages' worth — well past the 200-fragment bound.
    tl.rowHeights[0] = contentHeight * 500;

    const result = paginateLayout(layout, setup);
    const fragments = result.pages
      .flatMap((p) => p.lines)
      .filter((pl) => pl.lineIndex === 0);

    // Exactly `MAX_ROW_PAGE_SPAN` (200): the last fragment a row is allowed
    // takes everything left, so the loop terminates for any height.
    expect(fragments).toHaveLength(200);
    // ...and the fragments still sum to the height the layout published, so
    // the renderers, hit-tests and selection math agree with the paginator.
    const total = fragments.reduce(
      (sum, pl) => sum + (pl.rowSplitHeight ?? pl.line.height),
      0,
    );
    expect(total).toBe(tl.rowHeights[0]);
  });
});

describe('collectTableRenderRanges — split fragment + follow-up rows', () => {
  // Regression for the case where a split fragment lands as the first
  // PageLine on a page and is followed by additional non-split rows of
  // the same table block. Prior to the fix, the dedup logic skipped the
  // follow-up rows because they shared the same blockIndex as the split
  // fragment, leaving them invisible (no borders, no cell text).
  it('emits a separate range for non-split rows that follow a split fragment', () => {
    const setup = DEFAULT_PAGE_SETUP;
    const { width, height: pageHeight } = getEffectiveDimensions(setup);
    const contentWidth = width - setup.margins.left - setup.margins.right;
    const contentHeight = pageHeight - setup.margins.top - setup.margins.bottom;

    // Build a 1×1 table with three rows. Row 0 is tall enough to span
    // two pages; rows 1 and 2 are short and land on the second page
    // right after the split-fragment continuation of row 0.
    const tableBlock = createTableBlock(3, 1);
    const td = tableBlock.tableData!;

    // Row 0: many paragraphs to force a split. 60 ≈ 1.5 pages worth
    // of paragraphs at ~24px each on the default page setup (864px
    // content height), which forces row 0 across two pages with rows
    // 1+2 landing on the continuation page right after the split
    // fragment — the exact PageLine arrangement that triggers the bug.
    const r0Cell = td.rows[0].cells[0];
    r0Cell.blocks = [];
    for (let i = 0; i < 60; i++) {
      r0Cell.blocks.push({
        id: `r0p${i}`,
        type: 'paragraph',
        inlines: [{ text: `Row0 paragraph ${i} with text content`, style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      });
    }
    // Row 1 + row 2: single short paragraph each.
    td.rows[1].cells[0].blocks[0].inlines = [{ text: 'Row 1 marker', style: {} }];
    td.rows[2].cells[0].blocks[0].inlines = [{ text: 'Row 2 marker', style: {} }];

    const ctx = stubMeasurer(7);

    const { layout } = computeLayout([tableBlock], ctx, contentWidth);
    const paginated = paginateLayout(layout, setup);

    // Find the page where the split continuation lands. It is the first
    // page that has a PageLine with rowSplitOffset > 0.
    const continuationPageIndex = paginated.pages.findIndex((p) =>
      p.lines.some((pl) => pl.rowSplitOffset !== undefined && pl.rowSplitOffset > 0),
    );
    expect(continuationPageIndex).toBeGreaterThan(0);

    const contPage = paginated.pages[continuationPageIndex];

    // Sanity: that page should also contain rows 1 and 2 (they are
    // short enough to fit after the row-0 continuation fragment).
    const lineIndices = contPage.lines.map((pl) => pl.lineIndex);
    expect(lineIndices).toContain(0); // row 0 continuation
    expect(lineIndices).toContain(1);
    expect(lineIndices).toContain(2);

    // The first PL on that page must be the split fragment of row 0.
    expect(contPage.lines[0].lineIndex).toBe(0);
    expect(contPage.lines[0].rowSplitOffset).toBeGreaterThan(0);

    const ranges = collectTableRenderRanges(
      contPage,
      layout,
      0,
      contentHeight,
      setup.margins,
    );

    // Expect exactly two ranges for this single table block on this
    // page: one clipped split-fragment range (row 0) and one regular
    // range that covers rows 1..2. Asserting an exact count rejects
    // future regressions that produce extra (duplicate) ranges.
    const rangesForBlock = ranges.filter((r) => r.layoutBlock.block === tableBlock);
    expect(rangesForBlock.length).toBe(2);

    const splitRange = rangesForBlock.find((r) => r.rowSplitOffset !== undefined);
    expect(splitRange).toBeDefined();
    expect(splitRange!.pageStartRow).toBe(0);
    expect(splitRange!.endRowIndex).toBe(1);

    const followUp = rangesForBlock.find(
      (r) => r.rowSplitOffset === undefined && r.pageStartRow >= 1,
    );
    expect(followUp).toBeDefined();
    expect(followUp!.pageStartRow).toBe(1);
    // Sweep should cover row 2 as well.
    expect(followUp!.endRowIndex).toBe(3);
  });

  // Two fragments can add up to a hair less than the row; the rest is no
  // third fragment, which would open a page of its own.
  it('never opens a page for a rounding remainder', () => {
    const { width } = getEffectiveDimensions(DEFAULT_PAGE_SETUP);
    const { left, right } = DEFAULT_PAGE_SETUP.margins;
    for (let i = 0; i < 200; i++) {
      const table = createTableBlock(2, 1);
      table.tableData!.rowHeights = [750, 700 + i / 3];
      // Lines of a fractional height, so the first fragment ends at one.
      const [line] = table.tableData!.rows[1].cells[0].blocks;
      line.style = { ...line.style, lineHeightPt: 10 + i / 7 };
      table.tableData!.rows[1].cells[0].blocks = Array.from({ length: 12 }, (_, n) => ({ ...line, id: `l${n}` }));
      const { layout } = computeLayout([table], stubMeasurer(7), width - left - right);
      expect(paginateLayout(layout, DEFAULT_PAGE_SETUP).pages).toHaveLength(2);
    }
  });

  // The columns end a line together at 10 only; 40 would cut the second one's
  // third line. The row fits an empty page, so nothing has to be cut.
  it('cuts no line of a row that fits an empty page', () => {
    const { width, height } = getEffectiveDimensions(DEFAULT_PAGE_SETUP);
    const { top, bottom, left, right } = DEFAULT_PAGE_SETUP.margins;
    const block = createTableBlock(2, 2);
    const { rows } = block.tableData!;
    block.tableData!.rowHeights = [height - top - bottom - 50, undefined];
    const column = (heights: number[], before: number[]) => heights.map((px, n) => ({
      ...rows[1].cells[0].blocks[0], id: `${px}-${n}-${before[n]}`,
      style: { ...DEFAULT_BLOCK_STYLE, lineHeightPt: px * 0.75, marginTop: before[n], marginBottom: 0,
        authoredMarginTop: true, authoredMarginBottom: true },
    }));
    rows[1].cells[0].blocks = column([10, 20, 20], [0, 10, 0]);
    rows[1].cells[1].blocks = column([10, 20, 20, 20], [0, 0, 0, 0]);
    for (const cell of rows[1].cells) cell.style.paddingY = 0;
    block.tableData!.cellLayout = 'word';
    const { layout } = computeLayout(
      [block], stubMeasurer(7), width - left - right, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS,
    );
    const parts = paginateLayout(layout, DEFAULT_PAGE_SETUP).pages
      .flatMap((page) => page.lines).filter((pl) => pl.lineIndex === 1);
    expect(parts.map((pl) => [pl.rowSplitOffset, pl.rowSplitHeight])).toEqual([[0, 10], [10, 60]]);
  });
});
