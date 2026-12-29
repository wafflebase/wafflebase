// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import {
  paginateLayout,
  getPageYOffset,
  getTableOriginYForPageLine,
} from '../../src/view/pagination.js';
import { resolvePositionPixel } from '../../src/view/peer-cursor.js';
import { renderTableContent } from '../../src/view/table-renderer.js';
import { DocCanvas, collectTableRenderRanges } from '../../src/view/doc-canvas.js';
import { isLineInBand, tableBandsBefore, tableExtentOnPage } from '../../src/view/table-geometry.js';
import {
  computeCellLineLayouts,
  computeMergedCellLineLayouts,
} from '../../src/view/table-geometry.js';
import { lineBaselineY, ptToPx } from '../../src/view/theme.js';
import {
  createTableBlock,
  DEFAULT_BLOCK_STYLE,
  DEFAULT_PAGE_SETUP,
  getEffectiveDimensions,
} from '../../src/model/types.js';
import type { Block } from '../../src/model/types.js';
import { stubMeasurer } from './_stub-measurer.js';

/**
 * A merged cell's lines are placed by one helper, `computeCellLineLayouts`,
 * for the painter and for the caret alike. With `cellLayout: 'hwp'` a
 * middle- or bottom-aligned merged cell's rows are not grown for a
 * row-by-row flow, so a caret that flowed row by row landed away from the
 * text the painter centred across the span (and could fall below it).
 */

const FONT_PT = 12;

function para(id: string, text: string): Block {
  return {
    id,
    type: 'paragraph',
    inlines: [{ text, style: { fontSize: FONT_PT } }],
    style: { ...DEFAULT_BLOCK_STYLE, marginBottom: 0 },
  };
}

/**
 * 3×2 table, `cellLayout: 'hwp'`: column 0 is one cell merged over all three
 * rows holding two short lines; column 1 holds three lines per row so the
 * span is much taller than the merged cell's text.
 */
function build(verticalAlign: 'top' | 'middle' | 'bottom') {
  const tableBlock = createTableBlock(3, 2);
  tableBlock.id = 'tbl';
  const td = tableBlock.tableData!;
  td.cellLayout = 'hwp';
  const merged = td.rows[0].cells[0];
  merged.rowSpan = 3;
  merged.style = { ...merged.style, verticalAlign };
  merged.blocks = [para('m1', 'one'), para('m2', 'two')];
  for (const r of [1, 2]) td.rows[r].cells[0].colSpan = 0;
  for (const r of [0, 1, 2]) {
    td.rows[r].cells[1].blocks = [
      para(`r${r}a`, 'a'), para(`r${r}b`, 'b'), para(`r${r}c`, 'c'),
    ];
  }

  const setup = DEFAULT_PAGE_SETUP;
  const { width } = getEffectiveDimensions(setup);
  const contentWidth = width - setup.margins.left - setup.margins.right;
  const measurer = stubMeasurer(7);
  const { layout } = computeLayout(
    [tableBlock], measurer, contentWidth,
    undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS,
  );
  const paginated = paginateLayout(layout, setup);
  return { tableBlock, layout, paginated, measurer };
}

/** Baseline Y the Canvas painter drew each merged-cell line's text at. */
function paintedBaselines(b: ReturnType<typeof build>): Map<string, number> {
  const { tableBlock, layout, paginated } = b;
  const page = paginated.pages[0];
  const pl = page.lines.find((l) => l.blockIndex === 0 && l.lineIndex === 0)!;
  const tl = layout.blocks[0].layoutTable!;
  const tableY = getTableOriginYForPageLine(
    getPageYOffset(paginated, 0), pl, tl.rowYOffsets,
  );
  const calls: Array<[string, number]> = [];
  const ctx = {
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 0,
    textBaseline: 'alphabetic',
    save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(),
    lineTo: vi.fn(), setLineDash: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(),
    drawImage: vi.fn(), rect: vi.fn(), clip: vi.fn(),
    measureText: vi.fn((t: string) => ({ width: t.length * 7 })),
    fillText: vi.fn((t: string, _x: number, y: number) => { calls.push([t, y]); }),
  } as unknown as CanvasRenderingContext2D;
  renderTableContent(ctx, tableBlock.tableData!, tl, 0, tableY);
  return new Map(calls.filter(([t]) => t === 'one' || t === 'two'));
}

