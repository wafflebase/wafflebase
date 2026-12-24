// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseLayout } from '../../../src/import/pptx/layout';
import { ImportReport } from '../../../src/import/pptx/report';
import { blocksOf, parseShapes, slidePlaceholder } from './inherit-helpers';

function layoutXml(type: string): string {
  return `<?xml version="1.0"?>
<p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
             xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" type="${type}">
  <p:cSld name="Layout"><p:spTree/></p:cSld>
</p:sldLayout>`;
}

describe('parseLayout', () => {
  it('maps the four types used by the benchmark deck', async () => {
    const r = new ImportReport();
    expect((await parseLayout(layoutXml('tx'), 'l1', r)).layout.id).toBe('title-body');
    expect((await parseLayout(layoutXml('secHead'), 'l2', r)).layout.id).toBe('section-header');
    expect((await parseLayout(layoutXml('body'), 'l3', r)).layout.id).toBe('one-column-text');
    expect((await parseLayout(layoutXml('title'), 'l4', r)).layout.id).toBe('title-slide');
    expect(r.unknownLayoutTypes).toBe(0);
  });

  it('falls back to title-body and counts unknown types', async () => {
    const r = new ImportReport();
    const out = await parseLayout(layoutXml('mediaText'), 'lx', r);
    expect(out.layout.id).toBe('title-body');
    expect(r.unknownLayoutTypes).toBe(1);
  });

  it('knows every type of the schema', async () => {
    const r = new ImportReport();
    const id = async (type: string) => (await parseLayout(layoutXml(type), type, r)).layout.id;
    // ST_SlideLayoutType without `cust`.
    const types =
      'title tx twoColTx tbl txAndChart chartAndTx dgm chart txAndClipArt clipArtAndTx titleOnly blank txAndObj objAndTx objOnly obj ' +
      'txAndMedia mediaAndTx objOverTx txOverObj txAndTwoObj twoObjAndTx twoObjOverTx fourObj vertTx clipArtAndVertTx vertTitleAndTx ' +
      'vertTitleAndTxOverChart twoObj objAndTwoObj twoObjAndObj secHead twoTxTwoObj objTx picTx';
    for (const type of types.split(' ')) expect(await id(type), type).toBeTruthy();
    expect(r.unknownLayoutTypes).toBe(0);
    expect([await id('chartAndTx'), await id('picTx'), await id('objOnly')]).toEqual(['title-two-columns', 'caption', 'one-column-text']);
  });

  it('names a custom layout by its placeholders', async () => {
    const r = new ImportReport();
    const id = async (...slots: string[]) => {
      const tree = slots.map((t) => `<p:sp><p:nvSpPr><p:nvPr><p:ph type="${t}"/></p:nvPr></p:nvSpPr></p:sp>`).join('');
      return (await parseLayout(layoutXml('cust').replace('<p:spTree/>', `<p:spTree>${tree}</p:spTree>`), 'c', r)).layout.id;
    };
    expect(await id('sldNum', 'ftr')).toBe('blank');
    expect(await id('title', 'sldNum')).toBe('title-only');
    expect(await id('title', 'body')).toBe('title-body');
    expect(await id('title', 'pic', 'body')).toBe('title-two-columns');
    expect(await id('ctrTitle', 'subTitle')).toBe('title-slide');
    expect(r.unknownLayoutTypes).toBe(0);
  });

  it('preserves the OOXML part name for later rels resolution', async () => {
    const r = new ImportReport();
    const out = await parseLayout(layoutXml('blank'), 'ppt/slideLayouts/slideLayout11.xml', r);
    expect(out.ooxmlPartName).toBe('ppt/slideLayouts/slideLayout11.xml');
    expect(out.layout.id).toBe('blank');
    expect(out.placeholders).toEqual([]);
    expect(out.background).toBeUndefined();
  });

  it('collects placeholders by type and idx, an untyped one as obj', async () => {
    const xml = `<?xml version="1.0"?>
<p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
             xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" type="obj">
  <p:cSld><p:spTree>
    <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>
    <p:sp><p:nvSpPr><p:cNvPr id="3" name="Content"/><p:cNvSpPr/><p:nvPr><p:ph sz="quarter" idx="10"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>
    <p:sp><p:nvSpPr><p:cNvPr id="4" name="Bar"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/></p:sp>
  </p:spTree></p:cSld>
</p:sldLayout>`;
    const out = await parseLayout(xml, 'l', new ImportReport());
    expect(out.placeholders.map((p) => [p.type, p.idx])).toEqual([
      ['ctrTitle', '0'],
      ['obj', '10'],
    ]);
  });

  it('extracts placeholder default font sizes from <a:lstStyle><a:lvl1pPr><a:defRPr sz>', async () => {
    // Mirrors the benchmark deck's slideLayout1.xml, where the ctrTitle
    // placeholder carries sz="5200" (52pt) as its default. Without
    // reading this, slide-level runs with no explicit sz collapse to
    // the docs renderer's 11pt fallback.
    const xml = `<?xml version="1.0"?>
<p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
             xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" type="title">
  <p:cSld name="Title Slide">
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr/><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
        <p:txBody>
          <a:bodyPr/>
          <a:lstStyle><a:lvl1pPr><a:defRPr sz="5200"/></a:lvl1pPr></a:lstStyle>
          <a:p><a:r><a:t/></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Subtitle 2"/><p:cNvSpPr/><p:nvPr><p:ph idx="1" type="subTitle"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
        <p:txBody>
          <a:bodyPr/>
          <a:lstStyle><a:lvl1pPr><a:defRPr sz="2400"/></a:lvl1pPr></a:lstStyle>
          <a:p><a:r><a:t/></a:r></a:p>
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sldLayout>`;
    const out = await parseLayout(xml, 'ppt/slideLayouts/slideLayout1.xml', new ImportReport());
    // `ctrTitle` stands for `title`, so a slide-level `<p:ph type="title"/>`
    // (the common Google-Slides export) inherits this layout default.
    const [title, subtitle] = await parseShapes(
      slidePlaceholder('type="title"') + slidePlaceholder('type="subTitle" idx="1"'),
      { layout: out.placeholders },
    );
    expect(blocksOf(title)[0].inlines[0].style.fontSize).toBe(52);
    expect(blocksOf(subtitle)[0].inlines[0].style.fontSize).toBe(24);
  });

  it('extracts placeholder default alignment from <a:lstStyle><a:lvl1pPr algn>', async () => {
    // Mirrors slideLayout4.xml of the Naver deck, whose title placeholder
    // centers via `<a:lvl1pPr algn="ctr">` while the slide paragraph and
    // master titleStyle carry no `algn` (master is even `algn="l"`).
    const xml = `<?xml version="1.0"?>
<p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
             xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" type="titleOnly">
  <p:cSld name="Title Only">
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
        <p:txBody>
          <a:bodyPr/>
          <a:lstStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="7200"/></a:lvl1pPr></a:lstStyle>
          <a:p><a:r><a:t/></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Body 2"/><p:cNvSpPr/><p:nvPr><p:ph idx="1" type="body"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
        <p:txBody>
          <a:bodyPr/>
          <a:lstStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></a:lstStyle>
          <a:p><a:r><a:t/></a:r></a:p>
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sldLayout>`;
    const out = await parseLayout(xml, 'ppt/slideLayouts/slideLayout4.xml', new ImportReport());
    const [title, body] = await parseShapes(
      slidePlaceholder('type="title"') + slidePlaceholder('type="body" idx="1"'),
      { layout: out.placeholders },
    );
    expect(blocksOf(title)[0].style.alignment).toBe('center');
    // A placeholder whose lvl1pPr has no algn contributes no default.
    expect(blocksOf(body)[0].style.alignment).toBe('left');
  });

  it('parses a layout <p:bg> blipFill into layout.background.image', async () => {
    // slideLayout1.xml of the Naver deck references image6.png (BytePlus
    // logo + bottom gradient) as its background. Slide 1 has no <p:bg> of
    // its own, so this layout background is what must render.
    const xml = `<?xml version="1.0"?>
<p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
             xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
             xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" type="title">
  <p:cSld name="Title Slide">
    <p:bg><p:bgPr>
      <a:blipFill dpi="0" rotWithShape="1">
        <a:blip r:embed="rId2"/>
        <a:stretch><a:fillRect/></a:stretch>
      </a:blipFill>
      <a:effectLst/>
    </p:bgPr></p:bg>
    <p:spTree/>
  </p:cSld>
</p:sldLayout>`;
    const uploaded: string[] = [];
    const imageCtx = {
      archive: {
        readText: async () => undefined,
        readBytes: async () => new Uint8Array([1, 2, 3]),
      },
      slidePartPath: 'ppt/slideLayouts/slideLayout1.xml',
      rels: new Map([
        ['rId2', { type: 'image', target: '../media/image6.png' }],
      ]),
      uploadImage: async (_bytes: Uint8Array, mime: string) => {
        uploaded.push(mime);
        return 'blob:image6';
      },
      scale: { x: (v: number) => v, y: (v: number) => v },
      report: new ImportReport(),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
    const out = await parseLayout(xml, 'ppt/slideLayouts/slideLayout1.xml', new ImportReport(), {
      imageCtx,
      clrMap: new Map(),
    });
    expect(out.background?.image?.src).toBe('blob:image6');
    expect(uploaded).toEqual(['image/png']);
  });

  it('gives a frameless slide placeholder the layout frame, scaled', async () => {
    const xml = `<?xml version="1.0"?>
<p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
             xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" type="title">
  <p:cSld name="Title Slide"><p:spTree>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="3" name="Content Placeholder 2"/><p:cNvSpPr/>
        <p:nvPr><p:ph sz="quarter" idx="10"/></p:nvPr></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="1000" y="2000"/><a:ext cx="4000" cy="500"/></a:xfrm></p:spPr>
      <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t/></a:r></a:p></p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:sldLayout>`;
    const out = await parseLayout(xml, 'l', new ImportReport());
    const [content] = await parseShapes(
      slidePlaceholder('sz="quarter" idx="10"'),
      { layout: out.placeholders },
      { sx: 2, sy: 3 },
    );
    expect(content.frame).toMatchObject({
      x: 2000,
      y: 6000,
      w: 8000,
      h: 1500,
    });
  });

  it('leaves layout.background undefined for a <p:bgRef> style-matrix reference', async () => {
    const xml = `<?xml version="1.0"?>
<p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
             xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" type="title">
  <p:cSld name="Title Slide">
    <p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>
    <p:spTree/>
  </p:cSld>
</p:sldLayout>`;
    const out = await parseLayout(xml, 'l', new ImportReport(), {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      imageCtx: {} as any,
      clrMap: new Map(),
    });
    expect(out.background).toBeUndefined();
  });
});
