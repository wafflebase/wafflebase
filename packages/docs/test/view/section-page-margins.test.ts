// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { DocxExporter } from '../../src/export/docx-exporter.js';
import { DocxImporter } from '../../src/import/docx-importer.js';
import { parseBlockStyleAttrs, serializeBlockStyleAttrs } from '../../src/model/crdt-attrs.js';
import { createBlock, DEFAULT_PAGE_SETUP, type Block, type Document } from '../../src/model/types.js';
import { bodyPageSetup, layoutRegions, pushPageMargins, regionOnPage } from '../../src/view/header-footer-layout.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { getFooterYStart, getPageYOffset, pageMargins, paginateLayout } from '../../src/view/pagination.js';
import { stubMeasurer } from './_stub-measurer.js';

const measurer = stubMeasurer(10);
const para = (text: string, style: Partial<Block['style']> = {}): Block => ({
  ...createBlock('paragraph'), inlines: [{ text, style: {} }],
  style: { ...createBlock('paragraph').style, lineHeightPt: 15, marginTop: 0, marginBottom: 0, authoredMarginTop: true, authoredMarginBottom: true, ...style },
});
const lines = (count: number, style?: Partial<Block['style']>) => Array.from({ length: count }, (_, i) => para('a', i === 0 ? style : {}));
/** Top and bottom margin and number of lines of every page. */
const pages = (doc: Document, setup = DEFAULT_PAGE_SETUP) => {
  const { layout } = computeLayout(doc.blocks, measurer, 624, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS);
  const paginated = paginateLayout(layout, bodyPageSetup(doc, setup, measurer, DOCS_LAYOUT_OPTIONS));
  return paginated.pages.map((page) => {
    const { top, bottom } = pageMargins(paginated, page.pageIndex);
    expect(page.lines[0].y).toBe(top);
    return [Math.round(top), Math.round(bottom), page.lines.length];
  });
};

describe('page margins of a section', () => {
  // A page is 1056 px high and a line 20 px; the document's margins are 96 px.
  it('hold from the page their block starts, or the next one when it starts further down', () => {
    const other = { pageTop: 28, pageBottom: 28 };
    expect(pages({ blocks: lines(60, other) })).toEqual([[28, 28, 50], [28, 28, 10]]);
    expect(pages({ blocks: [...lines(3), createBlock('page-break'), ...lines(60, other)] }))
      .toEqual([[96, 96, 4], [28, 28, 50], [28, 28, 10]]);
    expect(pages({ blocks: [...lines(3), ...lines(60, other)] })).toEqual([[96, 96, 43], [28, 28, 20]]);
  });

  it('make room for the header of the page', () => {
    const header = { blocks: lines(4), marginFromEdge: 48 };
    expect(pages({ blocks: lines(1, { pageTop: 28, pageBottom: 28 }), header })).toEqual([[128, 28, 1]]);
  });

  describe('and the footer', () => {
    const hangul = { hangulWidths: true, spacingOverflow: true };
    /** Bottom margin of each page, and how far up from its end the footer starts. */
    const footers = (footer: Block[], own: Partial<Block['style']>, more: Partial<Document> = {}) => {
      const doc: Document = { blocks: [...lines(1), createBlock('page-break'), ...lines(1, own)], footer: { blocks: footer, marginFromEdge: 48 }, ...more };
      const lay = (blocks: Block[]) => computeLayout(blocks, measurer, 624, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS).layout;
      const layouts = layoutRegions(doc, DEFAULT_PAGE_SETUP, lay, measurer);
      const paginated = paginateLayout(lay(doc.blocks), pushPageMargins(doc, DEFAULT_PAGE_SETUP, layouts));
      return paginated.pages.map((page, i) => {
        const { layout, marginFromEdge } = regionOnPage(doc, layouts, 'footer', i)!;
        const y = getFooterYStart(paginated, i, layout, marginFromEdge) - getPageYOffset(paginated, i);
        return [Math.round(pageMargins(paginated, i).bottom), Math.round(page.height - y)];
      });
    };
    const low = { pageTop: 28, pageBottom: 28 };

    it('let one of Hangul stand lower, from the end of the body', () => {
      expect(footers(lines(1, hangul), low)).toEqual([[96, 68], [28, 28]]);
      // Its first lines show, not the middle ones.
      expect(footers(lines(5, hangul), low)).toEqual([[96, 96], [28, 28]]);
    });

    it('are pushed by any other, which keeps its place however tall it is', () => {
      expect(footers(lines(1), low)).toEqual([[96, 68], [68, 68]]);
      const [[bottom, start]] = footers(lines(1), {}, { firstFooter: { blocks: lines(80), marginFromEdge: 48 } });
      expect(start).toBe(48 + 80 * 20);
      expect(bottom).toBeLessThan(start);
    });

    it('tell a table on the page how far it may hang', () => {
      const doc = { footer: { blocks: lines(1, hangul), marginFromEdge: 48 } };
      const { footerAt } = bodyPageSetup(doc, DEFAULT_PAGE_SETUP, measurer, DOCS_LAYOUT_OPTIONS);
      expect([footerAt!(1, 96), footerAt!(1, 28)]).toEqual([68, 28]);
    });
  });

  it('are ignored where no page could have them', () => {
    for (const bad of [{ pageTop: 1e9, pageBottom: 0 }, { pageTop: -5, pageBottom: 5 }, { pageTop: NaN, pageBottom: 5 }, { pageTop: 5 }]) {
      expect(pages({ blocks: lines(1, bad) })).toEqual([[96, 96, 1]]);
    }
  });

  it('are stored', () => {
    const { style } = para('a', { pageTop: 28.5, pageBottom: 0 });
    expect(parseBlockStyleAttrs(serializeBlockStyleAttrs(style))).toMatchObject({ pageTop: 28.5, pageBottom: 0 });
  });
});

