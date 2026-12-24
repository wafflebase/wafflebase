// @vitest-environment jsdom
/** `<a:stCxn>` / `<a:endCxn>` through import, export and import again. */
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { exportPptx } from '../../../src/export/pptx/index';
import { importPptx } from '../../../src/import/pptx/index';
import type { ConnectorElement } from '../../../src/model/connector';
import type { Element as SlideElement, FreeformPath } from '../../../src/model/element';
import { buildElementWorldLookup } from '../../../src/model/group';
import type { SlidesDocument } from '../../../src/model/presentation';
import { resolveEndpoint } from '../../../src/view/canvas/connector-frame';
import { exportedSiteIndex, getConnectionSites, presetSiteIndex } from '../../../src/view/canvas/connection-sites';
import { PRESET_KINDS, presetSites } from '../../../src/view/canvas/shapes/preset';
import { buildOfficePptx } from '../../import/pptx/__fixtures__/build-office-pptx';
import { fromDataUrl } from './normalize';

const E = 6350; // EMU per px
const box = (x: number, y: number, w: number, h: number, attrs = '', p = 'a') =>
  `<${p}:xfrm${attrs}><a:off x="${x * E}" y="${y * E}"/><a:ext cx="${w * E}" cy="${h * E}"/></${p}:xfrm>`;