/** Where the caret sits at the start of a merged-cell paragraph. */
function caretAt(b: ReturnType<typeof build>, blockId: string) {
  const px = resolvePositionPixel(
    { blockId, offset: 0 }, 'backward', b.paginated, b.layout, b.measurer, 1000,
  );
  expect(px).toBeDefined();
  return px!;
}

function expectCaretOnPaintedLines(b: ReturnType<typeof build>): number[] {
  const painted = paintedBaselines(b);
  const cell = b.layout.blocks[0].layoutTable!.cells[0][0];
  const ys: number[] = [];
  [['m1', 'one'], ['m2', 'two']].forEach(([id, text], li) => {
    const line = cell.lines[li];
    const caret = caretAt(b, id);
    const expected = Math.round(
      lineBaselineY(caret.y, line.height, line.maxFontSizePx ?? ptToPx(FONT_PT), line.baseline),
    );
    expect(painted.get(text)).toBe(expected);
    ys.push(caret.y);
  });
  return ys;
}

describe('merged cell line placement (cellLayout hwp)', () => {
  it.each(['middle', 'bottom'] as const)(
    'puts the caret of a %s-aligned 3-row merged cell on the painted lines',
    (align) => {
      const b = build(align);
      const tl = b.layout.blocks[0].layoutTable!;
      const cell = b.layout.blocks[0].block.tableData!.rows[0].cells[0];
      const lines = tl.cells[0][0].lines;
      const padding = cell.style.padding ?? 4;
      const spanHeight = tl.rowHeights[0] + tl.rowHeights[1] + tl.rowHeights[2];
      const textHeight = lines[0].height + lines[1].height;

      // The shared placement aligns the text once across the whole span.
      const placed = computeCellLineLayouts(
        lines, cell, 0, tl.rowYOffsets, tl.rowHeights,
      );
      const firstTop = align === 'middle'
        ? padding + (spanHeight - padding * 2 - textHeight) / 2
        : spanHeight - padding - textHeight;
      expect(placed[0].runLineY).toBeCloseTo(tl.rowYOffsets[0] + firstTop, 5);
      expect(placed[1].runLineY).toBeCloseTo(placed[0].runLineY + lines[0].height, 5);
      // Every line stays inside the span.
      expect(placed[1].runLineY + lines[1].height)
        .toBeLessThanOrEqual(tl.rowYOffsets[2] + tl.rowHeights[2] - padding + 1e-6);
      // Owner rows follow the line tops.
      for (const ll of placed) {
        const r = ll.ownerRow;
        expect(ll.runLineY).toBeGreaterThanOrEqual(tl.rowYOffsets[r]);
        if (r < 2) expect(ll.runLineY).toBeLessThan(tl.rowYOffsets[r + 1]);
      }

      // Caret (geometry path) and paint agree, and differ from the old
      // row-by-row flow.
      const [y1, y2] = expectCaretOnPaintedLines(b);
      expect(y2 - y1).toBeCloseTo(lines[0].height, 5);
      const flowed = computeMergedCellLineLayouts(
        lines, 0, 3, padding, tl.rowYOffsets, tl.rowHeights,
      );
      expect(placed[0].runLineY).not.toBeCloseTo(flowed[0].runLineY, 1);
    },
  );

  it('runs the lines of a top-aligned merged cell on from its top', () => {
    const b = build('top');
    const tl = b.layout.blocks[0].layoutTable!;
    const cell = b.layout.blocks[0].block.tableData!.rows[0].cells[0];
    const lines = tl.cells[0][0].lines;
    expect(computeCellLineLayouts(lines, cell, 0, tl.rowYOffsets, tl.rowHeights))
      .toEqual(computeMergedCellLineLayouts(
        lines, 0, 3, cell.style.padding ?? 4, tl.rowYOffsets, tl.rowHeights,
      ));
    expectCaretOnPaintedLines(b);
  });

  it('places a single-row cell at padding + line.y when top-aligned', () => {
    const lines = [
      { runs: [], y: 0, height: 10, width: 0 },
      { runs: [], y: 10, height: 12, width: 0 },
    ];
    const placed = computeCellLineLayouts(
      lines, { style: { padding: 3 } }, 1, [0, 30], [30, 40],
    );
    expect(placed).toEqual([
      { ownerRow: 1, runLineY: 33 },
      { ownerRow: 1, runLineY: 43 },
    ]);
    // Middle-aligned: centred in the row.
    const mid = computeCellLineLayouts(
      lines, { style: { padding: 3, verticalAlign: 'middle' } }, 1, [0, 30], [30, 40],
    );
    expect(mid[0].runLineY).toBeCloseTo(30 + 3 + (40 - 6 - 22) / 2, 5);
    // A row of an exact height below its content cuts off the end, not the start.
    for (const verticalAlign of ['middle', 'bottom'] as const) {
      const cut = computeCellLineLayouts(lines, { style: { padding: 3, verticalAlign } }, 1, [0, 30], [30, 12]);
      expect(cut[0].runLineY).toBe(33);
    }
  });
});

