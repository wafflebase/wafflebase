// @vitest-environment node
import * as fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { CffSubset, flattenCharString, subsettingFontkit } from '../../src/export/cff-subset.js';
import { CHAR_STRINGS, GLOBAL_SUBRS, HINT_MASK, LOCAL_SUBRS, openType } from './helpers/cff-font.js';

const bytes = (items: number[][]) => items.map((item) => Uint8Array.from(item));
const outline = (font: ReturnType<typeof fontkit.create>, char: string) =>
  font.glyphForCodePoint(char.codePointAt(0)!).path.toSVG();

/** Where `part` is in `font`. */
const at = (font: Uint8Array, part: number[]) => font.findIndex((_, i) => part.every((byte, j) => font[i + j] === byte));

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

  it('draws the missing glyph for one it can not write out', () => {
    // Glyph 1 calls a subroutine that is not there.
    const font = openType();
    const original = fontkit.create(openType());
    font[at(font, CHAR_STRINGS[1]) + 3] = 246;
    const subset = subsettingFontkit().create(font).createSubset() as unknown as CffSubset;
    expect(['A', 'B'].map((char) => subset.includeGlyph(original.glyphForCodePoint(char.codePointAt(0)!)))).toEqual([0, 1]);
    const written = fontkit.create(openType(subset.encode(), 'B'));
    expect(outline(written, 'B')).toBe(outline(original, 'B'));
  });

  it('embeds a font it can not read whole', async () => {
    const font = openType();
    const cff = at(font, [1, 0, 4, 2]);
    // A header of no length: nothing after it is where it should be.
    font[cff + 2] = 0;
    const doc = await PDFDocument.create();
    doc.registerFontkit(subsettingFontkit());
    const embedded = await doc.embedFont(font, { subset: true });
    doc.addPage().drawText('AB', { font: embedded });
    await doc.save();
    const programs = doc.context.enumerateIndirectObjects().map(([, object]) => object)
      .filter((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('CIDFontType0C'))
      .map((s) => Array.from(decodePDFRawStream(s).decode()));
    expect(programs).toEqual([Array.from(font.subarray(cff, cff + programs[0].length))]);
    expect(programs[0].length).toBeGreaterThan(100);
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

/** `font` with a byte more after each glyph, which makes offsets odd. */
function withOddGlyphs(font: Uint8Array): Uint8Array {
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const entry = new Map<string, number>();
  for (let i = 0; i < view.getUint16(4); i++) entry.set(String.fromCharCode(...font.subarray(12 + 16 * i, 16 + 16 * i)), 12 + 16 * i);
  const at = (tag: string) => view.getUint32(entry.get(tag)! + 8);
  const glyphs = view.getUint32(entry.get('loca')! + 12) / 2 - 1;
  const loca = new DataView(new ArrayBuffer(4 * (glyphs + 1)));
  const glyf: number[] = [];
  for (let gid = 0; gid < glyphs; gid++) {
    const [from, to] = [0, 2].map((next) => 2 * view.getUint16(at('loca') + 2 * gid + next));
    if (to > from) glyf.push(...font.subarray(at('glyf') + from, at('glyf') + to), 0);
    loca.setUint32(4 * (gid + 1), glyf.length);
  }
  const out = new Uint8Array(font.length + loca.byteLength + glyf.length);
  out.set(font);
  out.set(new Uint8Array(loca.buffer), font.length);
  out.set(glyf, font.length + loca.byteLength);
  const write = new DataView(out.buffer);
  const place = (tag: string, offset: number, length: number) => {
    write.setUint32(entry.get(tag)! + 8, offset);
    write.setUint32(entry.get(tag)! + 12, length);
  };
  place('loca', font.length, loca.byteLength);
  place('glyf', font.length + loca.byteLength, glyf.length);
  write.setUint16(at('head') + 50, 1);
  return out;
}

describe('subset of a TrueType font', () => {
  it('keeps glyphs of odd length', async () => {
    const odd = withOddGlyphs(fs.readFileSync(new URL('./fixtures/fonts/test-cjk.ttf', import.meta.url)));
    const font = subsettingFontkit().create(odd);
    const subset = font.createSubset();
    const chars = ['가', '나', '다'];
    const ids = chars.map((char) => subset.includeGlyph(font.glyphForCodePoint(char.codePointAt(0)!)));
    const written = await new Promise<Uint8Array>((resolve) => {
      const parts: Uint8Array[] = [];
      subset.encodeStream().on('data', (part: Uint8Array) => parts.push(part)).on('end', () => resolve(Buffer.concat(parts)));
    });
    // Its own tables only: no `cmap`, so by number.
    const read = fontkit.create(written);
    chars.forEach((char, i) => {
      expect(ids[i]).not.toBe(0);
      expect(read.getGlyph(ids[i]).path.toSVG()).toBe(outline(font, char));
    });
  });
});
