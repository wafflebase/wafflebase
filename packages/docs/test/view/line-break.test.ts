import { describe, expect, it } from 'vitest';
import { DEFAULT_BLOCK_STYLE, type Block, type BlockStyle } from '../../src/model/types.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS, SLIDES_LAYOUT_OPTIONS, type LayoutOptions } from '../../src/view/layout.js';
import { canBreakBefore, insideLongNumber } from '../../src/view/line-break.js';
import type { TextMeasurer } from '../../src/view/measurer.js';

const measurer: TextMeasurer = { measureWidth: (text) => text.length * 10 };

/** The lines of `text` in a column `chars` characters wide. */
function lines(text: string, chars: number, style: Partial<BlockStyle> = {}, opts: LayoutOptions = SLIDES_LAYOUT_OPTIONS): string[] {
  const block: Block = { id: 'b', type: 'paragraph', inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE, ...style } };
  return computeLayout([block], measurer, chars * 10, undefined, undefined, undefined, undefined, opts)
    .layout.blocks[0].lines.map((line) => line.runs.map((run) => run.text).join(''));
}

describe('keepWords', () => {
  it('breaks Hangul between syllables without it and at spaces with it', () => {
    expect(lines('가나다 라마바', 5)).toEqual(['가나다 라', '마바']);
    expect(lines('가나다 라마바', 5, { keepWords: true })).toEqual(['가나다 ', '라마바']);
  });

  it('leaves the characters of Chinese and Japanese alone', () => {
    expect(lines('漢字漢 字漢字', 5, { keepWords: true })).toEqual(['漢字漢 字', '漢字']);
  });

  it('still breaks a word wider than the line', () => {
    expect(lines('가나다라마', 3, { keepWords: true })).toEqual(['가나다', '라마']);
  });
});

describe('hangPunct', () => {
  const hang = { hangPunct: true };

  it('lets one closing mark stand past the end of the line', () => {
    expect(lines('aaa bbb. cc', 7)).toEqual(['aaa ', 'bbb. cc']);
    expect(lines('aaa bbb. cc', 7, hang)).toEqual(['aaa bbb. ', 'cc']);
    expect(lines('aaa bbb)', 7, hang)).toEqual(['aaa bbb)']);
    expect(lines('aaa bbb),', 7, hang)).toEqual(['aaa ', 'bbb),']);
    expect(lines('aaa bbb%', 7, hang)).toEqual(['aaa ', 'bbb%']);
  });

  it('does not break a word whose mark alone is too wide', () => {
    expect(lines('aaaaaaa)', 7, hang)).toEqual(['aaaaaaa)']);
  });

  it('is for slides', () => {
    expect(lines('aaa bbb.', 7, hang, DOCS_LAYOUT_OPTIONS)).toEqual(['aaa ', 'bbb.']);
  });
});

describe('hyphens', () => {
  const imported = { ...SLIDES_LAYOUT_OPTIONS, fontBaseline: true };

  it('break beside a digit in imported text', () => {
    expect(lines('No. AC05-76RL', 10, {}, imported)).toEqual(['No. AC05-', '76RL']);
    expect(lines('No. AC05-76RL', 10)).toEqual(['No. ', 'AC05-76RL']);
    expect(lines('No. top-down', 10)).toEqual(['No. top-', 'down']);
  });

  it('stay with the number they are the sign of', () => {
    expect(lines('aaaa -5000', 7, {}, imported)).toEqual(['aaaa ', '-5000']);
  });
});

describe('insideLongNumber', () => {
  it('looks no further than the number', () => {
    const text = '1-'.repeat(20000);
    const start = performance.now();
    for (let i = 1; i < text.length; i++) insideLongNumber(text, i);
    // Reading the text from its start at every step takes minutes.
    expect(performance.now() - start).toBeLessThan(1000);
    expect(insideLongNumber('0505-1234-5678', 5)).toBe(false);
    expect(insideLongNumber('가 0000-0000-000000', 7)).toBe(true);
    expect(insideLongNumber('00000000 000000-', 16)).toBe(false);
  });

  it('is not looked for beside the hyphens of a rule', () => {
    const rule = '-'.repeat(20000);
    const start = performance.now();
    for (let i = 1; i < rule.length; i++) canBreakBefore(rule, i, 'hangul-numbers');
    expect(performance.now() - start).toBeLessThan(1000);
    expect(canBreakBefore('0000-0000-000000', 5, 'hangul-numbers')).toBe(true);
    expect(canBreakBefore('0505-1234-5678', 5, 'hangul-numbers')).toBe(false);
  });
});
