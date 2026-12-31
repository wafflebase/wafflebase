// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import JSZip from 'jszip';
import { DocxImporter } from '../../src/import/docx-importer.js';
import type { Block } from '../../src/model/types.js';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
  + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
  + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
  + 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
  + 'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" '
  + 'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" '
  + 'xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" '
  + 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '
  + 'xmlns:v="urn:schemas-microsoft-com:vml"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const RELS = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
const images = ['r1', 'r2'].map((id) => `<Relationship Id="${id}" Type="${REL}/image" Target="media/${id}.png"/>`).join('');

async function load(body: string, header?: string, pgSz = '<w:pgSz w:w="12240" w:h="15840"/>', parts: Record<string, string> = {}) {
  const zip = new JSZip();
  const ref = header === undefined ? '' : '<w:headerReference w:type="default" r:id="h1"/>';
  // Letter: 816 x 1056 px.
  const sect = `<w:sectPr>${ref}${pgSz}</w:sectPr>`;
  zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}${sect}</w:body></w:document>`);
  zip.file('word/_rels/document.xml.rels',
    `<Relationships ${RELS}>${images}<Relationship Id="h1" Type="${REL}/header" Target="header1.xml"/></Relationships>`);
  if (header !== undefined) {
    zip.file('word/header1.xml', `<w:hdr ${NS}>${header}</w:hdr>`);
    zip.file('word/_rels/header1.xml.rels', `<Relationships ${RELS}>${images}</Relationships>`);
  }
  for (const id of ['r1', 'r2']) zip.file(`word/media/${id}.png`, PNG);
  for (const [path, xml] of Object.entries(parts)) zip.file(path, xml);
  const upload = vi.fn(async (_blob: Blob, name: string) => name);
  const doc = await DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }), upload);
  return { ...doc, upload };
}

const EMU = 9525;
const run = (inner: string) => `<w:r>${inner}</w:r>`;
const p = (inner: string) => `<w:p>${inner}</w:p>`;
const t = (s: string) => run(`<w:t xml:space="preserve">${s}</w:t>`);
const pic = (id: string, spPr = '') => `<pic:pic><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill>${spPr}</pic:pic>`;
const graphic = (inner: string) => `<a:graphic><a:graphicData>${inner}</a:graphicData></a:graphic>`;
const anchor = (w: number, h: number, inner: string, attrs = '', name = 'Picture 1') =>
  `<w:drawing><wp:anchor ${attrs}><wp:extent cx="${w * EMU}" cy="${h * EMU}"/><wp:docPr id="1" name="${name}"/>${graphic(inner)}</wp:anchor></w:drawing>`;
const inline = (id: string) => anchor(10, 10, pic(id)).replace(/wp:anchor/g, 'wp:inline');
const box = (content: string) => anchor(100, 50, `<wps:wsp><wps:txbx><w:txbxContent>${content}</w:txbxContent></wps:txbx></wps:wsp>`);
const vmlBox = (content: string) => `<w:pict><v:shape style="position:absolute;width:75pt;height:40pt"><v:textbox><w:txbxContent>${content}</w:txbxContent></v:textbox></v:shape></w:pict>`;
const alternate = (choice: string, fallback: string) =>
  `<mc:AlternateContent><mc:Choice Requires="wps">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;
/** A text box as Word writes it: the same content twice. */
const wordBox = (content: string) => alternate(box(content), vmlBox(content));

const text = (b: Block) => b.inlines.map((i) => i.text).join('');
const texts = (blocks: Block[]) => blocks.map(text);
const pics = (blocks: Block[]) => blocks.flatMap((b) => b.inlines).flatMap((i) => (i.style.image ? [i.style.image] : []));

