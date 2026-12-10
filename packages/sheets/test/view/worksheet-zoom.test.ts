import { describe, expect, it, vi } from 'vitest';
import { Worksheet } from '../../src/view/worksheet';
import { RowHeaderWidth } from '../../src/view/layout';

type ZoomAnchor = { clientX: number; clientY: number };

const setZoom = (
  Worksheet.prototype as unknown as {
    setZoom(level: number, anchor?: ZoomAnchor): void;
  }
).setZoom;

const onZoomChange = (
  Worksheet.prototype as unknown as {
    onZoomChange(cb: (zoom: number) => void): () => void;
  }
).onZoomChange;

const resolveCellInputLayout = (
  Worksheet.prototype as unknown as {
    resolveCellInputLayout(ref: { r: number; c: number }): {
      left: number;
      top: number;
      pinned: boolean;
    };
  }
).resolveCellInputLayout;

/**
 * A hand-built context, like `worksheet-cellinput-position.test.ts`: the zoom
 * path reads the viewport, the scroll and the frozen bands and then hands
 * off to the overlay and render passes, which are spies here.
 */
function makeContext(
  opts: {
    zoom?: number;
    scroll?: { left: number; top: number };
    frozen?: { cols: boolean; rows: boolean };
  } = {},
) {
  const order: string[] = [];
  let scroll = opts.scroll ?? { left: 0, top: 0 };
  const ctx = {
    zoom: opts.zoom ?? 1,
    zoomChangeCallbacks: [] as Array<(zoom: number) => void>,
    viewport: { left: 100, top: 50, width: 800, height: 600 },
    get scroll(): { left: number; top: number } {
      return scroll;
    },
    set scroll(next: { left?: number; top?: number }) {
      order.push('scroll');
      scroll = {
        left: next.left ?? scroll.left,
        top: next.top ?? scroll.top,
      };
    },
    inFrozenPanes: vi.fn(() => opts.frozen ?? { cols: false, rows: false }),
    cellInput: { setZoom: vi.fn(() => order.push('cellInput')) },
    syncScrollExtent: vi.fn(() => order.push('extent')),
    hideFilterPanel: vi.fn(),
    hideValidationTooltip: vi.fn(),
    resetLinkHover: vi.fn(),
    repositionCellPopovers: vi.fn(() => order.push('popovers')),
    updateCellInputPosition: vi.fn(() => order.push('cellInputPosition')),
    render: vi.fn(() => order.push('render')),
  };
  return { ctx, order };
}

describe('Worksheet.setZoom', () => {
  it('clamps to the sheet range and keeps the scroll without an anchor', () => {
    const { ctx, order } = makeContext({ scroll: { left: 300, top: 200 } });
    setZoom.call(ctx as never, 5);
    expect(ctx.zoom).toBe(2);
    expect(ctx.scroll).toEqual({ left: 300, top: 200 });
    // Rewritten unchanged once the range is resized (see the remap case).
    expect(order.indexOf('extent')).toBeLessThan(order.indexOf('scroll'));
    expect(ctx.cellInput.setZoom).toHaveBeenCalledWith(2);
    expect(ctx.render).toHaveBeenCalledTimes(1);
  });

  it('holds the top-left cell when the new extent remaps the scroll', () => {
    // Past `GridContainer`'s 10M px cap (a default 1M-row sheet) the
    // logical scroll is the physical one times `logicalMax / physicalMax`,
    // and `logicalMax` changes with the zoom. Model that ratio here.
    let ratio = 2;
    let physical = { left: 150, top: 100 };
    const { ctx } = makeContext();
    Object.defineProperty(ctx, 'scroll', {
      get: () => ({ left: physical.left * ratio, top: physical.top * ratio }),
      set: (next: { left?: number; top?: number }) => {
        physical = {
          left: next.left !== undefined ? next.left / ratio : physical.left,
          top: next.top !== undefined ? next.top / ratio : physical.top,
        };
      },
    });
    ctx.syncScrollExtent = vi.fn(() => {
      ratio = 2.5;
      return 0;
    });
    setZoom.call(ctx as never, 0.5);
    expect(ctx.scroll).toEqual({ left: 300, top: 200 });
  });

  it('keeps the cell under the anchor fixed', () => {
    const { ctx } = makeContext({ scroll: { left: 300, top: 200 } });
    // 400px right of and 250px below the viewport's corner.
    setZoom.call(ctx as never, 2, { clientX: 500, clientY: 300 });
    // sheet = offset / zoom + scroll must not move.
    expect(400 / 2 + ctx.scroll.left).toBe(400 / 1 + 300);
    expect(250 / 2 + ctx.scroll.top).toBe(250 / 1 + 200);
  });

  it('sizes the scroll area for the new zoom before moving the scroll', () => {
    const { ctx, order } = makeContext({ scroll: { left: 300, top: 200 } });
    setZoom.call(ctx as never, 0.5, { clientX: 500, clientY: 300 });
    // Writing the scroll first would clamp it to the old zoom's range.
    expect(order.indexOf('extent')).toBeLessThan(order.indexOf('scroll'));
    expect(order.indexOf('cellInput')).toBeLessThan(
      order.indexOf('cellInputPosition'),
    );
  });

  it('leaves a frozen axis unscrolled', () => {
    const { ctx } = makeContext({
      scroll: { left: 300, top: 200 },
      frozen: { cols: true, rows: false },
    });
    setZoom.call(ctx as never, 2, { clientX: 150, clientY: 300 });
    expect(ctx.scroll.left).toBe(300);
    expect(ctx.scroll.top).toBe(250 / 1 + 200 - 250 / 2);
  });

  it('moves the overlays with the grid', () => {
    const { ctx } = makeContext();
    setZoom.call(ctx as never, 1.5);
    expect(ctx.repositionCellPopovers).toHaveBeenCalledTimes(1);
    expect(ctx.updateCellInputPosition).toHaveBeenCalledTimes(1);
    expect(ctx.resetLinkHover).toHaveBeenCalledTimes(1);
    expect(ctx.hideFilterPanel).toHaveBeenCalledTimes(1);
  });

  it('notifies zoom listeners once per change', () => {
    const { ctx } = makeContext();
    const seen: number[] = [];
    const off = onZoomChange.call(ctx as never, (z) => seen.push(z));
    setZoom.call(ctx as never, 1.5);
    setZoom.call(ctx as never, 1.5);
    setZoom.call(ctx as never, Number.NaN);
    expect(seen).toEqual([1.5]);
    off();
    setZoom.call(ctx as never, 1);
    expect(seen).toEqual([1.5]);
    expect(ctx.zoom).toBe(1);
  });
});

describe('Worksheet cell input at zoom', () => {
  it('pins an offscreen editor past the zoomed headers', () => {
    const ctx = {
      zoom: 2,
      getCellInputRect: vi
        .fn()
        .mockReturnValue({ left: -500, top: -300, width: 200, height: 46 }),
      viewport: { left: 0, top: 0, width: 800, height: 600 },
    };
    const layout = resolveCellInputLayout.call(ctx as never, { r: 1, c: 1 });
    expect(layout.pinned).toBe(true);
    // The row header is RowHeaderWidth wide in sheet px, twice that on screen.
    expect(layout.left).toBeGreaterThanOrEqual(RowHeaderWidth * 2);
  });
});
