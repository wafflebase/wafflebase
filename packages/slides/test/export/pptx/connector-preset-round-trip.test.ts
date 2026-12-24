// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { connectorExportFrame } from '../../../src/export/pptx/connector-frame';
import { connectorToXml } from '../../../src/export/pptx/connector';
import { DEFAULT_WIDESCREEN_EMU, emuScale } from '../../../src/import/pptx/geometry';
import { ImportReport } from '../../../src/import/pptx/report';
import { parseSpTree } from '../../../src/import/pptx/shape';
import { parseXml } from '../../../src/import/pptx/xml';
import type { ConnectorElement } from '../../../src/model/connector';
import type { Element as SlideElement } from '../../../src/model/element';
import { buildConnectorPath } from '../../../src/view/canvas/connector-frame';

const NONE = new Map<string, SlideElement>();

async function parse(body: string): Promise<SlideElement[]> {
  const root = parseXml(
    `<p:spTree xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${body}</p:spTree>`,
  ).documentElement;
  return parseSpTree(root, {
    archive: { readText: async () => undefined, readBytes: async () => undefined, list: () => [] },
    slidePartPath: 'ppt/slides/slide1.xml',
    rels: new Map(),
    scale: emuScale(DEFAULT_WIDESCREEN_EMU),
    report: new ImportReport(),
    clrMap: new Map(),
  });
}
const cxn = (geom: string) =>
  `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="5" name="c"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${geom}</p:spPr></p:cxnSp>`;
const geomOf = (xml: string) => /<a:xfrm.*<\/a:prstGeom>/.exec(xml)![0];
const write = (c: ConnectorElement) => geomOf(connectorToXml(c, connectorExportFrame(c, NONE)));

