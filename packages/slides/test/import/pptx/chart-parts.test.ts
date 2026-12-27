// @vitest-environment jsdom
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { exportPptx } from '../../../src/export/pptx/index';
import { parseChartFrame } from '../../../src/import/pptx/chart';
import { DEFAULT_WIDESCREEN_EMU, emuScale } from '../../../src/import/pptx/geometry';
import { importPptx } from '../../../src/import/pptx/index';
import { ImportReport } from '../../../src/import/pptx/report';
import type { SlideParseContext } from '../../../src/import/pptx/shape';
import { parseXml } from '../../../src/import/pptx/xml';
import { readChartFormat } from '../../../src/model/chart';
import type { ChartElement, Element as SlideElement, GroupElement, ShapeElement } from '../../../src/model/element';
import { readPicture } from '../../../src/model/picture';
import { buildMinimalPptx } from './__fixtures__/build-minimal-pptx';

const NS =
  'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
  'xmlns:cdr="http://schemas.openxmlformats.org/drawingml/2006/chartDrawing"';
const RELS = (body: string) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`;
const REL = (id: string, type: string, target: string) =>
  `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
/** A PNG of 20 x 10 px. */
const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 20, 0, 0, 0, 10, 8, 6, 0, 0, 0, 0, 0, 0, 0]);
const BLIP = '<c:spPr><a:blipFill><a:blip r:embed="rId5"/><a:stretch><a:fillRect/></a:stretch></a:blipFill></c:spPr>';
const VALUES = '<c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>7</c:v></c:pt></c:numCache></c:numRef></c:val>';
const SPACE = (plots: string, rest = '', axis = '') =>
  `<c:chartSpace ${NS}><c:chart><c:plotArea>${plots}<c:catAx><c:axId val="1"/></c:catAx><c:valAx><c:axId val="2"/>${axis}</c:valAx></c:plotArea></c:chart>${rest}</c:chartSpace>`;
const BAR = (ser: string) => `<c:barChart><c:barDir val="col"/><c:ser><c:idx val="0"/>${ser}${VALUES}</c:ser><c:axId val="1"/><c:axId val="2"/></c:barChart>`;
const LINE = (ser: string) => `<c:lineChart><c:ser><c:idx val="0"/>${ser}${VALUES}</c:ser><c:axId val="1"/><c:axId val="2"/></c:lineChart>`;

const FRAME = parseXml(`<p:graphicFrame ${NS}><p:xfrm><a:off x="1000000" y="2000000"/><a:ext cx="4000000" cy="2000000"/></p:xfrm>
  <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rId9"/></a:graphicData></a:graphic></p:graphicFrame>`).documentElement;

async function frame(chart: string, more: Record<string, string> = {}) {
  const report = new ImportReport();
  const uploadImage = vi.fn(async (bytes: Uint8Array) => `/img/${bytes.length}.png`);
  const parts: Record<string, string> = {
    'ppt/charts/chart1.xml': chart,
    'ppt/charts/_rels/chart1.xml.rels': RELS(REL('rId5', 'image', '../media/image1.png') + REL('rId6', 'chartUserShapes', '../drawings/drawing1.xml')),
    ...more,
  };
  const ctx: SlideParseContext = {
    archive: { readText: async (p) => parts[p], readBytes: async (p) => (p === 'ppt/media/image1.png' ? PNG : undefined), list: () => [] },
    slidePartPath: 'ppt/slides/slide1.xml',
    rels: new Map([['rId9', { type: 'chart', target: '../charts/chart1.xml', external: false }]]),
    scale: emuScale(DEFAULT_WIDESCREEN_EMU), report, clrMap: new Map(), uploadImage,
  };
  return { elements: await parseChartFrame(FRAME, ctx), report, uploadImage };
}
const look = (el: SlideElement) => {
  const { data } = el as ChartElement;
  return { data, format: readChartFormat(data.format, data.pictures)! };
};

describe('the palette of a chart', () => {
  const pt = (i: number) => `<c:pt idx="${i}"><c:v>1</c:v></c:pt>`;
  const pie = (n: number, style = '') =>
    `<c:chartSpace ${NS}>${style}<c:chart><c:plotArea><c:pieChart><c:varyColors val="1"/><c:ser><c:idx val="0"/><c:val><c:numRef><c:numCache>${Array.from({ length: n }, (_, i) => pt(i)).join('')}</c:numCache></c:numRef></c:val></c:ser></c:pieChart></c:plotArea></c:chart></c:chartSpace>`;
  const shades = async (xml: string, more?: Record<string, string>) => look((await frame(xml, more)).elements[0]).format.shades;

  it('is made of shades when the file has none, from six colors on', async () => {
    expect(await shades(pie(8))).toBe(true);
    expect(await shades(pie(6, '<c:style val="2"/>'))).toBe(true);
    expect(await shades(pie(5))).toBeUndefined();
    expect(await shades(pie(8, '<c:style val="10"/>'))).toBeUndefined();
    const rels = RELS('<Relationship Id="rId1" Type="http://schemas.microsoft.com/office/2011/relationships/chartColorStyle" Target="colors1.xml"/>');
    expect(await shades(pie(8), { 'ppt/charts/_rels/chart1.xml.rels': rels })).toBeUndefined();
  });
});

