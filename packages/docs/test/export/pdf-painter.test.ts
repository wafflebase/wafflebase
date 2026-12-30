import { paintTableRows } from '../../src/export/pdf-table-painter.js';
import type { TableCell } from '../../src/model/types.js';
// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFArray, PDFDocument, PDFName, PDFDict, PDFPage, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { PdfPainter } from '../../src/export/pdf-painter.js';
import { PdfExporter } from '../../src/export/pdf-exporter.js';
import { PdfFonts, type PdfFontKey } from '../../src/export/pdf-fonts.js';
import { HANGUL_DOT_FACE } from '../../src/view/drawn-text.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { paginateLayout } from '../../src/view/pagination.js';
import {
  DEFAULT_BLOCK_STYLE,
  DEFAULT_PAGE_SETUP,
  createTableBlock,
  generateBlockId,
  getEffectiveDimensions,
} from '../../src/model/types.js';
import type { Block, Document, InlineStyle } from '../../src/model/types.js';

if (typeof Blob.prototype.arrayBuffer !== 'function') {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (Blob.prototype as any).arrayBuffer = function (this: Blob): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as ArrayBuffer);
      r.onerror = () => reject(r.error);
      r.readAsArrayBuffer(this);
    });
  };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEST_FONT = fs.readFileSync(
  path.resolve(__dirname, 'fixtures/fonts/test-cjk.ttf'),
).buffer as ArrayBuffer;

const ALL_KEYS: PdfFontKey[] = [
  'sans-regular','sans-bold','sans-italic','sans-boldItalic',
  'serif-regular','serif-bold','serif-italic','serif-boldItalic',
  'kr-sans-regular','kr-sans-bold',
  'kr-serif-regular','kr-serif-bold',
];

function fontsForTest(): PdfFonts {
  const sources: Partial<Record<PdfFontKey, () => Promise<ArrayBuffer>>> = {};
  for (const k of ALL_KEYS) sources[k] = () => Promise.resolve(TEST_FONT);
  return new PdfFonts({ sources });
}

const testFonts = fontsForTest;

import { stubMeasurer } from '../view/_stub-measurer.js';

// Alias so the existing `mockCtx()` call sites keep reading naturally.
const mockCtx = () => stubMeasurer();

describe('PdfPainter', () => {
  it('paints a simple paragraph onto a PDF page', async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.registerFontkit(fontkit);

    const fonts = await PdfPainter.embedAllFonts(pdfDoc, fontsForTest());

    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [{ text: 'Hello', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
      pageSetup: { ...DEFAULT_PAGE_SETUP },
    };

    const pageSetup = doc.pageSetup!;
    const { width: effectiveWidth } = getEffectiveDimensions(pageSetup);
    const contentWidth =
      effectiveWidth - pageSetup.margins.left - pageSetup.margins.right;

    const { layout } = computeLayout(doc.blocks, mockCtx(), contentWidth);
    const pagination = paginateLayout(layout, pageSetup);
    const lp = pagination.pages[0];
    const page = pdfDoc.addPage([
      (lp.width / 96) * 72,
      (lp.height / 96) * 72,
    ]);

    PdfPainter.paintPage(page, lp, pagination.pageSetup, fonts, {
      doc,
      imageMap: new Map(),
    });

    const bytes = await pdfDoc.save();
    const reloaded = await PDFDocument.load(bytes);
    expect(reloaded.getPageCount()).toBe(1);
  });
});

async function collectPaintedText(
  doc: Document,
  pageIndex = 0,
): Promise<string[]> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const fonts = await PdfPainter.embedAllFonts(pdfDoc, fontsForTest(), {
    needsKR: true,
    needsKRSerif: true,
    needsLatinSerif: true,
    needsBold: true,
    needsItalic: true,
    customFamilies: new Map(),
  });

  const pageSetup = doc.pageSetup ?? DEFAULT_PAGE_SETUP;
  const { width: effectiveWidth } = getEffectiveDimensions(pageSetup);
  const contentWidth =
    effectiveWidth - pageSetup.margins.left - pageSetup.margins.right;

  const { layout } = computeLayout(doc.blocks, mockCtx(), contentWidth);
  const pagination = paginateLayout(layout, pageSetup);
  const lp = pagination.pages[pageIndex];
  expect(lp).toBeDefined();

  const page = pdfDoc.addPage([
    (lp.width / 96) * 72,
    (lp.height / 96) * 72,
  ]);

  const paintedText: string[] = [];
  const drawTextSpy = vi.spyOn(page, 'drawText').mockImplementation(
    (text) => {
      paintedText.push(text);
    },
  );

  PdfPainter.paintPage(page, lp, pagination.pageSetup, fonts, {
    doc,
    imageMap: new Map(),
    layoutBlocks: layout.blocks,
  });

  drawTextSpy.mockRestore();
  return paintedText;
}

