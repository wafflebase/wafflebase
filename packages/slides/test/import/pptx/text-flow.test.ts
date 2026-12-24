// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseSpTree, type SlideParseContext } from '../../../src/import/pptx/shape';
import { ImportReport } from '../../../src/import/pptx/report';
import { DEFAULT_WIDESCREEN_EMU, emuScale } from '../../../src/import/pptx/geometry';
import { parseXml } from '../../../src/import/pptx/xml';
import { textBodyToXml } from '../../../src/export/pptx/text';
import { tableToXml } from '../../../src/export/pptx/table';
import type { ShapeElement, TableElement, TextElement } from '../../../src/model/element';

const NS = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';

async function parse(
  xml: string,
  report = new ImportReport(),
  over: Partial<SlideParseContext> = {},
) {
  const ctx: SlideParseContext = {
    archive: { readText: async () => undefined, readBytes: async () => undefined, list: () => [] },
    slidePartPath: 'ppt/slides/slide1.xml',
    rels: new Map(),
    scale: emuScale(DEFAULT_WIDESCREEN_EMU),
    report,
    idMap: new Map(),
    shapeKindByPptxId: new Map(),
    clrMap: new Map(),
    ...over,
  };
  return (await parseSpTree(parseXml(`<p:spTree ${NS}>${xml}</p:spTree>`).documentElement, ctx))[0];
}

/** The same, for a placeholder whose layout sets the direction. */
const INHERITED_VERT = {
  layout: [{ type: 'body', idx: '1', txBody: parseXml(`<p:txBody ${NS}><a:bodyPr vert="eaVert"/></p:txBody>`).documentElement }],
};

const XFRM = '<a:xfrm><a:off x="0" y="0"/><a:ext cx="100000" cy="900000"/></a:xfrm>';
const sp = (bodyPr: string, text = 'Side', shape = false) => `<p:sp>
  <p:nvSpPr><p:cNvPr id="2" name="t"/><p:cNvSpPr${shape ? '' : ' txBox="1"'}/><p:nvPr/></p:nvSpPr>
  <p:spPr>${XFRM}<a:prstGeom prst="rect"/></p:spPr>
  <p:txBody><a:bodyPr ${bodyPr}/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;

describe('bodyPr vert and wrap', () => {
  it('reads the direction of text boxes and shapes', async () => {
    expect(((await parse(sp('vert="vert"'))) as TextElement).data.direction).toBe('vert');
    expect(((await parse(sp('vert="vert270"', 'Side', true))) as ShapeElement).data.text?.direction).toBe('vert270');
    expect(((await parse(sp('vert="horz" wrap="square"'))) as TextElement).data).not.toHaveProperty('direction');
  });

  it('keeps every vertical kind, and writes it back', async () => {
    for (const vert of ['eaVert', 'mongolianVert', 'wordArtVert', 'wordArtVertRtl']) {
      const el = (await parse(sp(`vert="${vert}"`, '세로'))) as TextElement;
      expect(el.data.direction).toBe(vert);
      expect(textBodyToXml(el.data)).toContain(`<a:bodyPr vert="${vert}"`);
    }
  });

  it('reports only the kinds whose columns start at the other side', async () => {
    const report = new ImportReport();
    await parse(sp('vert="eaVert"', '세로'), report);
    await parse(sp('vert="wordArtVertRtl"', 'Latin'), report);
    await parse(sp('vert="wordArtVert"', ' '), report);
    expect(report.notices()).toEqual([]);
    await parse(sp('vert="mongolianVert"', '세로'), report);
    await parse(sp('vert="wordArtVert"', 'Latin'), report);
    expect(report.notices()).toEqual([{ kind: 'textColumnsReversed', count: 2 }]);
  });

  it('takes the direction from the layout', async () => {
    const xml = sp('', '세로').replace('<p:nvPr/>', '<p:nvPr><p:ph type="body" idx="1"/></p:nvPr>');
    const el = (await parse(xml, new ImportReport(), { inherit: INHERITED_VERT })) as TextElement;
    expect(el.data.direction).toBe('eaVert');
  });

  it('writes both back', async () => {
    const el = (await parse(sp('vert="vert270" wrap="none"'))) as TextElement;
    expect(el.data.wrap).toBe('none');
    expect(textBodyToXml(el.data)).toMatch(/<a:bodyPr vert="vert270" wrap="none"/);
    const bad = { blocks: [], direction: '"/><x' } as unknown as TextElement['data'];
    expect(textBodyToXml(bad)).not.toContain('<x');
  });

  it('keeps a cell direction on tcPr', async () => {
    const el = (await parse(`<p:graphicFrame><p:xfrm><a:off x="0" y="0"/><a:ext cx="1" cy="1"/></p:xfrm>
      <a:graphic><a:graphicData><a:tbl><a:tblGrid><a:gridCol w="100000"/></a:tblGrid><a:tr h="900000">
      <a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>x</a:t></a:r></a:p></a:txBody><a:tcPr vert="vert270"/></a:tc>
      </a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`)) as TableElement;
    expect(el.data.rows[0].cells[0].body.direction).toBe('vert270');
    const xml = tableToXml(el);
    expect(xml).toMatch(/<a:tcPr[^>]* vert="vert270"/);
    expect(xml).not.toMatch(/<a:bodyPr[^>]*vert=/);
  });
});
