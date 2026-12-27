// @vitest-environment jsdom
/** SmartArt, embedded objects and converted pictures in a whole deck. */
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { importPptx, type ImportPptxOptions } from '../../../src/import/pptx';
import { exportPptx } from '../../../src/export/pptx';
import { MAX_EMBEDDED_OBJECT_BYTES } from '../../../src/model/embedded-object';
import type { GroupElement, ImageElement, ShapeElement } from '../../../src/model/element';
import { buildEmf, buildTiff, emr, i32, JPEGS } from './__fixtures__/build-pictures';
import { buildOfficePptx, picture } from './__fixtures__/build-office-pptx';

const PX = 6350;
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const DRAWING_REL = 'http://schemas.microsoft.com/office/2007/relationships/diagramDrawing';
const D = 'http://schemas.openxmlformats.org/drawingml/2006/diagram';
const DSP = 'http://schemas.microsoft.com/office/drawing/2008/diagram';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';

const frame = (uri: string, data: string): string =>
  '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="g" descr="A chain"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>' +
  `<p:xfrm><a:off x="${100 * PX}" y="${200 * PX}"/><a:ext cx="${800 * PX}" cy="${400 * PX}"/></p:xfrm>` +
  `<a:graphic><a:graphicData uri="${uri}">${data}</a:graphicData></a:graphic></p:graphicFrame>`;

type Rel = [id: string, type: string, target: string];

