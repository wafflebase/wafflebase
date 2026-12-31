// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDict, PDFDocument, PDFFont, PDFName, PDFPage } from 'pdf-lib';
import { PdfExporter } from '../../src/export/pdf-exporter.js';
import { PdfFonts, scanFontsUsed, type PdfFontKey } from '../../src/export/pdf-fonts.js';
import { splitMixedScript } from '../../src/export/pdf-style-map.js';
import { DEFAULT_BLOCK_STYLE, type Block, type Document, type InlineStyle } from '../../src/model/types.js';
import { stubMeasurer } from '../view/_stub-measurer.js';

const TEST_FONT = fs.readFileSync(path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), 'fixtures/fonts/test-cjk.ttf',
)).buffer as ArrayBuffer;

const block = (text: string, style: InlineStyle, hangul: boolean, more: Partial<Block> = {}): Block => ({
  id: text, type: 'paragraph', inlines: [{ text, style: { fontSize: 10, ...style } }],
  style: { ...DEFAULT_BLOCK_STYLE, ...(hangul && { hangulWidths: true }) }, ...more,
});

/** Export and tell what was asked of the pages and of the font sources. */
async function exported(blocks: Block[], failing: PdfFontKey[] = []) {
  const lines = vi.spyOn(PDFPage.prototype, 'drawLine');
  const push = vi.spyOn(PDFPage.prototype, 'pushOperators');
  const loaded: string[] = [];
  const load = vi.spyOn(PdfFonts.prototype, 'load').mockImplementation(async (key) => {
    loaded.push(key);
    if (failing.includes(key)) throw new Error('offline');
    return TEST_FONT;
  });
  await PdfExporter.export({ blocks }, { measurer: stubMeasurer(), fonts: new PdfFonts() } as never);
  const out = { lines: lines.mock.calls.length, operators: push.mock.calls.flat().map(String), loaded };
  for (const spy of [lines, push, load]) spy.mockRestore();
  return out;
}

afterEach(() => vi.restoreAllMocks());