describe('PdfPainter table regressions', () => {
  it('paints text inside nested tables', async () => {
    const innerTable = createTableBlock(1, 1);
    innerTable.tableData!.rows[0].cells[0].blocks[0].inlines = [
      { text: 'Inner nested marker', style: {} },
    ];

    const outerTable = createTableBlock(1, 1);
    outerTable.tableData!.rows[0].cells[0].blocks = [innerTable];

    const doc: Document = {
      blocks: [outerTable],
      pageSetup: { ...DEFAULT_PAGE_SETUP },
    };

    const paintedText = await collectPaintedText(doc);
    expect(paintedText.join('')).toContain('Inner nested marker');
  });

  it('paints normal rows that follow a split row fragment on the same page', async () => {
    const tableBlock = createTableBlock(3, 1);
    const tableData = tableBlock.tableData!;

    const tallCell = tableData.rows[0].cells[0];
    tallCell.blocks = [];
    for (let i = 0; i < 60; i++) {
      tallCell.blocks.push({
        id: `split-row-p${i}`,
        type: 'paragraph',
        inlines: [{ text: `Split row paragraph ${i}`, style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      });
    }

    tableData.rows[1].cells[0].blocks[0].inlines = [
      { text: 'Follow-up row one marker', style: {} },
    ];
    tableData.rows[2].cells[0].blocks[0].inlines = [
      { text: 'Follow-up row two marker', style: {} },
    ];

    const doc: Document = {
      blocks: [tableBlock],
      pageSetup: { ...DEFAULT_PAGE_SETUP },
    };

    const pageSetup = doc.pageSetup!;
    const { width } = getEffectiveDimensions(pageSetup);
    const contentWidth = width - pageSetup.margins.left - pageSetup.margins.right;
    const { layout } = computeLayout(doc.blocks, mockCtx(), contentWidth);
    const pagination = paginateLayout(layout, pageSetup);
    const continuationPageIndex = pagination.pages.findIndex((page) =>
      page.lines.some(
        (pl) => pl.rowSplitOffset !== undefined && pl.rowSplitOffset > 0,
      ),
    );
    expect(continuationPageIndex).toBeGreaterThan(0);

    const paintedText = await collectPaintedText(doc, continuationPageIndex);
    const painted = paintedText.join('');
    expect(painted).toContain('Follow-up row one marker');
    expect(painted).toContain('Follow-up row two marker');
  });
});

async function renderWithStyle(
  style: InlineStyle,
  text: string = 'Sample',
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  // Tell embedAllFonts the test text might contain Korean so it
  // embeds the test CJK font for the kr-* keys instead of falling
  // back to Helvetica (which can't encode 한글 / list-marker glyphs).
  const fonts = await PdfPainter.embedAllFonts(pdfDoc, fontsForTest(), {
    needsKR: true,
    needsKRSerif: true,
    needsLatinSerif: true,
    needsBold: true,
    needsItalic: true,
    customFamilies: new Map(),
  });

  const doc: Document = {
    blocks: [{
      id: generateBlockId(),
      type: 'paragraph',
      inlines: [{ text, style }],
      style: { ...DEFAULT_BLOCK_STYLE },
    }],
    pageSetup: { ...DEFAULT_PAGE_SETUP },
  };

  const pageSetup = doc.pageSetup!;
  const { width: effectiveWidth } = getEffectiveDimensions(pageSetup);
  const contentWidth =
    effectiveWidth - pageSetup.margins.left - pageSetup.margins.right;

  const { layout } = computeLayout(doc.blocks, mockCtx(), contentWidth);
  const pagination = paginateLayout(layout, pageSetup);
  const lp = pagination.pages[0];
  const page = pdfDoc.addPage([
    (lp.width / 96) * 72,
    (lp.height / 96) * 72,
  ]);

  PdfPainter.paintPage(page, lp, pagination.pageSetup, fonts, {
    doc,
    imageMap: new Map(),
  });

  return await pdfDoc.save();
}

describe('PdfPainter inline styles', () => {
  it('draws underline below baseline for underlined runs', async () => {
    const plain = await renderWithStyle({});
    const styled = await renderWithStyle({ underline: true });
    expect(styled.byteLength).toBeGreaterThan(plain.byteLength);
  });

  it('draws an underline in its own colour, else in that of the text', async () => {
    const drawn = vi.spyOn(PDFPage.prototype, 'drawLine');
    const colours = async (style: InlineStyle) => {
      drawn.mockClear();
      await renderWithStyle({ underline: true, color: '#0000FF', ...style });
      return drawn.mock.calls.map(([o]) => o.color);
    };
    expect(await colours({ underlineColor: '#00FF00' })).toEqual([rgb(0, 1, 0)]);
    expect(await colours({})).toEqual([rgb(0, 0, 1)]);
    // A colour taken off, as the clipboard may keep it.
    expect(await colours({ underlineColor: { kind: 'srgb', value: '' } })).toEqual([rgb(0, 0, 1)]);
    drawn.mockRestore();
  });

  it('draws a boxed number as a square with smaller digits', async () => {
    const square = vi.spyOn(PDFPage.prototype, 'drawRectangle');
    const drawText = vi.spyOn(PDFPage.prototype, 'drawText');
    await renderWithStyle({ fontSize: 20 }, 'a3\u20DEb');
    expect(square.mock.calls.map(([o]) => [o!.width, o!.height])).toEqual([[expect.closeTo(15.6), expect.closeTo(15.6)]]);
    const texts = drawText.mock.calls.map(([t, o]) => [t, o!.size]);
    expect(texts).toEqual([['a', 20], ['3', expect.closeTo(14)], ['b', 20]]);
    square.mockRestore();
    drawText.mockRestore();
  });

  it('draws a circled number as a circle', async () => {
    const square = vi.spyOn(PDFPage.prototype, 'drawRectangle');
    const circle = vi.spyOn(PDFPage.prototype, 'drawEllipse');
    await renderWithStyle({ fontSize: 20 }, 'a51\u20DDb');
    expect(square).not.toHaveBeenCalled();
    expect(circle.mock.calls.map(([o]) => [o!.xScale, o!.yScale])).toEqual([[expect.closeTo(9), expect.closeTo(9)]]);
    square.mockRestore();
    circle.mockRestore();
  });

  it('draws the middle dot of a Hangul import as the canvas does', async () => {
    const drawText = vi.spyOn(PDFPage.prototype, 'drawText').mockImplementation(() => {});
    await renderWithStyle({ eaFontFamily: HANGUL_DOT_FACE }, '\u318D');
    await renderWithStyle({}, '\u318D');
    expect(drawText.mock.calls.map(([t]) => t)).toEqual(['\u30FB', '\u318D']);
    drawText.mockRestore();
  });

  it('draws background rectangle for backgroundColor runs', async () => {
    const plain = await renderWithStyle({});
    const styled = await renderWithStyle({ backgroundColor: '#FFFF00' });
    expect(styled.byteLength).toBeGreaterThan(plain.byteLength);
  });

  it('marks a run of a Hangul import over the height of its line, as the canvas does', async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.registerFontkit(fontkit);
    const page = pdfDoc.addPage([600, 800]);
    const box = vi.spyOn(page, 'drawRectangle').mockImplementation(() => {});
    vi.spyOn(page, 'drawText').mockImplementation(() => {});
    const fonts = await PdfPainter.embedAllFonts(pdfDoc, fontsForTest());
    const run = { x: 0, width: 40, text: 'a', charOffsets: [40], inline: { text: 'a', style: { fontSize: 15, backgroundColor: '#0000ff' } } };
    (PdfPainter as unknown as { paintRun: (...args: unknown[]) => void }).paintRun(
      page, run, 0, 100, 40, undefined, 800, fonts, { imageMap: new Map(), hangul: true },
    );
    expect(box.mock.calls[0][0]).toMatchObject({ y: expect.closeTo(800 - 105), height: expect.closeTo(30) });
  });

  it('draws the header before the body, as the canvas does', async () => {
    const drawn: string[] = [];
    const drawText = vi.spyOn(PDFPage.prototype, 'drawText').mockImplementation((t) => { drawn.push(t); });
    const block = (text: string): Block => ({ id: generateBlockId(), type: 'paragraph', inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE } });
    await PdfExporter.export({ blocks: [block('body')], header: { blocks: [block('head')], marginFromEdge: 48 } }, { fonts: fontsForTest(), measurer: stubMeasurer() });
    drawText.mockRestore();
    expect(drawn.join(' ')).toMatch(/head.*body/);
  });

  it('draws strike line for strikethrough runs', async () => {
    const plain = await renderWithStyle({});
    const styled = await renderWithStyle({ strikethrough: true });
    expect(styled.byteLength).toBeGreaterThan(plain.byteLength);
  });

  it('renders superscript with smaller size and y-offset', async () => {
    const plain = await renderWithStyle({});
    const sup = await renderWithStyle({ superscript: true });
    expect(sup).not.toEqual(plain);
  });

  it('renders subscript with smaller size and y-offset', async () => {
    const plain = await renderWithStyle({});
    const sub = await renderWithStyle({ subscript: true });
    expect(sub).not.toEqual(plain);
  });

  it('applies oblique transform for italic Korean text', async () => {
    const koreanRegular = await renderWithStyle({}, '안녕');
    const koreanItalic = await renderWithStyle({ italic: true }, '안녕');
    expect(koreanItalic).not.toEqual(koreanRegular);
  });

  it('produces a valid PDF for italic Korean (re-loadable)', async () => {
    const bytes = await renderWithStyle({ italic: true }, '안녕');
    const reloaded = await PDFDocument.load(bytes);
    expect(reloaded.getPageCount()).toBe(1);
  });

  it('emits link annotations for href runs', async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.registerFontkit(fontkit);
    await PdfPainter.embedAllFonts(pdfDoc, fontsForTest());

    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [{ text: 'click here', style: { href: 'https://example.com' } }],
        style: { ...DEFAULT_BLOCK_STYLE },
      }],
      pageSetup: { ...DEFAULT_PAGE_SETUP },
    };

    const blob = await PdfExporter.export(doc, { fonts: testFonts(), measurer: mockCtx() });
    const reloaded = await PDFDocument.load(await blob.arrayBuffer());
    const page = reloaded.getPage(0);
    const annotsRef = page.node.get(PDFName.of('Annots'));
    expect(annotsRef).toBeDefined();
    // pdf-lib auto-creates an empty Annots array on every page, so we
    // additionally assert the page actually has at least one annotation.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const size = (annotsRef as any).size?.() ?? (annotsRef as any).array?.length ?? 0;
    expect(size).toBeGreaterThan(0);
  });
});

