// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { PDFDocument, type PDFImage } from 'pdf-lib';
import { PdfPainter } from '../../src/export/pdf-painter.js';
import {
  createBlock, createTableBlock, DEFAULT_PAGE_SETUP, getEffectiveDimensions,
  type Block, type ImageFloat,
} from '../../src/model/types.js';
import { DocCanvas } from '../../src/view/doc-canvas.js';
import { floatsInRegion, floatsOnPage } from '../../src/view/floats.js';
import { collectImageRects, findImageAtPoint, moveRect } from '../../src/view/image-selection-overlay.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { paintLayout } from '../../src/view/paint-layout.js';
import { getPageXOffset, getPageYOffset, paginateLayout } from '../../src/view/pagination.js';
import { capIndents } from '../../src/view/reflow.js';
import { stubMeasurer } from './_stub-measurer.js';

vi.mock('../../src/view/image-cache.js', async (original) => ({
  ...(await original<object>()),
  getOrLoadImage: (src: string) => ({ src, naturalWidth: 10, naturalHeight: 10, complete: true }),
}));

const { margins } = DEFAULT_PAGE_SETUP;
const picture = (src: string, float?: ImageFloat, width = 200, height = 100) =>
  ({ text: '\uFFFC', style: { image: { src, width, height, ...(float && { float }) } } });
const text = (s: string) => ({ text: s, style: {} });
const block = (...inlines: Block['inlines']): Block => ({ ...createBlock(), inlines });

function lay(blocks: Block[]) {
  const width = getEffectiveDimensions(DEFAULT_PAGE_SETUP).width - margins.left - margins.right;
  const { layout } = computeLayout(blocks, stubMeasurer(), width, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS);
  return { layout, pages: paginateLayout(layout, DEFAULT_PAGE_SETUP) };
}

describe('floating pictures: layout', () => {
  it('takes no room in the line', () => {
    const sizes = (b: Block) => lay([b]).layout.blocks[0].lines.map(({ width, height }) => ({ width, height }));
    const words = 'word '.repeat(100);
    const alone = sizes(block(text(words)));
    expect(sizes(block(picture('a', { x: 0, y: 0 }), text(words)))).toEqual(alone);
    expect(sizes(block(text(words), picture('a', { x: 0, y: 0, behind: true })))).toEqual(alone);
    expect(sizes(block(picture('a', { x: 0, y: 0 })))).toHaveLength(1);
    // In the line it does, as before.
    expect(sizes(block(picture('a'), text('x')))[0].height).toBeGreaterThanOrEqual(100);
  });

  it('is placed from its paragraph or from the page', () => {
    const second = block(text('b'), picture('p', { x: 10, y: 5 }), picture('q', { x: -20, y: 7, fromPage: true, behind: true }));
    const { layout, pages } = lay([block(text('a')), second]);
    const { y } = pages.pages[0].lines[1];
    expect(floatsOnPage(pages.pages[0], layout.blocks).map((f) => [f.x, f.y, f.behind, f.offset])).toEqual([
      [margins.left + 10, y + 5, false, 1], [margins.left - 20, 7, true, 2],
    ]);
  });

  it('is on the page its paragraph starts on, and only there', () => {
    const { layout, pages } = lay([block(text('a')), block(picture('p', { x: 0, y: 0 }), text('word '.repeat(6000)))]);
    const counts = pages.pages.map((page) => floatsOnPage(page, layout.blocks).length);
    expect(counts.length).toBeGreaterThan(1);
    expect(counts).toEqual([1, ...counts.slice(1).map(() => 0)]);
  });

  it('is placed from the cell its paragraph is in, at any depth', () => {
    const table = createTableBlock(2, 2);
    const inner = createTableBlock(1, 1);
    inner.tableData!.rows[0].cells[0].blocks = [block(text('x'), picture('in', { x: 3, y: 4 }))];
    table.tableData!.rows[1].cells[1].blocks = [block(text('a')), block(text('b'), picture('p', { x: 1, y: 2 })), inner];
    const { layout, pages } = lay([table]);
    const outer = layout.blocks[0].layoutTable!;
    const [p, q] = floatsOnPage(pages.pages[0], layout.blocks);
    const cell = { x: margins.left + outer.columnXOffsets[1], y: margins.top + outer.rowYOffsets[1] };
    const line = outer.cells[1][1].lines[0].height;
    expect(p.x).toBeCloseTo(cell.x + 4 + 1);
    expect(p.y).toBeGreaterThan(cell.y + line);
    expect(p.y).toBeLessThan(cell.y + 2 * line + 20);
    expect(q.x).toBeCloseTo(cell.x + 4 + 4 + 3);
    expect(q.y).toBeGreaterThan(p.y + line);
  });

  it('is placed on a header by the page', () => {
    const { layout } = lay([block(text('a')), block(text('b'), picture('p', { x: 1, y: 2 }), picture('q', { x: 1, y: 2, fromPage: true }))]);
    const [p, q] = floatsInRegion(layout.blocks, 50, 30, 0);
    expect(p).toMatchObject({ x: 51, y: 30 + layout.blocks[1].y + layout.blocks[1].lines[0].y + 2 });
    expect(q).toMatchObject({ x: 51, y: 2 });
  });
});

