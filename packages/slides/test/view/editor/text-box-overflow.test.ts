// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import '../../../src/view/canvas/test-canvas-env';
import type { Block } from '@wafflebase/docs';
import { mountSlidesTextBox } from '../../../src/view/editor/text-box-editor';

/**
 * `overflowBounds` mounts a LARGER editing canvas with the box positioned
 * `left`/`top` px inside it, so text that overflows a fixed box (shape /
 * table cell) is painted live in every direction — matching the committed
 * slide renderer (which clips only at the slide edge). The interactive box
 * stays frame-sized: the container keeps its size + mouse listeners, and
 * the enlarged canvas is `pointer-events: none` so clicks past the box
 * still fall through to commit-outside.
 */
function block(text: string): Block {
  return {
    id: 'b1', type: 'paragraph',
    inlines: [{ text, style: {} }],
    style: {},
  } as Block;
}

describe('mountSlidesTextBox overflow paint surface', () => {
  let overlay: HTMLDivElement;
  beforeEach(() => {
    document.body.innerHTML = '';
    overlay = document.createElement('div');
    overlay.style.position = 'absolute';
    document.body.appendChild(overlay);
  });

  const FRAME = { x: 200, y: 150, w: 100, h: 80, rotation: 0 };

  it('mounts a full-slide canvas offset so the box content lands at the origin', () => {
    const tb = mountSlidesTextBox({
      overlay,
      frame: FRAME,
      scale: 1,
      blocks: [block('Long overflowing text')],
      onCommit: (): void => {},
      onCancel: (): void => {},
      // Full slide rect the editor passes for a box at (200,150).
      overflowBounds: { left: 200, top: 150, width: 1920, height: 1080 },
    });

    const canvas = tb.container.querySelector('canvas')!;
    // Canvas spans the whole slide (logical * scale).
    expect(canvas.style.width).toBe('1920px');
    expect(canvas.style.height).toBe('1080px');
    // Positioned so the box sits left/top px inside it — extends up/left
    // (and down/right) of the box for overflow in every direction.
    expect(canvas.style.position).toBe('absolute');
    expect(canvas.style.left).toBe('-200px');
    expect(canvas.style.top).toBe('-150px');
    // Clicks over the overflow region must fall through to the slide.
    expect(canvas.style.pointerEvents).toBe('none');
    // The interactive box (container) stays frame-sized and keeps the I-beam.
    expect(tb.container.style.width).toBe('100px');
    expect(tb.container.style.height).toBe('80px');
    expect(tb.container.style.cursor).toBe('text');

    tb.detach();
  });

  it('lowers the bitmap resolution instead of passing the browser canvas limit', () => {
    const tb = mountSlidesTextBox({
      overlay,
      frame: { x: 0, y: 0, w: 4000, h: 1000, rotation: 0 },
      scale: 8,
      blocks: [block('hi')],
      onCommit: (): void => {},
      onCancel: (): void => {},
      overflowBounds: { left: 0, top: 0, width: 4000, height: 1000 },
    });
    const canvas = tb.container.querySelector('canvas')!;
    // The box keeps its size on screen; only the bitmap behind it is coarser.
    expect(canvas.style.width).toBe('32000px');
    expect(canvas.width).toBe(16384);
    expect(canvas.height).toBe(4096);
    tb.detach();
  });

  it('stays within maxCanvasArea when the host zooms while the box is open', () => {
    const tb = mountSlidesTextBox({
      overlay,
      frame: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
      scale: 1,
      blocks: [block('hi')],
      onCommit: (): void => {},
      onCancel: (): void => {},
      overflowBounds: { left: 0, top: 0, width: 100, height: 100 },
      maxCanvasArea: 40_000,
    });
    const canvas = tb.container.querySelector('canvas')!;
    expect(canvas.width).toBe(100);
    tb.setPlacement({ scale: 8, panX: 0, panY: 0 });
    expect(canvas.style.width).toBe('800px');
    expect(canvas.width * canvas.height).toBeLessThanOrEqual(40_000);
    expect(canvas.width).toBeLessThan(800);
    // Back out, and the bitmap is sharp again.
    tb.setPlacement({ scale: 1, panX: 0, panY: 0 });
    expect(canvas.width).toBe(100);
    tb.detach();
  });

  it('stays within maxCanvasArea as the text grows, and paints at that scale', async () => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    let painted = 0;
    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
      ...args: unknown[]
    ) {
      const ctx = (getContext as (...a: unknown[]) => object).apply(this, args);
      return Object.assign(ctx, { scale: (x: number) => { painted = x; } });
    } as never);
    const tb = mountSlidesTextBox({
      overlay,
      frame: { x: 0, y: 0, w: 400, h: 20, rotation: 0 },
      scale: 2,
      blocks: ['a', 'b', 'c', 'd', 'e', 'f'].map((t) => ({ ...block(t), id: t })),
      onCommit: (): void => {},
      onCancel: (): void => {},
      maxCanvasArea: 40_000,
    });
    const canvas = tb.container.querySelector('canvas')!;
    expect(canvas.width * canvas.height).toBeLessThanOrEqual(40_000);
    const mountedWidth = canvas.width;
    await vi.waitFor(() => expect(parseFloat(canvas.style.height)).toBeGreaterThan(100));
    await new Promise((resolve) => setTimeout(resolve, 32));

    expect(canvas.width * canvas.height).toBeLessThanOrEqual(40_000);
    expect(canvas.width).toBeLessThan(mountedWidth);
    expect(canvas.style.width).toBe('800px');
    // 400 logical px fill the bitmap's width, whatever its resolution.
    expect(Math.abs(painted * 400 - canvas.width)).toBeLessThan(1);
    tb.detach();
    spy.mockRestore();
  });

  it('keeps the canvas at frame size when overflowBounds is absent', () => {
    const tb = mountSlidesTextBox({
      overlay,
      frame: FRAME,
      scale: 1,
      blocks: [block('hi')],
      onCommit: (): void => {},
      onCancel: (): void => {},
    });

    const canvas = tb.container.querySelector('canvas')!;
    expect(canvas.style.width).toBe('100px');
    expect(canvas.style.height).toBe('80px');
    // No overflow → canvas keeps default flow + pointer events.
    expect(canvas.style.position).toBe('');
    expect(canvas.style.pointerEvents).toBe('');

    tb.detach();
  });

  it('does not offset the canvas when the box already fills the bounds', () => {
    const tb = mountSlidesTextBox({
      overlay,
      frame: FRAME,
      scale: 1,
      blocks: [block('hi')],
      onCommit: (): void => {},
      onCancel: (): void => {},
      // A box whose bounds equal its own size with no margin: no growth.
      overflowBounds: { left: 0, top: 0, width: 100, height: 80 },
    });

    const canvas = tb.container.querySelector('canvas')!;
    expect(canvas.style.width).toBe('100px');
    expect(canvas.style.height).toBe('80px');
    // Not overflowing → canvas stays in flow with pointer events.
    expect(canvas.style.position).toBe('');
    expect(canvas.style.pointerEvents).toBe('');

    tb.detach();
  });
});
