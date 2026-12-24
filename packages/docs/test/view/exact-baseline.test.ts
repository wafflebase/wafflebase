import { describe, expect, it } from 'vitest';
import { createBlock } from '../../src/model/types.js';
import { computeLayout } from '../../src/view/layout.js';
import type { TextMeasurer } from '../../src/view/measurer.js';
import { ptToPx } from '../../src/view/theme.js';

/** First baseline of a 100 pt line at an exact 80 pt pitch, in pt. */
function baselinePt(descentShare?: number): number {
  const measurer: TextMeasurer = {
    measureWidth: (text) => text.length,
    ...(descentShare === undefined ? {} : { descentShare: () => descentShare }),
  };
  const block = createBlock('paragraph');
  block.style.lineHeightPt = 80;
  block.inlines = [{ text: 'Title', style: { fontSize: 100 } }];
  const { layout } = computeLayout([block], measurer, 1000);
  return layout.blocks[0].lines[0].baseline! / ptToPx(1);
}

describe('exact line spacing baseline', () => {
  it('sits at 3/4 of the pitch for an ordinary or unknown font', () => {
    expect(baselinePt()).toBeCloseTo(60, 6);
    expect(baselinePt(0.2)).toBeCloseTo(60, 6);
    expect(baselinePt(0.25)).toBeCloseTo(60, 6);
  });

  it('rises by the excess descent of a deep-descent font', () => {
    // 1.2 em line × (0.45 − 0.25) × 100 pt = 24 pt.
    expect(baselinePt(0.45)).toBeCloseTo(36, 6);
  });
});
