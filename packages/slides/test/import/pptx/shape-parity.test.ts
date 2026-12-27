// @vitest-environment jsdom
/** DrawingML that PowerPoint paints and the importer used to lose or distort. */
import { describe, expect, it, vi } from 'vitest';
import { kindToPrst, shapeToXml } from '../../../src/export/pptx/shape';
import { imageToXml } from '../../../src/export/pptx/image';
import { emuScale } from '../../../src/import/pptx/geometry';
import type { RasterizeSvg } from '../../../src/import/pptx/media';
import { readBackground } from '../../../src/import/pptx/background';
import { ImportReport } from '../../../src/import/pptx/report';
import { parseSpTree, type SlideParseContext } from '../../../src/import/pptx/shape';
import { parseXml } from '../../../src/import/pptx/xml';
import type { Element as SlideElement, GroupElement, ShapeElement, ShapeKind } from '../../../src/model/element';
import type { ConnectorElement } from '../../../src/model/connector';
import { defaultLight } from '../../../src/themes/default-light';

const NS =
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" ' +
  'xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main"';

/** 1 px = 1000 EMU, so frames read as px in the assertions. */
const SCALE = emuScale({ cx: 1_920_000, cy: 1_080_000 });

/** A PNG header, enough for the importer to read the size. */
function png(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
}

function makeCtx(over: Partial<SlideParseContext> = {}): SlideParseContext {
  const media: Record<string, Uint8Array> = {
    'ppt/media/a.png': png(10, 10),
    'ppt/media/a.svg': new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
  };
  return {
    archive: { readText: async () => undefined, readBytes: async (p) => media[p], list: () => [] },
    slidePartPath: 'ppt/slides/slide1.xml',
    rels: new Map([
      ['rPng', { type: 'image', target: '../media/a.png', external: false }],
      ['rSvg', { type: 'image', target: '../media/a.svg', external: false }],
    ]),
    uploadImage: vi.fn(async (_b: Uint8Array, mime: string) => `up:${mime}`),
    scale: SCALE,
    report: new ImportReport(),
    clrMap: new Map(),
    ...over,
  };
}

const parse = (xml: string, ctx = makeCtx()) =>
  parseSpTree(parseXml(`<p:spTree ${NS}>${xml}</p:spTree>`).documentElement, ctx);

const xfrm = (x: number, y: number, w: number, h: number, attrs = '') =>
  `<a:xfrm ${attrs}><a:off x="${x}000" y="${y}000"/><a:ext cx="${w}000" cy="${h}000"/></a:xfrm>`;

let nextId = 2;
const sp = (spPr: string, opts: { id?: number; cNvPr?: string } = {}) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${opts.id ?? nextId++}" name="s" ${opts.cNvPr ?? ''}/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
  `<p:spPr>${spPr}</p:spPr></p:sp>`;
const rect = (paint = '', x = xfrm(0, 0, 100, 50)) =>
  sp(`${x}<a:prstGeom prst="rect"/>${paint}`);
const pic = (o: { blip?: string; spPr?: string; ph?: string; style?: string } = {}) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="${nextId++}" name="p"/><p:cNvPicPr/><p:nvPr>${o.ph ?? ''}</p:nvPr></p:nvPicPr>` +
  `<p:blipFill>${o.blip ?? '<a:blip r:embed="rPng"/>'}<a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
  `<p:spPr>${o.spPr ?? xfrm(0, 0, 100, 50)}</p:spPr>${o.style ?? ''}</p:pic>`;