async function load(
  shapes: string,
  rels: Rel[] = [],
  parts: Record<string, string | Uint8Array> = {},
  opts: ImportPptxOptions = {},
) {
  const zip = await JSZip.loadAsync(await buildOfficePptx({ slides: [{ shapes }] }));
  const path = 'ppt/slides/_rels/slide1.xml.rels';
  const all = rels
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`)
    .join('');
  const xml = await zip.file(path)!.async('string');
  zip.file(path, xml.replace('</Relationships>', `${all}</Relationships>`));
  for (const [name, data] of Object.entries(parts)) zip.file(name, data);
  const uploads: Array<{ mime: string; bytes: Uint8Array }> = [];
  const { document, report } = await importPptx(await zip.generateAsync({ type: 'arraybuffer' }), {
    uploadImage: async (bytes, mime) => `u${uploads.push({ bytes, mime })}`,
    ...opts,
  });
  return { slide: document.slides[0], report, uploads, document };
}

describe('SmartArt', () => {
  const xfrm = (tag: string, x: number, y: number, w: number, h: number, rot = 0): string =>
    `<${tag}${rot ? ` rot="${rot}"` : ''}><a:off x="${x * PX}" y="${y * PX}"/><a:ext cx="${w * PX}" cy="${h * PX}"/></${tag}>`;
  const shape = (color: string, geometry: string, text = '', txXfrm = ''): string =>
    `<dsp:sp modelId="{1}"><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr>` +
    `<dsp:spPr>${geometry}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></dsp:spPr>` +
    (text &&
      `<dsp:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0"/><a:lstStyle/><a:p><a:r><a:rPr/><a:t>${text}</a:t></a:r></a:p></dsp:txBody>`) +
    `${txXfrm}</dsp:sp>`;
  const drawing = (shapes: string): string =>
    `<dsp:drawing xmlns:dsp="${DSP}" xmlns:a="${A}"><dsp:spTree><dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr><dsp:grpSpPr/>${shapes}</dsp:spTree></dsp:drawing>`;
  const data = (relId: string): string =>
    `<dgm:dataModel xmlns:dgm="${D}" xmlns:a="${A}"><dgm:ptLst/><dgm:bg/><dgm:whole/><dgm:extLst><a:ext uri="x">` +
    `<dsp:dataModelExt xmlns:dsp="${DSP}" relId="${relId}"/></a:ext></dgm:extLst></dgm:dataModel>`;
  const smartArt = frame(D, `<dgm:relIds xmlns:dgm="${D}" r:dm="rD"/>`);
  const dataRel: Rel = ['rD', `${OFFICE}/diagramData`, '../diagrams/data1.xml'];
  const drawingRel: Rel = ['rW', DRAWING_REL, '../diagrams/drawing1.xml'];
  const deck = (shapes: string) =>
    load(smartArt, [dataRel, drawingRel], {
      'ppt/diagrams/data1.xml': data('rW'),
      'ppt/diagrams/drawing1.xml': drawing(shapes),
    });

  it('imports the saved drawing as a group in place', async () => {
    const { slide, report } = await deck(
      shape('FF0000', xfrm('a:xfrm', 0, 50, 300, 100), 'One') + shape('00FF00', xfrm('a:xfrm', 400, 50, 300, 100), 'Two'),
    );
    const [group] = slide.elements as GroupElement[];
    expect(slide.elements).toHaveLength(1);
    expect(group.frame).toMatchObject({ x: 100, y: 250, w: 700, h: 100 });
    const shapes = group.data.children as ShapeElement[];
    expect(shapes.map((s) => s.frame.x)).toEqual([0, 400]);
    expect(shapes.map((s) => s.data.text?.blocks[0].inlines[0].text)).toEqual(['One', 'Two']);
    expect(new Set(shapes.map((s) => s.id)).size).toBe(2);
    expect(report.notices()).toEqual([]);
  });

  it('keeps text in the box the drawing gives it', async () => {
    const inside = xfrm('dsp:txXfrm', 30, 10, 200, 60);
    const turned = xfrm('dsp:txXfrm', 0, 0, 300, 100, 5400000);
    const box = xfrm('a:xfrm', 0, 0, 300, 100);
    const { slide } = await deck(shape('FF0000', box, 'In', inside) + shape('00FF00', box, 'Turned', turned));
    const [a, b, c] = (slide.elements[0] as GroupElement).data.children as ShapeElement[];
    expect(a.data.text?.inset ?? (a.data as { inset?: unknown }).inset).toMatchObject({ left: 30, top: 10, right: 70, bottom: 30 });
    // The turned text stands in a box of its own over its shape.
    expect(b.data.text).toBeUndefined();
    expect(c.type).toBe('text');
    expect(c.frame.rotation).toBeCloseTo(Math.PI / 2);
    expect(new Set([a.id, b.id, c.id]).size).toBe(3);
  });

  it("turns text by the angle of its box on top of its shape's", async () => {
    const { slide } = await deck(
      shape('FF0000', xfrm('a:xfrm', 0, 0, 100, 300, 5400000), 'Upright', xfrm('dsp:txXfrm', -100, 100, 300, 100, -5400000)) +
        shape('00FF00', xfrm('a:xfrm', 400, 0, 100, 300, 5400000), 'Along', xfrm('dsp:txXfrm', 400, 0, 100, 300)),
    );
    const [, upright, along] = (slide.elements[0] as GroupElement).data.children as ShapeElement[];
    expect(upright.type).toBe('text');
    expect(upright.frame.rotation).toBeCloseTo(0);
    expect(along.data.text?.blocks[0].inlines[0].text).toBe('Along');
  });

  it('finds the drawing without the pointer to it', async () => {
    const { slide } = await load(smartArt, [dataRel, drawingRel], {
      'ppt/diagrams/data1.xml': data('gone'),
      'ppt/diagrams/drawing1.xml': drawing(shape('FF0000', xfrm('a:xfrm', 0, 0, 10, 10))),
    });
    expect(slide.elements[0].type).toBe('group');
  });

  it('does not borrow the drawing of another diagram on the slide', async () => {
    const other: Rel = ['rD2', `${OFFICE}/diagramData`, '../diagrams/data2.xml'];
    const { slide, report } = await load(smartArt + smartArt.replace('"rD"', '"rD2"'), [dataRel, drawingRel, other], {
      'ppt/diagrams/data1.xml': data('rW'),
      'ppt/diagrams/data2.xml': data(''),
      'ppt/diagrams/drawing1.xml': drawing(shape('FF0000', xfrm('a:xfrm', 0, 0, 10, 10))),
    });
    expect(slide.elements.map((e) => e.type)).toEqual(['group', 'shape']);
    expect(report.smartArtPlaceholders).toBe(1);
  });

  it('counts one without a readable drawing as SmartArt, not as a chart', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const xml of [undefined, '<dsp:drawing', '<x/>']) {
      const { slide, report } = await load(smartArt, [dataRel, ...(xml ? [drawingRel] : [])], {
        'ppt/diagrams/data1.xml': data('rW'),
        ...(xml ? { 'ppt/diagrams/drawing1.xml': xml } : {}),
      });
      expect(slide.elements).toHaveLength(1);
      expect(report.smartArtPlaceholders).toBe(1);
      expect(report.unsupportedCharts).toBe(0);
    }
  });

  it('does not follow a drawing that holds itself', async () => {
    const { slide } = await deck(shape('FF0000', xfrm('a:xfrm', 0, 0, 10, 10)) + smartArt.replace(/p:/g, 'dsp:').replace(/r:dm/, 'dm'));
    expect((slide.elements[0] as GroupElement).data.children).toHaveLength(1);
  });
});