describe('DOCX import: floating pictures', () => {
  it('puts an anchored picture inline where it is anchored, at its extent', async () => {
    const { blocks } = await load(p(t('a') + run(anchor(120, 60, pic('r1'))) + t('b')));
    expect(texts(blocks)).toEqual(['a\uFFFCb']);
    expect(pics(blocks)).toEqual([{ src: 'r1.png', width: 120, height: 60 }]);
  });

  it('keeps a picture behind the text unless it is the background of the page', async () => {
    const behind = (w: number, h: number) => p(run(anchor(w, h, pic('r1'), 'behindDoc="1"')));
    expect(pics((await load(behind(700, 190))).blocks)).toHaveLength(1);
    const page = await load(behind(816, 1056) + p(t('x')));
    expect(pics(page.blocks)).toHaveLength(0);
    expect(page.upload).not.toHaveBeenCalled();
    // In front of the text, a picture of that size is a cover.
    expect(pics((await load(p(run(anchor(816, 1056, pic('r1')))))).blocks)).toHaveLength(1);
  });

  it('measures a background against the page as it is turned', async () => {
    const landscape = '<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>';
    const behind = (w: number, h: number) => p(run(anchor(w, h, pic('r1'), 'behindDoc="1"')));
    expect(pics((await load(behind(600, 420), undefined, landscape)).blocks)).toHaveLength(0);
    expect(pics((await load(behind(420, 600), undefined, landscape)).blocks)).toHaveLength(1);
  });

  it('neither imports nor uploads a hidden picture', async () => {
    const hidden = `<w:r><w:rPr><w:vanish/></w:rPr>${inline('r1')}</w:r>`;
    const { blocks, upload } = await load(p(hidden + run(inline('r2'))));
    expect(pics(blocks)).toHaveLength(1);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('uploads no picture hidden by a style or by the run its box is in', async () => {
    const styles = `<w:styles ${NS}><w:style w:type="paragraph" w:styleId="P"><w:rPr><w:vanish/></w:rPr></w:style></w:styles>`;
    const boxed = `<w:r><w:rPr><w:vanish/></w:rPr>${box(p(run(inline('r2'))))}</w:r>`;
    const { upload } = await load(`<w:p><w:pPr><w:pStyle w:val="P"/></w:pPr>${run(inline('r1'))}</w:p>${p(boxed)}`, undefined, undefined, { 'word/styles.xml': styles });
    expect(upload).not.toHaveBeenCalled();
  });

  it('uploads a picture its table style shows, but not one in a box there', async () => {
    const styles = `<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:vanish/></w:rPr></w:rPrDefault></w:docDefaults>`
      + '<w:style w:type="table" w:default="1" w:styleId="T"><w:rPr><w:vanish w:val="0"/></w:rPr></w:style></w:styles>';
    const cell = p(run(inline('r1'))) + p(run(box(p(run(inline('r2'))))));
    const { upload } = await load(`<w:tbl><w:tr><w:tc>${cell}</w:tc></w:tr></w:tbl>`, undefined, undefined, { 'word/styles.xml': styles });
    expect(upload.mock.calls.map(([, name]) => name)).toEqual(['r1.png']);
  });

  it('uploads the pictures of notes the document shows, wherever the part is', async () => {
    const note = (id: number, pic: string) => `<w:footnote w:id="${id}">${p(run(inline(pic)))}</w:footnote>`;
    const target = (id: string) => `<Relationship Id="${id}" Type="${REL}/image" Target="../media/${id}.png"/>`;
    const { footnotes, upload } = await load(
      p(run('<w:footnoteReference w:id="1"/>') + `<w:del>${run('<w:footnoteReference w:id="2"/>')}</w:del>`), undefined, undefined, {
        'word/_rels/document.xml.rels': `<Relationships ${RELS}><Relationship Id="n1" Type="${REL}/footnotes" Target="notes/footnotes.xml"/></Relationships>`,
        'word/notes/footnotes.xml': `<w:footnotes ${NS}>${note(1, 'r1')}${note(2, 'r2')}</w:footnotes>`,
        'word/notes/_rels/footnotes.xml.rels': `<Relationships ${RELS}>${target('r1')}${target('r2')}</Relationships>`,
      });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(pics(footnotes!.notes.flatMap(({ blocks }) => blocks))).toHaveLength(1);
  });

  it('never makes a picture smaller than a pixel', async () => {
    const { blocks } = await load(p(run(anchor(0.1, 20, pic('r1')))));
    expect(pics(blocks)[0]).toMatchObject({ width: 1, height: 20 });
  });

  it('leaves out a watermark', async () => {
    const mark = p(run(anchor(200, 100, pic('r1'), 'behindDoc="1"', 'WordPictureWatermark123')));
    const vml = p(run('<w:pict><v:shape id="WordPictureWatermark9" style="position:absolute;width:75pt;height:75pt;z-index:-25"><v:imagedata r:id="r1"/></v:shape></w:pict>'));
    const { header } = await load(p(t('x')), mark + vml + p(t('h')));
    expect(pics(header!.blocks)).toHaveLength(0);
    expect(text(header!.blocks[2])).toBe('h');
  });

  it('imports every picture of a run, and the text beside them', async () => {
    const { blocks } = await load(p(run(`<w:t>a</w:t>${inline('r1')}${inline('r2')}<w:t>b</w:t>`)));
    expect(texts(blocks)).toEqual(['a\uFFFC\uFFFCb']);
    expect(pics(blocks).map((i) => i.src)).toEqual(['r1.png', 'r2.png']);
  });

  it('sizes a picture of a group by the group', async () => {
    const xfrm = (tag: string, own: string) => `<${tag}><a:xfrm>${own}</a:xfrm></${tag}>`;
    // The group is drawn at half the size of its own coordinates.
    const group = `<wpg:wgp>${xfrm('wpg:grpSpPr', '<a:ext cx="200" cy="100"/><a:chExt cx="200" cy="100"/>')}${
      pic('r1', xfrm('pic:spPr', '<a:ext cx="100" cy="100"/>'))}${pic('r2', xfrm('pic:spPr', '<a:ext cx="20" cy="50"/>'))}</wpg:wgp>`;
    const { blocks } = await load(p(run(anchor(100, 50, group))));
    expect(pics(blocks)).toMatchObject([{ width: 50, height: 50 }, { width: 10, height: 25 }]);
  });
});

describe('DOCX import: VML pictures', () => {
  const shape = (id: string, css: string) => `<v:shape style="${css}"><v:imagedata r:id="${id}"/></v:shape>`;

  it('imports the picture of an embedded object', async () => {
    const { blocks } = await load(p(run(`<w:object>${shape('r1', 'width:75pt;height:15pt')}</w:object>`)));
    expect(pics(blocks)).toEqual([{ src: 'r1.png', width: 100, height: 20 }]);
  });

  it('sizes a picture of a group by the group', async () => {
    const group = `<w:pict><v:group style="position:absolute;width:75pt;height:75pt" coordsize="2000,1000">${
      shape('r1', 'position:absolute;width:1000;height:500')}</v:group></w:pict>`;
    expect(pics((await load(p(run(group)))).blocks)).toMatchObject([{ width: 50, height: 50 }]);
  });
});

describe('DOCX import: text boxes', () => {
  it('puts the paragraphs of a box after the one it is anchored in, once', async () => {
    const content = p(t('one')) + p('<w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>two</w:t></w:r>');
    const { blocks } = await load(p(t('a') + run(wordBox(content)) + t('b')) + p(t('after')));
    expect(texts(blocks)).toEqual(['ab', 'one', 'two', 'after']);
    expect(blocks[2].style.alignment).toBe('center');
    expect(blocks[2].inlines[0].style.bold).toBe(true);
  });

  it('reads the older copy when there is nothing to read in the newer one', async () => {
    const { blocks } = await load(p(run(alternate('<w:drawing/>', vmlBox(p(t('old')))))));
    expect(texts(blocks)).toEqual(['', 'old']);
  });

  it('reads one copy of alternate runs', async () => {
    const { blocks } = await load(p(alternate(t('new'), t('old'))));
    expect(texts(blocks)).toEqual(['new']);
  });

  it('brings in pictures and tables of a box, and uploads one copy', async () => {
    const table = `<w:tbl><w:tblGrid><w:gridCol w:w="100"/></w:tblGrid><w:tr><w:tc>${p(t('cell'))}</w:tc></w:tr></w:tbl>`;
    const { blocks, upload } = await load(p(run(alternate(
      box(p(run(inline('r1'))) + table),
      vmlBox(p(run(inline('r2')))),
    ))));
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'paragraph', 'table']);
    expect(pics(blocks).map((i) => i.src)).toEqual(['r1.png']);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('reads boxes in table cells and headers', async () => {
    const boxed = p(t('a') + run(wordBox(p(t('in')))));
    const { blocks, header } = await load(
      `<w:tbl><w:tblGrid><w:gridCol w:w="100"/></w:tblGrid><w:tr><w:tc>${boxed}</w:tc></w:tr></w:tbl>`, boxed,
    );
    expect(texts(blocks[0].tableData!.rows[0].cells[0].blocks)).toEqual(['a', 'in']);
    expect(texts(header!.blocks)).toEqual(['a', 'in']);
  });

  it('adds nothing for a box without text or pictures', async () => {
    const { blocks } = await load(p(t('a') + run(wordBox(p('') + p(t(' '))))));
    expect(texts(blocks)).toEqual(['a']);
  });

  it('leaves out a deleted box', async () => {
    const { blocks } = await load(p(`${t('a')}<w:del>${run(wordBox(p(t('gone'))))}</w:del>`));
    expect(texts(blocks)).toEqual(['a']);
  });

  it('keeps the link around a box out of it, and a field in it from leaking', async () => {
    const mark = (type: string) => `<w:fldChar w:fldCharType="${type}"/>`;
    const open = run(`${mark('begin')}<w:instrText>HYPERLINK "https://a.example/"</w:instrText>${mark('separate')}`);
    const { blocks } = await load(p(open + t('a') + run(wordBox(p(t('in')))) + run(mark('end'))) + p(run(wordBox(p(open + t('x'))))) + p(t('b')));
    expect(blocks.map((b) => [text(b), b.inlines[0].style.href])).toEqual([
      ['a', 'https://a.example/'], ['in', undefined], ['', undefined], ['x', 'https://a.example/'], ['b', undefined],
    ]);
  });

  it('picks the font of a run by its own text, not that of a box in it', async () => {
    const fonts = '<w:rPr><w:rFonts w:ascii="Arial" w:eastAsia="Batang"/></w:rPr>';
    const { blocks } = await load(p(run(`${fonts}<w:t>a</w:t>${wordBox(p(t('가')))}`)));
    expect(blocks[0].inlines[0].style.fontFamily).toBe('Arial');
  });

  it('stops at a bounded depth', async () => {
    let nested = p(t('deepest'));
    for (let i = 0; i < 60; i++) nested = p(t(`${i}`) + run(box(nested)));
    const { blocks } = await load(nested);
    expect(text(blocks[0])).toBe('59');
    expect(blocks.length).toBeGreaterThan(5);
    expect(blocks.length).toBeLessThan(60);
  });
});
