// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { DocxImporter } from '../../src/import/docx-importer.js';
import { DocxExporter } from '../../src/export/docx-exporter.js';
import { createBlock, type Block, type ImageFloat } from '../../src/model/types.js';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
  + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
  + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
  + 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
  + 'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" '
  + 'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const EMU = 9525;
/** Letter with one-inch margins: 624 px of text. */
const SECT = '<w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>';

async function load(body: string, sect = SECT): Promise<Block[]> {
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}<w:sectPr>${sect}</w:sectPr></w:body></w:document>`);
  zip.file('word/_rels/document.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/r1.png"/></Relationships>');
  zip.file('word/media/r1.png', PNG);
  return (await DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }), async (_b, name) => name)).blocks;
}

// 10 pt on exactly 15 pt lines: every line is 20 px.
const p = (inner: string, pPr = '') =>
  `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="300" w:lineRule="exact"/>${pPr}</w:pPr>${inner}</w:p>`;
const t = (s: string) => `<w:r><w:rPr><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">${s}</w:t></w:r>`;
const BLANK = p('');
const table = (name: string, tblpPr = '') =>
  `<w:tbl><w:tblPr>${tblpPr && `<w:tblpPr ${tblpPr}/>`}</w:tblPr><w:tblGrid><w:gridCol w:w="9360"/></w:tblGrid><w:tr><w:tc>${p(t(name))}</w:tc></w:tr></w:tbl>`;

