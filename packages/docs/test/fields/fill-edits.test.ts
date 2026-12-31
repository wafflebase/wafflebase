import { describe, expect, it } from 'vitest';
import { applyFillEdits } from '../../src/fields/fill-edits.js';
import type { FillSpan } from '../../src/model/fields.js';
import type { Inline } from '../../src/model/types.js';
import { cell, doc, find, para, table } from './_form.js';

const apply = (inlines: Inline[], spans: FillSpan[], shaded = false): Inline[] => {
  const holder = cell(para('p', inlines));
  if (shaded) holder.style.backgroundColor = '#eeeeee';
  const before = doc(table('t', [[holder, cell(para('q', 'other'))]]));
  const saved = JSON.stringify(before);
  const expected = inlines.map((inline) => inline.text).join('');
  const after = applyFillEdits(before, [{ block: 'p', expected, spans }]);
  expect(JSON.stringify(before)).toBe(saved);
  expect(find(after, 'q')).toBe(find(before, 'q'));
  return find(after, 'p').inlines;
};

describe('applyFillEdits', () => {
  it('gives the text the first replaced character’s style and leaves its neighbours', () => {
    const inlines = [{ text: '성명', style: { bold: true } }, { text: '    ', style: { fontSize: 9, color: '#111111' } }, { text: '(인)', style: { italic: true } }];
    expect(apply(inlines, [{ start: 3, end: 5, text: '홍길동', fontSize: 8 }])).toEqual([
      { text: '성명', style: { bold: true } },
      { text: ' ', style: { fontSize: 9, color: '#111111' } },
      { text: '홍길동', style: { fontSize: 8, color: '#111111' } },
      { text: ' ', style: { fontSize: 9, color: '#111111' } },
      { text: '(인)', style: { italic: true } },
    ]);
  });

  it('replaces across runs, several spans at once', () => {
    const inlines = [{ text: 'a  ', style: {} }, { text: '  b  ', style: { bold: true } }];
    const out = apply(inlines, [{ start: 1, end: 5, text: 'X' }, { start: 6, end: 8, text: 'YY' }]);
    expect(out).toEqual([{ text: 'aX', style: {} }, { text: 'bYY', style: { bold: true } }]);
  });

  it('writes an empty paragraph in its empty run’s style', () => {
    expect(apply([{ text: '', style: { fontSize: 11, fontFamily: 'Batang' } }], [{ start: 0, end: 0, text: '값' }])).toEqual([
      { text: '값', style: { fontSize: 11, fontFamily: 'Batang' } },
    ]);
    expect(apply([], [{ start: 0, end: 0, text: '값', fontSize: 9 }])).toEqual([{ text: '값', style: { fontSize: 9 } }]);
  });

  it('keeps a style to type in when the paragraph is emptied', () => {
    expect(apply([{ text: '값', style: { fontSize: 6, bold: true } }], [{ start: 0, end: 1, text: '', fontSize: 10 }])).toEqual([
      { text: '', style: { fontSize: 10, bold: true } },
    ]);
  });

  it('drops the run’s background where the cell has a shading', () => {
    const inlines = [{ text: '  ', style: { backgroundColor: '#ffffff' } }];
    const span = { start: 0, end: 2, text: '값' };
    expect(apply(inlines, [span], true)[0].style).toEqual({});
    expect(apply(inlines, [span], false)[0].style).toEqual({ backgroundColor: '#ffffff' });
  });

  it('strikes words through and back, each run in its own style', () => {
    const inlines = [{ text: '영', style: { bold: true } }, { text: '수 / 청구', style: {} }];
    const struck = apply(inlines, [{ start: 0, end: 2, text: '영수', strikethrough: true }]);
    expect(struck).toEqual([
      { text: '영', style: { bold: true, strikethrough: true } },
      { text: '수', style: { strikethrough: true } },
      { text: ' / 청구', style: {} },
    ]);
    expect(apply(struck, [{ start: 0, end: 2, text: '영수', strikethrough: false }])).toEqual(inlines);
  });

  it('does not turn text into a picture beside one', () => {
    const image = { src: 'x', width: 1, height: 1 };
    const out = apply([{ text: '\uFFFC', style: { image } as never }], [{ start: 1, end: 1, text: '값' }]);
    expect(out).toEqual([{ text: '\uFFFC', style: { image } }, { text: '값', style: {} }]);
  });

  it('refuses when the paragraph changed or is gone', () => {
    const before = doc(para('p', 'now'));
    expect(() => applyFillEdits(before, [{ block: 'p', expected: 'then', spans: [] }])).toThrow(/changed/);
    expect(() => applyFillEdits(before, [{ block: 'q', expected: '', spans: [] }])).toThrow(/gone/);
    expect(() => applyFillEdits(before, [{ block: 'p', expected: 'now', spans: [{ start: 2, end: 9, text: '' }] }])).toThrow();
  });
});