const group = (x: string, children: string, fill = '') =>
  `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${nextId++}" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
  `<p:grpSpPr>${x}${fill}</p:grpSpPr>${children}</p:grpSp>`;
/** Group `<a:xfrm>` whose child space equals its own box. */
const grpXfrm = (x: number, y: number, w: number, h: number, attrs = '') =>
  xfrm(x, y, w, h, attrs).replace(
    '</a:xfrm>',
    `<a:chOff x="${x}000" y="${y}000"/><a:chExt cx="${w}000" cy="${h}000"/></a:xfrm>`,
  );
const RED = '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>';
const red = { kind: 'srgb', value: '#FF0000' };
const dataOf = (e: SlideElement | undefined) => (e as ShapeElement).data;

describe('picture outline', () => {
  const ln = `<a:ln w="4000" cap="sq">${RED}<a:prstDash val="sysDash"/><a:miter lim="800000"/></a:ln>`;
  const stroke = { color: red, width: 4, dash: 'sysDash', cap: 'square', join: 'miter' };

  it('is read from a <p:pic> and from a blip-filled <p:sp>, and exported', async () => {
    const [p, s] = await parse(
      pic({ spPr: xfrm(0, 0, 100, 50) + ln }) +
        sp(`${xfrm(0, 0, 9, 9)}<a:prstGeom prst="ellipse"/><a:blipFill><a:blip r:embed="rPng"/></a:blipFill>${ln}`),
    );
    // Around a picture, but centered on the edge of a shape filled with one.
    expect(p.type === 'image' && p.data.stroke).toEqual({ ...stroke, align: 'outside' });
    expect(s.type === 'image' && s.data.stroke).toEqual(stroke);
    const xml = imageToXml(p as never, 'rPng');
    const [back] = await parse(xml);
    const { width: _, ...style } = stroke;
    expect(back.type === 'image' && back.data.stroke).toMatchObject(style);
  });

  it('stays centered on a 3-D picture', async () => {
    const solid = '<a:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="soft" dir="t"/></a:scene3d><a:sp3d><a:bevelT w="63500" h="50800"/></a:sp3d>';
    const [p] = await parse(pic({ spPr: xfrm(0, 0, 100, 50) + ln + solid }));
    expect(p.type === 'image' && p.data.stroke).toEqual(stroke);
  });

  it('comes from <p:style> when <a:ln> is absent', async () => {
    const [p] = await parse(
      pic({ style: '<p:style><a:lnRef idx="1"><a:srgbClr val="FF0000"/></a:lnRef></p:style>' }),
    );
    expect(p.type === 'image' && p.data.stroke?.color).toEqual(red);
  });
});

describe('svgBlip', () => {
  const blip =
    '<a:blip r:embed="rPng"><a:extLst><a:ext uri="x"><asvg:svgBlip r:embed="rSvg"/></a:ext></a:extLst></a:blip>';
  const raster = () =>
    vi.fn<RasterizeSvg>(async ({ width, height }) => ({ bytes: png(width, height), mime: 'image/x-raster' }));

  it('draws the SVG at twice the on-slide size, group scale included', async () => {
    const rasterizeSvg = raster();
    const scaled = xfrm(0, 0, 200, 100).replace(
      '</a:xfrm>',
      '<a:chOff x="0" y="0"/><a:chExt cx="100000" cy="50000"/></a:xfrm>',
    );
    const [g] = await parse(group(scaled, pic({ blip })), makeCtx({ rasterizeSvg }));
    expect(rasterizeSvg.mock.calls[0][0]).toMatchObject({ width: 400, height: 200 });
    const img = (g as GroupElement).data.children[0];
    expect(img.type === 'image' && img.data.src).toBe('up:image/x-raster');
  });

  it('is drawn for a slide background, at the size of the slide', async () => {
    const rasterizeSvg = raster();
    const bg = parseXml(
      `<p:bg ${NS}><p:bgPr><a:blipFill>${blip}<a:stretch><a:fillRect/></a:stretch></a:blipFill></p:bgPr></p:bg>`,
    ).documentElement;
    const out = await readBackground(bg, new Map(), makeCtx({ rasterizeSvg }));
    expect(rasterizeSvg.mock.calls[0][0]).toMatchObject({ width: 3840, height: 2160 });
    expect(out?.image?.src).toBe('up:image/x-raster');
  });

  it('reuses a raster that is already large enough', async () => {
    const rasterizeSvg = raster();
    const ctx = makeCtx({ rasterizeSvg });
    await parse(pic({ blip }) + pic({ blip, spPr: xfrm(0, 0, 50, 25) }), ctx);
    expect(rasterizeSvg).toHaveBeenCalledTimes(1);
    expect(ctx.uploadImage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no rasterizer', undefined, 100, 1],
    ['a rasterizer that fails', async () => undefined, 100, 1],
    ['a rasterizer that throws', async () => { throw new Error('tainted'); }, 100, 1],
    ['a PNG already sharp enough', async () => ({ bytes: png(1, 1), mime: 'image/x-raster' }), 5, 0],
  ] as [string, RasterizeSvg | undefined, number, number][])('keeps the PNG with %s', async (_, rasterizeSvg, w, counted) => {
    const ctx = makeCtx({ rasterizeSvg });
    const [img] = await parse(pic({ blip, spPr: xfrm(0, 0, w, 5) }), ctx);
    expect(img.type === 'image' && img.data.src).toBe('up:image/png');
    expect(ctx.report.svgFallbacks).toBe(counted);
  });

  it('caps the raster at 4096 px a side', async () => {
    const rasterizeSvg = raster();
    await parse(pic({ blip, spPr: xfrm(0, 0, 4000, 1000) }), makeCtx({ rasterizeSvg }));
    expect(rasterizeSvg.mock.calls[0][0]).toMatchObject({ width: 4096, height: 1024 });
  });
});

describe('media uploads', () => {
  it('uploads a part once however often it is referenced', async () => {
    const ctx = makeCtx();
    const els = await parse(pic() + pic() + pic({
      blip: '<a:blip r:embed="rPng"><a:alphaModFix amt="0"/></a:blip>',
    }), ctx);
    expect(els).toHaveLength(3);
    expect(els[2].type === 'image' && els[2].data.opacity).toBe(0);
    expect(ctx.uploadImage).toHaveBeenCalledTimes(1);
  });

  it('retries a part whose upload failed', async () => {
    const uploadImage = vi.fn().mockRejectedValueOnce(new Error('net')).mockResolvedValue('ok');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const els = await parse(pic() + pic(), makeCtx({ uploadImage }));
    warn.mockRestore();
    expect(els).toHaveLength(1);
  });
});

describe('picture placeholder', () => {
  it('takes the layout frame when it has no xfrm of its own', async () => {
    const [img] = await parse(
      pic({ ph: '<p:ph type="pic" idx="13"/>', spPr: ' ' }),
      makeCtx({
        inherit: {
          layout: [{
            type: 'pic',
            idx: '13',
            spPr: parseXml(
              `<p:spPr ${NS}><a:xfrm><a:off x="10000" y="20000"/><a:ext cx="30000" cy="40000"/></a:xfrm></p:spPr>`,
            ).documentElement,
          }],
        },
      }),
    );
    expect(img.frame).toMatchObject({ x: 10, y: 20, w: 30, h: 40 });
  });
});

describe('strokes', () => {
  it('gives a gradient outline its average color', async () => {
    const ctx = makeCtx();
    const [s] = await parse(
      rect(
        '<a:ln w="2000"><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"/></a:gs>' +
          '<a:gs pos="100000"><a:srgbClr val="0000FF"/></a:gs></a:gsLst></a:gradFill></a:ln>',
      ),
      ctx,
    );
    expect(dataOf(s).stroke).toMatchObject({ color: { kind: 'srgb', value: '#800080' }, width: 2 });
    expect(ctx.report.paintsApproximated).toBe(0);
  });

  it('keeps the scheme color of an outline that only fades', async () => {
    const stop = (pos: number, alpha: number) =>
      `<a:gs pos="${pos}"><a:schemeClr val="accent1"><a:alpha val="${alpha}"/></a:schemeClr></a:gs>`;
    const [s] = await parse(
      rect(`<a:ln w="2000"><a:gradFill><a:gsLst>${stop(0, 100000)}${stop(100000, 0)}</a:gsLst></a:gradFill></a:ln>`),
    );
    expect(dataOf(s).stroke?.color).toMatchObject({ kind: 'role', role: 'accent1', alpha: 0.5 });
  });

  it.each(['dot', 'dash', 'lgDash', 'dashDot', 'lgDashDot', 'lgDashDotDot',
    'sysDash', 'sysDot', 'sysDashDot', 'sysDashDotDot'])('round-trips prstDash %s', async (val) => {
    const [s] = await parse(rect(`<a:ln w="1000" cap="rnd">${RED}<a:prstDash val="${val}"/><a:bevel/></a:ln>`));
    expect(dataOf(s).stroke).toMatchObject({ dash: val, cap: 'round', join: 'bevel' });
    const [back] = await parse(shapeToXml(s as ShapeElement));
    expect(dataOf(back).stroke).toMatchObject({ dash: val, cap: 'round', join: 'bevel' });
  });
});

describe('mc:AlternateContent', () => {
  const alt = (choice: string, fallback: string) =>
    `<mc:AlternateContent><mc:Choice Requires="x">${choice}</mc:Choice>` +
    `<mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;
  const blue = '<a:solidFill><a:srgbClr val="0000FF"/></a:solidFill>';

  it('walks a Choice it can draw, inside groups too', async () => {
    const els = await parse(
      alt(rect(RED), rect(blue)) + group(grpXfrm(0, 0, 100, 50), alt(rect(RED), rect(blue))),
    );
    expect(dataOf(els[0]).fill).toEqual(red);
    expect(dataOf((els[1] as GroupElement).data.children[0]).fill).toEqual(red);
    expect(els).toHaveLength(2);
  });

  it.each([
    ['ink', '<p:contentPart r:id="r1"/>'],
    ['an equation', sp(`${xfrm(0, 0, 9, 9)}<a:prstGeom prst="rect"/>`).replace(
      '</p:sp>', '<p:txBody><a:p><m:oMath xmlns:m="m"/></a:p></p:txBody></p:sp>')],
  ])('takes the Fallback for %s', async (_, choice) => {
    const [s] = await parse(alt(choice, rect(RED)));
    expect(dataOf(s).fill).toEqual(red);
  });

  it('lets connectors attach to a shape inside it', async () => {
    const cxn =
      '<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="90" name="c"/><p:cNvCxnSpPr><a:stCxn id="77" idx="0"/></p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr>' +
      `<p:spPr>${xfrm(0, 0, 10, 10)}<a:prstGeom prst="line"/></p:spPr></p:cxnSp>`;
    const target = sp(`${xfrm(0, 0, 10, 10)}<a:prstGeom prst="ellipse"/>`, { id: 77 });
    const [c, s] = await parse(cxn + alt(target, ''));
    expect((c as ConnectorElement).start).toEqual({ kind: 'attached', elementId: s.id, siteIndex: 0 });
  });
});