describe('embedAllFonts — custom Google Fonts', () => {
  function fontsWithCustom(
    extra: Record<string, () => Promise<ArrayBuffer>>,
  ): PdfFonts {
    const sources: Partial<Record<PdfFontKey, () => Promise<ArrayBuffer>>> = {};
    for (const k of ALL_KEYS) sources[k] = () => Promise.resolve(TEST_FONT);
    Object.assign(sources, extra);
    return new PdfFonts({ sources });
  }

  const usage = (customFamilies: Map<string, { needsBold: boolean; regular: string; bold?: string }>) => ({
    needsKR: false, needsKRSerif: false, needsLatinSerif: false,
    needsBold: true, needsItalic: false, customFamilies,
  });

  it('embeds distinct regular + bold faces for a custom family', async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.registerFontkit(fontkit);
    const fonts = fontsWithCustom({
      'custom:Roboto:regular': () => Promise.resolve(TEST_FONT),
      'custom:Roboto:bold': () => Promise.resolve(TEST_FONT),
    });
    const embedded = await PdfPainter.embedAllFonts(pdfDoc, fonts, usage(
      new Map([['Roboto', { needsBold: true, regular: 'https://x/r.ttf', bold: 'https://x/b.ttf' }]]),
    ));
    expect(embedded['custom:Roboto:regular']).toBeDefined();
    expect(embedded['custom:Roboto:bold']).toBeDefined();
    expect(embedded['custom:Roboto:bold']).not.toBe(embedded['custom:Roboto:regular']);
  });

  it('aliases bold to the regular face when the family has no bold cut', async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.registerFontkit(fontkit);
    const fonts = fontsWithCustom({
      'custom:Lobster:regular': () => Promise.resolve(TEST_FONT),
    });
    const embedded = await PdfPainter.embedAllFonts(pdfDoc, fonts, usage(
      new Map([['Lobster', { needsBold: true, regular: 'https://x/l.ttf' }]]),
    ));
    expect(embedded['custom:Lobster:bold']).toBe(embedded['custom:Lobster:regular']);
  });

  it('drops a family whose fetch fails (no key emitted → standard fallback)', async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.registerFontkit(fontkit);
    const fonts = fontsWithCustom({
      'custom:Bad:regular': () => Promise.reject(new Error('network down')),
    });
    const embedded = await PdfPainter.embedAllFonts(pdfDoc, fonts, usage(
      new Map([['Bad', { needsBold: false, regular: 'https://x/bad.ttf' }]]),
    ));
    expect(embedded['custom:Bad:regular']).toBeUndefined();
  });
});

