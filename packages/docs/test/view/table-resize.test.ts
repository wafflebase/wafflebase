import { describe, it, expect } from 'vitest';
import { columnUnit, detectTableBorder, isOverTable } from '../../src/view/table-resize.js';
import { computeTableLayout } from '../../src/view/table-layout.js';
import { createTableBlock } from '../../src/model/types.js';
import { stubMeasurer } from './_stub-measurer.js';

const stubCtx = () => stubMeasurer(7);

function makeLayout() {
  const block = createTableBlock(3, 3);
  block.tableData!.columnWidths = [1 / 3, 1 / 3, 1 / 3];
  return computeTableLayout(block.tableData!, 'tbl', stubCtx(), 300);
}

describe('detectTableBorder', () => {
  it('should detect column border between col 0 and col 1', () => {
    const layout = makeLayout();
    const hit = detectTableBorder(layout, 101, 10);
    expect(hit).not.toBeNull();
    expect(hit!.type).toBe('column');
    expect(hit!.index).toBe(0);
  });

  it('should detect column border between col 1 and col 2', () => {
    const layout = makeLayout();
    const hit = detectTableBorder(layout, 199, 10);
    expect(hit).not.toBeNull();
    expect(hit!.type).toBe('column');
    expect(hit!.index).toBe(1);
  });

  it('should not detect left edge of first column', () => {
    const layout = makeLayout();
    const hit = detectTableBorder(layout, 1, 10);
    expect(hit).toBeNull();
  });

  it('should not detect right edge of last column', () => {
    const layout = makeLayout();
    const hit = detectTableBorder(layout, 299, 10);
    expect(hit).toBeNull();
  });

  it('should detect row border between row 0 and row 1', () => {
    const layout = makeLayout();
    const borderY = layout.rowYOffsets[1];
    const hit = detectTableBorder(layout, 50, borderY + 1);
    expect(hit).not.toBeNull();
    expect(hit!.type).toBe('row');
    expect(hit!.index).toBe(0);
  });

  it('should not detect top edge of first row', () => {
    const layout = makeLayout();
    const hit = detectTableBorder(layout, 50, 1);
    expect(hit).toBeNull();
  });

  it('should detect bottom edge of last row for height adjustment', () => {
    const layout = makeLayout();
    const bottomY = layout.totalHeight;
    const hit = detectTableBorder(layout, 50, bottomY - 1);
    expect(hit).not.toBeNull();
    expect(hit!.type).toBe('row');
    expect(hit!.index).toBe(2);
  });

  it('should return null when not near any border', () => {
    const layout = makeLayout();
    const hit = detectTableBorder(layout, 50, 10);
    expect(hit).toBeNull();
  });

  it('should prioritize column over row at intersection', () => {
    const layout = makeLayout();
    const borderY = layout.rowYOffsets[1];
    const hit = detectTableBorder(layout, 101, borderY + 1);
    expect(hit).not.toBeNull();
    expect(hit!.type).toBe('column');
  });
});

describe('a table narrower than the text, set in from it', () => {
  const block = createTableBlock(1, 2);
  block.tableData!.columnWidths = [0.25, 0.25];
  // Laid out in 400 px: columns of 100, from 60 to 260.
  const layout = computeTableLayout(
    block.tableData!, 'tbl', stubCtx(), 400, undefined, undefined, undefined, undefined, 0, 60,
  );

  it('is hit between its own sides', () => {
    expect([150, 165, 355, 365].map((x) => isOverTable(layout, 100, x))).toEqual([false, true, true, false]);
    expect(detectTableBorder(layout, 160, 5)).toMatchObject({ type: 'column', index: 0 });
  });

  it('turns a drag into ratios of the text width', () => {
    expect(columnUnit(layout, block.tableData!.columnWidths)).toBeCloseTo(400);
    expect((layout.columnPixelWidths[0] + 40) / columnUnit(layout, [0.25, 0.25])).toBeCloseTo(0.35);
    expect(columnUnit(layout, [])).toBe(200);
  });
});
