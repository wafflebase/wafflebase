// @vitest-environment jsdom
/** Gradient and pattern paints: PPTX → model → PPTX → model. */
import { describe, expect, it } from 'vitest';
import { connectorToXml } from '../../../src/export/pptx/connector';
import { imageToXml } from '../../../src/export/pptx/image';
import { shapeToXml, textElementToXml } from '../../../src/export/pptx/shape';
import { tableToXml } from '../../../src/export/pptx/table';
import { DEFAULT_WIDESCREEN_EMU, emuScale } from '../../../src/import/pptx/geometry';
import { ImportReport } from '../../../src/import/pptx/report';
import { parseSpTree, type SlideParseContext } from '../../../src/import/pptx/shape';
import { parseTableStyleList } from '../../../src/import/pptx/table-style';
import { parseXml } from '../../../src/import/pptx/xml';
import type { ConnectorElement } from '../../../src/model/connector';
import type { ImageElement, ShapeElement, TableElement, TextElement } from '../../../src/model/element';
import type { PaintedColor } from '../../../src/model/theme';
import { readBackground } from '../../../src/import/pptx/background';
import { slideToXml } from '../../../src/export/pptx/slide';
import { isInheritableFill } from '../../../src/model/presentation';
import { defaultLight } from '../../../src/themes/default-light';

const NS =
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function makeCtx(styles?: string): SlideParseContext {
  const png = new Uint8Array(33);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 9, 0, 0, 0, 9]);
  return {
    archive: { readText: async () => undefined, readBytes: async () => png, list: () => [] },
    slidePartPath: 'ppt/slides/slide1.xml',
    rels: new Map([['r1', { type: 'image', target: '../media/a.png', external: false }]]),
    uploadImage: async () => 'up',
    scale: emuScale({ cx: 1_920_000, cy: 1_080_000 }),
    report: new ImportReport(),
    clrMap: new Map(),
    themeColors: defaultLight.colors,
    ...(styles ? { tableStyles: parseTableStyleList(`<a:tblStyleLst ${NS}>${styles}</a:tblStyleLst>`) } : {}),
  };
}

/** Our exports are in real EMU, not at the fixtures' 1000 EMU per px. */
const reparse = <T>(xml: string) => parse<T>(xml, { ...makeCtx(), scale: emuScale(DEFAULT_WIDESCREEN_EMU) });

async function parse<T>(xml: string, ctx = makeCtx()): Promise<T> {
  const [el] = await parseSpTree(parseXml(`<p:spTree ${NS}>${xml}</p:spTree>`).documentElement, ctx);
  return el as T;
}

const clr = (hex: string) => `<a:srgbClr val="${hex}"/>`;
const grad = (ang: number, a = 'FF0000', b = '0000FF') =>
  `<a:gradFill><a:gsLst><a:gs pos="0">${clr(a)}</a:gs><a:gs pos="100000">${clr(b)}</a:gs></a:gsLst>` +
  `<a:lin ang="${ang * 60000}" scaled="1"/></a:gradFill>`;
const patt = (prst: string) =>
  `<a:pattFill prst="${prst}"><a:fgClr>${clr('FF0000')}</a:fgClr><a:bgClr>${clr('0000FF')}</a:bgClr></a:pattFill>`;

const red = { kind: 'srgb', value: '#FF0000' };
const blue = { kind: 'srgb', value: '#0000FF' };
const gradient = (deg: number) => ({
  kind: 'srgb', value: '#800080',
  paint: {
    kind: 'gradient', type: 'linear', angle: expect.closeTo((deg * Math.PI) / 180, 5),
    stops: [{ pos: 0, color: red }, { pos: 1, color: blue }], blend: 'bell',
  },
});
const pattern = (preset: string, average = '#800080') => ({
  kind: 'srgb', value: average, paint: { kind: 'pattern', preset, fg: red, bg: blue },
});

const xfrm = (attrs = '', w = 100_000, h = 50_000) =>
  `<a:xfrm ${attrs}><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>`;