describe('PDF of a document imported from Hangul', () => {
  it('places its text by the layout, and that of others as one string', async () => {
    const adjusted = async (hangul: boolean) =>
      (await exported([block('가나다', {}, hangul)])).operators.filter((op) => op.endsWith(' TJ')).length;
    expect(await adjusted(true)).toBe(1);
    expect(await adjusted(false)).toBe(0);
  });

  it('gives the last mark of a line spread between its letters its full width', async () => {
    const spread = block('가나(다)', { letterSpacing: 0 }, true);
    spread.style = { ...spread.style, alignment: 'justify', justifyKind: 'distribute' };
    const { operators } = await exported([spread]);
    // Both brackets are fitted into what the stub measured, the last no more.
    const [open, close] = operators.filter((op) => op.endsWith(' Tz')).map(parseFloat).filter((scale) => scale < 100);
    expect(close).toBeCloseTo(open, 6);
  });

  it('draws arrowheads at the size of the Korean faces, about their middle', async () => {
    const own = PDFFont.prototype.getCharacterSet;
    vi.spyOn(PDFFont.prototype, 'getCharacterSet').mockImplementation(function (this: PDFFont) { return [...own.call(this), 0x25b6]; });
    const sizes = async (text: string, style: InlineStyle = {}) =>
      (await exported([block(text, style, true)])).operators.filter((op) => op.endsWith(' Tf')).map((op) => Number(op.split(' ')[1]));
    expect(await sizes('가\u25B6나')).toEqual([10, 8, 10]);
    expect(await sizes('\u2023')).toEqual([5.2]);
    expect(await sizes('\u25B8')).toEqual([10]);
    const height = async (text: string) =>
      Number((await exported([block(text, {}, true)])).operators.find((op) => op.endsWith(' Tm'))!.split(' ')[5]);
    expect(await height('\u25B6') - await height('가')).toBeCloseTo(0.76, 2);
    // In the middle of its room, which negative spacing adds nothing to; the
    // stub measures both the same.
    const left = async (letterSpacing: number) =>
      parseFloat(/\[(.*)\] TJ/.exec((await exported([block('\u2023', { letterSpacing }, true)])).operators.find((op) => op.endsWith(' TJ'))!)![1]) || 0;
    expect(await left(-3)).toBe(await left(0));
  });

  it('draws the kinds of underline and strike of the canvas', async () => {
    const lines = async (style: InlineStyle, hangul = true) => (await exported([block('가나다', style, hangul)])).lines;
    expect(await lines({ underline: true })).toBe(1);
    expect(await lines({ underline: true, underlineStyle: 'double' })).toBe(2);
    expect(await lines({ underline: true, underlineStyle: 'wavy' })).toBeGreaterThan(4);
    expect(await lines({ strikethrough: true, strikeStyle: 'double' })).toBe(2);
    expect(await lines({ underline: true, underlineStyle: 'double' }, false)).toBe(1);
  });

  it('draws an underline over the background of its run', async () => {
    const order: string[] = [];
    const spies = (['drawRectangle', 'drawLine'] as const).map((name) => {
      const draw = PDFPage.prototype[name] as (...args: unknown[]) => void;
      return vi.spyOn(PDFPage.prototype, name).mockImplementation(function (this: PDFPage, ...args: unknown[]) {
        order.push(name);
        draw.apply(this, args);
      });
    });
    await exported([block('가나abc', { underline: true, underlineStyle: 'double', backgroundColor: '#FFFF00' }, true)]);
    for (const spy of spies) spy.mockRestore();
    expect(order).toContain('drawLine');
    expect(order.lastIndexOf('drawRectangle')).toBeLessThan(order.indexOf('drawLine'));
  });

  it('cuts the body where the canvas does', async () => {
    const clips = async (hangul: boolean) => (await exported([block('가', {}, hangul)])).operators.filter((op) => op === 'W').length;
    expect(await clips(true)).toBe(1);
    expect(await clips(false)).toBe(0);
  });

  it('fetches a font for a character the Korean ones lack, and does without it', async () => {
    const symbol = '\u274D';
    expect((await exported([block(symbol, {}, true)])).loaded).toContain('symbols-2');
    expect((await exported([block('가', {}, true)])).loaded).not.toContain('symbols-2');
    expect((await exported([block(symbol, {}, false)])).loaded).not.toContain('symbols-2');
    await expect(exported([block(symbol, {}, true)], ['symbols-2', 'symbols', 'math'])).resolves.toBeDefined();
  });

  it('draws the circled number of a list in a Korean font', async () => {
    const item = { type: 'list-item', listKind: 'ordered', listLevel: 0, marker: { numbering: 'circleNumDbPlain' } } as Partial<Block>;
    const drawn = vi.spyOn(PDFPage.prototype, 'drawText');
    expect((await exported([block('a', {}, false)])).loaded).toEqual([]);
    expect(drawn.mock.calls.map(([text]) => text)).toEqual(['a']);
    drawn.mockClear();
    expect((await exported([block('a', {}, false, item)])).loaded).toContain('kr-sans-regular');
    expect(drawn.mock.calls.map(([text]) => text).sort()).toEqual(['a', '\u2460']);
  });

  describe('has no font that is not in the file', () => {
    /** The fonts its pages name. */
    const fontsOf = async (blocks: Block[]) => {
      vi.spyOn(PdfFonts.prototype, 'load').mockImplementation(async () => TEST_FONT);
      const blob = await PdfExporter.export({ blocks }, { measurer: stubMeasurer(), fonts: new PdfFonts() } as never);
      const pdf = await PDFDocument.load(await new Promise<ArrayBuffer>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.readAsArrayBuffer(blob);
      }));
      const names = pdf.getPages().flatMap((page) => {
        const fonts = page.node.Resources()?.lookupMaybe(PDFName.of('Font'), PDFDict);
        return (fonts?.keys() ?? []).map((key) => fonts!.lookup(key, PDFDict).get(PDFName.of('BaseFont'))!.toString());
      });
      return [...new Set(names)].sort();
    };
    const SANS = '/WAFKRA+NotoSansKR-Regular';
    const item = { type: 'list-item', listKind: 'ordered', listLevel: 0 } as Partial<Block>;

    it('for the number of a list, in a cell too', async () => {
      const list = block('가', { fontFamily: '바탕' }, true, item);
      expect((await fontsOf([list])).filter((name) => !name.includes('+'))).toEqual([]);
      const table = { type: 'table', tableData: { columnWidths: [1], rows: [{ cells: [{ blocks: [list], style: {} }] }] } } as Partial<Block>;
      expect((await fontsOf([block('', {}, false, table)])).filter((name) => !name.includes('+'))).toEqual([]);
    });

    it('for text without a face, and Latin text in a Korean serif one', async () => {
      expect(await fontsOf([block('가', {}, true), block('- 1 -', {}, true)])).toEqual([SANS]);
      expect(await fontsOf([block('가', {}, true), block('abc', { fontFamily: '바탕' }, true)])).toEqual([SANS]);
      expect(await fontsOf([block('가', {}, true), block('  ', { fontFamily: 'Arial' }, true)])).toEqual([SANS]);
    });

    it('but for a Latin face, and in documents from elsewhere', async () => {
      expect(await fontsOf([block('가', {}, true), block('abc', { fontFamily: 'Arial' }, true)])).toEqual(['/Helvetica', SANS]);
      expect(await fontsOf([block('가', {}, false), block('abc', {}, false, item)])).toEqual(['/Helvetica', SANS]);
      expect(await fontsOf([block('abc', {}, false)])).toEqual(['/Helvetica']);
    });
  });

  it('draws characters without a glyph as what looks the same, or not at all', () => {
    const text = (value: string, hangul: boolean) => splitMixedScript(value, hangul).map((s) => s.text).join('');
    expect(text('a\u00AD\u200B\u2007b\u2219\u2023', true)).toBe('a b\u00B7\u25B8');
    // Hangul's faces draw a one-dot leader beside a letter at mid height, and a row of them is a leader all the same.
    expect(text('굴취\u2024채취, 임반(林班)\u2024', true)).toBe('굴취\u00B7채취, 임반(林班)\u00B7');
    expect(text('\u2024깊이', true)).toBe('\u00B7깊이');
    for (const row of ['제1장\u2024\u2024\u20243', '\u2024\u2024\u2024가', '제1장\u2024 \u2024 \u2024 3', '\u2024 ', '1\u20242 a\u2024b', '(3)\u2024']) {
      expect(text(row, true)).toBe(row.replace(/\u2024/g, '.'));
    }
    expect(text('굴취\u2024채취', false)).toBe('굴취\u2024채취');
    expect(text('a\u00ADb\u2219', false)).toBe('a\u00ADb\u2219');
  });

  it('is told by the scan, in table cells and page regions too', () => {
    const scan = (doc: Partial<Document>) => scanFontsUsed({ blocks: [], ...doc } as Document).hangul;
    expect(scan({ blocks: [block('a', {}, false)] })).toBeUndefined();
    const cell = { blocks: [block('a', {}, true)], style: {} };
    const table = { type: 'table', tableData: { columnWidths: [1], rows: [{ cells: [cell] }] } } as Partial<Block>;
    expect(scan({ blocks: [block('', {}, false, table)] })).toBe(true);
    expect(scan({ footer: { blocks: [block('a', {}, true)], marginFromEdge: 10 } })).toBe(true);
  });
});
