// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseSpTree } from '../../../src/import/pptx/shape';
import { ImportReport } from '../../../src/import/pptx/report';
import { DEFAULT_WIDESCREEN_EMU, emuScale } from '../../../src/import/pptx/geometry';
import { parseXml } from '../../../src/import/pptx/xml';
import type { SlideParseContext } from '../../../src/import/pptx/shape';

const SCALE = emuScale(DEFAULT_WIDESCREEN_EMU);

const P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function spTree(inner: string): Element {
  return parseXml(`<p:spTree ${P} ${A} ${R}>${inner}</p:spTree>`).documentElement;
}

function ctx(report = new ImportReport()): SlideParseContext {
  return {
    archive: { readText: async () => undefined, readBytes: async () => undefined, list: () => [] },
    slidePartPath: 'ppt/slides/slide1.xml',
    rels: new Map(),
    scale: SCALE,
    report,
    clrMap: new Map(),
  };
}

// The 2014 "chart extensions" namespace used by waterfall/histogram/box/
// funnel/treemap/sunburst charts — a distinct part type from the classic
// CHART_URI this importer already supports.
const CHARTEX_URI = 'http://schemas.microsoft.com/office/drawing/2014/chartex';

const CHARTEX_FRAME = `<p:graphicFrame>
  <p:xfrm><a:off x="1000000" y="2000000"/><a:ext cx="4000000" cy="3000000"/></p:xfrm>
  <a:graphic><a:graphicData uri="${CHARTEX_URI}">
    <cx:chart xmlns:cx="${CHARTEX_URI}" r:id="rId9"/>
  </a:graphicData></a:graphic>
</p:graphicFrame>`;

const TABLE_FRAME = `<p:graphicFrame>
  <p:xfrm><a:off x="0" y="0"/><a:ext cx="2000000" cy="1000000"/></p:xfrm>
  <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
    <a:tbl>
      <a:tblGrid><a:gridCol w="2000000"/></a:tblGrid>
      <a:tr h="1000000">
        <a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>Hi</a:t></a:r></a:p></a:txBody></a:tc>
      </a:tr>
    </a:tbl>
  </a:graphicData></a:graphic>
</p:graphicFrame>`;

describe('graphicFrame dispatch — chartex/diagram vs table', () => {
  it('placeholders a chartex (2014 chart-extension) frame and counts it as unsupported', async () => {
    const report = new ImportReport();
    const out = await parseSpTree(spTree(CHARTEX_FRAME), ctx(report));
    expect(out).toHaveLength(1);
    expect(out[0].type).toBe('shape');
    expect(report.unsupportedCharts).toBe(1);
  });

  it('still imports a real table and does not bump unsupportedCharts', async () => {
    const report = new ImportReport();
    const out = await parseSpTree(spTree(TABLE_FRAME), ctx(report));
    expect(out).toHaveLength(1);
    expect(out[0].type).toBe('table');
    expect(report.unsupportedCharts).toBe(0);
  });

  it('counts a chartex drawn as the shapes of its fallback, once', async () => {
    const report = new ImportReport();
    const shape = `<p:sp><p:nvSpPr><p:cNvPr id="1" name="s"/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr></p:sp>`;
    const alternate =
      `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="cx1">${CHARTEX_FRAME}</mc:Choice><mc:Fallback>${shape}${shape}</mc:Fallback></mc:AlternateContent>`;
    const out = await parseSpTree(spTree(alternate), ctx(report));
    expect(out).toHaveLength(2);
    expect(report.unsupportedCharts).toBe(1);
  });

  describe('of a part that is there', () => {
    const part = (series: string, data = '') =>
      `<cx:chartSpace xmlns:cx="${CHARTEX_URI}" ${A}><cx:chartData><cx:data id="0">` +
      `<cx:strDim type="cat"><cx:lvl ptCount="3"><cx:pt idx="0">a</cx:pt><cx:pt idx="1">b</cx:pt><cx:pt idx="99999999">z</cx:pt></cx:lvl></cx:strDim>` +
      `<cx:numDim type="val"><cx:lvl ptCount="4000000000" formatCode="0.0"><cx:pt idx="0">1</cx:pt><cx:pt idx="1">x</cx:pt><cx:pt idx="2">3</cx:pt></cx:lvl></cx:numDim></cx:data>${data}</cx:chartData>` +
      `<cx:chart><cx:title/><cx:plotArea><cx:plotAreaRegion>${series}</cx:plotAreaRegion></cx:plotArea></cx:chart></cx:chartSpace>`;
    const read = async (xml: string) => {
      const report = new ImportReport();
      const c = ctx(report);
      c.archive.readText = async () => xml;
      c.rels = new Map([['rId9', { type: 'chartEx', target: '../charts/chartEx1.xml', external: false }]]);
      return { report, out: await parseSpTree(spTree(CHARTEX_FRAME), c) };
    };

    it('draws a chart of a kind we know, however wild its indexes', async () => {
      const { out: [chart], report } = await read(part('<cx:series layoutId="waterfall"><cx:tx><cx:txData><cx:v>Cash</cx:v></cx:txData></cx:tx><cx:dataId val="0"/></cx:series>'));
      expect(chart).toMatchObject({ type: 'chart', data: { title: 'Cash', categories: ['a', 'b', ''], series: [{ name: 'Cash', values: [1, null, 3] }] } });
      expect(report).toMatchObject({ importedCharts: 1, unsupportedCharts: 0 });
    });

    it('reads the size of a class as the schema and as Office write it', async () => {
      for (const size of ['<cx:binSize>5</cx:binSize>', '<cx:binSize val="5"/>']) {
        const { out: [chart] } = await read(part(`<cx:series layoutId="clusteredColumn"><cx:dataId val="0"/><cx:layoutPr><cx:binning>${size}</cx:binning></cx:layoutPr></cx:series>`));
        expect(JSON.parse((chart as { data: { format: string } }).data.format).plots[0].bins).toEqual({ size: 5 });
      }
    });

    it('counts a region map, whose borders no file has', async () => {
      const { out: [shape], report } = await read(part('<cx:series layoutId="regionMap"><cx:dataId val="0"/></cx:series>'));
      expect(shape.type).toBe('shape');
      expect(report.unsupportedCharts).toBe(1);
    });
  });
});
