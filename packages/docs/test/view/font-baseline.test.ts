import { describe, it, expect } from 'vitest';
import {
  computeLayout, DOCS_LAYOUT_OPTIONS, SLIDES_LAYOUT_OPTIONS, type LayoutOptions,
} from '../../src/view/layout.js';
import type { TextMeasurer } from '../../src/view/measurer.js';
import { DEFAULT_BLOCK_STYLE, type Block, type BlockStyle } from '../../src/model/types.js';

/** A fifth of the font is descent, half of `Deep`. */
const measurer: TextMeasurer = {
  measureWidth: (text) => text.length * 10,
  descentShare: ({ family }) => (family === 'Deep' ? 0.5 : 0.2),
};
/** 100 px. */
const PT = 75;
type Run = [text: string, pt?: number, family?: string];
let id = 0;
const para = (lineHeight: number, runs: Run[] = [['x']], style: Partial<BlockStyle> = {}): Block => ({
  id: `b${id++}`,
  type: 'paragraph',
  inlines: runs.map(([text, fontSize = PT, fontFamily = 'Plain']) => ({ text, style: { fontSize, fontFamily } })),
  style: {
    ...DEFAULT_BLOCK_STYLE, marginTop: 0, marginBottom: 0, lineHeight,
    ...(lineHeight < 1 && { tightLines: true }), ...style,
  },
});
const lay = (blocks: Block[], options: LayoutOptions = {}) =>
  computeLayout(blocks, measurer, 1000, undefined, undefined, undefined, undefined, {
    ...SLIDES_LAYOUT_OPTIONS, fontBaseline: true, ...options,
  }).layout;
/** The first line, its baseline without PowerPoint's rounding. */
const line = (block: Block, options?: LayoutOptions) => {
  const { height, baseline } = lay([block], options).blocks[0].lines[0];
  return { height, baseline: baseline === undefined ? undefined : baseline - 0.9 };
};

describe('fontBaseline', () => {
  it('keeps the descent of the font under a single line', () => {
    expect(line(para(1.2)).height).toBeCloseTo(120);
    expect(line(para(1.2)).baseline).toBeCloseTo(120 - 24);
    expect(line(para(1.2, [['x', PT, 'Deep']])).baseline).toBeCloseTo(60);
  });

  it('stands on the descent of a Windows Korean face it has no file of', () => {
    expect(line(para(1.2, [['x', PT, '굴림']])).baseline).toBeCloseTo(120 * (1 - 0.141));
  });

  it('takes spacing under single wholly from above the text', () => {
    for (const lineHeight of [1.08, 0.84]) {
      const { height, baseline } = line(para(lineHeight));
      expect(height).toBeCloseTo(lineHeight * 100);
      expect(height - baseline!).toBeCloseTo(24);
    }
  });

  it('puts the baseline of a wider line three quarters down, never above the single one', () => {
    expect(line(para(1.8)).height).toBeCloseTo(180);
    expect(line(para(1.8)).baseline).toBeCloseTo(135);
    expect(line(para(1.21)).baseline).toBeCloseTo(96, 0);
    // As with exact spacing, a deep descent lifts it.
    expect(line(para(1.8, [['x', PT, 'Deep']])).baseline).toBeCloseTo(135 - 30);
  });

  it('goes by the tallest run', () => {
    const { height, baseline } = line(para(1.38, [['x', PT / 2], ['y'], ['z', 5]]));
    expect(height).toBeCloseTo(138);
    expect(baseline).toBeCloseTo(103.5);
  });

  it('leaves the spacing under the last line out of the text, not out of the pitch', () => {
    const { blocks, totalHeight } = lay([para(1.8), para(1.8)]);
    expect(blocks[1].y).toBeCloseTo(180);
    expect(totalHeight).toBeCloseTo(180 + 135 + 24);
    expect(lay([para(1.2), para(1.2)]).totalHeight).toBeCloseTo(240);
  });

  it('leaves exact spacing and upright glyphs alone', () => {
    const exact = para(1.8, [['x']], { lineHeightPt: 60 });
    expect(lay([exact]).blocks).toEqual(lay([exact], { fontBaseline: undefined }).blocks);
    expect(line(para(1.8), { vertical: 'mixed' }).baseline).toBeUndefined();
  });

  it('is asked for by the caller', () => {
    expect(line(para(1.8), { fontBaseline: undefined }).baseline).toBeUndefined();
    expect(DOCS_LAYOUT_OPTIONS).not.toHaveProperty('fontBaseline');
    expect(SLIDES_LAYOUT_OPTIONS).not.toHaveProperty('fontBaseline');
  });

  it('sizes the line a trailing break opens by the paragraph mark', () => {
    const heights = (style: Partial<BlockStyle>) =>
      lay([para(1.2, [['x'], ['\n', PT / 2]], style)]).blocks[0].lines.map((l) => Math.round(l.height));
    expect(heights({ markFontSize: PT * 2 })).toEqual([120, 240]);
    expect(heights({})).toEqual([120, 120]);
  });
});