describe('embedded objects', () => {
  const OLE = 'http://schemas.openxmlformats.org/presentationml/2006/ole';
  const image: Rel = ['rI', `${OFFICE}/image`, '../media/logo.png'];

  it('shows the preview picture in the frame of the object', async () => {
    const pic = picture('rI', 0, 0, 5, 5);
    const { slide, report } = await load(
      frame(
        OLE,
        '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' +
          '<mc:Choice Requires="v"><p:oleObj spid="_x0000_s1026" r:id="rO" progId="Excel.Sheet.12"/></mc:Choice>' +
          `<mc:Fallback><p:oleObj r:id="rO" progId="Excel.Sheet.12">${pic}</p:oleObj></mc:Fallback></mc:AlternateContent>`,
      ),
      [image],
    );
    const el = slide.elements[0] as ImageElement;
    expect(el).toMatchObject({ type: 'image', data: { src: 'u1', alt: 'A chain' } });
    expect(el.frame).toMatchObject({ x: 100, y: 200, w: 800, h: 400 });
    expect(report.notices()).toEqual([{ kind: 'objectsAsPictures', count: 1 }]);
  });

  const embedded = (data = '<p:embed/>', progId = 'Excel.Sheet.12') =>
    frame(OLE, `<p:oleObj r:id="rO" progId="${progId}">${data}${picture('rI', 0, 0, 5, 5)}</p:oleObj>`);
  const file = (...magic: number[]) => Uint8Array.from([...magic, 1, 2, 3, 4, 5, 6, 7, 8]);
  const xlsx = file(0x50, 0x4b, 3, 4);

  it('keeps the object through an export', async () => {
    const { slide, report, document } = await load(embedded(), [image, ['rO', `${OFFICE}/package`, '../embeddings/a.xlsx']], {
      'ppt/embeddings/a.xlsx': xlsx,
    });
    const el = slide.elements[0] as ImageElement;
    expect(el.data.object).toMatchObject({ progId: 'Excel.Sheet.12', ext: 'xlsx' });
    expect(report.notices()).toEqual([]);

    const fetchImage = async () => ({ bytes: xlsx, mime: 'image/png' });
    const zip = await JSZip.loadAsync(await exportPptx(document, { fetchImage }));
    expect(await zip.file('ppt/embeddings/oleObject1.xlsx')!.async('uint8array')).toEqual(xlsx);
    expect(await zip.file('[Content_Types].xml')!.async('string')).toContain('PartName="/ppt/embeddings/oleObject1.xlsx"');
    const again = await importPptx(await zip.generateAsync({ type: 'arraybuffer' }), { uploadImage: async () => 'u' });
    expect(again.document.slides[0].elements[0]).toMatchObject({ frame: el.frame, data: { alt: 'A chain', object: el.data.object } });

    // A frame cannot turn, so the picture goes alone.
    el.frame.rotation = 1;
    const turned = await JSZip.loadAsync(await exportPptx(document, { fetchImage }));
    expect(turned.file('ppt/embeddings/oleObject1.xlsx')).toBeNull();
    // Nor does what a peer wrote go anywhere unless it is such a file.
    el.frame.rotation = 0;
    for (const object of [7, { ext: 'xlsx' }, { ...el.data.object!, ext: '../../x' }, { ...el.data.object!, data: '%' }, { ...el.data.object!, data: btoa('MZ') }]) {
      el.data.object = object as ImageElement['data']['object'];
      const out = await JSZip.loadAsync(await exportPptx(document, { fetchImage }));
      expect(Object.keys(out.files).filter((name) => name.includes('embeddings'))).toEqual([]);
    }
  });

  it('keeps the look of the preview, and where it is when it does not fill its frame', async () => {
    const pic = picture('rI', 0, 0, 5, 5).replace(
      '</p:spPr>',
      `<a:ln w="25400"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln><a:effectLst><a:outerShdw blurRad="50800" dist="38100"><a:srgbClr val="000000"/></a:outerShdw></a:effectLst></p:spPr>`,
    );
    const { slide, document } = await load(
      frame(OLE, `<p:oleObj r:id="rO" progId="Excel.Sheet.12"><p:embed/>${pic}</p:oleObj>`),
      [image, ['rO', `${OFFICE}/package`, '../embeddings/a.xlsx']],
      { 'ppt/embeddings/a.xlsx': xlsx },
    );
    const el = slide.elements[0] as ImageElement;
    expect(el.data.stroke).toMatchObject({ width: 4 });
    expect(el.data.effects).toBeDefined();

    // 1024 by 1024 pixels, in a frame of 800 by 400.
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 4, 0, 0, 0, 4, 0, 8, 6, 0, 0, 0, 0, 0, 0, 0]);
    const onObjectsDropped = vi.fn();
    const send = async () => {
      const bytes = await exportPptx(document, { fetchImage: async () => ({ bytes: png, mime: 'image/png' }), onObjectsDropped });
      return (await importPptx(new Uint8Array(bytes).buffer, { uploadImage: async () => 'u' })).document.slides[0].elements[0] as ImageElement;
    };
    el.data.fit = 'contain';
    const again = await send();
    expect(again.frame).toMatchObject({ x: 300, y: 200, w: 400, h: 400 });
    expect(again.data).toMatchObject({ object: el.data.object, stroke: el.data.stroke, effects: el.data.effects });
    expect(onObjectsDropped).not.toHaveBeenCalled();

    // A frame has nowhere to say how it turns, nor what it plays.
    el.frame.rotation = 1;
    expect((await send()).data.object).toBeUndefined();
    expect(onObjectsDropped.mock.calls).toEqual([[1]]);
  });

  it('counts ink and 3-D models, of which only a picture is left', async () => {
    const alternate = (inner: string) =>
      '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' +
      `<mc:Choice Requires="x">${inner}</mc:Choice><mc:Fallback>${picture('rI', 0, 0, 5, 5)}</mc:Fallback></mc:AlternateContent>`;
    const { slide, report } = await load(
      alternate('<p:contentPart r:id="rInk"/>') +
        alternate(frame('http://schemas.microsoft.com/office/drawing/2017/model3d', '<am3d:model3d xmlns:am3d="x"/>')),
      [image],
    );
    expect(slide.elements.map((e) => e.type)).toEqual(['image', 'image']);
    expect(report.notices()).toEqual([{ kind: 'objectsAsPictures', count: 2 }]);
  });

  it('counts what the Selection Pane hides', async () => {
    const { slide, report } = await load(picture('rI', 0, 0, 5, 5).replace('<p:cNvPr ', '<p:cNvPr hidden="1" ') + picture('rI', 0, 0, 5, 5), [image]);
    expect(slide.elements).toHaveLength(1);
    expect(report.notices()).toEqual([{ kind: 'hiddenObjectsSkipped', count: 1 }]);
  });

  it('drops and counts what it does not pass on', async () => {
    const ole = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
    const packaged = file(...ole, ...Array.from('\u0001Ole10Native', (c) => [c.charCodeAt(0), 0]).flat());
    const cases: Array<[string, string, Uint8Array, number, string?]> = [
      ['a.bin', '<p:embed/>', file(...ole), 0, 'Equation.DSMT4'],
      ['a.bin', '<p:embed/>', packaged, 1, 'Equation.DSMT4'],
      ['a.bin', '<p:embed/>', file(...ole), 1, 'Package'],
      ['a.xlsm', '<p:embed/>', xlsx, 1],
      ['a.xlsx', '<p:link/>', xlsx, 1],
      ['a.xlsx', '<p:embed/>', file(0x4d, 0x5a), 1],
      ['a.xlsx', '<p:embed/>', Uint8Array.from([...xlsx, ...new Uint8Array(MAX_EMBEDDED_OBJECT_BYTES)]), 1],
    ];
    for (const [name, how, bytes, dropped, progId] of cases) {
      const { slide, report } = await load(embedded(how, progId), [image, ['rO', `${OFFICE}/package`, `../embeddings/${name}`]], {
        [`ppt/embeddings/${name}`]: bytes,
      });
      expect([name, how, report.objectsAsPictures]).toEqual([name, how, dropped]);
      expect((slide.elements[0] as ImageElement).data.object === undefined).toBe(dropped === 1);
    }
  });

  it('finds the preview of an older file in its VML', async () => {
    const vml: Rel = ['rV', `${OFFICE}/vmlDrawing`, '../drawings/vmlDrawing1.vml'];
    const { slide } = await load(frame(OLE, '<p:oleObj spid="_x0000_s1026" r:id="rO"/>'), [vml], {
      'ppt/drawings/vmlDrawing1.vml':
        '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">' +
        '<v:shape id="_x0000_s1026"><v:imagedata o:relid="rId1"/></v:shape></xml>',
      'ppt/drawings/_rels/vmlDrawing1.vml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE}/image" Target="../media/logo.png"/></Relationships>`,
    });
    expect(slide.elements[0]).toMatchObject({ type: 'image', data: { src: 'u1' } });
  });

  it('keeps a box for one without a preview', async () => {
    const { slide, report } = await load(frame(OLE, '<p:oleObj r:id="rO"/>'));
    expect(slide.elements).toHaveLength(1);
    expect(report.unsupportedCharts).toBe(1);
    expect(report.objectsAsPictures).toBe(0);
  });
});

