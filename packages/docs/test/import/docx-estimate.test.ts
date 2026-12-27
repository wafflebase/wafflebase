import { expect, it } from 'vitest';
import { createBlock, type Block, type InlineStyle } from '../../src/model/types.js';
import { estimateHeight, lineSpans } from '../../src/import/docx-estimate.js';

const para = (...inlines: [string, InlineStyle?][]): Block => {
  const block = createBlock('paragraph');
  block.inlines = inlines.map(([text, style = {}]) => ({ text, style: { fontSize: 9, ...style } }));
  block.style = { ...block.style, lineHeight: 1, marginTop: 0, marginBottom: 0 };
  return block;
};

it('leaves spaces at the end of a line out of its width, unless they are underlined', () => {
  const [[, end]] = lineSpans(para(['Date:']));
  expect(lineSpans(para(['Date:  '], [' '.repeat(100)]))[0][1]).toBeCloseTo(end);
  expect(lineSpans(para(['Date:'], [' '.repeat(100), { underline: true }]))[0][1]).toBeGreaterThan(end + 100);
  expect(lineSpans(para(['Date:  '], ['May']))[0][1]).toBeGreaterThan(end + 20);
  expect(lineSpans(para(['Date:\t  ']))[0][1]).toBe(48);
});

it('takes the height of a line from its font', () => {
  expect(estimateHeight(para(['a', { fontFamily: 'Arial' }]), 500)).toBeCloseTo(12 * 1.1499, 2);
  const named = para(['a', { fontFamily: 'Calibri' }]);
  named.style.namedFontLines = true;
  expect(estimateHeight(named, 500)).toBeCloseTo(12 * 1.2207, 2);
});

it('counts half an em for a space between Hangul where the file balances it', () => {
  const block = para(['가 나 a']);
  const [[, plain]] = lineSpans(block);
  block.style.halfEmSpaces = true;
  expect(lineSpans(block)[0][1] - plain).toBeCloseTo((0.5 - 0.28) * 12);
});