/**
 * Real layout and pagination: filler paragraphs, then a 2-row table whose
 * column 0 is one centred cell with one line, over the row boundary.
 */
describe('a merged-cell line over a page break', () => {
  function passes(
    filler: number, rows: [number, number], cantSplit: boolean,
    rowPt = FONT_PT, mergedPt = FONT_PT, mergedLines = 1,
  ) {
    const flat = (id: string, text: string, pt = FONT_PT): Block => {
      const b = para(id, text);
      b.inlines[0].style = { ...b.inlines[0].style, fontSize: pt };
      b.style = { ...b.style, marginTop: 0, marginBottom: 0 };
      return b;
    };
    const table = createTableBlock(2, 2);
    const td = table.tableData!;
    td.cellLayout = 'hwp';
    const merged = td.rows[0].cells[0];
    merged.rowSpan = 2;
    merged.style = { ...merged.style, verticalAlign: 'middle' };
    merged.blocks = Array.from({ length: mergedLines }, (_, i) =>
      flat(`m${i}`, i === mergedLines - 1 ? 'MERGED' : 'above', mergedPt));
    td.rows[1].cells[0].colSpan = 0;
    td.rows.forEach((row, r) => {
      if (cantSplit) row.cantSplit = true;
      row.cells[1].blocks = Array.from({ length: rows[r] }, (_, i) => flat(`r${r}-${i}`, 'a', rowPt));
    });
    const setup = DEFAULT_PAGE_SETUP;
    const { width, height } = getEffectiveDimensions(setup);
    const { layout } = computeLayout(
      [...Array.from({ length: filler }, (_, i) => flat(`f${i}`, 'x')), table],
      stubMeasurer(7), width - setup.margins.left - setup.margins.right,
      undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS,
    );
    const { pages } = paginateLayout(layout, setup);
    const tl = layout.blocks[filler].layoutTable!;
    const line = tl.cells[0][0].lines[mergedLines - 1];
    const placed = computeCellLineLayouts(
      tl.cells[0][0].lines, merged, 0, tl.rowYOffsets, tl.rowHeights,
    )[mergedLines - 1];
    const top = setup.margins.top;
    const bottom = height - setup.margins.bottom;
    // [from, to) of the line, in px from its own top, each pass shows.
    const slices: Array<[number, number]> = [];
    let pageCount = 0;
    pages.forEach((page) => {
      if (page.lines.some((l) => l.blockIndex === filler)) pageCount++;
      collectTableRenderRanges(page, layout, 0, 0, setup.margins, pages).forEach((r) => {
        let hit = false;
        const ctx = {
          save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(),
          lineTo: vi.fn(), setLineDash: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(),
          drawImage: vi.fn(), rect: vi.fn(), clip: vi.fn(),
          measureText: vi.fn(() => ({ width: 7 })),
          fillText: vi.fn((t: string) => { if (t === 'MERGED') hit = true; }),
        } as unknown as CanvasRenderingContext2D;
        renderTableContent(
          ctx, td, tl, 0, r.tableOriginY, r.renderStartRow, r.endRowIndex, r.pageStartRow,
          undefined, undefined, undefined, undefined,
          r.rowSplitOffset, r.rowSplitHeight, undefined, r.earlier,
        );
        if (!hit) return;
        const y = r.tableOriginY + placed.runLineY;
        const clipTop = r.rowSplitOffset === undefined
          ? top
          : r.tableOriginY + tl.rowYOffsets[r.pageStartRow] + r.rowSplitOffset;
        const clipBottom = r.rowSplitOffset === undefined ? bottom : clipTop + r.rowSplitHeight!;
        const from = Math.max(0, clipTop - y);
        const to = Math.min(line.height, clipBottom - y);
        if (to > from + 1e-6) slices.push([from, to]);
      });
    });
    return { slices, height: line.height, pageCount };
  }

  it('shows every pixel, and repeats none that already fit', () => {
    let broken = 0;
    for (let filler = 20; filler < 48; filler++) {
      for (const [rowLines, cantSplit] of [[1, true], [1, false], [2, false], [3, false]] as const) {
        const { slices, height, pageCount } = passes(filler, [rowLines, rowLines], cantSplit);
        const at = `filler ${filler}, ${rowLines} line(s), cantSplit ${cantSplit}`;
        if (pageCount > 1) broken++;
        // Covered from top to bottom...
        let reached = 0;
        for (const [from, to] of slices) {
          expect(from, at).toBeLessThanOrEqual(reached + 1e-6);
          reached = Math.max(reached, to);
        }
        expect(reached, at).toBeCloseTo(height, 5);
        // ...and once a pass showed it whole, no later pass repeats it.
        const whole = slices.findIndex(([f, t]) => f === 0 && t >= height - 1e-6);
        if (whole >= 0) expect(slices.length, at).toBe(whole + 1);
      }
    }
    expect(broken).toBeGreaterThan(3);
  });

  it('counts every earlier pass, not only the split fragment before it', () => {
    // Row 0 is whole with room below it; row 1 then splits, and a tall last
    // line reaches past that fragment although page 1 already showed it.
    let seen = 0;
    for (let filler = 30; filler < 42; filler++) {
      const { slices, height } = passes(filler, [3, 2], false, 8, 24, 3);
      const whole = slices.findIndex(([f, t]) => f === 0 && t >= height - 0.02);
      if (whole < 0) continue;
      seen++;
      expect(slices.length, `filler ${filler}`).toBe(whole + 1);
    }
    expect(seen).toBeGreaterThan(0);
  });
});

