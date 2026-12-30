// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { DocxExporter } from '../../src/export/docx-exporter.js';
import { PdfExporter } from '../../src/export/pdf-exporter.js';
import { DocxImporter } from '../../src/import/docx-importer.js';
import { HwpImporter, HwpxExporter } from '../../src/hwp.js';
import { parseBlockStyleAttrs, serializeBlockStyleAttrs } from '../../src/model/crdt-attrs.js';
import { Doc } from '../../src/model/document.js';
import { createBlock, createTableBlock, DEFAULT_PAGE_SETUP, resolvePageSetup, type Block, type Document } from '../../src/model/types.js';
import { MemDocStore } from '../../src/store/memory.js';
import { layoutRegions, pushPageMargins, regionOnPage } from '../../src/view/header-footer-layout.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import {
  getPageXOffset, getPageYOffset, getTotalHeight, pageAtY, pageMargins, paginatedPixelToPosition, paginateLayout, widestPage,
} from '../../src/view/pagination.js';
import { contentWidths } from '../../src/view/section-setup.js';
import { stubMeasurer } from './_stub-measurer.js';

const measurer = stubMeasurer(10);
const LANDSCAPE = { pageOrientation: 'landscape', pageTop: 50, pageBottom: 50, pageLeft: 100, pageRight: 56 } as const;
const PORTRAIT = { pageOrientation: 'portrait' } as const;
const para = (text: string, style: Partial<Block['style']> = {}): Block => ({
  ...createBlock('paragraph'), inlines: [{ text, style: {} }],
  style: { ...createBlock('paragraph').style, lineHeightPt: 15, marginTop: 0, marginBottom: 0, authoredMarginTop: true, authoredMarginBottom: true, ...style },
});
const lines = (count: number, style?: Partial<Block['style']>) => Array.from({ length: count }, (_, i) => para('a', i === 0 ? style : {}));

function lay(doc: Document) {
  const setup = resolvePageSetup(doc.pageSetup);
  const layoutOf = (blocks: Block[], width: number | number[]) =>
    computeLayout(blocks, measurer, width, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS).layout;
  const layout = layoutOf(doc.blocks, contentWidths(doc.blocks, setup));
  const regions = layoutRegions(doc, setup, layoutOf, measurer);
  return { layout, regions, paginated: paginateLayout(layout, pushPageMargins(doc, setup, regions)) };
}
/** Width, height, left margin and number of lines of every page. */
const pages = (doc: Document) => {
  const { paginated } = lay(doc);
  return paginated.pages.map((page) => [page.width, page.height, pageMargins(paginated, page.pageIndex).left, page.lines.length]);
};

