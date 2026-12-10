import { describe, expect, it, vi } from 'vitest';
import { Worksheet } from '../../src/view/worksheet';
import { DimensionIndex } from '../../src/model/worksheet/dimensions';
import { DefaultCellHeight, RowHeaderWidth } from '../../src/view/layout';

/**
 * `syncScrollExtent` is what makes a zoomed sheet scrollable to its edges.
 * The scroll offset is in sheet px (`sheet = offset / zoom + scroll`), so
 * the spacer must let the scroll reach `content - viewport / zoom`: at the
 * end of the scroll, the last column's right edge meets the viewport's
 * right edge. Before, 50% stranded the second half of the sheet and 200%
 * scrolled into blank space past the end.
 */
const proto = Worksheet.prototype as unknown as {
  syncScrollExtent(this: unknown): void;
};
const gridSize = Object.getOwnPropertyDescriptor(Worksheet.prototype, 'gridSize')!.get!;

const ColWidth = 100;
const RowHeight = 21;
const VIEW = { left: 0, top: 0, width: 800, height: 600 };

function run(zoom: number, columns: number, rows: number) {
  const updateDummySize = vi.fn();
  const ctx = {
    zoom,
    viewport: VIEW,
    colDim: new DimensionIndex(ColWidth),
    rowDim: new DimensionIndex(RowHeight),
    sheet: { getDimension: () => ({ columns, rows }) },
    gridContainer: { updateDummySize },
  };
  Object.defineProperty(ctx, 'gridSize', { get: gridSize });
  proto.syncScrollExtent.call(ctx);
  expect(updateDummySize).toHaveBeenCalledTimes(1);
  const [width, height] = updateDummySize.mock.calls[0] as [number, number];
  return {
    width,
    height,
    contentW: columns * ColWidth + RowHeaderWidth,
    contentH: rows * RowHeight + DefaultCellHeight,
  };
}

describe('Worksheet.syncScrollExtent', () => {
  it.each([2, 1, 0.5])('lets the scroll reach exactly the last cell at %sx', (zoom) => {
    const { width, height, contentW, contentH } = run(zoom, 52, 1000);
    // Max scroll is spacer - viewport; the right / bottom edge then shown is
    // that scroll plus the viewport in sheet px.
    expect(width - VIEW.width + VIEW.width / zoom).toBeCloseTo(contentW, 6);
    expect(height - VIEW.height + VIEW.height / zoom).toBeCloseTo(contentH, 6);
  });

  it('sizes a sheet that fits to its zoomed size, so nothing scrolls', () => {
    const { width, height, contentW, contentH } = run(0.5, 5, 10);
    expect(width).toBe(contentW * 0.5);
    expect(height).toBe(contentH * 0.5);
    expect(width).toBeLessThanOrEqual(VIEW.width);
  });
});
