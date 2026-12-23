import { describe, expect, it } from 'vitest';
import { computeLayout } from '../../src/view/layout.js';
import { createBlock, type Inline } from '../../src/model/types.js';
import { stubMeasurer } from './_stub-measurer.js';

/** Words that change format midway wrap as one unit; these end one early. */
describe('a word unit next to something that is not text', () => {
  const lay = (inlines: Inline[]) => {
    const block = createBlock('paragraph');
    block.inlines = inlines;
    return computeLayout([block], stubMeasurer(), 200).layout.blocks[0].lines;
  };
  const image = (text: string): Inline => ({
    text,
    style: { image: { src: '/images/a.png', width: 20, height: 20 } },
  });

  it.each(['', '\uFFFC'])('keeps an image with text %j an image', (text) => {
    const runs = lay([{ text: 'ab', style: {} }, image(text), { text: 'cd', style: {} }]).flatMap((l) => l.runs);
    expect(runs.filter((r) => r.imageHeight !== undefined)).toHaveLength(1);
  });

  it('does not run past a trailing empty image', () => {
    expect(() => lay([{ text: 'ab', style: {} }, image('')])).not.toThrow();
  });
});
