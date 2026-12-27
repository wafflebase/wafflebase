import { describe, expect, it } from 'vitest';
import { kerningOf, readRunExtras } from '../../src/model/run-extras.js';
import { DEFAULT_BLOCK_STYLE, type Block, type InlineStyle } from '../../src/model/types.js';
import { CanvasTextMeasurer } from '../../src/view/canvas-measurer.js';
import { computeLayout, SLIDES_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { fillSpacedText } from '../../src/view/paint-layout.js';

/** A context that records what is set whenever text is measured or drawn. */
function recorder() {
  const seen: string[] = [];
  const ctx = {
    font: '', fontKerning: 'auto', letterSpacing: '0px',
    measureText(text: string) {
      seen.push(`${this.fontKerning} ${parseFloat(this.letterSpacing) !== 0}`);
      return { width: text.length * 10 };
    },
    fillText() {
      seen.push(`${this.fontKerning} ${parseFloat(this.letterSpacing) !== 0}`);
    },
  };
  return { seen, ctx: ctx as unknown as CanvasRenderingContext2D };
}

const measured = (style: InlineStyle): string[] => {
  const { seen, ctx } = recorder();
  const block: Block = { id: 'b', type: 'paragraph', inlines: [{ text: 'AV', style }], style: { ...DEFAULT_BLOCK_STYLE } };
  computeLayout([block], CanvasTextMeasurer.fromContext(ctx), 500, undefined, undefined, undefined, undefined, SLIDES_LAYOUT_OPTIONS);
  return [...new Set(seen)];
};

const painted = (style: InlineStyle) => {
  const { seen, ctx } = recorder();
  fillSpacedText(ctx, 'AV', 0, 0, style);
  return { seen, after: [ctx.fontKerning, ctx.letterSpacing] };
};

describe('kerning', () => {
  it('starts at a font size', () => {
    expect(kerningOf({ kerning: 12, fontSize: 12 })).toBe('pairs');
    expect(kerningOf({ kerning: 12, fontSize: 11.5 })).toBe('none');
    expect(kerningOf({ kerning: 0, fontSize: 1 })).toBe('pairs');
    expect(kerningOf({ kerning: 'none', fontSize: 90 })).toBe('none');
    expect(kerningOf({ fontSize: 90 })).toBeUndefined();
  });

  it.each([
    [{ fontSize: 20 }, 'auto false'],
    [{ fontSize: 20, kerning: 12 }, 'auto true'],
    [{ fontSize: 10, kerning: 12 }, 'none true'],
    [{ fontSize: 20, kerning: 'none' as const }, 'none true'],
  ])('measures and paints %o alike', (style, expected) => {
    expect(measured(style)).toEqual([expected]);
    expect(painted(style)).toEqual({ seen: [expected], after: ['auto', '0px'] });
  });

  it('measures the next font on its own terms', () => {
    const { seen, ctx } = recorder();
    const measurer = CanvasTextMeasurer.fromContext(ctx);
    const font = { family: 'Arial', size: 20, weight: 'normal', style: 'normal' } as const;
    measurer.measureWidth('AV', { ...font, kerning: 'none' });
    measurer.measureWidth('AV', font);
    expect(seen).toEqual(['none true', 'auto false']);
  });

  it('is read only as a size or none', () => {
    expect(readRunExtras({ kerning: 'none' })).toEqual({ kerning: 'none' });
    expect(readRunExtras({ kerning: 0 })).toEqual({ kerning: 0 });
    for (const kerning of [-1, NaN, 'x', {}]) expect(readRunExtras({ kerning })).toEqual({});
  });
});