describe('pictures in a chart part', () => {
  it('uploads the fill of a series once and keeps how it is repeated', async () => {
    const { elements: [el], report, uploadImage } = await frame(SPACE(BAR(
      `${BLIP}<c:pictureOptions><c:applyToSides val="0"/><c:pictureFormat val="stackScale"/><c:pictureStackUnit val="3"/></c:pictureOptions><c:dPt><c:idx val="0"/>${BLIP}</c:dPt>`,
    )));
    const { data, format } = look(el);
    // Outside `format`, where whatever copies, loads or swaps a deck's images finds them.
    expect(data.pictures).toEqual([{ src: '/img/33.png' }]);
    expect(data.format).not.toContain('/img/');
    const [s] = format.plots[0].series;
    expect(readPicture(s.fill)).toMatchObject({ src: '/img/33.png' });
    expect(readPicture(s.points![0].fill)).toMatchObject({ src: '/img/33.png' });
    expect(s.picture).toMatchObject({ stack: 'scale', unit: 3, sides: false });
    expect(s.picture!.w! / s.picture!.h!).toBeCloseTo(2);
    expect(uploadImage.mock.calls.length).toBeGreaterThan(0);
    expect(report.chartsSimplified).toBe(0);
    // What an older client paints instead.
    expect(data.series[0].color).toMatchObject({ kind: 'role', role: 'accent1' });
  });

  it('reads picture markers, and counts a picture it cannot get', async () => {
    const marker = LINE(`<c:marker><c:symbol val="picture"/>${BLIP}</c:marker>`);
    const { elements: [el], report } = await frame(SPACE(marker));
    const { marker: m } = look(el).format.plots[0].series[0];
    expect(m).toMatchObject({ symbol: 'picture' });
    expect(readPicture(m!.fill)).toBeDefined();
    expect(report.chartsSimplified).toBe(0);
    const gone = await frame(SPACE(marker.replace('rId5', 'rId77')));
    expect(look(gone.elements[0]).data.pictures).toBeUndefined();
    expect(gone.report.skippedImages).toBe(1);
  });
});

describe('shapes drawn over a chart', () => {
  const DRAWING = (inner: string) => `<c:userShapes ${NS}>${inner}</c:userShapes>`;
  const SP = '<cdr:sp><cdr:nvSpPr><cdr:cNvPr id="2" name="x"/><cdr:cNvSpPr/></cdr:nvSpPr><cdr:spPr><a:xfrm><a:off x="1" y="1"/><a:ext cx="9" cy="9"/></a:xfrm>' +
    '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></cdr:spPr></cdr:sp>';
  const REL_ANCHOR = `<cdr:relSizeAnchor><cdr:from><cdr:x>0.25</cdr:x><cdr:y>0.5</cdr:y></cdr:from><cdr:to><cdr:x>0.5</cdr:x><cdr:y>1</cdr:y></cdr:to>${SP}</cdr:relSizeAnchor>`;
  const chart = SPACE(BAR(''), '<c:userShapes r:id="rId6"/>');

  it('makes a group of the chart and what is on it', async () => {
    const { elements, report } = await frame(chart, { 'ppt/drawings/drawing1.xml': DRAWING(REL_ANCHOR +
      `<cdr:absSizeAnchor><cdr:from><cdr:x>0</cdr:x><cdr:y>0</cdr:y></cdr:from><cdr:ext cx="400000" cy="200000"/>${SP}</cdr:absSizeAnchor>`) });
    expect(elements).toHaveLength(1);
    const { frame: box, data: { children } } = elements[0] as GroupElement;
    expect(children.map((c) => c.type)).toEqual(['chart', 'shape', 'shape']);
    const [c, rel, abs] = children.map((x) => x.frame);
    expect(c).toMatchObject({ x: 0, y: 0, w: box.w, h: box.h });
    expect([rel.x / box.w, rel.y / box.h, rel.w / box.w, rel.h / box.h]).toEqual([0.25, 0.5, 0.25, 0.5].map((v) => expect.closeTo(v)));
    expect([abs.x, abs.y, abs.w / box.w, abs.h / box.h]).toEqual([0, 0, 0.1, 0.1].map((v) => expect.closeTo(v)));
    expect((children[1] as ShapeElement).data.fill).toEqual({ kind: 'srgb', value: '#FF0000' });
    expect(report.chartsSimplified).toBe(0);
  });

  it('keeps the chart alone when the drawing is missing, broken or empty, and never follows a chart in it', async () => {
    const nested = DRAWING(`<cdr:relSizeAnchor><cdr:from><cdr:x>0</cdr:x><cdr:y>0</cdr:y></cdr:from><cdr:to><cdr:x>1</cdr:x><cdr:y>1</cdr:y></cdr:to>` +
      '<cdr:graphicFrame><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rId1"/></a:graphicData></a:graphic></cdr:graphicFrame></cdr:relSizeAnchor>');
    for (const [drawing, count] of [[undefined, 1], ['<c:userShapes', 1], [DRAWING(''), 0], [nested, 1]] as const) {
      const { elements, report } = await frame(chart, {
        ...(drawing && { 'ppt/drawings/drawing1.xml': drawing }),
        'ppt/drawings/_rels/drawing1.xml.rels': RELS(REL('rId1', 'chart', '../charts/chart1.xml')),
      });
      expect(elements.map((e) => e.type)).toEqual(['chart']);
      expect(report.chartsSimplified).toBe(count);
    }
  });
});