interface At { x: number; y: number; w: number; h: number; wrap?: string; fromH?: string; fromV?: string; attrs?: string }
const anchor = (at: At, inner: string) =>
  `<w:r><w:drawing><wp:anchor ${at.attrs ?? ''}><wp:positionH relativeFrom="${at.fromH ?? 'column'}"><wp:posOffset>${at.x * EMU}</wp:posOffset></wp:positionH>`
  + `<wp:positionV relativeFrom="${at.fromV ?? 'paragraph'}"><wp:posOffset>${at.y * EMU}</wp:posOffset></wp:positionV>`
  + `<wp:extent cx="${at.w * EMU}" cy="${at.h * EMU}"/><wp:${at.wrap ?? 'wrapNone'}/><a:graphic><a:graphicData>${inner}</a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
const picture = (at: At) => anchor(at, '<pic:pic><pic:blipFill><a:blip r:embed="r1"/></pic:blipFill></pic:pic>');
const box = (at: At, content: string) => anchor(at, `<wps:wsp><wps:txbx><w:txbxContent>${content}</w:txbxContent></wps:txbx></wps:wsp>`);

const show = (block: Block): unknown => (block.type === 'table'
  ? block.tableData!.rows.map((row) => row.cells.map((cell) => cell.blocks.map(show)))
  : block.type === 'page-break' ? '---' : block.inlines.map((i) => (i.style.image ? '[pic]' : i.text)).join(''));
const outline = async (body: string, sect?: string) => (await load(body, sect)).map(show);
const boxed = (name: string) => [[[name]]];

describe('DOCX import: floating tables', () => {
  const PAGE = 'w:vertAnchor="page" w:horzAnchor="margin"';

  it('puts the text above a table placed lower on the page before it', async () => {
    // The text starts at 1440; one 300-twip line and not two fit above 1800.
    expect(await outline(table('T', `${PAGE} w:tblpY="1800"`) + p(t('title')) + p(t('after'))))
      .toEqual(['title', boxed('T'), 'after']);
    expect(await outline(p(t('first')) + table('T', `${PAGE} w:tblpY="2100"`) + p(t('title')) + p(t('after'))))
      .toEqual(['first', 'title', boxed('T'), 'after']);
  });

  it('measures from the margin, or from the paragraph the table is anchored to', async () => {
    expect(await outline(table('T', 'w:vertAnchor="margin" w:tblpY="350"') + p(t('a')) + p(t('b')))).toEqual(['a', boxed('T'), 'b']);
    expect(await outline(table('X') + table('T', 'w:vertAnchor="text" w:tblpY="650"') + p(t('a')) + p(t('b')) + p(t('c'))))
      .toEqual([boxed('X'), 'a', 'b', boxed('T'), 'c']);
  });

  it('leaves a table alone where its place is not clear', async () => {
    const after = p(t('a'));
    const kept = [boxed('T'), 'a'];
    expect(await outline(table('T') + after)).toEqual(kept);
    expect(await outline(table('T', 'w:vertAnchor="text" w:tblpY="-900"') + after)).toEqual(kept);
    expect(await outline(table('T', `${PAGE} w:tblpY="9000" w:tblpYSpec="top"`) + after)).toEqual(kept);
    expect(await outline(table('T', `${PAGE} w:tblpY="junk"`) + after)).toEqual(kept);
    // How far down the page the first table ends is not known.
    expect(await outline(table('X') + table('T', `${PAGE} w:tblpY="9000"`) + after)).toEqual([boxed('X'), ...kept]);
  });

  it('never moves a table over a page break, a section or another table', async () => {
    const T = table('T', `${PAGE} w:tblpY="9000"`);
    const br = p('<w:r><w:br w:type="page"/></w:r>');
    expect(await outline(T + br + p(t('a')))).toEqual([boxed('T'), '---', 'a']);
    expect(await outline(T + p(t('a')) + table('X') + p(t('b')))).toEqual(['a', boxed('T'), boxed('X'), 'b']);
    const end = p(t('a'), `<w:sectPr><w:type w:val="continuous"/>${SECT}</w:sectPr>`);
    expect(await outline(T + end + p(t('b')), `<w:type w:val="continuous"/>${SECT}`)).toEqual(['a', boxed('T'), 'b']);
  });
});

describe('DOCX import: text beside floating tables', () => {
  // A row for each 20 px line of text beside it.
  const narrow = (width: number, rows: number, tblpPr: string) =>
    `<w:tbl><w:tblPr>${tblpPr && `<w:tblpPr w:leftFromText="150" w:rightFromText="150" ${tblpPr}/>`}<w:tblW w:w="${width}" w:type="dxa"/></w:tblPr>`
    + `<w:tblGrid><w:gridCol w:w="${width}"/></w:tblGrid>${`<w:tr><w:tc>${p(t('T'))}</w:tc></w:tr>`.repeat(rows)}</w:tbl>`;
  const TEXT = 'w:vertAnchor="text" w:horzAnchor="margin" w:tblpY="30"';
  const lines = (...names: string[]) => names.map((name) => p(name && t(name))).join('');
  const T3 = [['T'], ['T'], ['T']].map((cell) => [cell]);

  it('sets the paragraphs Word draws next to a table there, as far down as it goes', async () => {
    const [row, after] = await load(narrow(1500, 3, TEXT) + lines('a', '', 'b', 'c', 'after'));
    // The table ends 62 px down, two into the fourth line.
    expect(show(row)).toEqual([[[T3], ['a', '', 'b']]]);
    expect(show(after)).toBe('c');
    const { columnWidths, rows } = row.tableData!;
    // 100 px of table, and 10 to the text.
    expect(columnWidths[0] * 624).toBeCloseTo(110);
    expect(rows[0].cells[0].blocks[0].tableData!.columnWidths[0] * 110).toBeCloseTo(100);
  });

  it('does so left of a table on the right', async () => {
    const [row] = await load(narrow(1500, 2, `${TEXT} w:tblpXSpec="right"`) + lines('a', 'b', 'c'));
    expect(show(row)).toEqual([[['a', 'b'], [T3.slice(1)]]]);
    const { columnWidths, rows } = row.tableData!;
    expect(columnWidths[0] * 624).toBeCloseTo(514);
    const table = rows[0].cells[1].blocks[0];
    expect(table.style.marginLeft).toBeCloseTo(10);
    expect(table.tableData!.columnWidths[0] * 110).toBeCloseTo(100);
  });

  it('drops the empty lines next to a table, which also stand in a narrow gap', async () => {
    expect(await outline(narrow(8000, 3, TEXT) + lines('', '', '', '', 'after'))).toEqual([T3, '', 'after']);
    // No text goes into it, and none into less than three quarters of an inch.
    expect(await outline(narrow(8000, 3, TEXT) + lines('', 'a'))).toEqual([T3, 'a']);
    expect(await outline(narrow(8500, 3, TEXT) + lines('', '', 'a'))).toEqual([T3, '', '', 'a']);
    // One stays between two tables, and at the end.
    expect(await outline(narrow(8000, 3, TEXT) + lines('', '') + table('X'))).toEqual([T3, '', boxed('X')]);
    expect(await outline(narrow(8000, 3, TEXT) + lines('', ''))).toEqual([T3, '']);
  });

  it('keeps a table and the text apart where a cell cannot stand for the wrapping', async () => {
    const stacked = async (body: string) => expect((await outline(body))[0]).toEqual(T3);
    await stacked(narrow(1500, 3, '') + lines('a', 'b'));
    await stacked(narrow(1500, 3, 'w:vertAnchor="text" w:tblpY="-900"') + lines('a', 'b'));
    await stacked(narrow(1500, 3, TEXT) + p(t('long text '.repeat(200))));
    await stacked(narrow(1500, 3, TEXT) + p(picture({ x: 0, y: 0, w: 50, h: 50 }) + t('a')));
  });

  it('leaves an empty line where Word needs one after the last table', async () => {
    expect(await outline(narrow(1500, 3, TEXT) + lines('a'))).toEqual([[[[T3], ['a']]], '']);
  });
});

describe('DOCX import: placing floating pictures', () => {
  const INDENT = '<w:ind w:left="3000"/>';

  it('sets a logo beside the indented lines it stands next to', async () => {
    const [head, after] = await load(
      p(picture({ x: 10, y: 0, w: 120, h: 40, wrap: 'wrapSquare' }) + t('title'), INDENT) + p(t('line'), INDENT) + p(t('after')));
    expect(show(head)).toEqual([[['[pic]'], ['title', 'line']]]);
    expect(show(after)).toBe('after');
    const { rows, columnWidths } = head.tableData!;
    expect(columnWidths[0] * 624).toBeCloseTo(130, -1);
    expect(rows[0].cells[0].blocks[0].style.marginLeft).toBeCloseTo(10);
    // The text stays where it was on the page.
    expect(rows[0].cells[1].blocks[0].style.marginLeft + columnWidths[0] * 624).toBeCloseTo(200);
    for (const cell of rows[0].cells) {
      expect(cell.style).toMatchObject({ padding: 0, borderTop: { style: 'none' }, borderLeft: { style: 'none' } });
    }
  });

  it('sets a picture right of short text on the right', async () => {
    expect(await outline(p(picture({ x: 480, y: 5, w: 100, h: 30, wrap: 'wrapSquare' }) + t('TO: somebody')) + p(t('after'))))
      .toEqual([[[['TO: somebody', 'after'], ['[pic]']]], '']);
  });

  it('measures from the page and takes in the empty lines above', async () => {
    const at = { x: 100, y: -20, w: 90, h: 40, fromH: 'page', wrap: 'wrapSquare' };
    expect(await outline(p(t('before')) + BLANK + p(picture(at) + t('title'), INDENT)))
      .toEqual(['before', [[['[pic]'], ['', 'title']]], '']);
  });

  it('lets empty lines stand beside an object that text wraps around', async () => {
    const at = { x: 0, y: 0, w: 150, h: 55, wrap: 'wrapSquare' };
    const anchored = (width: number, make = box, more = {}) =>
      p(make({ ...at, w: width, ...more }, p(t('big')))) + BLANK + BLANK + p(t('after'));
    // A picture is as tall here as in Word; a box is as tall as its text.
    expect(await outline(anchored(150))).toEqual(['big', '', '', 'after']);
    expect(await outline(anchored(150, picture))).toEqual(['[pic]', 'after']);
    // Too wide, or with text above and below only: they stay under it.
    expect(await outline(anchored(590))).toEqual(['big', '', '', '', 'after']);
    expect(await outline(anchored(150, box, { wrap: 'wrapTopAndBottom' }))).toEqual(['big', '', '', '', 'after']);
    // Those further down stay as well.
    expect(await outline(anchored(150, box, { h: 25 }))).toEqual(['big', '', '', 'after']);
  });

  it('breaks lines beside a box they do not wrap around at the edge of the column', async () => {
    const lines = (wrap?: string) => p(box({ x: 300, y: 0, w: 200, h: 35, wrap }, p(t('box'))) + t('a')) + p(t(`b${' '.repeat(90)}`), '<w:ind w:right="150"/>');
    const right = async (wrap?: string) =>
      (await load(lines(wrap)))[0].tableData!.rows[0].cells[0].blocks.map(({ style }) => style.marginRight ?? 0);
    expect((await right()).map(Math.round)).toEqual([-324, -314]);
    expect(await right('wrapSquare')).toEqual([0, 0]);
  });

  it('measures the right indent of text left of a picture from the column, not from the picture', async () => {
    const indented = (right: number) => p(picture({ x: 480, y: 5, w: 100, h: 30, wrap: 'wrapSquare' }) + t('a'), `<w:ind w:right="${right}"/>`) + p(t('b'));
    const right = async (twips: number) => (await load(indented(twips)))[0].tableData!.rows[0].cells[0].blocks[0].style.marginRight;
    expect(await right(600) ?? 0).toBe(0);
    // What reaches past the picture still counts.
    expect(await right(15 * 300)).toBeCloseTo(300 - (624 - 480));
  });

  it('wraps text beside a picture that asks for it', async () => {
    const long = 'word '.repeat(30);
    expect(await outline(p(picture({ x: 0, y: 0, w: 150, h: 80, wrap: 'wrapSquare' }) + t(long)) + p(t('b')) + p(t('c')) + p(t('d'))))
      .toEqual([[[['[pic]'], [long, 'b', 'c']]], 'd']);
  });

  it('gives a tall picture over text a line of its own, on the side it is at', async () => {
    const at = { x: 0, y: 0, w: 600, h: 60, wrap: 'wrapSquare' };
    expect(await outline(p(picture(at) + t('text')) + p(t('b')))).toEqual(['[pic]', 'text', 'b']);
    expect(await outline(p(picture({ ...at, y: 25 }) + t('text')) + p(t('b')))).toEqual(['text', '[pic]', 'b']);
    const [pic] = await load(p(picture({ x: 212, y: -90, w: 200, h: 80, wrap: 'wrapSquare' }) + t('text')));
    expect(show(pic)).toBe('[pic]');
    expect(pic.style.alignment).toBe('center');
  });

  it('leaves a picture in its line where nothing better is known', async () => {
    // Small, at an unknown place, or inline.
    const small = { x: 0, y: 0, w: 12, h: 12 };
    expect(await outline(p(t('a') + picture(small) + t('b')))).toEqual(['a[pic]b']);
    expect(await outline(p(t('a') + picture({ x: 0, y: 0, w: 90, h: 90, fromV: 'bottomMargin' }) + t('b')))).toEqual(['a[pic]b']);
    expect(await outline(p(t('a') + picture({ x: 0, y: 0, w: 90, h: 90 }).replace(/wp:anchor/g, 'wp:inline') + t('b')))).toEqual(['a[pic]b']);
  });

  it('keeps the empty lines below a picture that moved them out of the way', async () => {
    const at = { x: 0, y: 0, w: 600, h: 60 };
    expect(await outline(p(picture({ ...at, wrap: 'wrapTopAndBottom' })) + BLANK + p(t('b')))).toEqual(['[pic]', '', 'b']);
  });

  it('puts a picture at its own offset in an empty paragraph', async () => {
    const [pic] = await load(p(picture({ x: 50, y: 0, w: 100, h: 20, wrap: 'wrapSquare' }), '<w:jc w:val="right"/>'));
    expect(pic.style).toMatchObject({ alignment: 'left', marginLeft: 50 });
    expect(pic.style.lineHeightPt).toBeUndefined();
  });

  it('does not treat another section or column as the lines beside a picture', async () => {
    const cols = `<w:sectPr><w:type w:val="continuous"/>${SECT}<w:cols w:num="2" w:space="720"/></w:sectPr>`;
    const logo = picture({ x: 0, y: 0, w: 100, h: 200, wrap: 'wrapSquare' });
    const left = '<w:ind w:left="1800"/>';
    expect(await outline(p(logo + t('a'), left) + p('<w:r><w:br w:type="column"/></w:r>' + t('b'), left) + p('', cols), `<w:type w:val="continuous"/>${SECT}`))
      .toEqual([[[[[[['[pic]'], ['a']]], ''], [''], ['b', '']]], '']);
  });
});

describe('DOCX import: pictures behind and in front of the text', () => {
  const floats = (blocks: Block[]) => blocks.flatMap((b) => b.inlines.flatMap((i) => i.style.image?.float ?? []));
  const float = async (at: Partial<At>, pPr = '') =>
    floats(await load(p(picture({ x: 10, y: 20, w: 300, h: 60, ...at }) + t('a'), pPr)))[0];

  it('keeps the place of a picture and leaves the text as it is', async () => {
    const blocks = await load(p(picture({ x: 10, y: 20, w: 600, h: 60 }) + t('a')) + BLANK + p(t('b')));
    expect(blocks.map(show)).toEqual(['[pic]a', '', 'b']);
    expect(floats(blocks)).toEqual([{ x: 10, y: 20 }]);
    expect(await float({ attrs: 'behindDoc="1"' })).toEqual({ x: 10, y: 20, behind: true });
  });

  it('counts from the column, the page or its margin', async () => {
    expect(await float({ fromH: 'page', fromV: 'page' })).toEqual({ x: 10 - 96, y: 20, fromPage: true });
    expect(await float({ fromH: 'margin', fromV: 'margin' })).toEqual({ x: 10, y: 96 + 20, fromPage: true });
  });

  it('works out where a picture aligned to the page is', async () => {
    const aligned = picture({ x: 0, y: 0, w: 300, h: 60, fromH: 'page', fromV: 'page' })
      .replace(/<wp:posOffset>0<\/wp:posOffset>/, '<wp:align>center</wp:align>')
      .replace(/<wp:posOffset>0<\/wp:posOffset>/, '<wp:align>bottom</wp:align>');
    const [place] = floats(await load(p(aligned)));
    expect(place).toEqual({ x: 816 / 2 - 150 - 96, y: 1056 - 60, fromPage: true });
  });

  it('gives the others room of their own', async () => {
    for (const wrap of ['wrapSquare', 'wrapTight', 'wrapThrough', 'wrapTopAndBottom']) expect(await float({ wrap })).toBeUndefined();
    for (const from of [{ fromV: 'bottomMargin' }, { fromH: 'character' }, { x: 1e9 }, { y: -1e9 }]) expect(await float(from)).toBeUndefined();
  });

  it('keeps the background of a page', async () => {
    const page = { x: 0, y: 0, w: 816, h: 1056, fromH: 'page', fromV: 'page', attrs: 'behindDoc="1"' };
    expect(await float(page)).toEqual({ x: -96, y: 0, fromPage: true, behind: true });
    // With nowhere to put it, it must not take a page of its own.
    expect(await outline(p(picture({ ...page, fromV: 'bottomMargin' }) + t('a')))).toEqual(['a']);
  });

  it('starts a page with a background where Word stored that one begins', async () => {
    const stored = '<w:r><w:lastRenderedPageBreak/></w:r>';
    const at = { x: -96, y: -96, w: 816, h: 1056, attrs: 'behindDoc="1"' };
    expect(await outline(p(t('a')) + p(stored + picture(at)) + p(t('b')))).toEqual(['a', '---', '[pic]', 'b']);
    const kept = ['a', '[pic]', 'b'];
    expect(await outline(p(t('a')) + p(picture(at)) + p(t('b')))).toEqual(kept);
    expect(await outline(p(t('a')) + p(stored + picture({ ...at, h: 300 })) + p(t('b')))).toEqual(kept);
    expect(await outline(p(t('a')) + p(stored + picture({ ...at, attrs: '' })) + p(t('b')))).toEqual(kept);
    // Not twice, nor before the first page.
    expect(await outline(p(stored + picture(at)) + p(t('b')))).toEqual(['[pic]', 'b']);
    expect(await outline(p('<w:r><w:br w:type="page"/></w:r>') + p(stored + picture(at)) + p(t('b')))).toEqual(['---', '[pic]', 'b']);
  });

  it('places one in a cell by what its text says only', async () => {
    const inCell = async (at: Partial<At>) => (await load(table('x').replace(p(t('x')), p(picture({ x: 10, y: 20, w: 300, h: 60, ...at }) + t('x')))))[0]
      .tableData!.rows[0].cells[0].blocks.flatMap((b) => floats([b]));
    expect(await inCell({})).toEqual([{ x: 10, y: 20 }]);
    expect(await inCell({ fromH: 'page' })).toEqual([]);
  });

  it('counts from the page in a later column of the text, too', async () => {
    const sect = `${SECT}<w:cols w:num="2" w:space="720"/>`;
    const [columns] = await load(p(t('a')) + p('<w:r><w:br w:type="column"/></w:r>' + t('b')) + p(picture({ x: 10, y: 0, w: 50, h: 60 }) + t('c')), sect);
    expect(floats(columns.tableData!.rows[0].cells[2].blocks)).toEqual([{ x: 10, y: 0 }]);
    const [balanced] = await load(p(t('a')).repeat(40) + p(picture({ x: 400, y: 0, w: 50, h: 60, fromH: 'page' }) + t('c')), sect);
    // 336 px into the text, where the second column starts at.
    expect(floats(balanced.tableData!.rows[0].cells[2].blocks)).toEqual([{ x: 400 - 96 - 336, y: 0 }]);
  });

  it('puts a box over a picture into the text, and the picture under it', async () => {
    const pair = picture({ x: 0, y: 0, w: 600, h: 80, attrs: 'behindDoc="1"' }) + box({ x: 20, y: 10, w: 500, h: 40 }, p(t('in')));
    const blocks = await load(p(pair) + p(t('b')));
    expect(floats(blocks)).toEqual([{ x: 0, y: 0, behind: true }]);
    expect(blocks.map(show)).toEqual(['[pic]', 'in', 'b']);
  });
});

describe('DOCX import: pictures of a header', () => {
  const inHeader = async (at: Partial<At>, kind = 'header') => {
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const rels = (inner: string) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`;
    const root = kind === 'header' ? 'hdr' : 'ftr';
    const zip = new JSZip();
    zip.file('word/document.xml', `<w:document ${NS}><w:body>${p(t('x'))}<w:sectPr><w:${kind}Reference w:type="default" r:id="h"/>${SECT}</w:sectPr></w:body></w:document>`);
    zip.file('word/_rels/document.xml.rels', rels(`<Relationship Id="h" Type="${R}/${kind}" Target="${kind}1.xml"/>`));
    zip.file(`word/${kind}1.xml`, `<w:${root} ${NS}>${p(picture({ x: 30, y: 20, w: 100, h: 60, ...at }) + t('head'))}</w:${root}>`);
    zip.file(`word/_rels/${kind}1.xml.rels`, rels(`<Relationship Id="r1" Type="${R}/image" Target="media/r1.png"/>`));
    zip.file('word/media/r1.png', PNG);
    const doc = await DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }), async (_b, name) => name);
    return doc[kind as 'header' | 'footer']!.blocks;
  };

  it('keep their place on the page and take no room', async () => {
    const [block, ...rest] = await inHeader({ fromH: 'page', fromV: 'page' });
    expect(rest).toEqual([]);
    expect(block.inlines.find((i) => i.style.image)!.style.image!.float).toEqual({ x: 30 - 96, y: 20, fromPage: true });
    const [foot] = await inHeader({ attrs: 'behindDoc="1"' }, 'footer');
    expect(foot.inlines.find((i) => i.style.image)!.style.image!.float).toEqual({ x: 30, y: 20, behind: true });
  });
});