describe('a section with its paper turned round', () => {
  // Letter is 816 by 1056 px, a line 20 px, the document's margins 96 px.
  const doc: Document = { blocks: [...lines(3), ...lines(40, LANDSCAPE), ...lines(2, PORTRAIT)] };

  it('starts on a page of its own and holds until the next one', () => {
    expect(pages(doc)).toEqual([[816, 1056, 96, 3], [1056, 816, 100, 35], [1056, 816, 100, 5], [816, 1056, 96, 2]]);
  });

  it('opens no page more after a page break, or at the start', () => {
    expect(pages({ blocks: [para('a'), createBlock('page-break'), para('b', LANDSCAPE)] }).map(([width]) => width)).toEqual([816, 1056]);
    expect(pages({ blocks: [para('b', LANDSCAPE)] })).toEqual([[1056, 816, 100, 1]]);
  });

  it('does not pull what comes before it along', () => {
    const blocks = [...lines(3), para('title', { keepNext: true }), para('b', LANDSCAPE)];
    expect(pages({ blocks }).map(([, , , count]) => count)).toEqual([4, 1]);
  });

  it('lets a later block change only the top and bottom margin', () => {
    const { paginated } = lay({ blocks: [para('a', LANDSCAPE), createBlock('page-break'), para('b', { pageTop: 10, pageBottom: 20 })] });
    expect(paginated.pages[1]).toMatchObject({ width: 1056, margins: { top: 10, bottom: 20, left: 100, right: 56 } });
  });

  it('wraps text and sizes tables in its own width', () => {
    const table = { ...createTableBlock(1, 2), style: { ...createBlock('paragraph').style, ...LANDSCAPE } };
    const { layout } = lay({ blocks: [para('ab '.repeat(30)), table, para('ab '.repeat(30)), para('ab '.repeat(30), PORTRAIT)] });
    expect(layout.blocks.map((b) => b.lines.length)).toEqual([2, 1, 1, 2]);
    expect(layout.blocks[1].layoutTable!.columnPixelWidths.reduce((a, b) => a + b)).toBeCloseTo(900);
  });

  it('is laid out again when only the width of a cached block changed', () => {
    const blocks = [para('ab '.repeat(30))];
    const run = (widths: number[], cache?: ReturnType<typeof computeLayout>['cache']) =>
      computeLayout(blocks, measurer, widths, new Set(), cache, undefined, undefined, DOCS_LAYOUT_OPTIONS);
    const first = run([624]);
    expect(run([900], first.cache).layout.blocks[0].lines).toHaveLength(1);
    expect(run([624], first.cache).layout.blocks[0].lines).toBe(first.layout.blocks[0].lines);
  });

  it('is left out where the paper would have no room for text', () => {
    for (const bad of [{ pageLeft: 1e9, pageRight: 0 }, { pageLeft: NaN, pageRight: 3 }]) {
      expect(pages({ blocks: [para('a', { ...LANDSCAPE, ...bad })] })[0][2]).toBe(96);
    }
    const setup = { ...DEFAULT_PAGE_SETUP, orientation: 'landscape' as const, margins: { ...DEFAULT_PAGE_SETUP.margins, left: 400, right: 300 } };
    expect(pages({ pageSetup: setup, blocks: [para('a'), para('b', PORTRAIT)] })).toEqual([[1056, 816, 400, 2]]);
  });

  it('takes margins it does not name from the document, not as a header pushed them', () => {
    const header = { blocks: lines(4), marginFromEdge: 48 };
    const { paginated } = lay({ blocks: [para('a', { pageOrientation: 'landscape' })], header });
    expect(paginated.pages[0].margins!.top).toBe(128);
  });

  it('has headers as wide as its text', () => {
    const header = { blocks: [para('ab '.repeat(30))], marginFromEdge: 20 };
    const own = { ...doc, header };
    const { regions } = lay(own);
    const count = (width: number) => regionOnPage(own, regions, 'header', 0, width)!.layout.blocks[0].lines.length;
    expect([count(624), count(900)]).toEqual([2, 1]);
  });

  describe('on the canvas', () => {
    const { layout, paginated } = lay(doc);

    it('stands below the page before it, in the middle', () => {
      const tops = paginated.pages.map((_, i) => getPageYOffset(paginated, i));
      const gap = tops[0];
      expect(tops).toEqual([gap, 2 * gap + 1056, 3 * gap + 1056 + 816, 4 * gap + 1056 + 2 * 816]);
      expect(getTotalHeight(paginated)).toBe(5 * gap + 2 * 1056 + 2 * 816);
      expect(paginated.pages.map((_, i) => getPageXOffset(paginated, 1256, i))).toEqual([220, 100, 100, 220]);
      expect(widestPage(paginated)).toBe(1056);
      expect([0, tops[1], tops[2] - 1, tops[3] + 9e9].map((y) => pageAtY(paginated, y))).toEqual([0, 1, 1, 3]);
    });

    it('takes a click where its text is', () => {
      const at = (page: number, x: number) => {
        const { y } = paginated.pages[page].lines[1];
        return paginatedPixelToPosition(paginated, layout, x, getPageYOffset(paginated, page) + y + 5, 1256, { strict: true })?.blockId;
      };
      expect(at(2, 100 + 100 + 5)).toBe(doc.blocks[3 + 36].id);
      expect(at(2, 100 + 100 - 5)).toBeUndefined();
      expect(at(3, 220 + 96 + 5)).toBe(doc.blocks[44].id);
    });
  });

  it('is stored, and its mark can be taken back', () => {
    const { style } = para('a', LANDSCAPE);
    const attrs = serializeBlockStyleAttrs(style);
    expect(parseBlockStyleAttrs(attrs)).toMatchObject(LANDSCAPE);
    const cleared = { ...attrs, ...serializeBlockStyleAttrs({ ...style, pageOrientation: undefined }) };
    expect(parseBlockStyleAttrs(cleared).pageOrientation).toBeUndefined();
    expect(parseBlockStyleAttrs({ pageOrientation: 'sideways' }).pageOrientation).toBeUndefined();
  });
});

describe('editing around the start of a section', () => {
  const open = (blocks: Block[]) => {
    const store = new MemDocStore();
    store.setDocument({ blocks });
    const doc = new Doc(store);
    const marks = () => doc.document.blocks.map(({ style }) => style.pageOrientation ?? '');
    return { doc, marks, ids: doc.document.blocks.map(({ id }) => id), store };
  };

  it('gives the mark to the block that follows when its own goes', () => {
    const blocks = () => [para('a'), para('b', LANDSCAPE), createBlock('page-break'), para('c'), para('d', PORTRAIT)];
    const merged = open(blocks());
    merged.doc.mergeBlocks(merged.ids[0], merged.ids[1]);
    expect(merged.marks()).toEqual(['', '', 'landscape', 'portrait']);
    expect(merged.doc.document.blocks[2].style).toMatchObject(LANDSCAPE);
    merged.store.undo();
    merged.doc.refresh();
    expect(merged.marks()).toEqual(['', 'landscape', '', '', 'portrait']);
    const deleted = open(blocks());
    deleted.doc.deleteBlock(deleted.ids[1]);
    expect(deleted.marks()).toEqual(['', '', 'landscape', 'portrait']);
    // All of the section: the next one then changes nothing, and begins no page.
    for (const index of [2, 1]) deleted.doc.deleteBlockByIndex(index);
    expect(deleted.marks()).toEqual(['', '']);
  });

  it('starts the section once when its first paragraph is split', () => {
    for (const offset of [0, 1, 2]) {
      const { doc, marks, ids } = open([para('ab', LANDSCAPE)]);
      doc.splitBlock(ids[0], offset);
      expect(marks()).toEqual(['landscape', '']);
      expect(doc.document.blocks[1].style.pageLeft).toBeUndefined();
    }
  });
});

