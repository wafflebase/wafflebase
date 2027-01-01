import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, PDFFont, PDFPage, StandardFontEmbedder, StandardFonts } from 'pdf-lib';
import { exportPdf, measureDocument, missingGlyphs, prepareMeasurer } from '../../src/export/node-pdf.js';
import { parseFont } from '../../src/export/fontkit-measurer.js';
import { PdfFonts, type PdfFontKey } from '../../src/export/pdf-fonts.js';
import type { ResolvedFont } from '../../src/view/measurer.js';
import {
  createTableBlock, DEFAULT_BLOCK_STYLE, type Block, type Document, type InlineStyle,
} from '../../src/model/types.js';

const file = fs.readFileSync(path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), 'fixtures/fonts/test-cjk.ttf',
));
const TEST_FONT = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
const KOREAN = ['kr-sans-regular', 'kr-sans-bold', 'kr-serif-regular', 'kr-serif-bold'] as const;
const FALLBACKS = ['symbols-2', 'symbols', 'math', 'sc-sans'] as const;
const sourcesOf = (keys: readonly PdfFontKey[]) =>
  Object.fromEntries(keys.map((key) => [key, async () => TEST_FONT]));

const block = (text: string, style: InlineStyle = {}, hangul = true): Block => ({
  id: text, type: 'paragraph', inlines: [{ text, style: { fontSize: 10, ...style } }],
  style: { ...DEFAULT_BLOCK_STYLE, ...(hangul && { hangulWidths: true }) },
});
const font = (family: string, more: Partial<ResolvedFont> = {}): ResolvedFont =>
  ({ family, size: 100, weight: 'normal', style: 'normal', ...more });
const inTestFont = (text: string) => {
  const parsed = parseFont(TEST_FONT);
  return (parsed.layout(text).advanceWidth / parsed.unitsPerEm) * 100;
};

afterEach(() => vi.restoreAllMocks());

describe('exportPdf in Node', () => {
  const doc: Document = { blocks: [
    block('한글 abc', { fontFamily: '돋움', bold: true }), block('한글 ☎', { fontFamily: '바탕' }),
  ] };

  it('downloads nothing when it has a source for every font', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network'));
    const bytes = await exportPdf(doc, { sources: sourcesOf([...KOREAN, ...FALLBACKS]) });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('does without the fallback fonts it has no source for, when told to download nothing', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network'));
    await exportPdf(doc, { sources: sourcesOf(KOREAN), sourcesOnly: true });
    expect(fetched).not.toHaveBeenCalled();
    await expect(exportPdf(doc, { sourcesOnly: true })).rejects.toThrow('no source for "kr-sans-regular"');
  });
});

describe('an answer set narrower in a Hangul document', () => {
  it('is drawn narrower once, up to the end of a line spread between its letters', async () => {
    const word = 'NGUYEN';
    /** The widths its letters are drawn at, in percent. */
    const drawn = async (charScale: number, more: Partial<Block['style']>) => {
      const filled = block(word, { fontFamily: '굴림체', charScale });
      filled.style = { ...filled.style, keepWords: true, ...more };
      const push = vi.spyOn(PDFPage.prototype, 'pushOperators');
      await exportPdf({ blocks: [filled] }, { sources: sourcesOf(KOREAN), sourcesOnly: true });
      const operators = push.mock.calls.flat().map(String);
      push.mockRestore();
      return operators.filter((op) => op.endsWith(' Tz')).map(parseFloat);
    };
    for (const more of [{}, { alignment: 'justify', justifyKind: 'distribute' }] as const) {
      const [own, narrower] = [await drawn(1, more), await drawn(0.8, more)];
      // A letter of 굴림체 has half an em, less than the painted ones.
      expect(own).toHaveLength(1);
      expect(own[0]).toBeLessThan(95);
      expect(narrower).toHaveLength(1);
      expect(narrower[0]).toBeCloseTo(own[0] * 0.8, 6);
    }
  });
});

describe('prepareMeasurer', () => {
  const fonts = () => new PdfFonts({ sources: sourcesOf(KOREAN), sourcesOnly: true });

  it('measures a Korean face of a Hangul document with the Noto face, Latin too', async () => {
    const measurer = await prepareMeasurer({ blocks: [block('한글')] }, fonts());
    for (const family of ['Gothic A1', '돋움', '돋움체', '굴림체', '맑은 고딕', 'Noto Serif KR', '바탕']) {
      expect(measurer.measureWidth('한글 Kim 12', font(family))).toBeCloseTo(inTestFont('한글 Kim 12'), 5);
    }
    expect(measurer.measureWidth('한글', font('돋움', { style: 'italic' }))).toBeCloseTo(inTestFont('한글'), 5);
  });

  it('measures Latin the PDF draws in Helvetica or Times by their own widths', async () => {
    const measurer = await prepareMeasurer({ blocks: [block('한글', {}, false)] }, fonts());
    const width = (face: StandardFonts, text: string) => StandardFontEmbedder.for(face as never).widthOfTextAtSize(text, 100);
    expect(measurer.measureWidth('WWW', font('Arial'))).toBeCloseTo(width(StandardFonts.Helvetica, 'WWW'), 5);
    expect(measurer.measureWidth('WWW', font('Arial'))).toBeGreaterThan(250);
    expect(measurer.measureWidth('iii', font('Batang', { weight: 'bold' })))
      .toBeCloseTo(width(StandardFonts.TimesRomanBold, 'iii'), 5);
    expect(measurer.measureWidth('한글 Kim', font('Arial')))
      .toBeCloseTo(inTestFont('한글') + width(StandardFonts.Helvetica, ' Kim'), 5);
  });

  it('agrees with what is drawn', async () => {
    const texts: Array<[string, InlineStyle]> = [
      ['WiMax한글', {}], ['Kim홍길동', { fontFamily: '바탕', bold: true }],
      ['Oblique', { fontFamily: 'Times New Roman', italic: true }],
    ];
    for (const [text, style] of texts) {
      const one: Document = { blocks: [block(text, style, false)] };
      const measurer = await prepareMeasurer(one, fonts());
      const draw = vi.spyOn(PDFPage.prototype, 'drawText');
      await exportPdf(one, { fonts: fonts() });
      const drawn = draw.mock.calls.reduce(
        (sum, [part, opts]) => sum + (opts!.font as PDFFont).widthOfTextAtSize(part, 100), 0,
      );
      draw.mockRestore();
      expect(measurer.measureWidth(text, font(style.fontFamily ?? 'Arial', {
        weight: style.bold ? 'bold' : 'normal', style: style.italic ? 'italic' : 'normal',
      }))).toBeCloseTo(drawn, 3);
    }
  });

  it('loads the faces of empty text, which an answer will be written in', async () => {
    const loaded: string[] = [];
    const own = fonts();
    const load = own.load.bind(own);
    own.load = (key) => { loaded.push(key); return load(key); };
    await prepareMeasurer({ blocks: [block('한글'), block('', { fontFamily: '바탕', bold: true })] }, own);
    expect(loaded.sort()).toEqual([...KOREAN].sort());
  });
});

