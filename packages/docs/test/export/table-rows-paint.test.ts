// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { paintTableRows } from '../../src/export/pdf-table-painter.js';
import { PdfPainter } from '../../src/export/pdf-painter.js';
import {
  createTableBlock, DEFAULT_BLOCK_STYLE, DEFAULT_PAGE_SETUP, getEffectiveDimensions, type Block, type Document,
} from '../../src/model/types.js';
import { computeLayout } from '../../src/view/layout.js';
import { DocCanvas } from '../../src/view/doc-canvas.js';
import { getPageYOffset, paginateLayout } from '../../src/view/pagination.js';
import { stubMeasurer } from '../view/_stub-measurer.js';

const { width, height } = getEffectiveDimensions(DEFAULT_PAGE_SETUP);
const { margins } = DEFAULT_PAGE_SETUP;
const TOP = margins.top;

const para = (text: string): Block => ({
  id: text, type: 'paragraph', inlines: [{ text, style: { fontSize: 10 } }],
  style: { ...DEFAULT_BLOCK_STYLE, lineHeightPt: 15, marginTop: 0, marginBottom: 0 },
});

/** One column: a header row, a tall row, and one of exactly 30 px with three lines. */
function lay() {
  const table = createTableBlock(3, 1);
  const data = table.tableData!;
  data.cellLayout = 'word';
  data.rowHeights = [40, 800, 30];
  data.rows[0].repeatHeader = true;
  data.rows[2].exactHeight = true;
  [['HEAD'], ['TALL'], ['CUT1', 'CUT2', 'CUT3']].forEach((texts, r) => {
    data.rows[r].cells[0].blocks = texts.map(para);
    data.rows[r].cells[0].style = { padding: 0, paddingY: 0, backgroundColor: r ? undefined : '#123456' };
  });
  const doc: Document = { blocks: [table], pageSetup: { ...DEFAULT_PAGE_SETUP } };
  const { layout } = computeLayout(doc.blocks, stubMeasurer(7), width - margins.left - margins.right);
  return { doc, layout, paginated: paginateLayout(layout, DEFAULT_PAGE_SETUP) };
}

type Rect = { y: number; height: number };

describe('header rows and rows of an exact height on the canvas', () => {
  /** What the second page paints: page-local y of texts and fills, and their clip. */
  function paint() {
    const { layout, paginated } = lay();
    const texts: Array<{ text: string; y: number; clip?: Rect }> = [];
    const fills: Rect[] = [];
    const stack: Array<Rect | undefined> = [];
    let clip: Rect | undefined;
    let path: Rect | undefined;
    const known: Record<string, unknown> = {
      save: () => stack.push(clip),
      restore: () => { clip = stack.pop(); },
      beginPath: () => { path = undefined; },
      rect: (_x: number, y: number, _w: number, h: number) => { path = { y, height: h }; },
      clip: () => { clip = path; },
      measureText: () => ({ width: 10 }),
      fillText: (text: string, _x: number, y: number) => texts.push({ text, y, clip }),
      fillRect(this: { fillStyle: string }, _x: number, y: number, _w: number, h: number) {
        if (this.fillStyle === '#123456') fills.push({ y, height: h });
      },
    };
    const ctx = new Proxy(known, { get: (target, key: string) => (key in target ? target[key] : () => {}) });
    const canvas = document.createElement('canvas');
    (canvas as unknown as { getContext: () => unknown }).getContext = () => ctx;
    new DocCanvas(canvas, true, stubMeasurer(7)).render(
      paginated, getPageYOffset(paginated, 1), width, height,
      undefined, undefined, false, undefined, undefined, layout,
    );
    // The canvas is moved by the scroll position: y counts from the document's top.
    const pageY = getPageYOffset(paginated, 1);
    return {
      texts: texts.map(({ text, y, clip }) => ({ text, y: y - pageY, end: clip && clip.y + clip.height - pageY })),
      fills: fills.map((fill) => ({ ...fill, y: fill.y - pageY })),
    };
  }

  it('paints the header row again, text and fill, at the top of the next page', () => {
    const { texts, fills } = paint();
    const [head] = texts.filter(({ text }) => text === 'HEAD');
    expect(head.y).toBeGreaterThan(TOP);
    expect(head.y).toBeLessThan(TOP + 40);
    expect(fills).toEqual([{ y: TOP, height: 40 }]);
  });

  it('cuts the text off at the end of the row', () => {
    const cut = paint().texts.filter(({ text }) => text.startsWith('CUT'));
    expect(cut.length).toBeGreaterThan(1);
    for (const { end } of cut) expect(end).toBeCloseTo(TOP + 40 + 30);
  });
});

describe('header rows and rows of an exact height in a PDF', () => {
  it('paints the header row on every page and clips the content of the other', async () => {
    const { doc, layout, paginated } = lay();
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    // Every face a run may ask for is this one.
    const fonts = new Proxy({}, { get: () => font });
    const pages = paginated.pages.map((page) => {
      const out = pdf.addPage([(width * 72) / 96, (height * 72) / 96]);
      const texts: string[] = [];
      const operators: string[] = [];
      vi.spyOn(out, 'drawText').mockImplementation((text) => { texts.push(text); });
      vi.spyOn(out, 'pushOperators').mockImplementation((...ops) => { operators.push(...ops.map(String)); });
      PdfPainter.paintPage(out, page, DEFAULT_PAGE_SETUP, fonts as never, {
        doc, imageMap: new Map(), layoutBlocks: layout.blocks, pages: paginated.pages,
      });
      return { texts, operators };
    });
    expect(pages.map(({ texts }) => texts.filter((text) => text === 'HEAD').length)).toEqual([1, 1]);
    expect(pages[0].operators.some((op) => op.startsWith('W'))).toBe(false);
    expect(pages[1].operators.some((op) => op.startsWith('W'))).toBe(true);
  });

  it('draws the top rule of a last row that a page cuts at its top', async () => {
    const { doc, layout } = lay();
    const page = (await PDFDocument.create()).addPage([600, 800]);
    const ys: number[] = [];
    vi.spyOn(page, 'drawLine').mockImplementation(({ start, end }) => { if (start.y === end.y) ys.push(800 - start.y); });
    // The last row, at 840, starts 6 px down in what is left of the page, which is at 100.
    paintTableRows(page, doc.blocks[0].tableData!, layout.blocks[0].layoutTable!, 0, 100 - 846, 800, {
      renderStartRow: 2, pageStartRow: 2, endRowIndex: 3, extent: { top: 0, bottom: 870 },
      clip: { x: 0, y: 100, width: 800, height: 24 },
    }, () => {});
    expect(Math.min(...ys)).toBeCloseTo(75);
    expect(Math.max(...ys)).toBeCloseTo(93);
  });

  it('tells the text painter where an exact row ends', async () => {
    const { doc, layout } = lay();
    const page = (await PDFDocument.create()).addPage([600, 800]);
    const seen: Array<number | undefined> = [];
    paintTableRows(page, doc.blocks[0].tableData!, layout.blocks[0].layoutTable!, 0, 0, 800, {
      renderStartRow: 0, pageStartRow: 0, endRowIndex: 3,
    }, (...args) => { seen.push(args.at(-1) as number | undefined); });
    expect(seen).toHaveLength(3);
    expect(seen[2]).toBeCloseTo(870);
  });
});