describe('PdfExporter — custom font embedding', () => {
  const robotoDoc = (): Document => ({
    blocks: [{
      id: generateBlockId(),
      type: 'paragraph',
      inlines: [{ text: 'Hello', style: { fontFamily: 'Roboto' } }],
      style: { ...DEFAULT_BLOCK_STYLE },
    }],
    pageSetup: { ...DEFAULT_PAGE_SETUP },
  });

  function fontsWithRoboto(): PdfFonts {
    const sources: Partial<Record<PdfFontKey, () => Promise<ArrayBuffer>>> = {};
    for (const k of ALL_KEYS) sources[k] = () => Promise.resolve(TEST_FONT);
    sources['custom:Roboto:regular'] = () => Promise.resolve(TEST_FONT);
    return new PdfFonts({ sources });
  }

  // pdf-lib saves with object-stream + Flate compression, so the font name
  // is unreadable in the raw bytes. Reload and count embedded font
  // *programs* (FontFile/FontFile2/FontFile3) instead — a StandardFont
  // (Helvetica/Times) embeds none; a custom TrueType embed adds one.
  const embeddedFontPrograms = async (blob: Blob): Promise<number> => {
    const re = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()));
    let count = 0;
    for (const [, obj] of re.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFDict) {
        for (const k of ['FontFile', 'FontFile2', 'FontFile3']) {
          if (obj.has(PDFName.of(k))) count++;
        }
      }
    }
    return count;
  };

  it('embeds the real face when a resolver maps the family', async () => {
    const blob = await PdfExporter.export(robotoDoc(), {
      fonts: fontsWithRoboto(),
      measurer: mockCtx(),
      fontResolver: (family) => (family === 'Roboto' ? { regular: 'https://x/r.ttf' } : undefined),
    });
    expect(await embeddedFontPrograms(blob)).toBe(1);
  });

  it('falls back to a StandardFont (no embedded binary) without a resolver', async () => {
    const blob = await PdfExporter.export(robotoDoc(), {
      fonts: fontsWithRoboto(),
      measurer: mockCtx(),
    });
    expect(await embeddedFontPrograms(blob)).toBe(0);
  });
});

