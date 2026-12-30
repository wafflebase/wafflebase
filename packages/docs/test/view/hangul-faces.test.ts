import { describe, expect, it } from 'vitest';
import { ASCII_AND_QUOTES, formatHangulFaces, hangulFaceEm, parseHangulFaces, syllableEm } from '../../src/view/hangul-faces.js';

const faces = (latin: string, symbol = latin, bold = false) => ({ hangul: '바탕', latin, symbol, bold });

describe('widths of the faces of Hangul', () => {
  it.each(Object.entries(ASCII_AND_QUOTES))('has %s for every character from ! to ~ and the quotes', (_, row) => {
    const count = row.split(' ').reduce((sum, entry) => sum + Number(entry.split('x')[1] ?? 1), 0);
    // 94 of ASCII, four quotes and the middle dot.
    expect(count).toBe(94 + 5);
    for (const entry of row.split(' ')) expect(entry).toMatch(/^(?:\d{3,4}|-)(?:x\d+)?$/);
  });

  it('gives each character its own place in a row', () => {
    const em = (char: string) => hangulFaceEm(char, faces('HY신명조'));
    expect(['!', '#', '0', '9', 'A', '~', '\u2018', '\u00B7'].map(em)).toEqual([0.416, 0.833, 0.625, 0.625, 0.791, 0.75, 1, 1]);
    // A hole in the row, and a face without one.
    expect(hangulFaceEm('\u2019', faces('한컴산뜻돋움'))).toBeUndefined();
    expect(hangulFaceEm('A', faces('constructor'))).toBeUndefined();
  });

  it('widens a bold face of the outline format of Hangul only', () => {
    expect(hangulFaceEm('!', faces('한양신명조', '바탕', true))).toBeCloseTo(0.375);
    expect(hangulFaceEm('!', faces('HY신명조', '바탕', true))).toBeCloseTo(0.416);
    expect(syllableEm('한양신명조', true)).toBeCloseTo(1.05);
  });
});

describe('the faces of a run as stored', () => {
  it('come back for the family they were read for only', () => {
    const own = faces('HY신명조', '돋움', true);
    const stored = formatHangulFaces('Noto Serif KR', own);
    expect(parseHangulFaces(stored, 'Noto Serif KR')).toEqual(own);
    expect(parseHangulFaces(stored, 'Arial')).toBeUndefined();
  });

  it('are not stored for a name with the mark between them', () => {
    expect(formatHangulFaces('Noto Serif KR', faces('a|b'))).toBeUndefined();
  });
});
