// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { DocxImporter } from '../../src/import/docx-importer.js';
import { DocxExporter } from '../../src/export/docx-exporter.js';
import { columnTable, readSections } from '../../src/import/docx-columns.js';
import { createBlock, type Block } from '../../src/model/types.js';

/** jsdom's Blob has no arrayBuffer(). */
const bytes = (blob: Blob) => new Promise<ArrayBuffer>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as ArrayBuffer);
  reader.onerror = () => reject(reader.error);
  reader.readAsArrayBuffer(blob);
});

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
  + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';

async function load(body: string, numbering?: string) {
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}</w:body></w:document>`);
  if (numbering) zip.file('word/numbering.xml', `<w:numbering ${NS}>${numbering}</w:numbering>`);
  return DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }));
}

const r = (inner: string) => `<w:r>${inner}</w:r>`;
const t = (s: string) => r(`<w:t xml:space="preserve">${s}</w:t>`);
const p = (inner: string, pPr = '') => `<w:p><w:pPr>${pPr}</w:pPr>${inner}</w:p>`;
const COLUMN = r('<w:br w:type="column"/>');
const PAGE = r('<w:br w:type="page"/>');
const RENDERED = r('<w:lastRenderedPageBreak/>');
const NUM = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>';
const NUMBERING = '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/>'
  + '<w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>';

/** 10000 twips of text a line, 12000 a page. */
const sect = (cols: string, type = 'continuous', side = 1000) =>
  `<w:sectPr><w:type w:val="${type}"/><w:pgSz w:w="12000" w:h="14000"/>`
  + `<w:pgMar w:top="1000" w:bottom="1000" w:left="${side}" w:right="${side}"/>${cols}</w:sectPr>`;
const TWO = '<w:cols w:num="2" w:space="1000"/>';
const ONE = '<w:cols w:space="720"/>';

const text = (b: Block) => b.inlines.map((i) => i.text).join('');
const outline = (blocks: Block[]) => blocks.map((b) => (['table', 'page-break'].includes(b.type) ? `<${b.type}>` : text(b)));
const cells = (b: Block) => b.tableData!.rows[0].cells.map((c) => outline(c.blocks));
const lines = (n: number) => Array.from({ length: n }, (_, i) => p(t(`L${i}`))).join('');

describe('DOCX import: columns', () => {
  it('puts the columns of a section side by side, split at its column break', async () => {
    const { blocks } = await load(
      p(t('Title'), sect(ONE)) + p(t('a')) + p(COLUMN + t('b')) + p(t('c'), sect(TWO)) + p(t('End')) + sect(ONE),
    );
    expect(outline(blocks)).toEqual(['Title', '<table>', 'End']);
    expect(cells(blocks[1])).toEqual([['a'], [''], ['b', 'c']]);
    const [left, gap, right] = blocks[1].tableData!.columnWidths;
    expect([left, gap, right].map((w) => +w.toFixed(3))).toEqual([0.45, 0.1, 0.45]);
    const { style } = blocks[1].tableData!.rows[0].cells[0];
    expect(style).toMatchObject({ padding: 0, borderTop: { style: 'none' }, borderLeft: { style: 'none' } });
  });

  it('keeps the width a table has in its file when it moves into a column', async () => {
    const table = (width: number) => `<w:tbl><w:tblPr><w:tblW w:w="${width}" w:type="dxa"/></w:tblPr>`
      + `<w:tblGrid><w:gridCol w:w="${width}"/></w:tblGrid><w:tr><w:tc>${p(t('x'))}</w:tc></w:tr></w:tbl>`;
    // A column of 4500 twips: half of it, and more than all of it.
    const { blocks } = await load(table(2250) + p(t('a')) + table(9000) + p('', sect(TWO)) + sect(ONE));
    const shares = blocks[0].tableData!.rows[0].cells.flatMap((c) => c.blocks)
      .filter((b) => b.type === 'table').map((b) => b.tableData!.columnWidths[0]);
    expect(shares.map((w) => +w.toFixed(2))).toEqual([0.5, 1]);
  });

  it('takes unequal widths and gaps from the file, and leaves what is over empty', async () => {
    const cols = '<w:cols w:num="2" w:equalWidth="0"><w:col w:w="2000" w:space="500"/><w:col w:w="5000"/></w:cols>';
    const { blocks } = await load(p(t('a')) + p(COLUMN + t('b'), sect(cols)) + p(t('End')) + sect(ONE));
    expect(blocks[0].tableData!.columnWidths.map((w) => +w.toFixed(2))).toEqual([0.2, 0.05, 0.5, 0.25]);
  });

  it('evens out a section that a continuous one follows, and fills the first column of others', async () => {
    const even = await load(lines(7) + p(t('L7'), sect(TWO)) + p(t('End')) + sect(ONE));
    expect(cells(even.blocks[0]).map((c) => c.length)).toEqual([4, 1, 4]);
    const filled = await load(lines(8) + sect(TWO));
    expect(cells(filled.blocks[0])).toEqual([['L0', 'L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7'], [''], ['']]);
    // The document does not end in the table.
    expect(outline(filled.blocks)).toEqual(['<table>', '']);
  });

  it('starts a column at a nextColumn section', async () => {
    const { blocks } = await load(p(t('a'), sect(TWO)) + p(t('b')) + sect(TWO, 'nextColumn'));
    expect(cells(blocks[0])).toEqual([['a'], [''], ['b']]);
  });

  it('goes on in the columns of the next page', async () => {
    const { blocks } = await load(lines(65) + p('', sect(TWO)) + p(t('End')) + sect(ONE));
    expect(outline(blocks)).toEqual(['<table>', '<page-break>', '<table>', 'End']);
    const [first, second] = [blocks[0], blocks[2]].map((b) => cells(b).filter((_, i) => i !== 1));
    // In turn down each column, and evened out where the section ends.
    expect([...first, ...second].flat().filter(Boolean)).toEqual(Array.from({ length: 65 }, (_, i) => `L${i}`));
    expect(first[0]).toHaveLength(first[1].length);
    expect(Math.abs(second[0].length - second[1].length)).toBeLessThanOrEqual(1);
    expect(second[0].length).toBeLessThan(first[0].length);
  });

  it('starts a page at a page break among columns, or past the last column', async () => {
    const end = p('', sect(TWO)) + p(t('End')) + sect(ONE);
    const at = async (body: string) => (await load(body + end)).blocks.map((b) => (b.type === 'table' ? cells(b).map((c) => c.join('')) : outline([b])[0]));
    expect(await at(p(t('a')) + p(PAGE + t('x')) + p(COLUMN + t('b')))).toEqual([['a', '', ''], '<page-break>', ['x', '', 'b'], 'End']);
    expect(await at(p(t('a')) + p(COLUMN + t('b')) + p(COLUMN + t('c')))).toEqual([['a', '', 'b'], '<page-break>', ['c', '', ''], 'End']);
    // The second paragraph asks for a page although a column just began.
    expect(await at(p(t('a') + COLUMN) + p(t('b'), '<w:pageBreakBefore/>'))).toEqual([['a', '', ''], '<page-break>', ['b', '', ''], 'End']);
  });

  it('begins under what is above it on the page', async () => {
    const above = lines(8) + p('', sect(ONE, 'nextPage'));
    const columns = (body: string) => load(body + lines(60) + p(RENDERED + t('x'), sect(TWO, 'continuous')) + p(t('End')) + sect(ONE));
    const heights = async (body: string) => (await columns(body)).blocks.filter((b) => b.type === 'table').map((b) => cells(b)[0].length);
    const [alone] = await heights('');
    const [under] = await heights(above);
    expect(under).toBeLessThan(alone);
    // Too low on the page to start there.
    const low = await columns(lines(20) + p('', sect(ONE, 'nextPage')));
    expect(outline(low.blocks).slice(20, 23)).toEqual(['', '<page-break>', '<table>']);
  });

  it('leaves in one column what no column can hold', async () => {
    const tall = `<w:tbl><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid>${`<w:tr><w:tc>${p(t('x'))}</w:tc></w:tr>`.repeat(150)}</w:tbl>`;
    const { blocks } = await load(p(t('a')) + tall + p(COLUMN + t('b'), sect(TWO)) + p(t('End')) + sect(ONE));
    expect(outline(blocks)).toEqual(['a', '<table>', 'b', 'End']);
    expect(blocks[1].tableData!.rows).toHaveLength(150);
  });

  it("takes Word's word that a long section is on one page", async () => {
    // Over the safe share of the page by the estimate, but Word marks no page in it.
    const long = lines(49) + p(t('last'), sect(TWO, 'nextPage')) + p(RENDERED + t('End')) + sect(ONE, 'nextPage');
    expect(outline((await load(long)).blocks)).toEqual(['<table>', '<page-break>', 'End']);
    expect(outline((await load(long.replace(RENDERED, ''))).blocks)).toEqual(['<table>', '<page-break>', '<table>', '<page-break>', 'End']);
  });

  it('measures a table by the width it has in its column', async () => {
    // Half the text wide in the file, so it fills the column, not half of it.
    const row = `<w:tr><w:tc>${p(t('word '.repeat(16)))}</w:tc></w:tr>`;
    const table = `<w:tbl><w:tblPr><w:tblW w:w="4500" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="4500"/></w:tblGrid>${row.repeat(14)}</w:tbl>`;
    const { blocks } = await load(table + p(COLUMN + t('b'), sect(TWO)) + p(t('End')) + sect(ONE));
    expect(outline(blocks)).toEqual(['<table>', 'End']);
  });

  it('counts columns of unequal width by their elements', async () => {
    const cols = '<w:cols w:num="1" w:equalWidth="0"><w:col w:w="2000" w:space="1000"/><w:col w:w="5000"/></w:cols>';
    const { blocks } = await load(p(t('a')) + p(COLUMN + t('b')) + sect(cols));
    expect(cells(blocks[0])).toEqual([['a'], [''], ['b'], ['']]);
    expect(blocks[0].tableData!.columnWidths.map((w) => +w.toFixed(2))).toEqual([0.2, 0.1, 0.5, 0.2]);
  });

  it('takes the width of a later column from the nextColumn section in it', async () => {
    const cols = (a: number, gap: number, b: number) =>
      `<w:cols w:num="2" w:equalWidth="0"><w:col w:w="${a}" w:space="${gap}"/><w:col w:w="${b}"/></w:cols>`;
    const { blocks } = await load(p(t('a'), sect(cols(3000, 1000, 6000))) + p(t('b')) + sect(cols(2000, 2000, 5000), 'nextColumn'));
    expect(cells(blocks[0])).toEqual([['a'], [''], ['b']]);
    expect(blocks[0].tableData!.columnWidths.map((w) => +w.toFixed(2))).toEqual([0.3, 0.2, 0.5]);
  });

  it('does not count hidden paragraphs', async () => {
    const hidden = '<w:p><w:pPr><w:rPr><w:vanish/></w:rPr></w:pPr></w:p>';
    const { blocks } = await load(p(t('a')) + hidden.repeat(200) + p(t('b'), sect(TWO)) + p(t('End')) + sect(ONE));
    expect(outline(blocks)).toEqual(['<table>', 'End']);
    expect(cells(blocks[0])).toEqual([['a'], [''], ['b']]);
  });

  it('reads a section with more paragraphs than a call takes arguments', async () => {
    const parse = (inner: string) => new DOMParser().parseFromString(`<w:p ${NS}>${inner}</w:p>`, 'text/xml').documentElement;
    const last = (type: string) => parse(`<w:pPr>${sect(TWO, type)}</w:pPr>`);
    // Real elements would take the test seconds to look through.
    const empty = { localName: 'p', childNodes: [], children: [], getElementsByTagNameNS: () => [] } as unknown as Element;
    const [section] = readSections(([last('continuous')] as Element[]).concat(Array<Element>(200_000).fill(empty), last('nextColumn')));
    expect(section.elements).toHaveLength(200_002);
    const block = createBlock();
    const blocks = Array.from({ length: 200_000 }, () => ({ ...block, inlines: [{ text: 'a', style: {} }] }));
    expect(columnTable(blocks, section, 600, new Set(), () => false, () => {}, undefined, 0)!.length).toBeGreaterThan(100);
  }, 20_000);

  it('starts a page at a column break outside columns', async () => {
    const { blocks } = await load(p(t('a') + COLUMN + t('b')) + sect(ONE));
    expect(outline(blocks)).toEqual(['a', '<page-break>', 'b']);
  });

  it('goes on numbering from column to column', async () => {
    const { blocks } = await load(
      p(t('a'), NUM) + p(t('b'), NUM) + p(COLUMN + t('c'), NUM + sect(TWO)) + p(t('d'), NUM) + sect(ONE), NUMBERING,
    );
    expect(cells(blocks[0])).toEqual([['a', 'b'], [''], ['3.\tc']]);
    expect(blocks[0].tableData!.rows[0].cells[0].blocks[1]).toMatchObject({ type: 'list-item' });
  });

  it('keeps a text box wider than a column across the columns', async () => {
    const box = (s: string, cx: number) => r(`<w:drawing><wp:anchor><wp:extent cx="${cx}" cy="100"/>`
      + `<w:txbxContent>${p(t(s))}</w:txbxContent></wp:anchor></w:drawing>`);
    const wide = 5_000_000;
    const { blocks } = await load(
      p(box('Head', wide)) + p('') + p(t('a')) + p(COLUMN) + p('') + p(t('b') + box('Note', 90_000) + box('Foot', wide)) + sect(TWO),
    );
    expect(outline(blocks)).toEqual(['Head', '<table>', 'Note', 'Foot']);
    // The blank lines under the box made room for it.
    expect(cells(blocks[1])).toEqual([['a'], [''], ['b']]);
  });

  it('lays the page out by the section it began with, not by a line below', async () => {
    const wide = p(t('a')) + p(COLUMN + t('b'), sect(TWO, 'nextPage', 1000));
    expect((await load(wide + p(t('- 1 -')) + sect(ONE, 'continuous', 4000))).pageSetup!.margins.left).toBe(67);
    expect((await load(wide + lines(60) + sect(ONE, 'continuous', 4000))).pageSetup!.margins.left).toBe(267);
    expect((await load(wide + p(t('- 1 -')) + sect(ONE, 'nextPage', 4000))).pageSetup!.margins.left).toBe(267);
  });

  it('exports columns to a file Word opens, and reads them back', async () => {
    const table = '<w:tbl><w:tblGrid><w:gridCol w:w="100"/></w:tblGrid><w:tr><w:tc>' + p(t('x')) + '</w:tc></w:tr></w:tbl>';
    const doc = await load(p(t('a')) + table + p(COLUMN + t('b'), sect(TWO)) + p(t('End')) + sect(ONE));
    expect(cells(doc.blocks[0])).toEqual([['a', '<table>'], [''], ['b']]);
    const buffer = await bytes(await DocxExporter.export(doc));
    const xml = await (await JSZip.loadAsync(buffer)).file('word/document.xml')!.async('string');
    // A cell has to end in a paragraph.
    expect(xml).not.toMatch(/<\/w:tbl>\s*<\/w:tc>/);
    const back = await DocxImporter.import(buffer);
    expect(cells(back.blocks[0])).toEqual([['a', '<table>', ''], [''], ['b']]);
  });
});