/**
 * The bands themselves, on hand-made page lines: the wiring above is only as
 * good as what each kind of pass is said to have shown.
 */
describe('tableBandsBefore', () => {
  const rowYOffsets = [0, 40, 80, 200];
  const pl = (lineIndex: number, y: number, split?: [number, number]) => ({
    blockIndex: 1, lineIndex, y, x: 0, pageIndex: 1, line: {} as never,
    ...(split ? { rowSplitOffset: split[0], rowSplitHeight: split[1] } : {}),
  });
  const pages = [
    { pageIndex: 0, width: 100, height: 300, lines: [pl(0, 100), pl(1, 140), pl(2, 180, [0, 60])] },
    { pageIndex: 1, width: 100, height: 300, lines: [pl(2, 50, [60, 60]), pl(3, 110)] },
  ];

  it('groups unsplit rows, and clips each fragment to its height', () => {
    expect(tableBandsBefore(pages, 1, 1, rowYOffsets, 0, 50)).toEqual([
      { rowEnd: 3, reach: 200 },
      { rowEnd: 3, reach: 140 },
      { rowEnd: 2, reach: 150 },
    ]);
    // A PDF page shows an unsplit pass down to the paper's edge.
    expect(tableBandsBefore(pages, 1, 0, rowYOffsets, 0, 0)[1]).toEqual({ rowEnd: 2, reach: 200 });
  });

  it('stops where no shared cell can reach, and at another block', () => {
    expect(tableBandsBefore(pages, 1, 1, rowYOffsets, 3, 50)).toEqual([]);
    const other = [{ ...pages[0], lines: [{ ...pl(0, 100), blockIndex: 0 }] }, pages[1]];
    expect(tableBandsBefore(other, 1, 0, rowYOffsets, 0, 50)).toEqual([]);
  });
});

describe('tableExtentOnPage', () => {
  it('spans every pass of the table on the page, and no other block', () => {
    const line = (blockIndex: number, lineIndex: number, split?: [number, number]) => ({
      blockIndex, lineIndex, x: 0, y: 0, pageIndex: 1, line: {} as never,
      ...(split ? { rowSplitOffset: split[0], rowSplitHeight: split[1] } : {}),
    });
    const page = {
      pageIndex: 0, width: 100, height: 300,
      lines: [line(0, 5), line(1, 0, [10, 30]), line(1, 1), line(1, 2, [0, 25]), line(2, 0)],
    };
    const table = { rowYOffsets: [0, 40, 80], rowHeights: [40, 40, 90] };
    for (const i of [1, 2, 3]) {
      expect(tableExtentOnPage(page, i, table)).toEqual({ top: 10, bottom: 105 });
    }
  });
});

