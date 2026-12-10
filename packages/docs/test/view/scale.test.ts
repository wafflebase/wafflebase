import { describe, it, expect } from 'vitest';
import {
  anchoredZoomScroll,
  computeCanvasWidths,
  computeScaleFactor,
  docRectToScreen,
  MOBILE_PADDING,
  resolveRenderScale,
  rulersVisible,
} from '../../src/view/scale.js';

describe('computeScaleFactor', () => {
  const PAGE_WIDTH = 816; // Letter

  it('returns 1 when container is wider than page', () => {
    expect(computeScaleFactor(1200, PAGE_WIDTH)).toBe(1);
  });

  it('returns 1 when container exactly fits page + padding', () => {
    const containerWidth = PAGE_WIDTH + MOBILE_PADDING * 2;
    expect(computeScaleFactor(containerWidth, PAGE_WIDTH)).toBe(1);
  });

  it('scales down for narrow container (iPhone SE, 375px)', () => {
    const factor = computeScaleFactor(375, PAGE_WIDTH);
    // (375 - 32) / 816 ≈ 0.4204
    expect(factor).toBeCloseTo(0.4204, 3);
  });

  it('scales down for medium container (iPhone 14, 390px)', () => {
    const factor = computeScaleFactor(390, PAGE_WIDTH);
    // (390 - 32) / 816 ≈ 0.4387
    expect(factor).toBeCloseTo(0.4387, 3);
  });

  it('handles zero container width', () => {
    expect(computeScaleFactor(0, PAGE_WIDTH)).toBeGreaterThan(0);
  });

  it('handles zero page width', () => {
    expect(computeScaleFactor(375, 0)).toBe(1);
  });

  it('never exceeds 1', () => {
    expect(computeScaleFactor(2000, PAGE_WIDTH)).toBe(1);
  });
});

describe('resolveRenderScale', () => {
  it('uses the fit-width factor at Fit', () => {
    expect(resolveRenderScale('fit', 0.42)).toBe(0.42);
  });

  it('uses an absolute zoom as-is, above 1 as well as below', () => {
    expect(resolveRenderScale(2, 0.42)).toBe(2);
    expect(resolveRenderScale(0.5, 1)).toBe(0.5);
  });

  it('falls back to Fit for a zoom that is not a positive number', () => {
    expect(resolveRenderScale(0, 0.6)).toBe(0.6);
    expect(resolveRenderScale(-1, 0.6)).toBe(0.6);
    expect(resolveRenderScale(Number.NaN, 0.6)).toBe(0.6);
  });
});

describe('computeCanvasWidths', () => {
  const PAGE = 816;

  it('fills the viewport when the scaled page is narrower', () => {
    expect(computeCanvasWidths(1200, PAGE, 1)).toEqual({ physical: 1200, logical: 1200 });
    expect(computeCanvasWidths(375, PAGE, 0.42)).toEqual({ physical: 375, logical: 375 / 0.42 });
  });

  it('grows past the viewport when the scaled page is wider, so it scrolls', () => {
    expect(computeCanvasWidths(1200, PAGE, 2)).toEqual({ physical: 1632, logical: 816 });
    expect(computeCanvasWidths(600, PAGE, 1)).toEqual({ physical: 816, logical: 816 });
  });
});

describe('rulersVisible', () => {
  it('shows rulers at every absolute zoom', () => {
    expect(rulersVisible(0.5, 0.5, true)).toBe(true);
    expect(rulersVisible(2, 2, true)).toBe(true);
  });

  it('shows rulers at Fit when the page is not shrunk', () => {
    expect(rulersVisible('fit', 1, true)).toBe(true);
  });

  it('hides rulers at Fit below 1 only when the host asks for it', () => {
    expect(rulersVisible('fit', 0.42, true)).toBe(false);
    expect(rulersVisible('fit', 0.42, false)).toBe(true);
  });
});

describe('docRectToScreen', () => {
  it('maps a document rect through scroll and scale to client px', () => {
    const r = docRectToScreen(
      { x: 100, y: 500, width: 40, height: 20 },
      { left: 10, top: 30 },
      400,
      2,
    );
    expect(r).toEqual({ x: 210, y: 30 + 1000 - 400, width: 80, height: 40 });
  });
});

describe('anchoredZoomScroll', () => {
  it('keeps the document point under the anchor fixed', () => {
    // Before: scale 1, page centred at x=192 in a 1200px canvas, scrolled
    // 300px down. The anchor at (600, 220) container px sits over document
    // point (600-192, 220-20+300) = (408 page-relative, 500).
    const next = anchoredZoomScroll(
      { scale: 1, scrollLeft: 0, scrollTop: 300, pageX: 192, canvasTop: 20 },
      { scale: 2, pageX: 0, canvasTop: 20 },
      { x: 600, y: 220 },
    );
    // After: point (408, 500) is at canvas px (816, 1000); the anchor must
    // stay at (600, 220 - 20 = 200) inside the canvas.
    expect(next).toEqual({ scrollLeft: 216, scrollTop: 800 });
  });

  it('never asks for a negative scroll', () => {
    const next = anchoredZoomScroll(
      { scale: 1, scrollLeft: 0, scrollTop: 0, pageX: 192, canvasTop: 20 },
      { scale: 0.5, pageX: 396, canvasTop: 20 },
      { x: 600, y: 220 },
    );
    expect(next.scrollLeft).toBe(0);
    expect(next.scrollTop).toBe(0);
  });
});