const sp = (spPr: string, o: { txBox?: boolean; x?: string; prst?: string } = {}) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="s"/><p:cNvSpPr${o.txBox ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr>` +
  `<p:spPr>${o.x ?? xfrm()}<a:prstGeom prst="${o.prst ?? 'rect'}"/>${spPr}</p:spPr>` +
  `${o.txBox ? '<p:txBody><a:bodyPr/><a:p><a:r><a:t>x</a:t></a:r></a:p></p:txBody>' : ''}</p:sp>`;

describe('shapes', () => {
  it('keeps a gradient outline, next to its average color', async () => {
    const ctx = makeCtx();
    const s = await parse<ShapeElement>(sp(`<a:ln w="2000">${grad(45)}</a:ln>`), ctx);
    expect(s.data.stroke).toEqual({ width: 2, color: gradient(45) });
    expect(ctx.report.paintsApproximated).toBe(0);
    const back = await reparse<ShapeElement>(shapeToXml(s));
    expect(back.data.stroke).toEqual(s.data.stroke);
  });

  it('keeps pattern fills and outlines', async () => {
    const ctx = makeCtx();
    const s = await parse<ShapeElement>(sp(`${patt('dkHorz')}<a:ln w="2000">${patt('horz')}</a:ln>`), ctx);
    expect(s.data.fill).toEqual(pattern('dkHorz'));
    expect(s.data.stroke?.color).toEqual(pattern('horz', '#2000DF'));
    expect(ctx.report.paintsApproximated).toBe(0);
    const back = await reparse<ShapeElement>(shapeToXml(s));
    expect(back.data).toEqual(s.data);
  });

  it('defaults a pattern to black on white', async () => {
    const s = await parse<ShapeElement>(sp('<a:pattFill prst="pct50"/>'));
    expect((s.data.fill as PaintedColor).paint).toMatchObject({ fg: { value: '#000000' }, bg: { value: '#FFFFFF' } });
  });

  it.each(['constructor', 'madeUp'])('reports pattern %s, and paints its average', async (prst) => {
    const ctx = makeCtx();
    const s = await parse<ShapeElement>(sp(patt(prst)), ctx);
    expect(s.data.fill).toEqual({ kind: 'srgb', value: '#800080' });
    expect(ctx.report.paintsApproximated).toBe(1);
  });

  it('writes the solid color when a stored paint is broken', () => {
    const el = { id: 's', type: 'shape', frame: { x: 0, y: 0, w: 1, h: 1, rotation: 0 }, data: { kind: 'rect', fill: { ...red, paint: { kind: 'pattern', preset: '"/>' } } } };
    const xml = shapeToXml(el as unknown as ShapeElement);
    expect(xml).toContain('<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>');
    expect(xml).not.toContain('pattFill');
  });

  it('blends evenly what is more than two opaque colors from end to end', async () => {
    const stop = (pos: number, color: string) => `<a:gs pos="${pos * 1000}">${color}</a:gs>`;
    const blend = async (...stops: string[]) => {
      const { data } = await parse<ShapeElement>(sp(`<a:gradFill><a:gsLst>${stops.join('')}</a:gsLst><a:lin ang="0"/></a:gradFill>`));
      return (data.fill as PaintedColor & { blend?: string }).blend;
    };
    const [r, b] = [clr('FF0000'), clr('0000FF')];
    expect(await blend(stop(50, b), stop(0, r), stop(100, r))).toBe('bell');
    expect(await blend(stop(0, r), stop(50, b), stop(100, clr('00FF00')))).toBeUndefined();
    expect(await blend(stop(0, r), stop(99, b))).toBeUndefined();
    expect(await blend(stop(0, r), stop(100, '<a:srgbClr val="0000FF"><a:alpha val="50000"/></a:srgbClr>'))).toBeUndefined();
  });

  it('carries both onto text boxes', async () => {
    const t = await parse<TextElement>(sp(`${grad(90)}<a:ln w="1000">${patt('cross')}</a:ln>`, { txBox: true }));
    expect(t.type).toBe('text');
    expect(t.data.fill).toEqual(gradient(90));
    const back = await reparse<TextElement>(textElementToXml(t));
    expect(back.data.fill).toEqual(t.data.fill);
    expect(back.data.stroke).toEqual(t.data.stroke);
  });

  it('carries a gradient outline onto pictures', async () => {
    const p = await parse<ImageElement>(
      '<p:pic><p:nvPicPr><p:cNvPr id="3" name="p"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="r1"/></p:blipFill>' +
        `<p:spPr>${xfrm()}<a:ln w="3000">${grad(0)}</a:ln></p:spPr></p:pic>`,
    );
    expect(p.data.stroke).toEqual({ width: 3, align: 'outside', color: gradient(0) });
    expect(imageToXml(p, 'r1')).toContain('<a:gradFill>');
  });
});

describe('connectors', () => {
  const line = (attrs: string) => sp(`<a:ln w="1000">${grad(0)}</a:ln>`, { prst: 'line', x: xfrm(attrs) });

  it.each([['', 0], ['flipH="1"', 180], ['rot="5400000"', 90]])('turns the gradient with the line: %s', async (attrs, deg) => {
    const c = await parse<ConnectorElement>(line(attrs));
    expect(c.stroke?.color).toEqual(gradient(deg));
  });

  it('round-trips a mirrored line', async () => {
    const c = await parse<ConnectorElement>(line('flipH="1"'));
    const back = await reparse<ConnectorElement>(connectorToXml(c, { x: 0, y: 0, w: 100, h: 50, rotation: 0, flipH: true }));
    expect(back.stroke).toEqual(c.stroke);
  });
});

/** Names the borderless style, as a table that names none gets a grid. */
const NO_STYLE = '<a:tblPr><a:tableStyleId>{2D5ABB26-0587-4C30-8999-92F81FD0307C}</a:tableStyleId></a:tblPr>';

describe('tables', () => {
  const table = (tcPr: string, tblPr = NO_STYLE) =>
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="t"/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="1" cy="1"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="t"><a:tbl>${tblPr}<a:tblGrid><a:gridCol w="100000"/></a:tblGrid>` +
    `<a:tr h="40000"><a:tc><a:txBody><a:bodyPr/><a:p/></a:txBody>${tcPr}</a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  const styleOf = (t: TableElement) => t.data.rows[0].cells[0].style;
  const solid = (hex: string) => `<a:solidFill>${clr(hex)}</a:solidFill>`;

  it('keeps cell paints and both diagonals', async () => {
    const t = await parse<TableElement>(table(
      `<a:tcPr><a:lnL w="1000">${grad(90)}</a:lnL><a:lnTlToBr w="2000">${solid('FF0000')}</a:lnTlToBr>` +
        `<a:lnBlToTr w="3000">${patt('dkVert')}</a:lnBlToTr>${patt('dkHorz')}</a:tcPr>`,
    ));
    expect(styleOf(t).fill).toEqual(pattern('dkHorz'));
    expect(styleOf(t).border).toEqual({
      left: { width: 1, color: gradient(90) },
      tlToBr: { width: 2, color: red },
      blToTr: { width: 3, color: pattern('dkVert') },
    });
    const xml = tableToXml(t);
    // CT_TableCellProperties: sides, then diagonals, then the fill.
    expect(xml).toMatch(/<a:lnL .*<a:lnTlToBr .*<a:lnBlToTr .*<\/a:lnBlToTr><a:pattFill/);
    const back = styleOf(await reparse<TableElement>(xml));
    expect(back.fill).toEqual(styleOf(t).fill);
    expect(back.border).toEqual(styleOf(t).border);
  });

  it('keeps a gradient cell fill, but no fill that is all transparent', async () => {
    expect(styleOf(await parse<TableElement>(table(`<a:tcPr>${grad(0)}</a:tcPr>`))).fill).toEqual(gradient(0));
    const clear = `<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"><a:alpha val="0"/></a:srgbClr></a:gs><a:gs pos="100000"><a:srgbClr val="0000FF"><a:alpha val="0"/></a:srgbClr></a:gs></a:gsLst></a:gradFill>`;
    expect(styleOf(await parse<TableElement>(table(`<a:tcPr>${clear}</a:tcPr>`))).fill).toBeUndefined();
  });

  it('writes no diagonal a peer stored without a width or color', async () => {
    const t = await parse<TableElement>(table('<a:tcPr/>'));
    styleOf(t).border = { tlToBr: 5, blToTr: { width: 1 } } as never;
    expect(tableToXml(t)).not.toMatch(/lnTlToBr|lnBlToTr/);
  });

  const STYLE = '{11111111-2222-3333-4444-555555555555}';
  const style =
    `<a:tblStyle styleId="${STYLE}"><a:wholeTbl><a:tcStyle><a:tcBdr>` +
    `<a:tl2br><a:ln w="1000">${solid('FF0000')}</a:ln></a:tl2br><a:tr2bl><a:ln w="1000">${solid('0000FF')}</a:ln></a:tr2bl>` +
    `</a:tcBdr><a:fill>${grad(0)}</a:fill></a:tcStyle></a:wholeTbl></a:tblStyle>`;
  const tblPr = `<a:tblPr><a:tableStyleId>${STYLE}</a:tableStyleId></a:tblPr>`;

  it('bakes style gradients and diagonals', async () => {
    const t = await parse<TableElement>(table('<a:tcPr/>', tblPr), makeCtx(style));
    expect(styleOf(t).fill).toEqual(gradient(0));
    expect(styleOf(t).border).toEqual({ tlToBr: { width: 1, color: red }, blToTr: { width: 1, color: blue } });
  });

  it('lets a cell turn a style diagonal off', async () => {
    const t = await parse<TableElement>(table('<a:tcPr><a:lnTlToBr><a:noFill/></a:lnTlToBr></a:tcPr>', tblPr), makeCtx(style));
    expect(styleOf(t).border).toEqual({ blToTr: { width: 1, color: blue } });
  });
});