describe('DOCX: floating pictures there and back', () => {
  const bytes = (blob: Blob) => new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

  it('exports the place of a picture as an anchor Word reads', async () => {
    const block = createBlock();
    const places: ImageFloat[] = [{ x: -10, y: 20 }, { x: 5, y: 40, fromPage: true, behind: true }];
    block.inlines = places.map((float) => ({ text: '\uFFFC', style: { image: { src: 'https://example.com/a.png', width: 50, height: 40, float } } }));
    const file = await bytes(await DocxExporter.export({ blocks: [block] }, async () =>
      // jsdom's Blob has no arrayBuffer().
      Object.assign(new Blob([PNG], { type: 'image/png' }), { arrayBuffer: async () => PNG.slice().buffer })));
    const xml = await (await JSZip.loadAsync(file)).file('word/document.xml')!.async('string');
    expect(xml.match(/<wp:anchor/g)).toHaveLength(2);
    // The order of the elements is fixed by the format.
    const names = [...xml.split('<wp:anchor')[1].split('</wp:anchor>')[0].matchAll(/<(wp:[A-Za-z]+)/g)].map((m) => m[1]);
    expect(names.filter((name) => name !== 'wp:posOffset').slice(0, 6))
      .toEqual(['wp:simplePos', 'wp:positionH', 'wp:positionV', 'wp:extent', 'wp:wrapNone', 'wp:docPr']);
    const back = await DocxImporter.import(file, async (_b, name) => name);
    expect(back.blocks[0].inlines.flatMap((i) => i.style.image?.float ?? [])).toEqual(places);
  });
});