describe('hidden="1"', () => {
  it('drops the shape and frees connectors that pointed at it', async () => {
    const cxn =
      '<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="91" name="c"/><p:cNvCxnSpPr><a:stCxn id="78" idx="0"/></p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr>' +
      `<p:spPr>${xfrm(0, 0, 10, 10)}<a:prstGeom prst="line"/></p:spPr></p:cxnSp>`;
    const hidden = sp(`${xfrm(0, 0, 10, 10)}<a:prstGeom prst="rect"/>${RED}`, { id: 78, cNvPr: 'hidden="1"' });
    const els = await parse(hidden + cxn);
    expect(els).toHaveLength(1);
    expect((els[0] as ConnectorElement).start).toEqual({ kind: 'free', x: 0, y: 0 });
  });
});

describe('flips inside groups', () => {
  /** World position of a child's local corner, straight from the OOXML transform order. */
  type Box = { x: number; y: number; w: number; h: number; deg?: number; fh?: boolean; fv?: boolean };
  const apply = (b: Box, [px, py]: [number, number]): [number, number] => {
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const dx = (px - cx) * (b.fh ? -1 : 1);
    const dy = (py - cy) * (b.fv ? -1 : 1);
    const t = ((b.deg ?? 0) * Math.PI) / 180;
    return [cx + dx * Math.cos(t) - dy * Math.sin(t), cy + dx * Math.sin(t) + dy * Math.cos(t)];
  };
  const attrs = (b: Box) =>
    `rot="${(b.deg ?? 0) * 60000}"${b.fh ? ' flipH="1"' : ''}${b.fv ? ' flipV="true"' : ''}`;

  it.each<[string, Box, Box, Box]>([
    ['a flipped child', { x: 0, y: 0, w: 400, h: 200 }, { x: 0, y: 0, w: 400, h: 200 }, { x: 10, y: 20, w: 60, h: 30, fh: true }],
    ['a flipped group', { x: 0, y: 0, w: 400, h: 200 }, { x: 100, y: 0, w: 300, h: 200, fh: true }, { x: 110, y: 20, w: 60, h: 30, deg: 30 }],
    ['a rotated, flipped group', { x: 0, y: 0, w: 400, h: 200, fv: true, deg: 40 }, { x: 100, y: 0, w: 300, h: 200, fh: true, deg: 25 }, { x: 110, y: 20, w: 60, h: 30, fv: true, deg: 70 }],
  ])('places %s as PowerPoint does', async (_, outer, inner, child) => {
    const g = (b: Box, c: string) => group(grpXfrm(b.x, b.y, b.w, b.h, attrs(b)), c);
    const [root] = await parse(
      g(outer, g(inner, sp(`${xfrm(child.x, child.y, child.w, child.h, attrs(child))}<a:prstGeom prst="rtTriangle"/>`))),
    );
    // Imported groups never carry a rotation, so a child's world frame is
    // its own frame shifted by the group origins.
    const mid = (root as GroupElement).data.children[0] as GroupElement;
    const leaf = mid.data.children[0];
    const f = leaf.frame;
    const world: Box = {
      x: f.x + mid.frame.x + root.frame.x, y: f.y + mid.frame.y + root.frame.y, w: f.w, h: f.h,
      deg: (f.rotation * 180) / Math.PI, fh: f.flipH, fv: f.flipV,
    };
    for (const [u, v] of [[0, 0], [1, 0], [0, 1]]) {
      const expected = apply(outer, apply(inner, apply(child, [child.x + u * child.w, child.y + v * child.h])));
      const actual = apply(world, [world.x + u * world.w, world.y + v * world.h]);
      expect(actual[0]).toBeCloseTo(expected[0], 3);
      expect(actual[1]).toBeCloseTo(expected[1], 3);
    }
  });
});