describe('PdfPainter font-relative baseline', () => {
  it('draws text on the line baseline the layout computed, not the centred one', async () => {
    const doc: Document = {
      blocks: [{
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [{ text: 'Spaced', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE, lineHeight: 2, authoredLineHeight: true },
      }],
      pageSetup: { ...DEFAULT_PAGE_SETUP },
    };
    const pdfDoc = await PDFDocument.create();
    pdfDoc.registerFontkit(fontkit);
    const fonts = await PdfPainter.embedAllFonts(pdfDoc, fontsForTest(), {
      needsKR: false, needsKRSerif: false, needsLatinSerif: false,
      needsBold: false, needsItalic: false, customFamilies: new Map(),
    });
    const pageSetup = DEFAULT_PAGE_SETUP;
    const { width } = getEffectiveDimensions(pageSetup);
    const { layout } = computeLayout(
      doc.blocks, mockCtx(), width - pageSetup.margins.left - pageSetup.margins.right,
      undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS,
    );
    const lp = paginateLayout(layout, pageSetup).pages[0];
    const pl = lp.lines[0];
    // Double spacing puts the extra line below the text, so the font-relative
    // baseline is well above the centred one; the PDF must agree with canvas.
    expect(pl.line.baseline).toBeDefined();
    expect(pl.line.baseline!).toBeLessThan(pl.line.height / 2);

    const pageHeightPt = (lp.height / 96) * 72;
    const page = pdfDoc.addPage([(lp.width / 96) * 72, pageHeightPt]);
    const ys: number[] = [];
    vi.spyOn(page, 'drawText').mockImplementation((_text, opts) => {
      ys.push(opts!.y!);
    });
    PdfPainter.paintPage(page, lp, pageSetup, fonts, {
      doc, imageMap: new Map(), layoutBlocks: layout.blocks,
    });
    expect(ys[0]).toBeCloseTo(pageHeightPt - ((pl.y + pl.line.baseline!) / 96) * 72, 3);
  });
});

describe('PdfPainter letter and word spacing', () => {
  async function paint(style: InlineStyle, text: string, runWidthPt?: number) {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.registerFontkit(fontkit);
    const fonts = await PdfPainter.embedAllFonts(pdfDoc, fontsForTest(), {
      needsKR: true, needsKRSerif: false, needsLatinSerif: false,
      needsBold: false, needsItalic: true, customFamilies: new Map(),
    });
    const doc: Document = {
      blocks: [{
        id: generateBlockId(), type: 'paragraph',
        inlines: [{ text, style }], style: { ...DEFAULT_BLOCK_STYLE },
      }],
      pageSetup: { ...DEFAULT_PAGE_SETUP },
    };
    const { layout } = computeLayout(doc.blocks, mockCtx(), 600);
    // One run for the whole text, so spacing inside it is what is tested.
    const line = layout.blocks[0].lines[0];
    line.runs = [{ ...line.runs[0], text, ...(runWidthPt !== undefined && { width: (runWidthPt * 96) / 72 }) }];
    const lp = paginateLayout(layout, DEFAULT_PAGE_SETUP).pages[0];
    const page = pdfDoc.addPage([600, 800]);
    const drawn: Array<{ text: string; x: number; width: number }> = [];
    vi.spyOn(page, 'drawText').mockImplementation((t, o) => {
      drawn.push({ text: t, x: o!.x!, width: o!.font!.widthOfTextAtSize(t, o!.size!) });
    });
    const operators: string[] = [];
    vi.spyOn(page, 'pushOperators').mockImplementation((...ops) => {
      operators.push(...ops.map(String));
    });
    PdfPainter.paintPage(page, lp, DEFAULT_PAGE_SETUP, fonts, {
      doc, imageMap: new Map(), layoutBlocks: layout.blocks,
    });
    return { drawn, operators };
  }

  it('advances each word by the spacing the layout measured', async () => {
    const { drawn, operators } = await paint(
      { fontSize: 10, letterSpacing: -1, wordSpacing: 4 }, 'ab cd',
    );
    expect(drawn.map((d) => d.text)).toEqual(['ab ', 'cd']);
    expect(drawn[1].x - drawn[0].x).toBeCloseTo(drawn[0].width - 3 + 4, 5);
    expect(operators).toContain('-1 Tc');
  });

  it('carries the spacing across the Korean/Latin font segments', async () => {
    const { drawn } = await paint(
      { fontSize: 10, letterSpacing: -1, wordSpacing: 4 }, '가나 다라',
    );
    // The space is its own segment: Korean text and ASCII use two fonts.
    expect(drawn.map((d) => d.text)).toEqual(['가나', ' ', '다라']);
    expect(drawn[1].x - drawn[0].x).toBeCloseTo(drawn[0].width - 2, 5);
    expect(drawn[2].x - drawn[1].x).toBeCloseTo(drawn[1].width - 1 + 4, 5);
  });

  it('scales the spacing of superscripts like the layout does', async () => {
    const { drawn, operators } = await paint(
      { fontSize: 10, letterSpacing: -1, wordSpacing: 5, superscript: true }, 'a b',
    );
    expect(drawn[1].x - drawn[0].x).toBeCloseTo(drawn[0].width - 1.2 + 3, 5);
    expect(operators).toContain('-0.6 Tc');
  });

  it('squeezes glyphs with Tz and keeps the letter spacing absolute', async () => {
    const { drawn, operators } = await paint(
      { fontSize: 10, charScale: 0.8, letterSpacing: -1, wordSpacing: 4 }, 'ab cd',
    );
    expect(operators).toContain('80 Tz');
    // Tz scales Tc too, so -1 pt is written as -1 / 0.8.
    expect(operators).toContain('-1.25 Tc');
    expect(drawn[1].x - drawn[0].x).toBeCloseTo(drawn[0].width * 0.8 - 3 + 4, 5);
  });

  it('draws capitals, small ones at 80 % of the size', async () => {
    expect((await paint({ fontSize: 10, caps: 'all' }, 'straße')).drawn.map((d) => d.text)).toEqual(['STRASSE']);
    const { drawn } = await paint({ fontSize: 10, caps: 'small' }, 'Aa');
    expect(drawn.map((d) => d.text)).toEqual(['A', 'A']);
    expect(drawn[1].width).toBeCloseTo(drawn[0].width * 0.8, 5);
    expect(drawn[1].x - drawn[0].x).toBeCloseTo(drawn[0].width, 5);
  });

  it('fills the width Hangul was laid out in, up to 1 em a syllable', async () => {
    const step = async (fontFamily: string, runWidthPt: number) => {
      const { drawn } = await paint({ fontSize: 10, fontFamily }, '가나 다라', runWidthPt);
      return (drawn[1].x - drawn[0].x - drawn[0].width) / 2;
    };
    const { drawn } = await paint({ fontSize: 10 }, '가나 다라');
    const natural = drawn.reduce((sum, d) => sum + d.width, 0);
    const upToEm = 10 - drawn[0].width / 2;
    expect(upToEm).toBeGreaterThan(0.1);
    expect(await step('Malgun Gothic', natural + 0.2)).toBeCloseTo(0.05, 5);
    expect(await step('Malgun Gothic', natural + 100)).toBeCloseTo(upToEm, 5);
    expect(await step('Malgun Gothic', natural - 5)).toBeCloseTo(0, 5);
    expect(await step('Nanum Gothic', natural + 0.2)).toBeCloseTo(0, 5);
  });

  it('counts a boxed number as one em when it fills that width', async () => {
    const style = { fontSize: 20, fontFamily: 'Malgun Gothic' };
    const syllable = (await paint(style, '가')).drawn[0].width;
    const last = async (digits: string) => (await paint(style, `가${digits}\u20DE가`, 2 * syllable + 20 + 0.4)).drawn.at(-1)!.x;
    // Two digits are wider than one em, but both numbers are drawn in one.
    expect(await last('10')).toBeCloseTo(await last('3'), 5);
  });

  it('draws an unspaced run whole', async () => {
    const { drawn, operators } = await paint({ fontSize: 10 }, 'ab cd');
    expect(drawn.map((d) => d.text)).toEqual(['ab cd']);
    expect(operators.some((o) => o.endsWith('Tc'))).toBe(false);
  });
});

describe('PdfPainter merged-cell line over a row break', () => {
  /** How many passes draw the centred merged line, over all pages. */
  async function timesPainted(
    filler: number,
    opts: { rowLines?: number; cantSplit?: boolean; log?: string[]; boxTops?: number[]; linkTops?: number[];
      rules?: Array<{ page: number; y: number; x: number }>; setup?: (merged: TableCell) => void } = {},
  ): Promise<number> {
    const log = opts.log ?? [];
    const flat = (text: string): Document['blocks'][number] => ({
      id: generateBlockId(), type: 'paragraph',
      inlines: [{ text, style: { fontSize: 12 } }],
      style: { ...DEFAULT_BLOCK_STYLE, marginTop: 0, marginBottom: 0 },
    });
    const table = createTableBlock(2, 2);
    const td = table.tableData!;
    td.cellLayout = 'hwp';
    const merged = td.rows[0].cells[0];
    merged.rowSpan = 2;
    merged.style = { ...merged.style, verticalAlign: 'middle' };
    merged.blocks = [flat('MERGED')];
    opts.setup?.(merged);
    td.rows[1].cells[0].colSpan = 0;
    for (const row of td.rows) {
      if (opts.cantSplit) row.cantSplit = true;
      row.cells[1].blocks = Array.from({ length: opts.rowLines ?? 3 }, () => flat('a'));
    }
    const doc: Document = {
      blocks: [...Array.from({ length: filler }, () => flat('x')), table],
      pageSetup: { ...DEFAULT_PAGE_SETUP },
    };
    const pdfDoc = await PDFDocument.create();
    pdfDoc.registerFontkit(fontkit);
    const fonts = await PdfPainter.embedAllFonts(pdfDoc, fontsForTest(), {
      needsKR: false, needsKRSerif: false, needsLatinSerif: false,
      needsBold: false, needsItalic: false, customFamilies: new Map(),
    });
    const { width } = getEffectiveDimensions(DEFAULT_PAGE_SETUP);
    const { left, right } = DEFAULT_PAGE_SETUP.margins;
    const { layout } = computeLayout(
      doc.blocks, stubMeasurer(7), width - left - right,
      undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS,
    );
    const { pages } = paginateLayout(layout, DEFAULT_PAGE_SETUP);
    let count = 0;
    pages.forEach((lp) => {
      const page = pdfDoc.addPage([600, 800]);
      log.push('page');
      vi.spyOn(page, 'drawText').mockImplementation((t) => {
        if (t === 'MERGED') { count++; log.push('text'); }
      });
      vi.spyOn(page, 'drawRectangle').mockImplementation((o) => {
        log.push('background');
        // Page-local px of the box's top, on pages after the first.
        if (lp !== pages[0]) opts.boxTops?.push(((800 - o!.y! - o!.height!) * 96) / 72);
      });
      vi.spyOn(page, 'drawLine').mockImplementation((o) => {
        if (o.start.y !== o.end.y) return;
        opts.rules?.push({
          page: pages.indexOf(lp), y: ((800 - o.start.y) * 96) / 72, x: (o.start.x * 96) / 72,
        });
      });
      vi.spyOn(page, 'pushOperators').mockImplementation((...ops) => {
        for (const op of ops) if (/^[qQ]$/.test(String(op))) log.push(String(op));
      });
      PdfPainter.paintPage(page, lp, DEFAULT_PAGE_SETUP, fonts, {
        doc, imageMap: new Map(), layoutBlocks: layout.blocks, pages,
      });
      const annots = page.node.Annots();
      for (let i = 0; i < (annots?.size() ?? 0); i++) {
        const { y, height } = annots!.lookup(i, PDFDict).lookup(PDFName.of('Rect'), PDFArray).asRectangle();
        if (lp !== pages[0]) opts.linkTops?.push(((800 - y - height) * 96) / 72);
      }
    });
    return count;
  }

  it('repaints it only after a split fragment clipped it', async () => {
    const clipAbove = vi.spyOn(
      PdfPainter as unknown as { clipAbove: (...args: unknown[]) => void }, 'clipAbove',
    );
    // Whole rows: a PDF page does not clip, so the owning pass shows it all.
    expect(await timesPainted(35)).toBe(1);
    expect(clipAbove).not.toHaveBeenCalled();
    // Row 0 splits; its last fragment cuts the line at the row boundary.
    expect(await timesPainted(38)).toBeGreaterThan(1);
    // The repeat stays out of the top margin.
    expect(clipAbove).toHaveBeenCalledWith(
      expect.anything(), DEFAULT_PAGE_SETUP.margins.top, expect.any(Number),
    );
    clipAbove.mockRestore();
  });

  it('paints no background over a line that crosses into a split row', async () => {
    const log: string[] = [];
    await timesPainted(35, {
      log, setup: (m) => { m.style = { ...m.style, backgroundColor: '#ffeeaa' }; },
    });
    const page = log.slice(0, log.indexOf('page', 1));
    expect(page.filter((e) => e === 'background').length).toBeGreaterThan(1);
    expect(page.lastIndexOf('background')).toBeLessThan(page.indexOf('text'));
  });

  it('keeps a merged cell carried to the next page out of the top margin', async () => {
    const boxTops: number[] = [];
    await timesPainted(38, {
      boxTops, setup: (m) => { m.style = { ...m.style, backgroundColor: '#ffeeaa' }; },
    });
    expect(boxTops.length).toBeGreaterThan(0);
    for (const top of boxTops) {
      expect(top).toBeGreaterThanOrEqual(DEFAULT_PAGE_SETUP.margins.top - 1e-6);
    }
  });

  it('closes a merged cell at the page break only, not where a row splits', async () => {
    const rules: Array<{ page: number; y: number; x: number }> = [];
    await timesPainted(35, { rules });
    const { left, top } = DEFAULT_PAGE_SETUP.margins;
    // Rules of the merged column: the box's top and bottom on each page.
    const ys = (page: number) => [...new Set(
      rules.filter((l) => l.page === page && Math.abs(l.x - left) < 1).map((l) => Math.round(l.y)),
    )];
    expect(ys(0)).toHaveLength(2);
    expect(ys(1)).toHaveLength(2);
    expect(Math.min(...ys(1))).toBe(Math.round(top));
    const { height } = getEffectiveDimensions(DEFAULT_PAGE_SETUP);
    expect(Math.max(...ys(0))).toBeLessThanOrEqual(height - DEFAULT_PAGE_SETUP.margins.bottom);
  });

  it('keeps the link of a carried line out of the top margin too', async () => {
    // The line overhangs the page top both in row 0's last fragment and in
    // the pass over row 1 that carries it.
    const linkTops: number[] = [];
    await timesPainted(35, {
      linkTops, rowLines: 6,
      setup: (m) => { m.blocks[0].inlines[0].style = { fontSize: 72, href: 'https://example.com' }; },
    });
    expect(linkTops).toHaveLength(2);
    for (const y of linkTops) expect(y).toBeCloseTo(DEFAULT_PAGE_SETUP.margins.top, 6);
  });

  it('leaves out cells that end above the pass, met on the way to a merged one', async () => {
    const table = createTableBlock(3, 2);
    const td = table.tableData!;
    td.rows[0].cells[0].rowSpan = 3;
    td.rows[1].cells[0].colSpan = 0;
    td.rows[2].cells[0].colSpan = 0;
    const { layout } = computeLayout(
      [table], stubMeasurer(7), 400,
      undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS,
    );
    const page = (await PDFDocument.create()).addPage([600, 800]);
    const drawLine = vi.spyOn(page, 'drawLine').mockImplementation(() => {});
    paintTableRows(page, td, layout.blocks[0].layoutTable!, 0, 0, 800, {
      renderStartRow: 0, pageStartRow: 2, endRowIndex: 3,
    }, () => {});
    // The merged cell and row 2's own cell, four edges each.
    expect(drawLine).toHaveBeenCalledTimes(8);
  });

  it('repeats a line the edge of the paper cut', async () => {
    const tall = (m: TableCell) => {
      m.blocks[0].inlines[0].style = { fontSize: 300 };
    };
    expect(await timesPainted(28, { rowLines: 12, cantSplit: true, setup: tall })).toBe(2);
  });

  it('draws the leader and the underline of a tab over its width', async () => {
    const block: Block = {
      id: 'tab', type: 'paragraph', inlines: [{ text: 'a\tb', style: { fontSize: 7.5, underline: true } }],
      style: { ...DEFAULT_BLOCK_STYLE, wordTabs: true, tabStops: [{ pos: 100, align: 'left', leader: 'dot' }] },
    };
    const { layout } = computeLayout([block], stubMeasurer(10), 400);
    const pagination = paginateLayout(layout, DEFAULT_PAGE_SETUP);
    const pdf = await PDFDocument.create();
    pdf.registerFontkit(fontkit);
    const fonts = await PdfPainter.embedAllFonts(pdf, fontsForTest(), {
      needsKR: false, needsKRSerif: false, needsLatinSerif: false, needsBold: false, needsItalic: false, customFamilies: new Map(),
    });
    const page = pdf.addPage([600, 800]);
    const drawText = vi.spyOn(page, 'drawText').mockImplementation(() => {});
    const drawLine = vi.spyOn(page, 'drawLine').mockImplementation(() => {});
    PdfPainter.paintPage(page, pagination.pages[0], pagination.pageSetup, fonts, {
      doc: { blocks: [block] }, imageMap: new Map(), layoutBlocks: layout.blocks,
    });
    const texts = drawText.mock.calls.map(([text]) => text);
    expect(texts).toHaveLength(3);
    expect(texts[1]).toMatch(/^\.{10,}$/);
    const { start, end } = drawLine.mock.calls[1][0];
    expect(end.x - start.x).toBeCloseTo(90 * 0.75);
  });

  it('closes every graphics state it opens, for text, marker and nested table', async () => {
    const clipAbove = vi.spyOn(
      PdfPainter as unknown as { clipAbove: (...args: unknown[]) => void }, 'clipAbove',
    );
    const balanced = (log: string[]) =>
      expect(log.filter((e) => e === 'q').length).toBe(log.filter((e) => e === 'Q').length);
    let log: string[] = [];
    await timesPainted(38, {
      log, setup: (m) => { Object.assign(m.blocks[0], { type: 'list-item', listKind: 'unordered', listLevel: 0 }); },
    });
    balanced(log);
    // One pass carries the line; its text and marker are each clipped.
    expect(clipAbove).toHaveBeenCalledTimes(2);

    clipAbove.mockClear();
    log = [];
    await timesPainted(38, { log, setup: (m) => { m.blocks = [createTableBlock(1, 1)]; } });
    expect(clipAbove).toHaveBeenCalled();
    balanced(log);
    clipAbove.mockRestore();
  });
});