describe('floating pictures: painting', () => {
  const blocks = [
    block(picture('front', { x: 0, y: 0 }), text('words'), picture('behind', { x: 0, y: 0, behind: true })),
    block(picture('line')),
  ];
  const recorder = () => {
    const drawn: string[] = [];
    const ctx = new Proxy({}, {
      get: (_, name) => (name === 'drawImage' ? (image: { src: string }) => drawn.push(image.src)
        : name === 'fillText' ? (s: string) => s.trim() && drawn.push(s)
          : name === 'measureText' ? (s: string) => ({ width: s.length * 8 }) : () => {}),
      set: () => true,
    }) as unknown as CanvasRenderingContext2D;
    return { drawn, ctx };
  };

  it('draws them below and above the text on the canvas', () => {
    const { layout, pages } = lay(blocks);
    const { drawn, ctx } = recorder();
    const canvas = document.createElement('canvas');
    (canvas as unknown as { getContext: () => unknown }).getContext = () => ctx;
    new DocCanvas(canvas).render(pages, 0, 1000, 1200, undefined, undefined, true, undefined, undefined, layout);
    expect(drawn).toEqual(['behind', 'words', 'line', 'front']);
  });

  it('does so in a text box', () => {
    const { drawn, ctx } = recorder();
    paintLayout(ctx, lay(blocks).layout, 0, 0);
    expect(drawn).toEqual(['behind', 'words', 'line', 'front']);
  });

  it('does so in a PDF', async () => {
    const { layout, pages } = lay([blocks[1], block(picture('front', { x: 10, y: 20 }), picture('behind', { x: 0, y: 0, fromPage: true, behind: true }))]);
    const page = (await PDFDocument.create()).addPage([612, 792]);
    const drawImage = vi.spyOn(page, 'drawImage').mockImplementation(() => {});
    PdfPainter.paintPage(page, pages.pages[0], DEFAULT_PAGE_SETUP, {} as never, {
      doc: { blocks: [] }, layoutBlocks: layout.blocks,
      imageMap: new Map(['front', 'behind', 'line'].map((src) => [src, { embedded: src as unknown as PDFImage }])),
    } as never);
    expect(drawImage.mock.calls.map(([image]) => image)).toEqual(['behind', 'line', 'front']);
    // 96 dpi to points, and from the bottom up.
    expect(drawImage.mock.calls[0][1]).toMatchObject({ x: margins.left * 0.75, y: 792 - 75, width: 150, height: 75 });
  });
});

describe('floating pictures: on screen', () => {
  const words = block(text('words'), picture('behind', { x: 0, y: 0, behind: true }), picture('front', { x: 300, y: 0 }), picture('under', { x: 350, y: 0, behind: true }));
  const shown = () => {
    const { layout, pages } = lay([words]);
    const left = getPageXOffset(pages, 1000, 0) + margins.left;
    const top = getPageYOffset(pages, 0) + pages.pages[0].lines[0].y;
    return { rects: collectImageRects(layout, pages, 1000), left, top };
  };

  it('picks the topmost picture, and one behind only where there is no text', () => {
    const { rects, left, top } = shown();
    const at = (x: number, y: number, overText = false) => findImageAtPoint(rects, left + x, top + y, () => overText)?.offset;
    expect(at(360, 5)).toBe(6);
    expect(at(520, 5)).toBe(7);
    expect(at(100, 50)).toBe(5);
    expect(at(10, 5, true)).toBeUndefined();
    expect(at(310, 5, true)).toBe(6);
    expect(rects.get(`${words.id}:6`)).toMatchObject({ x: left + 300, y: top, layer: 'front' });
  });

  it('keeps part of a moved picture on its page', () => {
    const rect = shown().rects.get(`${words.id}:6`)!;
    const page = rect.page!;
    expect(moveRect(rect, 5, -6)).toMatchObject({ x: rect.x + 5, y: rect.y - 6 });
    expect(moveRect(rect, -1e6, -1e6)).toMatchObject({ x: page.x + 20 - rect.width, y: page.y + 20 - rect.height });
    expect(moveRect(rect, 1e6, 1e6)).toMatchObject({ x: page.x + page.width - 20, y: page.y + page.height - 20 });
  });

  it('stands in the line in the view without pages', () => {
    const table = createTableBlock(1, 1);
    table.tableData!.rows[0].cells[0].blocks = [words];
    const [plain, inTable] = capIndents([words, table], 400);
    for (const { inlines } of [plain, inTable.tableData!.rows[0].cells[0].blocks[0]]) {
      expect(inlines[1].style.image).toEqual({ src: 'behind', width: 200, height: 100 });
    }
    expect(words.inlines[1].style.image!.float).toBeDefined();
  });
});
