// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import JSZip from 'jszip';
import { DocxImporter } from '../../src/import/docx-importer.js';
import { parseMetafile } from '../../src/import/hwp/metafile/index.js';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
  + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
  + 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
  + 'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" '
  + 'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" '
  + 'xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" '
  + 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const EMU = 9525;

async function load(body: string, convert: 'png' | 'none' | 'fails' = 'png') {
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>`);
  zip.file('word/_rels/document.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>');
  zip.file('word/theme/theme1.xml', `<a:theme ${NS}><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="101010"/></a:dk1>`
    + '<a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme></a:themeElements></a:theme>');
  const convertImage = vi.fn(async (_bytes: Uint8Array, _mime: string) =>
    (convert === 'png' ? { bytes: PNG, mime: 'image/png' } : undefined));
  const onImageSkipped = vi.fn();
  const upload = vi.fn(async (_blob: Blob, name: string) => name);
  const { blocks } = await DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }), upload, undefined,
    { onImageSkipped, ...(convert !== 'none' && { convertImage }) });
  const drawn = () => parseMetafile(convertImage.mock.calls[0][0], 'emf')!.commands;
  return { blocks, convertImage, onImageSkipped, upload, drawn, texts: blocks.map((b) => b.inlines.map((i) => i.text).join('')) };
}

const p = (inner: string) => `<w:p>${inner}</w:p>`;
const t = (s: string) => `<w:r><w:t>${s}</w:t></w:r>`;
const xfrm = (x: number, y: number, w: number, h: number, attrs = '') =>
  `<a:xfrm ${attrs}><a:off x="${x * EMU}" y="${y * EMU}"/><a:ext cx="${w * EMU}" cy="${h * EMU}"/></a:xfrm>`;
const FILL = '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>';
const shape = (prst: string, frame: string, look = FILL, text = '') =>
  `<wps:wsp><wps:spPr>${frame}<a:prstGeom prst="${prst}"/>${look}</wps:spPr>${text && `<wps:txbx><w:txbxContent>${text}</w:txbxContent></wps:txbx>`}</wps:wsp>`;
const anchor = (x: number, y: number, w: number, h: number, inner: string, attrs = '') =>
  `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor ${attrs}><wp:positionH relativeFrom="column"><wp:posOffset>${x * EMU}</wp:posOffset></wp:positionH>`
  + `<wp:positionV relativeFrom="paragraph"><wp:posOffset>${y * EMU}</wp:posOffset></wp:positionV><wp:extent cx="${w * EMU}" cy="${h * EMU}"/>`
  + `<a:graphic><a:graphicData>${inner}</a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice></mc:AlternateContent></w:r>`;
const at = (x: number, y: number, w: number, h: number, prst: string, look?: string, text?: string, attrs?: string) =>
  anchor(x, y, w, h, shape(prst, xfrm(0, 0, w, h), look, text), attrs);
/** Two boxes, one with text, and an arrow between them. */
const FLOW = at(50, 10, 100, 60, 'roundRect', undefined, p(t('Start'))) + at(150, 30, 100, 20, 'rightArrow') + at(250, 10, 100, 60, 'rect');

describe('DOCX import: diagrams', () => {
  it('draws the shapes of a paragraph as one picture, with their text', async () => {
    const { blocks, convertImage, upload, onImageSkipped, drawn, texts } = await load(p(FLOW) + p(t('after')));
    expect(convertImage).toHaveBeenCalledTimes(1);
    expect(convertImage).toHaveBeenCalledWith(expect.any(Uint8Array), 'image/emf');
    expect(upload).toHaveBeenCalledTimes(1);
    expect(onImageSkipped).not.toHaveBeenCalled();
    expect(texts).toEqual(['\uFFFC', 'after']);
    const image = blocks[0].inlines.at(-1)!.style.image!;
    expect(image).toMatchObject({ src: 'diagram-1.png', alt: 'Start' });
    expect(image.width).toBeCloseTo(300, -1);
    expect(image.height).toBeCloseTo(60, -1);
    // It lies in front of the text, where the shapes were.
    expect(image.float!.x).toBeCloseTo(50, -1);
    expect(image.float!.y).toBeCloseTo(10, -1);
    const paths = drawn().filter((c) => c.kind === 'path');
    expect(paths.map((c) => c.kind === 'path' && c.fill?.color)).toEqual(['#4472c4', '#4472c4', '#4472c4']);
    expect(drawn().flatMap((c) => (c.kind === 'text' ? [c.text] : []))).toEqual(['Start']);
  });

  it('leaves alone what one level picture cannot show', async () => {
    const pict = '<w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml"><v:imagedata r:id="r1" xmlns:r="x"/></v:shape></w:pict></w:r>';
    const turned = anchor(300, 10, 100, 60, shape('rect', xfrm(0, 0, 100, 60, 'rot="5400000"'), FILL, p(t('Turned'))));
    for (const body of [FLOW + at(300, 10, 100, 60, 'rect', FILL, p(t('x') + pict)), FLOW + turned]) {
      expect((await load(p(body))).convertImage).not.toHaveBeenCalled();
    }
  });

  it('has room for a label without a line or fill', async () => {
    const { blocks } = await load(p(FLOW + at(400, 10, 100, 60, 'rect', '<a:noFill/>', p(t('label')))));
    expect(blocks[0].inlines.at(-1)!.style.image!.width).toBeCloseTo(450, -1);
  });

  it('has room for a word wider than its shape', async () => {
    const wide = async (word: string) => (await load(p(FLOW + at(400, 10, 100, 60, 'rect', FILL, p(t(word)))))).blocks[0].inlines.at(-1)!.style.image!.width;
    expect(await wide('label')).toBeCloseTo(450, -1);
    // 24 letters of 11pt are over 160px wide.
    expect(await wide('n'.repeat(24))).toBeGreaterThan(510);
  });

  it('draws the members of a group where the group puts them, turned', async () => {
    const group = `<wpg:wgp><wpg:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${400 * EMU}" cy="${200 * EMU}"/>`
      + `<a:chOff x="0" y="0"/><a:chExt cx="${200 * EMU}" cy="${100 * EMU}"/></a:xfrm></wpg:grpSpPr>${
        shape('rect', xfrm(0, 0, 50, 50))}${shape('ellipse', xfrm(150, 50, 50, 50))}${shape('rect', xfrm(90, 40, 40, 20, 'rot="5400000"'))}</wpg:wgp>`;
    const { blocks, drawn } = await load(p(anchor(0, 0, 400, 200, group)));
    const image = blocks[0].inlines.at(-1)!.style.image!;
    expect([image.width, image.height].map((v) => Math.round(v / 10))).toEqual([40, 20]);
    const turned = drawn().filter((c) => c.kind === 'path')[2];
    const xs = turned.kind === 'path' ? turned.path.flatMap((op) => (op.length > 2 ? [op[1] as number] : [])) : [];
    const all = drawn().flatMap((c) => (c.kind === 'path' ? c.path.flatMap((op) => (op.length > 2 ? [op[1] as number] : [])) : []));
    // 40 x 20 at twice the size and upright: a tenth of the width.
    expect((Math.max(...xs) - Math.min(...xs)) / (Math.max(...all) - Math.min(...all))).toBeCloseTo(0.1, 1);
  });

  it('gives a diagram with text around it, or too wide for the page, room of its own', async () => {
    const image = async (body: string) => (await load(body)).blocks[0].inlines.at(-1)!.style.image!;
    const square = FLOW.split('<a:graphic>').join('<wp:wrapSquare/><a:graphic>');
    expect((await image(p(square))).float).toBeUndefined();
    const wide = [0, 1, 2].map((i) => at(i * 400, 0, 350, 100, 'rect')).join('');
    expect((await image(p(wide))).float).toBeUndefined();
  });

  it('draws a diagram on its side of a page break', async () => {
    const br = '<w:r><w:br w:type="page"/></w:r>';
    const shown = async (body: string) => (await load(body)).blocks.map((b) => (b.type === 'page-break' ? '---' : b.inlines[0].style.image ? 'pic' : b.inlines[0].text));
    expect(await shown(p(FLOW + br) + p(t('after')))).toEqual(['pic', '---', 'after']);
    expect(await shown(p(br + FLOW) + p(t('after')))).toEqual(['---', 'pic', 'after']);
    expect(await shown(p(br + FLOW + br) + p(t('after')))).toEqual(['---', 'pic', '---', 'after']);
    expect(await shown(p(br + br + FLOW + br) + p(t('after')))).toEqual(['---', '---', 'pic', '---', 'after']);
    const oneRun = '<w:r><w:br w:type="page"/><w:br w:type="page"/></w:r>';
    expect(await shown(p(oneRun + FLOW + oneRun) + p(t('after')))).toEqual(['---', '---', 'pic', '---', '---', 'after']);
    expect((await load(p(FLOW + br + FLOW))).convertImage).not.toHaveBeenCalled();
  });

  it('counts a diagram nothing can draw, and keeps its text', async () => {
    for (const convert of ['none', 'fails'] as const) {
      const { texts, onImageSkipped, upload } = await load(p(FLOW) + p(t('after')), convert);
      expect(texts).toEqual(['Start', 'after']);
      expect(onImageSkipped).toHaveBeenCalledTimes(1);
      expect(upload).not.toHaveBeenCalled();
    }
  });

  it('leaves alone what is not a diagram of its own', async () => {
    const behind = [0, 1, 2].map((i) => at(i * 60, 0, 50, 50, 'rect', FILL, '', 'behindDoc="1"')).join('');
    const boxes = [0, 1, 2].map((i) => at(i * 110, 0, 100, 50, 'rect', '<a:noFill/>', p(t(`${i}`)))).join('');
    const table = at(0, 80, 100, 50, 'rect', FILL, `<w:tbl><w:tr><w:tc>${p(t('cell'))}</w:tc></w:tr></w:tbl>`);
    const deleted = `<w:del>${FLOW}</w:del>`;
    for (const body of [p(t('text') + FLOW), p(behind), p(boxes), p(FLOW + table), p(deleted), p(at(0, 0, 50, 50, 'rect')), p(FLOW + at(0, 80, 90, 90, 'cloudCallout'))]) {
      expect((await load(body)).convertImage).not.toHaveBeenCalled();
    }
  });

  it('draws only so many pixels and so many diagrams in one import', async () => {
    // 6 million px each, of 16 million in all.
    const big = p([0, 1, 2].map((i) => at(i * 10, 0, 2980, 2000, 'rect')).join(''));
    const { convertImage, onImageSkipped, texts } = await load(big.repeat(4) + p(FLOW) + p(t('after')));
    // One that does not fit leaves room for a smaller one after it.
    expect(convertImage).toHaveBeenCalledTimes(3);
    expect(onImageSkipped).toHaveBeenCalledTimes(2);
    expect(texts.at(-1)).toBe('after');

    const small = p([0, 1, 2].map((i) => at(i * 12, 0, 10, 10, 'rect')).join(''));
    const many = await load(small.repeat(503));
    expect(many.convertImage).toHaveBeenCalledTimes(500);
    expect(many.onImageSkipped).toHaveBeenCalledTimes(3);
  });

  it('leaves alone a diagram that is too large or has too many shapes', async () => {
    const huge = p(at(0, 0, 9e6, 9e6, 'rect') + at(5, 5, 9e6, 9e6, 'rect') + at(9, 9, 9e6, 9e6, 'rect'));
    expect((await load(huge)).convertImage).not.toHaveBeenCalled();
    const many = p(at(0, 0, 100, 100, 'ellipse').repeat(501));
    expect((await load(many)).convertImage).not.toHaveBeenCalled();
  });
});