describe('DOCX sections with other page margins', () => {
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const p = (text: string, pPr = '') => `<w:p><w:pPr>${pPr}</w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const sect = (top: number, bottom: number, type = '', w = 12240) =>
    `<w:sectPr>${type && `<w:type w:val="${type}"/>`}<w:pgSz w:w="${w}" w:h="15840"/><w:pgMar w:top="${top}" w:bottom="${bottom}" w:left="1440" w:right="1440"/></w:sectPr>`;
  const load = async (body: string) => {
    const zip = new JSZip();
    zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}</w:body></w:document>`);
    return DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }));
  };
  const marks = (doc: Document) => doc.blocks.map(({ type, inlines, style }) =>
    [type === 'page-break' ? '---' : inlines[0].text, style.pageTop, style.pageBottom]);

  it('marks the first block of each', async () => {
    const doc = await load(p('a', sect(300, 600)) + p('b') + p('c', sect(1500, 600)) + p('d', sect(1500, 600, 'continuous')) + p('e') + sect(1440, 1440));
    expect(doc.pageSetup!.margins).toMatchObject({ top: 96, bottom: 96 });
    expect(marks(doc)).toEqual([
      ['a', 20, 40], ['---', undefined, undefined], ['b', 100, 40], ['c', undefined, undefined], ['d', undefined, undefined],
      ['---', undefined, undefined], ['e', 96, 96],
    ]);
  });

  it('lets the break stand for an empty paragraph that ends a section', async () => {
    const size = sect(1440, 1440);
    const types = async (body: string) => (await load(body + size)).blocks.map(({ type, inlines }) => (type === 'page-break' ? '---' : inlines[0].text));
    expect(await types(p('a') + p('', size) + p('b'))).toEqual(['a', '---', 'b']);
    // Nothing else is on its page, and a continuous section has no break.
    expect(await types(p('a', size) + p('', size) + p('b'))).toEqual(['a', '---', '', '---', 'b']);
    expect(await types(p('a') + p('', size) + p('b', sect(1440, 1440, 'continuous')) + p('c'))).toEqual(['a', '', 'b', '---', 'c']);
  });

  it('leaves out a section on other paper, and a document where all agree', async () => {
    expect(marks(await load(p('a', sect(300, 600, '', 9000)) + p('b') + sect(1440, 1440))).flat().filter((v) => typeof v === 'number')).toEqual([]);
    expect(marks(await load(p('a', sect(1440, 1440)) + p('b') + sect(1440, 1440))).flat().filter((v) => typeof v === 'number')).toEqual([]);
  });

  it('comes back from an export with the same pages', async () => {
    const source: Document = {
      blocks: [...lines(1, { pageTop: 20, pageBottom: 40 }), createBlock('page-break'), ...lines(2, { pageTop: 100, pageBottom: 40 })],
      pageSetup: DEFAULT_PAGE_SETUP,
      firstHeader: { blocks: lines(1), marginFromEdge: 8 },
      header: { blocks: lines(1), marginFromEdge: 8 },
    };
    const blob = await DocxExporter.export(source);
    const bytes = await new Promise<ArrayBuffer>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.readAsArrayBuffer(blob);
    });
    const xml = await (await JSZip.loadAsync(bytes)).file('word/document.xml')!.async('string');
    expect(xml.match(/<w:sectPr>/g)).toHaveLength(2);
    expect(xml.match(/w:br w:type="page"/g)).toBeNull();
    const back = await DocxImporter.import(bytes);
    expect(back.blocks.filter((b) => b.type === 'page-break')).toHaveLength(1);
    expect(back.firstHeader && back.header).toBeTruthy();
    const margins = (doc: Document) => pages(doc, doc.pageSetup).map(([top, bottom]) => [top, bottom]);
    expect(margins(back)).toEqual(margins(source));
  });
});
