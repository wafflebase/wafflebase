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

  it('paints a line straddling the page break on both pages', () => {
    const b = build('middle');
    const tl = b.layout.blocks[0].layoutTable!;
    const td = b.tableBlock.tableData!;
    const line = tl.cells[0][0].lines[0];
    // Move the row 0/1 boundary into the middle of the first line.
    const top = computeCellLineLayouts(
      tl.cells[0][0].lines, td.rows[0].cells[0], 0, tl.rowYOffsets, tl.rowHeights,
    )[0].runLineY;
    const boundary = top + line.height / 2;
    const end = tl.rowYOffsets[2];
    tl.rowYOffsets[1] = boundary;
    tl.rowHeights[0] = boundary;
    tl.rowHeights[1] = end - boundary;
    const paint = (start: number, rowEnd: number) => {
      const texts: string[] = [];
      const ctx = {
        save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(),
        lineTo: vi.fn(), setLineDash: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(),
        drawImage: vi.fn(), rect: vi.fn(), clip: vi.fn(),
        measureText: vi.fn(() => ({ width: 7 })),
        fillText: vi.fn((t: string) => { texts.push(t); }),
      } as unknown as CanvasRenderingContext2D;
      renderTableContent(ctx, td, tl, 0, 0, 0, rowEnd, start);
      return texts.filter((t) => t === 'one' || t === 'two');
    };
    // The canvas clips at the break, so each page shows its slice of 'one'.
    expect(paint(0, 1)).toEqual(['one']);
    expect(paint(1, 3)).toEqual(['one', 'two']);
  });

  it('keeps a top-aligned merged cell on the row-by-row flow', () => {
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
  });
});