const pathGrad = (path: string, rect = 'l="50000" t="50000" r="50000" b="50000"') =>
  grad(0).replace(/<a:lin [^>]*>/, `<a:path path="${path}"><a:fillToRect ${rect}/></a:path>`);
/** Path gradients read inside out, so most of the area is near the last stop. */
const radial = (type: 'radial' | 'rect' | 'shape', focus: object) => ({
  kind: 'srgb', value: '#4000BF',
  paint: { kind: 'gradient', type, angle: 0, ...focus, stops: [{ pos: 0, color: red }, { pos: 1, color: blue }] },
});

describe('path gradients', () => {
  const center = { center: { x: 0.5, y: 0.5 } };

  it('keep their shape on fills, outlines, text boxes and cells', async () => {
    const ctx = makeCtx();
    const s = await parse<ShapeElement>(sp(`${pathGrad('circle')}<a:ln w="2000">${pathGrad('rect')}</a:ln>`), ctx);
    // A shape fill too: an older client paints a plain radial gradient sideways.
    expect(s.data.fill).toEqual(radial('radial', center));
    expect(s.data.stroke?.color).toEqual(radial('rect', center));
    expect(ctx.report.paintsApproximated).toBe(0);
    const xml = shapeToXml(s);
    expect(xml).toContain('<a:path path="circle"><a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path>');
    expect((await reparse<ShapeElement>(xml)).data).toEqual(s.data);
  });

  it.each([
    ['l="100000" t="100000" r="0" b="0"', { center: { x: 1, y: 1 } }],
    ['l="20000" t="40000" r="60000" b="40000"', { center: { x: 0.3, y: 0.5 }, size: { w: 0.2, h: 0.2 } }],
    ['', center],
  ])('read the focus %s', async (rect, focus) => {
    const s = await parse<ShapeElement>(sp(pathGrad('rect', rect)));
    const { paint } = s.data.fill as PaintedColor;
    expect(paint).toMatchObject({
      center: { x: expect.closeTo(focus.center.x, 5), y: expect.closeTo(focus.center.y, 5) },
    });
    const size = (focus as { size?: { w: number; h: number } }).size;
    expect((paint as { size?: unknown }).size).toEqual(
      size && { w: expect.closeTo(size.w, 5), h: expect.closeTo(size.h, 5) },
    );
    expect((await reparse<ShapeElement>(shapeToXml(s))).data.fill).toEqual(s.data.fill);
  });

  it('keep "shape", also on shapes painted face by face', async () => {
    const ctx = makeCtx();
    const s = await parse<ShapeElement>(sp(`${pathGrad('shape')}<a:ln w="2000">${pathGrad('shape')}</a:ln>`, { prst: 'ellipse' }), ctx);
    expect(s.data.fill).toEqual(radial('shape', center));
    expect(s.data.stroke?.color).toEqual(radial('shape', center));
    expect(ctx.report.paintsApproximated).toBe(0);
    const xml = shapeToXml(s);
    expect(xml).toContain('<a:path path="shape">');
    expect((await reparse<ShapeElement>(xml)).data).toEqual(s.data);
    const can = await parse<ShapeElement>(sp(pathGrad('shape'), { prst: 'can' }), ctx);
    expect(can.data.fill).toEqual(radial('shape', center));
    expect(ctx.report.paintsApproximated).toBe(0);
  });

  it('move their focus with a mirrored line', async () => {
    const c = await parse<ConnectorElement>(
      sp(`<a:ln w="1000">${pathGrad('circle', 'l="0" t="0" r="100000" b="100000"')}</a:ln>`, { prst: 'line', x: xfrm('flipH="1"') }),
    );
    expect(c.stroke?.color).toMatchObject({ paint: { center: { x: 1, y: 0 } } });
  });
});