describe('DOCX import: cropped pictures', () => {
  it('reads what a file hides of a picture', async () => {
    const at = { x: 0, y: 0, w: 100, h: 20 };
    const cropped = (rect: string) => picture(at).replace('</pic:blipFill>', `<a:srcRect ${rect}/></pic:blipFill>`);
    const image = async (rect: string) => (await load(p(cropped(rect)) + p(t('x'))))[0].inlines[0].style.image!;
    expect(await image('t="92329"')).toMatchObject({ width: 100, height: 20, cropTop: 0.92329 });
    expect(await image('l="-5000" b="25%"')).not.toHaveProperty('cropLeft');
    expect(await image('l="-5000" b="25%"')).toMatchObject({ cropBottom: 0.25 });
  });

  it('reads the crop of an old VML picture', async () => {
    const vml = (crop: string) => '<w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml" style="width:75pt;height:15pt">'
      + `<v:imagedata r:id="r1" ${crop}/></v:shape></w:pict></w:r>`;
    const image = async (crop: string) => (await load(p(vml(crop)) + p(t('x'))))[0].inlines[0].style.image!;
    expect(await image('croptop="16384f" cropright=".5"')).toMatchObject({ cropTop: 0.25, cropRight: 0.5 });
  });
});

describe('DOCX import: placing text boxes', () => {
  it('puts a wrapped box in the place of as many blank lines as it is tall here', async () => {
    const wide = { x: 50, y: 0, w: 524, h: 80, wrap: 'wrapSquare' };
    const body = (at: At) => p(box(at, p(t('one')) + p(t('two')))) + BLANK.repeat(5) + p(t('after'));
    // Two lines of text for two of the six blank ones: 'after' stays the seventh.
    expect(await outline(body(wide))).toEqual(['one', 'two', '', '', '', '', 'after']);
    // No line fits beside a box as wide as the text.
    expect(await outline(body({ ...wide, x: 0, w: 624 }))).toEqual(['one', 'two', '', '', '', '', '', '', 'after']);
  });

  it('puts a box drawn over the empty lines above its anchor in their place', async () => {
    const at = { x: 0, y: -60, w: 600, h: 40 };
    expect(await outline(p(t('head')) + BLANK + BLANK + BLANK + p(box(at, p(t('in'))) + t('below'))))
      .toEqual(['head', 'in', '', 'below']);
    expect(await outline(p(t('head')) + BLANK + BLANK + p(box({ ...at, y: -40 }, table('in')) + t('below'))))
      .toEqual(['head', boxed('in'), 'below']);
  });

  it('keeps a box over text after the paragraph it is anchored in', async () => {
    expect(await outline(p(box({ x: 0, y: 0, w: 600, h: 40 }, p(t('in'))) + t('a')) + p(t('b')))).toEqual(['a', 'in', 'b']);
  });

  it('sets a logo and a box of one letterhead side by side', async () => {
    const head = picture({ x: 0, y: 5, w: 100, h: 90 }) + box({ x: 120, y: 0, w: 400, h: 100 }, p(t('name')) + p(t('address')));
    expect(await outline(p(head) + BLANK + p(t('text')) .replace(/^/, BLANK + BLANK + BLANK)))
      .toEqual([[[['[pic]'], ['name', 'address']]], 'text']);
  });

  it('compares a picture with the first 50 boxes of its paragraph', async () => {
    const floats = async (others: number) => (await load(p(picture({ x: 0, y: 0, w: 100, h: 90 })
      + box({ x: 0, y: 300, w: 400, h: 20 }, p(t('low'))).repeat(others) + box({ x: 120, y: 0, w: 400, h: 100 }, p(t('name'))))))
      .some((b) => b.inlines.some((i) => i.style.image?.float));
    expect(await floats(49)).toBe(false);
    expect(await floats(50)).toBe(true);
  });

  it('leaves what floats past the first 2000 where it is anchored', async () => {
    const one = p(picture({ x: 0, y: 0, w: 100, h: 100, wrap: 'wrapSquare' }) + t('a'));
    const blocks = await load(one.repeat(2001));
    const inPlace = blocks.filter((b) => b.inlines.length > 1);
    expect(inPlace.map(show)).toEqual(['[pic]a']);
    expect(blocks[blocks.length - 1]).toBe(inPlace[0]);
  }, 30_000);

  it('moves a table past 300 paragraphs at most', async () => {
    const blocks = await load(table('T', 'w:vertAnchor="text" w:tblpY="150000"') + p(t('a')).repeat(400));
    expect(blocks.findIndex((b) => b.type === 'table')).toBe(300);
  });

  it('takes no place from the names every object has', async () => {
    for (const name of ['constructor', 'toString', '__proto__']) {
      for (const from of [{ fromV: name }, { fromH: name }]) {
        const [block] = await load(p(picture({ x: 5, y: 5, w: 100, h: 100, ...from }) + t('a')));
        expect(show(block)).toBe('[pic]a');
        expect(block.style.marginTop).toBe(0);
      }
    }
  });
});

describe('DOCX import: runs of no size', () => {
  it('does not paint the shading of a run Word shows at no size', async () => {
    const [block] = await load(p(t('a') + '<w:r><w:rPr><w:sz w:val="0"/><w:shd w:val="clear" w:fill="000000"/></w:rPr><w:t xml:space="preserve"> </w:t></w:r>'));
    expect(block.inlines.every((i) => !i.style.backgroundColor)).toBe(true);
  });
});