describe('isLineInBand', () => {
  const inBand = (bottom: number, earlier: Array<{ rowEnd: number; reach: number }>) =>
    isLineInBand(
      { ownerRow: 1, runLineY: 60 }, bottom - 60, { style: { verticalAlign: 'middle' } } as never,
      [0, 40, 80], 2, 3, earlier,
    );

  it('ignores a cut under half a pixel, and passes that never held the line', () => {
    expect(inBand(100.4, [{ rowEnd: 2, reach: 100 }])).toBe(false);
    expect(inBand(100.6, [{ rowEnd: 2, reach: 100 }])).toBe(true);
    // A pass that ended above the line's row did not paint it.
    expect(inBand(100, [{ rowEnd: 1, reach: 500 }])).toBe(true);
  });
});

/** The whole canvas: every layer of the line is painted equally often. */
describe('DocCanvas paints a carried merged-cell line', () => {
  function counts(
    filler: number, rowLines = 3, cantSplit = false, shift = 0,
    ruled: Array<[number, number]> = [],
  ) {
    const flat = (id: string, text: string): Block => {
      const b = para(id, text);
      b.style = { ...b.style, marginTop: 0, marginBottom: 0 };
      return b;
    };
    const table = createTableBlock(2, 2);
    const td = table.tableData!;
    td.cellLayout = 'hwp';
    const merged = td.rows[0].cells[0];
    merged.rowSpan = 2;
    merged.style = { ...merged.style, verticalAlign: 'middle' };
    const item = flat('m', 'MERGED');
    item.type = 'list-item';
    item.listKind = 'unordered';
    item.listLevel = 0;
    item.inlines[0].style = { ...item.inlines[0].style, backgroundColor: '#12ab34' };
    merged.blocks = [item];
    td.rows[1].cells[0].colSpan = 0;
    td.rows.forEach((row, r) => {
      if (cantSplit) row.cantSplit = true;
      row.cells[1].blocks = Array.from({ length: rowLines }, (_, i) => flat(`r${r}-${i}`, 'a'));
    });
    const { width } = getEffectiveDimensions(DEFAULT_PAGE_SETUP);
    const { left, right } = DEFAULT_PAGE_SETUP.margins;
    const fillers = Array.from({ length: filler }, (_, i) => flat(`f${i}`, 'x'));
    fillers[0].style.marginBottom = shift;
    const { layout } = computeLayout(
      [...fillers, table],
      stubMeasurer(7), width - left - right,
      undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS,
    );
    const n = { text: 0, marker: 0, background: 0 };
    let moved = [0, 0];
    const target: Record<string, unknown> = {
      measureText: () => ({ width: 7 }),
      fillText: (t: string) => { if (t === 'MERGED') n.text++; if (t === '●') n.marker++; },
      fillRect: () => { if (target.fillStyle === '#12ab34') n.background++; },
      moveTo: (x: number, y: number) => { moved = [x, y]; },
      lineTo: (x: number, y: number) => {
        if (y === moved[1] && x > moved[0]) ruled.push([Math.round(moved[0]), Math.round(y)]);
      },
    };
    const ctx = new Proxy(target, { get: (o, k: string) => (k in o ? o[k] : () => {}) });
    const canvas = document.createElement('canvas');
    (canvas as unknown as { getContext: () => unknown }).getContext = () => ctx;
    new DocCanvas(canvas).render(
      paginateLayout(layout, DEFAULT_PAGE_SETUP), 0, 1000, 5000,
      undefined, undefined, true, undefined, undefined, layout,
    );
    return n;
  }

  it('once when it fits, and in every layer again when it was cut', () => {
    expect(counts(35)).toEqual({ text: 1, marker: 1, background: 1 });
    const cut = counts(38);
    expect(cut.text).toBeGreaterThan(1);
    expect(cut).toEqual({ text: cut.text, marker: cut.text, background: cut.text });
    // Whole rows, cut only by the end of the content area.
    let cutByPage = 0;
    for (let shift = 0; shift < 80; shift += 3) {
      const n = counts(39, 1, true, shift);
      expect(n, `shift ${shift}`).toEqual({ text: n.text, marker: n.text, background: n.text });
      if (n.text > 1) cutByPage++;
    }
    expect(cutByPage).toBeGreaterThan(0);
  });

  it('rules the merged cell off at the page break only', () => {
    const ruled: Array<[number, number]> = [];
    counts(35, 3, false, 0, ruled);
    const x = Math.min(...ruled.map(([left]) => left));
    // Two pages, a top and a bottom on each; none where row 1 splits.
    expect(new Set(ruled.filter(([left]) => left === x).map(([, y]) => y)).size).toBe(4);
  });
});