describe('pictures browsers do not show', () => {
  const rect = emr(43, i32(0, 0, 50, 50));
  const at = (target: string): Rel => ['rI', `${OFFICE}/image`, `../media/${target}`];
  const pic = picture('rI', 0, 0, 400 * PX, 200 * PX);

  it('uploads a TIFF as a PNG, once', async () => {
    const tiff = buildTiff({ w: 1, h: 1, samples: 3, photometric: 2, data: [Uint8Array.of(1, 2, 3)] });
    const { slide, uploads, report } = await load(pic + pic, [at('a.tiff')], { 'ppt/media/a.tiff': tiff });
    expect(uploads.map((u) => u.mime)).toEqual(['image/png']);
    expect(slide.elements).toHaveLength(2);
    expect(report.notices()).toEqual([]);
  });

  it('goes by what a picture is, not by its name', async () => {
    const parts = { 'ppt/media/a.jfif': JPEGS[0], 'ppt/media/b.png': JPEGS[0] };
    for (const name of ['a.jfif', 'b.png']) {
      expect((await load(pic, [at(name)], parts)).uploads.map((u) => u.mime)).toEqual(['image/jpeg']);
    }
  });

  it('draws an EMF at the size it is shown and counts what is missing', async () => {
    const rasterizeSvg = vi.fn(async () => ({ bytes: Uint8Array.of(7), mime: 'image/png' }));
    const emf = buildEmf(100, 50, [rect, emr(78)]);
    const { slide, report } = await load(pic, [at('a.emf')], { 'ppt/media/a.emf': emf }, { rasterizeSvg });
    expect(slide.elements[0]).toMatchObject({ type: 'image', data: { src: 'u1' } });
    expect(rasterizeSvg).toHaveBeenCalledWith(expect.objectContaining({ width: 800, height: 400 }));
    expect(report.notices()).toEqual([{ kind: 'metafilesApproximated', count: 1 }]);
  });

  it('counts a picture it cannot convert', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const emf = buildEmf(100, 50, [rect]);
    // No rasterizer, nothing drawn, and a broken file.
    const cases: Array<[string, Uint8Array]> = [
      ['a.emf', emf],
      ['a.emf', buildEmf(100, 50, [])],
      ['a.tif', buildTiff({ w: 1, h: 1, compression: 7, data: [new Uint8Array(4)] })],
    ];
    for (const [name, bytes] of cases) {
      const { slide, report } = await load(pic, [at(name)], { [`ppt/media/${name}`]: bytes });
      expect(slide.elements).toHaveLength(0);
      expect(report.skippedImages).toBe(1);
    }
  });
});