describe('slide backgrounds', () => {
  const read = async (fill: string, scale = 1) => {
    const ctx = makeCtx();
    const bg = parseXml(`<p:bg ${NS}><p:bgPr>${fill}</p:bgPr></p:bg>`).documentElement;
    void scale;
    return { bg: await readBackground(bg, new Map(), ctx), report: ctx.report };
  };

  it.each([[pathGrad('circle'), radial('radial', { center: { x: 0.5, y: 0.5 } })], [patt('dkHorz'), pattern('dkHorz')]])(
    'keep %s',
    async (xml, fill) => {
      const { bg, report } = await read(xml);
      expect(bg?.fill).toEqual(fill);
      expect(report.paintsApproximated).toBe(0);
      const out = slideToXml({ id: 's', layoutId: 'blank', background: bg!, elements: [], notes: [] } as never, { resolveHyperlinkRId: () => null } as never);
      const str = typeof out === 'string' ? out : JSON.stringify(out);
      expect(str).toContain(xml.includes('pattFill') ? 'pattFill' : 'fillToRect');
    },
  );

  it('are not mistaken for "inherit" when built on the background color', () => {
    const base = { kind: 'role', role: 'background' } as const;
    expect(isInheritableFill(base)).toBe(true);
    expect(isInheritableFill({ ...base, paint: { kind: 'pattern', preset: 'horz', fg: base, bg: base } })).toBe(false);
  });
});

