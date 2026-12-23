// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { CanvasTextMeasurer } from '../../src/view/canvas-measurer.js';
import { advanceWidth } from '../../src/view/measurer.js';
import type { ResolvedFont } from '../../src/view/measurer.js';

function injectedCtxMeasurer(): {
  measurer: CanvasTextMeasurer;
  fonts: string[];
  calls: number;
} {
  const fonts: string[] = [];
  let calls = 0;
  const ctx = {
    set font(v: string) {
      fonts.push(v);
    },
    get font() {
      return fonts[fonts.length - 1] ?? '';
    },
    measureText(text: string) {
      calls++;
      // 8 px per char so the assertions are deterministic without
      // depending on the host's actual font metrics.
      return { width: text.length * 8 } as TextMetrics;
    },
  } as unknown as CanvasRenderingContext2D;
  const measurer = CanvasTextMeasurer.fromContext(ctx);
  return {
    measurer,
    fonts,
    get calls() {
      return calls;
    },
  };
}

describe('CanvasTextMeasurer', () => {
  it('returns the underlying ctx.measureText width', () => {
    const { measurer } = injectedCtxMeasurer();
    const font: ResolvedFont = {
      family: 'Arial', size: 16, weight: 'normal', style: 'normal',
    };
    expect(measurer.measureWidth('hello', font)).toBe(40);
  });

  it('serialises ResolvedFont into a Canvas font shorthand', () => {
    const { measurer, fonts } = injectedCtxMeasurer();
    measurer.measureWidth('A', {
      family: 'Arial', size: 14, weight: 'bold', style: 'italic',
    });
    measurer.measureWidth('A', {
      family: 'Helvetica', size: 12, weight: 'normal', style: 'normal',
    });
    // The raw family is routed through `resolveFontFamily` inside the
    // measurer so the Korean fallback splice lands in `ctx.font` (same
    // chain that `buildFont` produces at paint time). Latin sans
    // families get a Noto Sans KR fallback before the trailing generic.
    expect(fonts).toEqual([
      "italic bold 14px 'Arial', 'Noto Sans KR', sans-serif",
      "12px 'Helvetica', 'Arial', 'Noto Sans KR', sans-serif",
    ]);
  });

  it('caches the last font string to avoid thrashing ctx.font', () => {
    const { measurer, fonts } = injectedCtxMeasurer();
    const font: ResolvedFont = {
      family: 'Arial', size: 16, weight: 'normal', style: 'normal',
    };
    measurer.measureWidth('hello', font);
    measurer.measureWidth('world', font);
    expect(fonts).toEqual(["16px 'Arial', 'Noto Sans KR', sans-serif"]);
  });

  it('scales glyphs by charScale but not the absolute spacings', () => {
    expect(advanceWidth(100, 'a b', { charScale: 0.9, letterSpacing: -1, wordSpacing: 4 }))
      .toBeCloseTo(90 - 3 + 4, 10);
    expect(advanceWidth(100, 'a b', {})).toBe(100);
  });

  it('adds letterSpacing per character and wordSpacing per space', () => {
    const { measurer } = injectedCtxMeasurer();
    const font: ResolvedFont = {
      family: 'Arial', size: 16, weight: 'normal', style: 'normal',
      letterSpacing: 1, wordSpacing: 2,
    };
    // 'a b\u00a0c' = 5 chars × 8 px, + 5 × 1 letter, + 2 spaces × 2 word.
    expect(measurer.measureWidth('a b\u00a0c', font)).toBe(49);
  });

  it('lazily creates an offscreen canvas when no ctx is supplied', () => {
    // jsdom lacks Canvas 2D; the lazy branch should still construct
    // without throwing — it only fails when measureWidth is called.
    expect(() => new CanvasTextMeasurer()).not.toThrow();
  });
});
