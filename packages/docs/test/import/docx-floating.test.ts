// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { DocxImporter } from '../../src/import/docx-importer.js';
import type { Block } from '../../src/model/types.js';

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

describe('DOCX import: placing floating pictures', () => {
  const INDENT = '<w:ind w:left="3000"/>';

  it('sets a logo beside the indented lines it stands next to', async () => {
    const [head, after] = await load(
      p(picture({ x: 10, y: 0, w: 120, h: 40 }) + t('title'), INDENT) + p(t('line'), INDENT) + p(t('after')));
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
    expect(await outline(p(picture({ x: 480, y: 5, w: 100, h: 30 }) + t('TO: somebody')) + p(t('after'))))
      .toEqual([[[['TO: somebody', 'after'], ['[pic]']]], '']);
  });

  it('measures from the page and takes in the empty lines above', async () => {
    const at = { x: 100, y: -20, w: 90, h: 40, fromH: 'page' };
    expect(await outline(p(t('before')) + BLANK + p(picture(at) + t('title'), INDENT)))
      .toEqual(['before', [[['[pic]'], ['', 'title']]], '']);
  });

  it('wraps text beside a picture that asks for it', async () => {
    const long = 'word '.repeat(30);
    expect(await outline(p(picture({ x: 0, y: 0, w: 150, h: 80, wrap: 'wrapSquare' }) + t(long)) + p(t('b')) + p(t('c')) + p(t('d'))))
      .toEqual([[[['[pic]'], [long, 'b', 'c']]], 'd']);
  });

  it('gives a tall picture over text a line of its own, on the side it is at', async () => {
    const at = { x: 0, y: 0, w: 600, h: 60 };
    expect(await outline(p(picture(at) + t('text')) + p(t('b')))).toEqual(['[pic]', 'text', 'b']);
    expect(await outline(p(picture({ ...at, y: 25 }) + t('text')) + p(t('b')))).toEqual(['text', '[pic]', 'b']);
    const [pic] = await load(p(picture({ x: 212, y: -90, w: 200, h: 80 }) + t('text')));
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

  it('gives up the empty lines a picture was drawn over', async () => {
    const at = { x: 0, y: 0, w: 600, h: 60 };
    expect(await outline(p(picture(at)) + BLANK + BLANK + BLANK + p(t('b')))).toEqual(['[pic]', '', 'b']);
    // Top-and-bottom wrapping already moved them out of the way.
    expect(await outline(p(picture({ ...at, wrap: 'wrapTopAndBottom' })) + BLANK + p(t('b')))).toEqual(['[pic]', '', 'b']);
  });

  it('puts a picture at its own offset in an empty paragraph', async () => {
    const [pic] = await load(p(picture({ x: 50, y: 0, w: 100, h: 20 }), '<w:jc w:val="right"/>'));
    expect(pic.style).toMatchObject({ alignment: 'left', marginLeft: 50 });
    expect(pic.style.lineHeightPt).toBeUndefined();
  });

  it('does not treat another section or column as the lines beside a picture', async () => {
    const cols = `<w:sectPr><w:type w:val="continuous"/>${SECT}<w:cols w:num="2" w:space="720"/></w:sectPr>`;
    const logo = picture({ x: 0, y: 0, w: 100, h: 200 });
    const left = '<w:ind w:left="1800"/>';
    expect(await outline(p(logo + t('a'), left) + p('<w:r><w:br w:type="column"/></w:r>' + t('b'), left) + p('', cols), `<w:type w:val="continuous"/>${SECT}`))
      .toEqual([[[[[[['[pic]'], ['a']]], ''], [''], ['b', '']]], '']);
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

  it('leaves what floats past the first 2000 where it is anchored', async () => {
    const one = p(picture({ x: 0, y: 0, w: 100, h: 100 }) + t('a'));
    const blocks = await load(one.repeat(2001));
    const inPlace = blocks.filter((b) => b.inlines.length > 1);
    expect(inPlace.map(show)).toEqual(['[pic]a']);
    expect(blocks[blocks.length - 1]).toBe(inPlace[0]);
  });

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