describe('dashed table borders', () => {
  const solid = `<a:solidFill>${clr('FF0000')}</a:solidFill>`;
  const tbl = (tcPr: string, tblPr = NO_STYLE) =>
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="t"/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="1" cy="1"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="t"><a:tbl>${tblPr}<a:tblGrid><a:gridCol w="100000"/></a:tblGrid>` +
    `<a:tr h="40000"><a:tc><a:txBody><a:bodyPr/><a:p/></a:txBody>${tcPr}</a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  const styleOf = (t: TableElement) => t.data.rows[0].cells[0].style;

  it('round-trip on sides and diagonals', async () => {
    const t = await parse<TableElement>(tbl(
      `<a:tcPr><a:lnL w="1000">${solid}<a:prstDash val="sysDash"/></a:lnL><a:lnR w="1000">${solid}<a:prstDash val="solid"/></a:lnR>` +
        `<a:lnTlToBr w="1000">${solid}<a:prstDash val="lgDashDot"/></a:lnTlToBr></a:tcPr>`,
    ));
    expect(styleOf(t).border).toEqual({
      left: { width: 1, color: red, dash: 'sysDash' },
      right: { width: 1, color: red },
      tlToBr: { width: 1, color: red, dash: 'lgDashDot' },
    });
    expect(styleOf(await reparse<TableElement>(tableToXml(t))).border).toEqual(styleOf(t).border);
  });

  it('round-trip lines of several and bevelled cells', async () => {
    const ctx = makeCtx();
    const t = await parse<TableElement>(tbl(
      `<a:tcPr><a:lnL w="1000" cmpd="thickThin">${solid}</a:lnL><a:lnR w="1000" cmpd="sng">${solid}</a:lnR><a:cell3D><a:bevel w="9000" prst="slope"/></a:cell3D></a:tcPr>`,
    ), ctx);
    expect(ctx.report.effectsApproximated).toBe(0);
    // Without them it is lit and made as Office does it.
    expect(styleOf(t).threeD).toMatchObject({
      scene: { light: { rig: 'flood', dir: 't' } }, shape: { material: 'dkEdge', bevelTop: { preset: 'slope' } },
    });
    expect(styleOf(await reparse<TableElement>(tableToXml(t))).threeD).toEqual(styleOf(t).threeD);
    expect(styleOf(t).border).toEqual({
      left: { width: 1, color: red, compound: 'thickThin' }, right: { width: 1, color: red },
    });
    expect(styleOf(await reparse<TableElement>(tableToXml(t))).border).toEqual(styleOf(t).border);
  });

  const ID = '{11111111-2222-3333-4444-555555555555}';
  const styled = (tcStyle: string) => `<a:tblStyle styleId="${ID}"><a:wholeTbl><a:tcStyle>${tcStyle}</a:tcStyle></a:wholeTbl></a:tblStyle>`;
  const tblPr = `<a:tblPr><a:tableStyleId>${ID}</a:tableStyleId></a:tblPr>`;

  it('a bevel is written back before the fill, where the schema has it', async () => {
    const cell = '<a:tcPr><a:cell3D><a:bevel w="9000" prst="slope"/></a:cell3D><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:tcPr>';
    const xml = tableToXml(await parse<TableElement>(tbl(cell)));
    expect(xml).toMatch(/<\/a:cell3D><a:solidFill>.*<\/a:tcPr>/);
  });

  it('come from table styles', async () => {
    const bevel = '<a:cell3D prstMaterial="matte"><a:bevel/><a:lightRig rig="soft" dir="l"/></a:cell3D>';
    const raised = await parse<TableElement>(tbl('<a:tcPr/>', tblPr), makeCtx(styled(bevel)));
    expect(styleOf(raised).threeD).toMatchObject({ scene: { light: { rig: 'soft' } }, shape: { material: 'matte' } });
    const ctx = makeCtx(styled(`<a:tcBdr><a:left><a:ln w="1000">${solid}<a:prstDash val="dash"/></a:ln></a:left></a:tcBdr>`));
    expect(styleOf(await parse<TableElement>(tbl('<a:tcPr/>', tblPr), ctx)).border).toEqual({
      left: { width: 1, color: red, dash: 'dash' },
    });
  });

  it('a picture fill that cannot be stored is counted, not dropped silently', async () => {
    const blip = '<a:blipFill><a:blip r:embed="r1"/></a:blipFill>';
    const own = { ...makeCtx(), uploadImage: undefined };
    await parse(tbl(`<a:tcPr>${blip}</a:tcPr>`), own);
    expect(own.report.skippedImages).toBe(1);
    const ctx = { ...makeCtx(styled(`<a:fill>${blip}</a:fill>`)), uploadImage: undefined };
    await parse(tbl('<a:tcPr/>', tblPr), ctx);
    expect(ctx.report.skippedImages).toBe(1);
  });
});

describe('arrowheads', () => {
  it('keep both dimensions and their type', async () => {
    const c = await parse<ConnectorElement>(
      sp('<a:ln w="1000"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill><a:headEnd type="arrow"/><a:tailEnd type="triangle" w="lg" len="sm"/></a:ln>', { prst: 'line' }),
    );
    expect(c.arrowheads).toEqual({
      start: { kind: 'triangle-open', size: 'md', width: 'md' },
      end: { kind: 'triangle', size: 'sm', width: 'lg' },
    });
    const xml = connectorToXml(c, { x: 0, y: 0, w: 100, h: 50, rotation: 0 });
    expect(xml).toContain('<a:headEnd type="arrow" w="med" len="med"/><a:tailEnd type="triangle" w="lg" len="sm"/>');
  });
});