describe('files with sections of both orientations', () => {
  const source: Document = {
    pageSetup: DEFAULT_PAGE_SETUP,
    blocks: [para('one'), para('two', LANDSCAPE), createTableBlock(1, 1), para('three', { ...PORTRAIT, pageTop: 96, pageBottom: 96, pageLeft: 96, pageRight: 96 })],
  };
  const bytesOf = (blob: Blob) => new Promise<ArrayBuffer>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(blob);
  });
  const starts = (doc: Document) => doc.blocks.filter(({ style }) => style.pageOrientation)
    .map(({ inlines, style }) => [inlines[0].text, style.pageOrientation, ...[style.pageTop, style.pageLeft, style.pageRight].map((px) => Math.round(px!))]);
  const SECTIONS = [['two', 'landscape', 50, 100, 56], ['three', 'portrait', 96, 96, 96]];
  const sizes = (doc: Document) => pages(doc).map(([width]) => Math.round(width));

  it('come back from DOCX', async () => {
    const bytes = await bytesOf(await DocxExporter.export(source));
    const xml = await (await JSZip.loadAsync(bytes)).file('word/document.xml')!.async('string');
    expect(xml.match(/<w:pgSz[^>]*>/g)).toEqual([
      '<w:pgSz w:w="12240" w:h="15840"/>', '<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>', '<w:pgSz w:w="12240" w:h="15840"/>',
    ]);
    const doc = await DocxImporter.import(bytes);
    expect(starts(doc)).toEqual(SECTIONS);
    expect(sizes(doc)).toEqual([816, 1056, 816]);
  });

  it('keep all their text in DOCX, with and without a page break before a section', async () => {
    const blocks = [para('one'), para('two', LANDSCAPE), para('three'), createBlock('page-break'), para('four', PORTRAIT), para('five', LANDSCAPE)];
    const doc = await DocxImporter.import(await bytesOf(await DocxExporter.export({ blocks })));
    expect(doc.blocks.map(({ inlines }) => inlines.map(({ text }) => text).join('')).filter(Boolean)).toEqual(['one', 'two', 'three', 'four', 'five']);
    expect(sizes(doc)).toEqual([816, 1056, 816, 1056]);
  });

  it('come back from HWPX', async () => {
    const { blob } = await HwpxExporter.export(source, async () => new Blob());
    const { document, report } = await HwpImporter.import(await bytesOf(blob));
    expect(starts(document)).toEqual(SECTIONS);
    expect(sizes(document)).toEqual([816, 1056, 816]);
    expect(report.sectionsMerged).toBe(0);
  });

  it('read a table of a DOCX section by the width of that section', async () => {
    const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const sect = (w: number, h: number) => `<w:sectPr><w:pgSz w:w="${w}" w:h="${h}"${w > h ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="1440" w:bottom="1440" w:left="1440" w:right="1440"/></w:sectPr>`;
    const zip = new JSZip();
    zip.file('word/document.xml', `<w:document ${NS}><w:body>
      <w:tbl><w:tblPr><w:tblW w:w="6480" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="6480"/></w:tblGrid><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl>
      <w:p><w:pPr>${sect(15840, 12240)}</w:pPr></w:p><w:p><w:r><w:t>b</w:t></w:r></w:p>${sect(12240, 15840)}</w:body></w:document>`);
    const doc = await DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }));
    const { layout } = lay(doc);
    expect(layout.blocks[0].layoutTable!.columnPixelWidths[0]).toBeCloseTo(432);
  });

  it('make PDF pages of both sizes', async () => {
    const blob = await PdfExporter.export(source, {
      measurer, imageFetcher: async () => new Blob(), fontResolver: () => undefined,
      fontFetcher: async () => { throw new Error('offline'); },
    } as never);
    const pdf = await PDFDocument.load(await bytesOf(blob));
    expect(pdf.getPages().map((page) => page.getSize())).toEqual([{ width: 612, height: 792 }, { width: 792, height: 612 }, { width: 612, height: 792 }]);
  });
});