describe('measureDocument', () => {
  it('gives the pages of the PDF and the rows of its tables', async () => {
    const table = (rows: number) => {
      const made = createTableBlock(rows, 2);
      for (const row of made.tableData!.rows) row.cells[0].blocks = [block('한글\n'.repeat(9).trim())];
      return made;
    };
    const doc: Document = { blocks: [table(3), block('사이'), table(12)] };
    const fonts = new PdfFonts({ sources: sourcesOf(KOREAN), sourcesOnly: true });
    const { pages, rowHeights } = measureDocument(doc, await prepareMeasurer(doc, fonts));
    expect(rowHeights).toHaveLength(15);
    expect(Math.min(...rowHeights)).toBeGreaterThan(10);
    expect((await PDFDocument.load(await exportPdf(doc, { fonts }))).getPageCount()).toBe(pages);
  });
});

describe('measureDocument of tables over several pages', () => {
  it('gives each row once, in document order, also one that is split or repeated', async () => {
    const table = (heights: number[]) => {
      const made = createTableBlock(heights.length, 2);
      heights.forEach((lines, r) => {
        made.tableData!.rows[r].cells[0].blocks = Array.from({ length: lines }, () => block('한'));
      });
      return made;
    };
    const long = table([1, 150, 2]);
    long.tableData!.rows[0].repeatHeader = true;
    // A merged cell adds no rows of its own; those of a table inside a cell follow.
    const merged = table([1, 3, 1]);
    merged.tableData!.rows[0].cells[1].rowSpan = 2;
    merged.tableData!.rows[1].cells[1].colSpan = 0;
    merged.tableData!.rows[2].cells[0].blocks = [table([1, 1])];
    const doc: Document = { blocks: [block('앞'), long, merged] };
    const fonts = new PdfFonts({ sources: sourcesOf(KOREAN), sourcesOnly: true });
    const measurer = await prepareMeasurer(doc, fonts);
    const { pages, rowHeights } = measureDocument(doc, measurer);
    expect(pages).toBeGreaterThan(2);
    expect(rowHeights).toHaveLength(8);
    // The whole height of the split row, more than a page.
    expect(rowHeights[1]).toBeGreaterThan(1000);
    expect(rowHeights[0]).toBeLessThan(rowHeights[2]);
    expect(rowHeights[3]).toBeLessThan(rowHeights[4]);
    expect(rowHeights[6] + rowHeights[7]).toBeLessThan(rowHeights[5]);
    expect(measureDocument({ blocks: [merged] }, measurer).rowHeights).toEqual(rowHeights.slice(3));
  });
});

describe('missingGlyphs', () => {
  const fonts = () => new PdfFonts({ sources: sourcesOf(KOREAN), sourcesOnly: true });

  it('names each character no font has once, wherever it is', async () => {
    const table = createTableBlock(1, 1);
    table.tableData!.rows[0].cells[0].blocks = [block('한\u{1F600}☎')];
    const doc: Document = {
      blocks: [block('한 Kim\u200B ☎☎', { fontFamily: 'Arial' }), table],
      header: { blocks: [block('\u0E01')], marginFromEdge: 10 },
    };
    expect((await missingGlyphs(doc, fonts())).sort()).toEqual(['\u0E01', '☎', '\u{1F600}'].sort());
  });

  it('is empty for text the fonts have', async () => {
    expect(await missingGlyphs({ blocks: [block('한 Kim é 1∼2', { fontFamily: 'Arial' })] }, fonts())).toEqual([]);
    // Without a Latin face it is drawn in the Korean one, and this one has no "K".
    expect(await missingGlyphs({ blocks: [block('한 K')] }, fonts())).toEqual(['K']);
    expect(await missingGlyphs({ blocks: [block('Kim é — “q”', {}, false)] }, fonts())).toEqual([]);
    // Nothing in it asks for a Korean face, so the built-in one draws it.
    const latin = block('Kim', {}, false);
    latin.style = { ...latin.style, hangulWidths: true };
    expect(await missingGlyphs({ blocks: [latin] }, new PdfFonts({ sourcesOnly: true }))).toEqual([]);
  });
});
