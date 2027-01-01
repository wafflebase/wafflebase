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
    expect(['\u2018', '\u2019', '\u201C'].map((c) => hangulFaceEm(c, faces('한양견고딕')))).toEqual([0.3, 0.3, 1]);
  });

  it.each([
    // Of the face itself, also under its other name.
    ['바탕', '\u25A0', 0.889], ['바탕', '\u2013', 0.5], ['Batang', '\u25A0', 0.889],
    ['돋움', '\u00D7', 0.833], ['돋움', '\u2022', 0.375],
    ['맑은 고딕', '\u203B', 0.799], ['맑은 고딕', '\u300C', 0.57], ['맑은 고딕', '\u3008', 0.518],
    ['함초롬바탕', '\u203B', 0.77], ['함초롬바탕', '\u300C', 0.5], ['함초롬돋움', '\u2026', 0.7],
    ['경기천년바탕 Regular', '\u33A5', 0.71],
    ['맑은 고딕', '\u2026', 0.739], ['맑은 고딕', '\u300A', 0.596], ['돋움체', '\u25AA', 0.5], ['돋움체', '\uFFED', 0.5], ['돋움', '\uFFED', 0.5], ['궁서', '\u25A0', 0.889],
    // What a face has no value for comes from 한컴바탕, or for its outline fonts from their set.
    ['HY신명조', '\u00D7', 0.811], ['HY신명조', '\u2022', 0.462], ['바탕', '\u00D7', 0.811],
    ['한양신명조', '\u00D7', 0.616], ['한양신명조', '\uFF62', 0.5], ['한양신명조', '\uFFED', 0.5], ['한양신명조', '\u2022', 1],
    // And the rest is an em, or the share of one 함초롬 has.
    ['HY신명조', '\u203B', 1], ['함초롬바탕', '\u25A0', 0.97],
  ])('gives in %s the symbol %s %f em', (symbol, char, em) => {
    expect(hangulFaceEm(char, faces('바탕', symbol))).toBeCloseTo(em, 4);
  });

  it('widens a symbol of a bold outline font, and knows no width of a syllable', () => {
    expect(hangulFaceEm('\u00D7', faces('바탕', '한양신명조', true))).toBeCloseTo(0.666);
    expect(hangulFaceEm('\u00D7', faces('바탕', '돋움', true))).toBeCloseTo(0.833);
    expect(hangulFaceEm('가', faces('바탕'))).toBeUndefined();
  });

  it('widens a bold face of the outline format of Hangul only', () => {
    expect(hangulFaceEm('!', faces('한양신명조', '바탕', true))).toBeCloseTo(0.375);
    expect(hangulFaceEm('!', faces('HY신명조', '바탕', true))).toBeCloseTo(0.416);
    expect(syllableEm('한양신명조', true)).toBeCloseTo(1.05);
  });
});

describe('a face known only by the lines a file records', () => {
  it('has narrower syllables, brackets and reference marks, and says nothing of the rest', () => {
    for (const face of ['KoPub돋움체 Light', 'KoPubWorld돋움체 Light']) {
      expect(syllableEm(face, false)).toBe(0.875);
      expect(hangulFaceEm('(', faces(face))).toBe(0.37);
      expect(hangulFaceEm('\u203B', faces(face))).toBe(0.875);
      expect(hangulFaceEm('A', faces(face))).toBeUndefined();
    }
    // No line tells of the other weights.
    expect(syllableEm('KoPub돋움체 Bold', false)).toBe(1);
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