describe('presets drawn like a basic shape', () => {
  it.each([
    ['flowChartProcess', 'flowChartProcess'],
    ['flowChartDecision', 'flowChartDecision'],
    ['flowChartAlternateProcess', 'flowChartAlternateProcess'],
    ['homePlate', 'pentagonArrow'],
  ])('%s keeps its name on export', async (prst, kind) => {
    const ctx = makeCtx();
    const [s] = await parse(sp(`${xfrm(0, 0, 90, 60)}<a:prstGeom prst="${prst}"/>`), ctx);
    expect(dataOf(s).kind).toBe(kind);
    expect(kindToPrst(kind as ShapeKind)).toBe(prst);
    expect(ctx.report.unknownShapes).toBe(0);
  });
});

describe('fills', () => {
  it('passes the nearest group fill to <a:grpFill>', async () => {
    const [g] = await parse(
      group(grpXfrm(0, 0, 100, 50), group(grpXfrm(0, 0, 100, 50), rect('<a:grpFill/>'), '<a:grpFill/>'), RED),
    );
    const inner = (g as GroupElement).data.children[0] as GroupElement;
    expect(dataOf(inner.data.children[0]).fill).toEqual(red);
  });

  it('gives a pattern the color it blends to', async () => {
    const patt = (fg: string, bg: string) =>
      `<a:pattFill prst="pct25"><a:fgClr>${fg}</a:fgClr><a:bgClr>${bg}</a:bgClr></a:pattFill>`;
    const ctx = makeCtx({ themeColors: { ...defaultLight.colors, accent1: '#000000' } });
    const [a, b] = await parse(
      rect(patt('<a:srgbClr val="000000"/>', '<a:srgbClr val="FFFFFF"/>')) +
        rect(patt('<a:schemeClr val="accent1"/>', '<a:srgbClr val="FFFFFF"/>')),
      ctx,
    );
    expect(dataOf(a).fill).toMatchObject({ kind: 'srgb', value: '#BFBFBF' });
    expect(dataOf(b).fill).toMatchObject({ kind: 'srgb', value: '#BFBFBF' });
    expect(ctx.report.paintsApproximated).toBe(0);
  });
});