describe('a chart written and read again', () => {
  it('keeps its pictures, the second pie and the caption of its units', async () => {
    const LEADER = '<c:spPr><a:ln w="12700"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln></c:spPr>';
    const pie = `<c:chartSpace ${NS}><c:chart><c:plotArea><c:ofPieChart><c:ofPieType val="bar"/><c:varyColors val="1"/><c:ser><c:idx val="0"/><c:dLbls><c:showVal val="1"/><c:showLeaderLines val="1"/><c:leaderLines>${LEADER}</c:leaderLines></c:dLbls>${VALUES}</c:ser>` +
      '<c:gapWidth val="80"/><c:splitType val="cust"/><c:custSplit><c:secondPiePt val="0"/></c:custSplit><c:secondPieSize val="60"/><c:serLines/></c:ofPieChart></c:plotArea></c:chart></c:chartSpace>';
    const units = SPACE(BAR(`${BLIP}<c:pictureOptions><c:pictureFormat val="stack"/></c:pictureOptions>`), '',
      '<c:dispUnits><c:builtInUnit val="millions"/><c:dispUnitsLbl><c:tx><c:rich><a:bodyPr rot="0"/><a:p><a:r><a:t>EUR m</a:t></a:r></a:p></c:rich></c:tx></c:dispUnitsLbl></c:dispUnits>');
    const marker = SPACE(LINE(`<c:marker><c:symbol val="picture"/>${BLIP}</c:marker>`), '',
      '<c:dispUnits><c:custUnit val="1000"/><c:dispUnitsLbl/></c:dispUnits>');
    const before = await Promise.all([pie, units, marker].map(async (x) => frame(x)));
    expect(before.map((b) => b.report.chartsSimplified)).toEqual([0, 0, 0]);
    expect(look(before[0].elements[0]).format.plots[0]).toMatchObject({ type: 'pie', gapWidth: 80, seriesLines: {}, second: { kind: 'bar', split: 'cust', points: [0], size: 60 } });
    expect(look(before[0].elements[0]).format.plots[0].series[0].labels!.leaderLines!.color).toEqual({ kind: 'srgb', value: '#FF0000' });
    expect(look(before[1].elements[0]).format.axes[0].value).toMatchObject({ displayUnit: 1e6, unitLabel: { content: 'EUR m' } });
    expect(look(before[2].elements[0]).format.axes[0].value.unitLabel).toEqual({ content: 'x 1000' });

    const { document } = await importPptx(await buildMinimalPptx());
    document.slides[0].elements = before.flatMap((b) => b.elements);
    const bytes = await exportPptx(document, { fetchImage: async () => ({ bytes: PNG, mime: 'image/png' }) });
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file('ppt/charts/chart1.xml')!.async('string');
    expect(xml.replace(/<c:ser>.*<\/c:ser>/, '')).toContain(
      '<c:gapWidth val="80"/><c:splitType val="cust"/><c:custSplit><c:secondPiePt val="0"/></c:custSplit><c:secondPieSize val="60"/><c:serLines>');
    expect(await zip.file('ppt/charts/chart2.xml')!.async('string')).toContain('<c:builtInUnit val="millions"/>');
    const { document: back, report } = await importPptx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, { uploadImage: async () => '/img/33.png' });
    expect(report.chartsSimplified).toBe(0);
    back.slides[0].elements.forEach((el, i) => {
      const [a, b] = [look(before[i].elements[0]), look(el)];
      expect(b.data.pictures).toEqual(a.data.pictures);
      const strip = (f: object) => JSON.parse(JSON.stringify(f, (k, v) => (k === 'w' || k === 'h' || k === 'width' || k === 'numberFormat' ? undefined : v)));
      expect(strip(b.format.plots[0].series[0].marker ?? {})).toEqual(strip(a.format.plots[0].series[0].marker ?? {}));
      expect(b.format.plots[0].second).toEqual(a.format.plots[0].second);
      expect(b.format.plots[0].series[0].picture?.stack).toEqual(a.format.plots[0].series[0].picture?.stack);
      expect(b.format.axes[0]?.value.unitLabel?.content).toEqual(a.format.axes[0]?.value.unitLabel?.content);
    });
  });
});