const prst = (name: string) => `<a:prstGeom prst="${name}"><a:avLst/></a:prstGeom>`;
const FILL = '<a:solidFill><a:srgbClr val="4472C4"/></a:solidFill>';
const shape = (id: number, xfrm: string, geom: string, nv = '', text = '') =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="s"/><p:cNvSpPr${nv}/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm}${geom}${FILL}</p:spPr>${text}</p:sp>`;
const text = '<p:txBody><a:bodyPr/><a:p><a:r><a:t>hi</a:t></a:r></a:p></p:txBody>';
const glued = (id: number, to: number, idx: number, end = '') =>
  `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="c"/><p:cNvCxnSpPr><a:stCxn id="${to}" idx="${idx}"/>${end}</p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr>` +
  `<p:spPr>${box(1500, 900, 100, 50)}${prst('straightConnector1')}<a:ln w="12700">${FILL}</a:ln></p:spPr></p:cxnSp>`;
const group = (xfrm: string, body: string) =>
  `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="90" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr>${xfrm}</p:grpSpPr>${body}</p:grpSp>`;
const custom = (cxnLst: string) =>
  `<a:custGeom><a:avLst/><a:gdLst><a:gd name="x0" fmla="*/ w 1 4"/></a:gdLst><a:ahLst/><a:cxnLst>${cxnLst}</a:cxnLst><a:rect l="0" t="0" r="r" b="b"/>` +
  '<a:pathLst><a:path w="4" h="4"><a:moveTo><a:pt x="1" y="0"/></a:moveTo><a:lnTo><a:pt x="4" y="4"/></a:lnTo><a:lnTo><a:pt x="0" y="4"/></a:lnTo><a:close/></a:path></a:pathLst></a:custGeom>';
const site = (x: string | number, y: string | number) => `<a:cxn ang="0"><a:pos x="${x}" y="${y}"/></a:cxn>`;

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const open = async (bytes: ArrayBuffer) =>
  (await importPptx(bytes, { uploadImage: async () => PNG })).document;
const read = async (shapes: string) => open(await buildOfficePptx({ slides: [{ shapes }] }));
async function again(doc: SlidesDocument): Promise<SlidesDocument> {
  const bytes = await exportPptx(doc, { fetchImage: fromDataUrl });
  return open(bytes.slice().buffer as ArrayBuffer);
}

/** Every connector: what its ends are glued to, and where they are. */
function ends(doc: SlidesDocument) {
  const { elements } = doc.slides[0];
  const lookup = buildElementWorldLookup(elements);
  const all: SlideElement[] = [];
  const walk = (list: readonly SlideElement[]) =>
    list.forEach((el) => (all.push(el), el.type === 'group' && walk(el.data.children)));
  walk(elements);
  return all.filter((el): el is ConnectorElement => el.type === 'connector').map((c) => {
    const { x, y } = resolveEndpoint(c.start, lookup);
    const to = c.start.kind === 'attached' ? lookup.get(c.start.elementId) : undefined;
    return { on: to?.type, at: [Math.round(x), Math.round(y)], site: c.start.kind === 'attached' ? c.start.siteIndex : undefined };
  });
}

/** The ends after import, which must be the same after another round. */
async function trip(shapes: string) {
  const first = await read(shapes);
  const second = await again(first);
  expect(ends(second)).toEqual(ends(first));
  return ends(first);
}

describe('glued connectors through PPTX', () => {
  it('keeps the shadow of a connector where it falls, however its groups are turned', async () => {
    const shadow = { color: { kind: 'srgb', value: '#000000' }, opacity: 0.5, angle: 0.3, distance: 8, blur: 4, rotWithShape: true } as const;
    for (const turn of [{ rotation: Math.PI / 2 }, { rotation: 0.4, flipH: true }]) {
      const doc = await read(group(box(100, 100, 400, 300).replace('</a:xfrm>', `<a:chOff x="${100 * E}" y="${100 * E}"/><a:chExt cx="${400 * E}" cy="${300 * E}"/></a:xfrm>`), glued(20, 77, 0) + shape(11, box(120, 120, 50, 50), prst('rect'))));
      const outer = doc.slides[0].elements[0] as Extract<SlideElement, { type: 'group' }>;
      Object.assign(outer.frame, turn);
      const line = (d: SlidesDocument) =>
        (d.slides[0].elements[0] as typeof outer).data.children.find((e) => e.type === 'connector') as ConnectorElement;
      line(doc).effects = { shadow };
      const { angle } = line(await again(doc)).effects!.shadow!;
      expect([Math.cos(angle), Math.sin(angle)]).toEqual([expect.closeTo(Math.cos(0.3), 3), expect.closeTo(Math.sin(0.3), 3)]);
    }
  });

  it('keeps every site of a preset', async () => {
    // Its sites in the definition's order, as `preset-definitions.test.ts` holds them to it.
    const shapes: string[] = [];
    const kinds = ['ellipse', 'triangle', 'hexagon', 'star5', 'parallelogram', 'can', 'cube', 'flowChartDecision', 'wedgeRectCallout'];
    kinds.forEach((kind, i) => {
      shapes.push(shape(10 + i, box(i * 200, 100, 160, 90), prst(kind)));
      for (let idx = 0; idx < 5; idx++) shapes.push(glued(100 + i * 10 + idx, 10 + i, idx));
    });
    const got = await trip(shapes.join(''));
    expect(got).toHaveLength(45);
    expect(got.filter((e) => e.on === 'shape').length).toBeGreaterThan(35);
  });

  // Site 1 of a triangle is the middle of its left edge, at (40, 50) of 160 x 100.
  it.each([
    ['flipped', ' flipH="1"', [220, 150]],
    ['turned', ' rot="5400000"', [180, 110]],
  ])('follows a %s shape', async (_, attrs, at) => {
    const got = await trip(shape(10, box(100, 100, 160, 100, attrs), prst('triangle')) + glued(20, 10, 1));
    expect(got).toMatchObject([{ on: 'shape', at }]);
  });

  it('writes the number the definition gives a site, for every preset', () => {
    for (const kind of PRESET_KINDS) {
      const el = { id: 's', type: 'shape', frame: { x: 0, y: 0, w: 160, h: 90, rotation: 0 }, data: { kind } } as SlideElement;
      const own = presetSites(kind, el.frame);
      const stored = getConnectionSites(el);
      own.forEach((p, idx) => {
        const back = own[exportedSiteIndex(el, presetSiteIndex(idx, kind))!];
        expect([back?.x, back?.y], `${kind} ${idx}`).toEqual([expect.closeTo(p.x), expect.closeTo(p.y)]);
      });
      // A side without a site has no number; nothing else gets a wrong one.
      stored.forEach((s, i) => {
        const back = own[exportedSiteIndex(el, i) ?? -1];
        if (back) expect(Math.hypot(back.x - s.x * 160, back.y - s.y * 90), `${kind} ${i}`).toBeLessThan(0.2);
        else expect(i).toBeLessThan(4);
      });
    }
  });

  it('works inside, into and out of a group that is turned, mirrored and scaled', async () => {
    const xfrm = '<a:xfrm rot="1800000" flipH="1"><a:off x="1270000" y="635000"/><a:ext cx="2540000" cy="1270000"/><a:chOff x="0" y="0"/><a:chExt cx="1270000" cy="635000"/></a:xfrm>';
    const inner = shape(10, box(0, 0, 80, 60), prst('rect')) + shape(11, box(100, 40, 80, 60), prst('hexagon'));
    const got = await trip(
      shape(12, box(900, 700, 90, 90), prst('ellipse')) +
        group(xfrm, inner + glued(20, 10, 3) + glued(21, 12, 2)) + glued(22, 11, 1),
    );
    expect(got.map((e) => e.on)).toEqual(['shape', 'shape', 'shape']);
  });

  it('attaches to pictures, tables and text boxes', async () => {
    const picture = (id: number, geom: string) =>
      `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="p"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rImg"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${box(0, 0, 200, 100)}${geom}</p:spPr></p:pic>`;
    const cell = '<a:tc><a:txBody><a:bodyPr/><a:p/></a:txBody><a:tcPr/></a:tc>';
    const table = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="12" name="t"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${box(300, 0, 200, 100, '', 'p')}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/><a:tblGrid><a:gridCol w="${200 * E}"/></a:tblGrid><a:tr h="${100 * E}">${cell}</a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
    const got = await trip(
      picture(10, prst('rect')) + picture(11, prst('ellipse')) + table +
        shape(13, box(600, 0, 200, 100), prst('rect'), ' txBox="1"', text) +
        [glued(20, 10, 1), glued(21, 11, 2), glued(22, 11, 1), glued(23, 12, 3), glued(24, 13, 2)].join(''),
    );
    expect(got.map(({ on, at }) => [on, ...at])).toEqual([
      ['image', 0, 50], ['image', 0, 50], ['image', 29, 15], ['table', 500, 50], ['text', 700, 100],
    ]);
  });

  it('attaches to the sites of a freeform, and stores only those in use', async () => {
    const sites = site('x0', 0) + site('r', 'b') + site('hc', 'b') + site(0, 'b');
    const first = await read(
      shape(10, box(100, 100, 200, 80, ' flipH="1"'), custom(sites)) + [glued(20, 10, 0), glued(21, 10, 2), glued(22, 10, 3), glued(23, 10, 3)].join(''),
    );
    const path = (first.slides[0].elements[0] as Extract<SlideElement, { type: 'shape' }>).data.path as FreeformPath;
    expect(path.sites).toEqual([{ x: 0.25, y: 0, angle: 0 }, { x: 0, y: 1, angle: 0 }]);
    expect(ends(first).map((e) => e.at)).toEqual([[250, 100], [200, 180], [300, 180], [300, 180]]);
    expect(ends(first).map((e) => e.site)).toEqual([4, 2, 5, 5]);
    expect(ends(await again(first))).toEqual(ends(first));
  });

  it('writes the ids and site numbers PowerPoint reads', async () => {
    const doc = await read(glued(20, 10, 3, '<a:endCxn id="10" idx="1"/>') + shape(10, box(0, 0, 100, 100), prst('rect')));
    const zip = await JSZip.loadAsync(await exportPptx(doc, { fetchImage: fromDataUrl }));
    const xml = await zip.file('ppt/slides/slide1.xml')!.async('string');
    const id = /<p:sp>.*?<p:cNvPr id="(\d+)"/.exec(xml)![1];
    expect(xml).toContain(`<p:cNvCxnSpPr><a:stCxn id="${id}" idx="3"/><a:endCxn id="${id}" idx="1"/></p:cNvCxnSpPr>`);
  });

  it('leaves an end free where the file draws it when there is nothing to hold', async () => {
    // No such shape, a group, no such site, and a corner a text box does not have.
    const got = await trip(
      group('<a:xfrm><a:off x="0" y="0"/><a:ext cx="635000" cy="635000"/><a:chOff x="0" y="0"/><a:chExt cx="635000" cy="635000"/></a:xfrm>', shape(11, box(0, 0, 100, 100), prst('rect'))) +
        shape(12, box(300, 0, 100, 100), prst('ellipse'), ' txBox="1"', text) +
        [glued(20, 77, 0), glued(21, 90, 0), glued(22, 11, 9), glued(23, 12, 1)].join(''),
    );
    expect(got).toEqual(Array(4).fill({ on: undefined, at: [1500, 900], site: undefined }));
  });

  it('survives stored sites that are not sites', () => {
    const el = (sites: unknown) =>
      ({ id: 'f', type: 'shape', frame: { x: 0, y: 0, w: 9, h: 9, rotation: 0 }, data: { kind: 'freeform', path: { commands: [], sites } } }) as unknown as SlideElement;
    for (const bad of ['x', {}, [null], [{ x: NaN, y: 0, angle: 0 }], [{ x: 0, y: 0 }]]) {
      expect(getConnectionSites(el(bad)), JSON.stringify(bad)).toHaveLength(4);
    }
  });
});