describe('preset adjustments', () => {
  const chevron = (avLst: string) => sp(`${xfrm(0, 0, 90, 60)}<a:prstGeom prst="${avLst}</a:prstGeom>`);

  it('go by name: a file may write only some, or a name we do not know', async () => {
    const [s] = await parse(chevron('rightArrow"><a:avLst><a:gd name="adj2" fmla="val 30000"/></a:avLst>'));
    expect(dataOf(s).adjustments).toEqual([50000, 30000]);
    const [t] = await parse(chevron('chevron"><a:avLst><a:gd name="other" fmla="val 1"/></a:avLst>'));
    expect(dataOf(t).adjustments).toBeUndefined();
  });

  it('are written back under those names', async () => {
    const [s] = await parse(chevron('chevron"><a:avLst><a:gd name="adj" fmla="val 30000"/></a:avLst>'));
    expect(shapeToXml(s as ShapeElement)).toContain('<a:gd name="adj" fmla="val 30000"/>');
    const [t] = await parse(chevron('star6"><a:avLst><a:gd name="hf" fmla="val 100000"/></a:avLst>'));
    expect(shapeToXml(t as ShapeElement)).toContain('<a:gd name="adj" fmla="val 28868"/><a:gd name="hf" fmla="val 100000"/>');
  });
});