const xfrm = (attrs: string, cx = 1270000, cy = 635000) =>
  `<a:xfrm${attrs}><a:off x="1270000" y="635000"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;
const av = (...v: number[]) =>
  v.length ? `<a:avLst>${v.map((n, i) => `<a:gd name="adj${i + 1}" fmla="val ${n}"/>`).join('')}</a:avLst>` : '<a:avLst/>';

describe('connector presets through PPTX', () => {
  const kinds: Array<[string, number[]]> = [
    ['bentConnector2', []], ['bentConnector3', []], ['bentConnector3', [-12345]], ['bentConnector4', [25000, 140000]],
    ['bentConnector5', [-20000, 50000, 130000]], ['curvedConnector2', []], ['curvedConnector3', [150000]],
    ['curvedConnector4', [25000, -30000]], ['curvedConnector5', [10, 20, 99999]],
  ];
  const turns = ['', ' flipH="1"', ' flipV="1"', ' flipH="1" flipV="1"'].flatMap((f) =>
    ['', ' rot="5400000"', ' rot="10800000"', ' rot="16200000"'].map((r) => r + f),
  );
  it.each(kinds)('%s %j keeps prst, avLst, rot and flips', async (prst, adj) => {
    for (const t of turns) {
      const geom = `${xfrm(t)}<a:prstGeom prst="${prst}">${av(...adj)}</a:prstGeom>`;
      const [c] = (await parse(cxn(geom))) as ConnectorElement[];
      expect(write(c)).toBe(geom);
    }
  });

  it('compound lines and effects survive, a turned shadow in the way of the slide', async () => {
    const line = (dir: number, rotWithShape: string) =>
      `<a:ln w="38100" cmpd="thickThin"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln><a:effectLst>` +
      `<a:glow rad="63500"><a:srgbClr val="00FF00"><a:alpha val="40000"/></a:srgbClr></a:glow>` +
      `<a:outerShdw blurRad="12700" dist="63500" dir="${dir}"${rotWithShape}><a:srgbClr val="000000"/></a:outerShdw></a:effectLst>`;
    const file = (prst: string, dir: number, turn = '') =>
      cxn(`${xfrm(' rot="5400000"')}<a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>${line(dir, turn)}`);
    const read = async (xml: string) => (await parse(xml))[0] as ConnectorElement;
    for (const prst of ['line', 'bentConnector3']) {
      // Down the box, which is turned a quarter: to the left.
      const c = await read(file(prst, 5400000));
      expect(c.stroke?.compound).toBe('thickThin');
      expect(c.effects?.shadow?.angle).toBeCloseTo(Math.PI);
      expect((await read(file(prst, 5400000, ' rotWithShape="0"'))).effects?.shadow?.angle).toBeCloseTo(Math.PI / 2);
      const back = await read(connectorToXml(c, connectorExportFrame(c, NONE)));
      expect(back.stroke).toEqual(c.stroke);
      expect(back.effects?.shadow?.angle).toBeCloseTo(Math.PI);
      expect(back.effects?.glow).toEqual(c.effects?.glow);
    }
  });

  it('a hairline box with a huge adjustment survives', async () => {
    const geom = `${xfrm('', 3, 635000)}<a:prstGeom prst="bentConnector3">${av(7620100000)}</a:prstGeom>`;
    const [c] = (await parse(cxn(geom))) as ConnectorElement[];
    const path = buildConnectorPath(c, NONE);
    expect('points' in path && path.points[1].x).toBeCloseTo(236, 0);
    expect(write(c)).toBe(geom);
  });

  it('turns the frame before laying the preset out', async () => {
    const [c] = (await parse(cxn(`${xfrm(' rot="5400000"')}<a:prstGeom prst="bentConnector2">${av()}</a:prstGeom>`))) as ConnectorElement[];
    // Box 200 x 100 at (200, 100) turned about (300, 150): from top right, down, then left.
    const path = buildConnectorPath(c, NONE);
    expect('points' in path && path.points.map((p) => [Math.round(p.x), Math.round(p.y)])).toEqual([[350, 50], [350, 250], [250, 250]]);
    expect(c.frame.rotation).toBe(0);
  });

  it('a mirrored, scaled group carries it along', async () => {
    const [g] = await parse(
      `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="2" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm flipH="1"><a:off x="0" y="0"/><a:ext cx="2540000" cy="635000"/><a:chOff x="0" y="0"/><a:chExt cx="1270000" cy="635000"/></a:xfrm></p:grpSpPr>${cxn(
        `<a:xfrm><a:off x="0" y="0"/><a:ext cx="635000" cy="635000"/></a:xfrm><a:prstGeom prst="bentConnector3">${av(150000)}</a:prstGeom>`,
      )}</p:grpSp>`,
    );
    const child = (g as Extract<SlideElement, { type: 'group' }>).data.children[0] as ConnectorElement;
    const path = buildConnectorPath(child, NONE);
    if (!('points' in path)) throw new Error();
    // The start is at the right, the loop 150% of 200 px to its left.
    expect(path.points[1].x - path.points[0].x).toBeCloseTo(-300, 3);
  });

  it('after a move, writes the adjustment that draws the same loop', async () => {
    const geom = `${xfrm('', 12700)}<a:prstGeom prst="bentConnector3">${av(1800000)}</a:prstGeom>`;
    const [c] = (await parse(cxn(geom))) as ConnectorElement[];
    const moved: ConnectorElement = { ...c, end: { kind: 'free', x: 300, y: 200 } };
    const [again] = (await parse(cxn(write(moved)))) as ConnectorElement[];
    const a = buildConnectorPath(moved, NONE);
    const b = buildConnectorPath(again, NONE);
    if (!('points' in a) || !('points' in b)) throw new Error();
    a.points.forEach((p, i) => {
      expect(b.points[i].x).toBeCloseTo(p.x, 1);
      expect(b.points[i].y).toBeCloseTo(p.y, 1);
    });
  });
});

describe('app-made connectors export the preset they look like', () => {
  const box = (id: string, x: number, y: number) =>
    ({ id, type: 'shape', frame: { x, y, w: 100, h: 100, rotation: 0 }, data: { kind: 'rect' } }) as SlideElement;
  const look = new Map([['a', box('a', 300, 300)], ['b', box('b', 700, 600)]]);
  const make = (routing: 'elbow' | 'curved', s: number, e: number): ConnectorElement => ({
    id: 'c', type: 'connector', routing, arrowheads: {}, frame: { x: 0, y: 0, w: 0, h: 0, rotation: 0 },
    start: { kind: 'attached', elementId: 'a', siteIndex: s },
    end: { kind: 'attached', elementId: 'b', siteIndex: e },
  });
  it.each([
    ['Z', 1, 3, 'bentConnector3'], ['L', 1, 0, 'bentConnector2'], ['L down', 2, 3, 'bentConnector2'],
    ['C', 1, 1, 'bentConnector3'], ['C up', 0, 0, 'bentConnector3'], ['U', 3, 1, 'bentConnector5'],
  ])('%s redraws point for point', async (_n, s, e, prst) => {
    const c = make('elbow', s, e);
    const xml = geomOf(connectorToXml(c, connectorExportFrame(c, look)));
    expect(xml).toContain(`prst="${prst}"`);
    const [back] = (await parse(cxn(xml))) as ConnectorElement[];
    const a = buildConnectorPath(c, look);
    const b = buildConnectorPath(back, NONE);
    if (!('points' in a) || !('points' in b)) throw new Error();
    const shape = (pts: { x: number; y: number }[]) =>
      pts.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).filter((p, i, all) => p !== all[i - 1]);
    expect(shape(b.points)).toEqual(shape(a.points));
  });
  it('a curve leaving downwards turns its frame', () => {
    const c = make('curved', 2, 0);
    const xml = connectorToXml(c, connectorExportFrame(c, look));
    expect(xml).toContain('prst="curvedConnector3"');
    expect(xml).toContain('rot="5400000"');
    const corner = make('curved', 1, 0);
    expect(connectorToXml(corner, connectorExportFrame(corner, look))).toContain('prst="curvedConnector2"');
  });
});
