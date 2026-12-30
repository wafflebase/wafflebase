import { describe, expect, it } from 'vitest';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { CffSubset, flattenCharString, subsettingFontkit } from '../../src/export/cff-subset.js';
import { CHAR_STRINGS, GLOBAL_SUBRS, HINT_MASK, LOCAL_SUBRS, openType } from './helpers/cff-font.js';

const bytes = (items: number[][]) => items.map((item) => Uint8Array.from(item));
const outline = (font: ReturnType<typeof fontkit.create>, char: string) =>
  font.glyphForCodePoint(char.codePointAt(0)!).path.toSVG();

describe('flattenCharString', () => {
  it('writes out subroutines and steps over the bytes of a hint mask', () => {
    const flat = Array.from(flattenCharString(
      Uint8Array.from(CHAR_STRINGS[3]), bytes(GLOBAL_SUBRS), bytes(LOCAL_SUBRS[0]),
    ));
    const body = (subr: number[]) => subr.slice(0, -1);
    expect(flat).toEqual([
      ...CHAR_STRINGS[3].slice(0, 10), ...body(GLOBAL_SUBRS[0]), ...body(LOCAL_SUBRS[0][0]), 14,
    ]);
    expect(flat[6]).toBe(HINT_MASK);
  });

  it('refuses a call of a subroutine that is not there', () => {
    expect(() => flattenCharString(Uint8Array.from(CHAR_STRINGS[1]), [], [])).toThrow(/missing subroutine/);
  });
});

describe('CffSubset', () => {
  it('stops at a glyph that grows without end', () => {
    // Each calls the next eight times; the last draws.
    const calls = (n: number) => [...Array(8).fill([139 - 107 + n, 10]).flat(), 11];
    const subrs = [...Array.from({ length: 8 }, (_, i) => calls(i + 1)), [...Array(8).fill([139, 22]).flat(), 11]];
    expect(() => flattenCharString(Uint8Array.from([139 - 107, 10, 14]), [], bytes(subrs))).toThrow(/too long/);
  });

  it('draws the missing glyph for one the font does not have', () => {
    const subset = subsettingFontkit().create(openType()).createSubset() as unknown as CffSubset;
    subset.includeGlyph(9999);
    expect(() => subset.encode()).not.toThrow();
  });

  it('keeps every outline when glyphs of two font dictionaries take turns', () => {
    const original = fontkit.create(openType());
    const subset = subsettingFontkit().create(openType()).createSubset() as unknown as CffSubset;
    // Not the order of the font, and one asked for twice.
    expect(['C', 'B', 'A', 'C'].map((char) => subset.includeGlyph(original.glyphForCodePoint(char.codePointAt(0)!))))
      .toEqual([1, 2, 3, 1]);
    const written = fontkit.create(openType(subset.encode(), 'CBA'));
    for (const char of 'ABC') {
      expect(outline(original, char)).not.toBe('');
      expect(outline(written, char)).toBe(outline(original, char));
    }
    expect(outline(original, 'A')).not.toBe(outline(original, 'B'));
  });

  it('is embedded as what the PDF says it is, with the text to copy', async () => {
    const doc = await PDFDocument.create();
    doc.registerFontkit(subsettingFontkit({ readAs: { B: 'Z' } }));
    const font = await doc.embedFont(openType(), { subset: true });
    doc.addPage().drawText('AB', { font });
    await doc.save();
    const objects = doc.context.enumerateIndirectObjects().map(([, object]) => object);
    const streams = objects.filter((o) => o instanceof PDFRawStream);
    expect(streams.some((s) => s.dict.get(PDFName.of('Subtype')) === PDFName.of('CIDFontType0C'))).toBe(true);
    const text = streams.map((s) => String.fromCharCode(...decodePDFRawStream(s).decode())).find((s) => s.includes('beginbfchar'));
    expect(text).toContain('<0041>');
    expect(text).toContain('<005A>');
    expect(text).not.toContain('<0042>');
  });
});
