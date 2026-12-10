import { describe, expect, it } from 'vitest';
import {
  MaxZoom,
  MinZoom,
  anchoredScroll,
  clampSheetZoom,
  scrollExtent,
} from '../../src/view/zoom';

describe('clampSheetZoom', () => {
  it('keeps a level inside the sheet range', () => {
    expect(clampSheetZoom(1.25)).toBe(1.25);
    expect(clampSheetZoom(0.1)).toBe(MinZoom);
    expect(clampSheetZoom(8)).toBe(MaxZoom);
  });

  it('rejects a level that is not a number', () => {
    expect(clampSheetZoom(Number.NaN)).toBeNull();
    expect(clampSheetZoom(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('scrollExtent', () => {
  // The scroll offset is in unzoomed sheet pixels, so the farthest it has to
  // reach is `content - viewport / zoom`; the dummy is that plus the viewport.
  it('matches the content size at 100%', () => {
    expect(scrollExtent(5000, 800, 1)).toBe(5000);
  });

  it('lets a zoomed-out sheet scroll to its last row', () => {
    const extent = scrollExtent(5000, 800, 0.5);
    // Max scroll is extent - viewport; at 50% the viewport shows 1600 sheet
    // px, so the last row comes into view at 5000 - 1600 = 3400.
    expect(extent - 800).toBe(3400);
  });

  it('stops a zoomed-in sheet at its last row instead of past it', () => {
    const extent = scrollExtent(5000, 800, 2);
    expect(extent - 800).toBe(4600);
  });

  it('does not scroll content that already fits', () => {
    expect(scrollExtent(300, 800, 1)).toBe(300);
    expect(scrollExtent(1000, 800, 0.5)).toBe(500);
  });
});

describe('anchoredScroll', () => {
  it('keeps the sheet point under the anchor in place', () => {
    // A point 400px into the viewport at 100% with scroll 1000 is sheet x
    // 1400 (header terms cancel out). At 200% it has to stay sheet x 1400.
    const next = anchoredScroll(1000, 400, 1, 2);
    expect(400 / 2 + next).toBe(400 / 1 + 1000);
  });

  it('leaves the scroll alone for an anchor at the origin', () => {
    expect(anchoredScroll(250, 0, 1, 0.5)).toBe(250);
  });
});
