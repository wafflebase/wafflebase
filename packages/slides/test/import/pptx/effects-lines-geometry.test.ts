// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { shapeToXml, textElementToXml } from '../../../src/export/pptx/shape';
import { groupToXml } from '../../../src/export/pptx/group';
import type { ImageParseContext } from '../../../src/import/pptx/image';
import { ImportReport } from '../../../src/import/pptx/report';
import { parseSlide } from '../../../src/import/pptx/slide';
import { parseThemePart } from '../../../src/import/pptx/theme';
import type { ConnectorElement } from '../../../src/model/connector';
import type { Element as SlideElement, GroupElement, ShapeElement, TextElement } from '../../../src/model/element';

const NS = `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;

const THEME = `<a:theme ${NS} name="T"><a:themeElements>
  <a:clrScheme name="c"/><a:fontScheme name="f"/>
  <a:fmtScheme name="s"><a:fillStyleLst/>
    <a:lnStyleLst>
      <a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>
      <a:ln w="12700" cap="rnd" cmpd="dbl" algn="in"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:prstDash val="sysDash"/><a:miter lim="800000"/></a:ln>
      <a:ln w="19050"><a:noFill/></a:ln>
    </a:lnStyleLst>
    <a:effectStyleLst>
      <a:effectStyle><a:effectLst/></a:effectStyle>
      <a:effectStyle><a:effectLst><a:outerShdw dist="12700" dir="5400000">
        <a:schemeClr val="phClr"><a:alpha val="40000"/></a:schemeClr></a:outerShdw></a:effectLst></a:effectStyle>
      <a:effectStyle><a:effectLst/><a:sp3d><a:bevelT w="63500" h="25400"/></a:sp3d></a:effectStyle>
    </a:effectStyleLst><a:bgFillStyleLst/></a:fmtScheme>
</a:themeElements></a:theme>`;

/** 1 px = 1 EMU, so that lengths read as they are written. */
async function parse(inner: string, theme = false, scale = 1) {
  const files: Record<string, string> = {
    's.xml': `<p:sld ${NS}><p:cSld><p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
      ${inner}</p:spTree></p:cSld></p:sld>`,
  };
  const report = new ImportReport();
  const slide = await parseSlide({
    archive: { readText: async (path) => files[path], readBytes: async () => undefined, list: () => [] },
    partPath: 's.xml',
    layoutMap: new Map(),
    scale: { sx: scale, sy: scale },
    report,
    clrMap: new Map(),
    ...(theme ? { theme: parseThemePart(THEME, { slidePartPath: 't.xml' } as ImageParseContext) } : {}),
  });
  return { elements: slide!.elements as SlideElement[], report };
}

const XFRM = '<a:xfrm><a:off x="0" y="0"/><a:ext cx="200" cy="100"/></a:xfrm>';
const RED = '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>';
const NV = '<p:nvSpPr><p:cNvPr id="2" name="S"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>';
const sp = (rest: string, geom = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>', style = '') =>
  `<p:sp>${NV}<p:spPr>${XFRM}${geom}${rest}</p:spPr>${style}</p:sp>`;
const shapeOf = async (xml: string, theme = false) => {
  const { elements, report } = await parse(xml, theme);
  return { data: (elements[0] as ShapeElement).data, report };
};
const refs = (line: number, effect: number) => `<p:style>
  <a:lnRef idx="${line}"><a:srgbClr val="00FF00"/></a:lnRef><a:fillRef idx="0"><a:srgbClr val="000000"/></a:fillRef>
  <a:effectRef idx="${effect}"><a:srgbClr val="0000FF"/></a:effectRef><a:fontRef idx="minor"/></p:style>`;

describe('effects on import', () => {
  it('reads glow, soft edge, inner shadow and a transformed shadow', async () => {
    const { data, report } = await shapeOf(sp(`${RED}<a:effectLst>
      <a:glow rad="30"><a:srgbClr val="112233"><a:alpha val="50000"/></a:srgbClr></a:glow>
      <a:innerShdw blurRad="8" dist="4" dir="5400000"><a:srgbClr val="000000"/></a:innerShdw>
      <a:outerShdw dist="5" sx="90000" sy="-20000" kx="2700000" algn="bl" rotWithShape="0"><a:srgbClr val="000000"/></a:outerShdw>
      <a:softEdge rad="12"/></a:effectLst>`));
    expect(data.effects).toEqual({
      glow: { color: { kind: 'srgb', value: '#112233' }, opacity: 0.5, radius: 30 },
      innerShadow: { color: { kind: 'srgb', value: '#000000' }, opacity: 1, angle: Math.PI / 2, distance: 4, blur: 8 },
      shadow: {
        color: { kind: 'srgb', value: '#000000' }, opacity: 1, angle: 0, distance: 5, blur: 0,
        rotWithShape: false, scaleX: 0.9, scaleY: -0.2, skewX: Math.PI / 4, align: 'bl',
      },
      softEdge: { radius: 12 },
    });
    expect(report.effectsApproximated).toBe(0);
  });

  it('keeps a reflection an older export of ours wrote plain, and reads the preset ones whole', async () => {
    const read = async (attrs: string) =>
      (await shapeOf(sp(`${RED}<a:effectLst><a:reflection ${attrs}/></a:effectLst>`))).data.effects!.reflection!;
    const old = { opacity: 0.5, distance: 9, size: 0.4 };
    expect(await read('blurRad="0" stA="50000" endA="0" endPos="40000" dist="9"')).toEqual(old);
    expect(await read('stA="50000" endPos="40000" dist="9" dir="5400000" sy="-100000" algn="bl"')).toEqual(old);
    expect(await read('blurRad="8" stA="50000" endA="300" endPos="40000" dir="5400000" sy="-100000" algn="bl" rotWithShape="0"'))
      .toEqual({ ...old, distance: 0, blur: 8, endOpacity: 0.003, rotWithShape: false });
  });

  it('round-trips the 3-D settings of text', async () => {
    const solid = '<a:scene3d><a:camera prst="isometricLeftDown"/><a:lightRig rig="threePt" dir="t"/></a:scene3d>' +
      '<a:sp3d extrusionH="40"><a:bevelT w="9" h="8" prst="angle"/></a:sp3d>';
    const text = (body: string) => sp(RED).replace('</p:sp>', `<p:txBody><a:bodyPr>${body}</a:bodyPr><a:p><a:r><a:t>A</a:t></a:r></a:p></p:txBody></p:sp>`);
    const { data, report } = await shapeOf(text(solid));
    expect(report.textApproximated).toBe(0);
    expect(data.text!.threeD).toMatchObject({
      scene: { camera: { preset: 'isometricLeftDown' } }, shape: { depth: 40, bevelTop: { w: 9, h: 8, preset: 'angle' } },
    });
    const xml = shapeToXml({ id: 'a', type: 'shape', frame: { x: 0, y: 0, w: 9, h: 9, rotation: 0 }, data });
    expect(xml).toMatch(/<a:bodyPr.*<a:camera prst="isometricLeftDown".*<a:bevelT[^>]*prst="angle".*<\/a:bodyPr>/s);
    // It stands in front of a 3-D group, and is an ordinary text anywhere else.
    const flat = await shapeOf(text('<a:flatTx z="30"/>'));
    expect(flat.report.textApproximated).toBe(0);
    expect(flat.data.text!.threeD).toEqual({ flat: { z: 30 } });
    expect(shapeToXml({ id: 'a', type: 'shape', frame: { x: 0, y: 0, w: 9, h: 9, rotation: 0 }, data: flat.data }))
      .toContain('<a:flatTx z=');
    // Turned face on and without depth there is nothing to see.
    expect((await shapeOf(text('<a:sp3d/>'))).data.text!.threeD).toBeUndefined();
  });

  it('takes the theme effect of effectRef, unless the shape has a list of its own', async () => {
    const styled = await shapeOf(sp(RED, undefined, refs(0, 2)), true);
    expect(styled.data.effects?.shadow).toMatchObject({ color: { kind: 'srgb', value: '#0000FF' }, opacity: 0.4, distance: 12700 });
    const own = await shapeOf(sp(`${RED}<a:effectLst/>`, undefined, refs(0, 2)), true);
    expect(own.data.effects).toBeUndefined();
  });

  it('counts 3-D it draws flat, and preset shadows without a plain form', async () => {
    const bevel = '<a:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="threePt" dir="t"/></a:scene3d><a:sp3d><a:bevelT/></a:sp3d>';
    expect((await shapeOf(sp(RED + bevel))).report.effectsApproximated).toBe(0);
    expect((await shapeOf(sp(RED, undefined, refs(0, 3)), true)).report.effectsApproximated).toBe(0);
    const wire = bevel.replace('<a:sp3d>', '<a:sp3d prstMaterial="legacyWireframe">');
    expect((await shapeOf(sp(RED + wire))).report.effectsApproximated).toBe(0);
    const line = (rest: string) => parse(`<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="3" name="l"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>
      <p:spPr>${XFRM}<a:prstGeom prst="line"/><a:ln w="9">${RED}</a:ln>${rest}</p:spPr></p:cxnSp>`);
    const { elements, report } = await line(bevel);
    expect(report.effectsApproximated).toBe(0);
    expect((elements[0] as ConnectorElement).effects?.threeD?.shape?.bevelTop).toBeDefined();
    expect((await line(wire)).report.effectsApproximated).toBe(1);
    // A plane for the shadows is kept and counted, as they are drawn on the slide.
    const plane = '<a:backdrop><a:anchor x="1" y="2" z="3"/><a:norm dx="0" dy="0" dz="914400"/><a:up dx="0" dy="914400" dz="0"/></a:backdrop>';
    const placed = await shapeOf(sp(RED + bevel.replace('</a:scene3d>', `${plane}</a:scene3d>`)));
    expect(placed.report.effectsApproximated).toBe(1);
    expect(placed.data.effects!.threeD!.scene!.backdrop).toEqual({ anchor: [1, 2, 3], norm: [0, 0, 914400], up: [0, 914400, 0] });
    expect(shapeToXml({ id: 'a', type: 'shape', frame: { x: 0, y: 0, w: 9, h: 9, rotation: 0 }, data: placed.data }))
      .toMatch(/<a:backdrop><a:anchor[^>]*\/><a:norm dx="0" dy="0" dz="914400"\/><a:up dx="0" dy="914400" dz="0"\/><\/a:backdrop><\/a:scene3d>/);
    const flat = '<a:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="threePt" dir="t"/></a:scene3d>';
    expect((await shapeOf(sp(RED + flat))).report.effectsApproximated).toBe(0);
    const preset = (name: string) =>
      shapeOf(sp(`${RED}<a:effectLst><a:prstShdw prst="${name}" dist="9"><a:srgbClr val="000000"/></a:prstShdw></a:effectLst>`));
    expect((await preset('shdw1')).report.effectsApproximated).toBe(0);
    const perspective = await preset('shdw11');
    expect(perspective.report.effectsApproximated).toBe(1);
    expect(perspective.data.effects?.shadow?.distance).toBe(9);
  });

  it('gives a group its effects', async () => {
    const { elements } = await parse(`<p:grpSp><p:nvGrpSpPr><p:cNvPr id="3" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr>${XFRM.replace('</a:xfrm>', '<a:chOff x="0" y="0"/><a:chExt cx="200" cy="100"/></a:xfrm>')}
      <a:effectLst><a:glow rad="7"><a:srgbClr val="000000"/></a:glow></a:effectLst></p:grpSpPr>${sp(RED)}${sp(RED)}</p:grpSp>`);
    expect((elements[0] as GroupElement).data.effects?.glow?.radius).toBe(7);
  });
});

describe('lines on import', () => {
  it('reads compound lines, custom dashes and the alignment', async () => {
    const { data } = await shapeOf(sp(`<a:ln w="6" cmpd="tri" algn="in">${RED}<a:custDash><a:ds d="800000" sp="300000"/></a:custDash></a:ln>`));
    expect(data.stroke).toMatchObject({ compound: 'triple', align: 'inside', dash: 'custom', dashes: [8, 3] });
  });

  it('takes everything the theme line has when the shape is silent', async () => {
    const { data } = await shapeOf(sp('', undefined, refs(2, 0)), true);
    expect(data.stroke).toEqual({
      color: { kind: 'srgb', value: '#00FF00' }, width: 12700,
      dash: 'sysDash', cap: 'round', join: 'miter', compound: 'double', align: 'inside',
    });
  });

  it('lets the shape override parts of the theme line, and a theme without a line draw none', async () => {
    const own = await shapeOf(sp('<a:ln w="50" cmpd="sng" algn="ctr"><a:prstDash val="dot"/></a:ln>', undefined, refs(2, 0)), true);
    expect(own.data.stroke).toMatchObject({ color: { value: '#00FF00' }, width: 50, dash: 'dot', cap: 'round' });
    expect(own.data.stroke).not.toHaveProperty('compound');
    expect(own.data.stroke).not.toHaveProperty('align');
    expect((await shapeOf(sp(RED, undefined, refs(3, 0)), true)).data.stroke).toBeUndefined();
  });

  it('keeps arrowheads on arcs and brackets only', async () => {
    const ln = `<a:ln w="6">${RED}<a:tailEnd type="triangle"/></a:ln>`;
    const kind = (prst: string) => shapeOf(sp(ln, `<a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>`));
    expect((await kind('arc')).data.arrowheads?.end?.kind).toBe('triangle');
    expect((await kind('bracePair')).data.arrowheads?.end?.kind).toBe('triangle');
    expect((await kind('rect')).data.arrowheads).toBeUndefined();
  });

  it('keeps the compound line and the effects of a connector', async () => {
    const { elements, report } = await parse(`<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="2" name="c"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>
      <p:spPr>${XFRM}<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="6" cmpd="dbl">${RED}</a:ln>
      <a:effectLst><a:glow rad="7"><a:srgbClr val="000000"/></a:glow></a:effectLst></p:spPr></p:cxnSp>`);
    expect((elements[0] as ConnectorElement).stroke?.compound).toBe('double');
    expect((elements[0] as ConnectorElement).effects?.glow?.radius).toBe(7);
    expect(report.effectsApproximated).toBe(0);
  });
});

const pt = (x: string | number, y: string | number) => `<a:pt x="${x}" y="${y}"/>`;
const M = (x: string | number, y: string | number) => `<a:moveTo>${pt(x, y)}</a:moveTo>`;
const L = (x: string | number, y: string | number) => `<a:lnTo>${pt(x, y)}</a:lnTo>`;
const cust = (paths: string, extra = '', guides = '') =>
  `<a:custGeom><a:avLst/><a:gdLst>${guides}</a:gdLst>${extra}<a:pathLst>${paths}</a:pathLst></a:custGeom>`;

describe('custom geometry on import', () => {
  const pathOf = async (geom: string, xfrm = XFRM) =>
    (await shapeOf(sp(RED, geom).replace(XFRM, xfrm))).data.path;

  it('draws a path without a size of its own in that of the shape, with guides', async () => {
    const path = await pathOf(cust(`<a:path>${M('l', 't')}${L('mid', 'vc')}${L('r', 'b')}<a:close/></a:path>`, '', '<a:gd name="mid" fmla="*/ w 1 4"/>'));
    expect(path).toEqual({
      commands: [{ c: 'M', x: 0, y: 0 }, { c: 'L', x: 0.25, y: 0.5 }, { c: 'L', x: 1, y: 1 }, { c: 'Z' }],
      rule: 'evenodd',
    });
  });

  it('draws a level line, whose height is nothing', async () => {
    const path = await pathOf(cust(`<a:path w="100" h="0">${M(0, 0)}${L(100, 0)}</a:path>`), XFRM.replace('cy="100"', 'cy="0"'));
    expect(path?.commands).toEqual([{ c: 'M', x: 0, y: 0 }, { c: 'L', x: 1, y: 0 }]);
  });

  it('skips guides it cannot evaluate, and points that need them', async () => {
    const guides = '<a:gd name="a" fmla="bogus 1"/><a:gd name="self" fmla="+- self 1 0"/><a:gd name="c" fmla="*/ 1 1 0"/><a:gd/>';
    const path = await pathOf(cust(`<a:path w="10" h="10">${M(0, 0)}${L('a', 0)}${L('self', 0)}${L(10, 10)}</a:path>`, '', guides));
    expect(path?.commands).toHaveLength(2);
  });

  it('keeps fill modes, unstroked paths and the text box', async () => {
    const geom = cust(
      `<a:path w="10" h="10" stroke="0">${M(0, 0)}${L(10, 10)}</a:path><a:path w="10" h="10" fill="darkenLess">${M(0, 0)}${L(10, 5)}</a:path>`,
      '<a:rect l="20" t="10" r="r" b="vc"/>',
    );
    const path = await pathOf(geom);
    expect(path?.parts).toEqual([{ count: 2, stroke: false }, { count: 2, fill: 'darkenLess' }]);
    expect(path?.textRect).toEqual({ l: 0.1, t: 0.1, r: 1, b: 0.5 });
  });

  it('turns the ray angles of a flat ellipse into its parameter', async () => {
    const arc = '<a:arcTo wR="100" hR="50" stAng="10800000" swAng="2700000"/>';
    const path = await pathOf(cust(`<a:path w="200" h="100">${M(0, 50)}${arc}</a:path>`));
    const a = path!.commands[1];
    if (a.c !== 'A') throw new Error('no arc');
    // 45 degrees up from the left: where |x| = |y| in px.
    const [x, y] = [100 * Math.cos(a.start + a.sweep), 50 * Math.sin(a.start + a.sweep)];
    expect(x).toBeCloseTo(y, 6);
    expect(x).toBeLessThan(0);
  });
});

describe('round trip through PPTX', () => {
  const SCALE = 6350;
  const again = async (xml: string) => {
    // The exporter writes 6350 EMU per px.
    const { elements } = await parse(xml);
    return elements[0];
  };
  const near = (v: unknown): unknown =>
    JSON.parse(JSON.stringify(v), (_, x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x));

  it('keeps effects', async () => {
    const effects = {
      glow: { color: { kind: 'srgb' as const, value: '#112233' }, opacity: 0.5, radius: 3 * SCALE },
      innerShadow: { color: { kind: 'srgb' as const, value: '#000000' }, opacity: 1, angle: 1, distance: SCALE, blur: SCALE },
      shadow: {
        color: { kind: 'srgb' as const, value: '#000000' }, opacity: 0.3, angle: 2, distance: SCALE, blur: 0,
        rotWithShape: false, scaleX: 0.9, scaleY: -0.2, skewX: 0.5, align: 'bl' as const,
      },
      softEdge: { radius: 2 * SCALE },
    };
    const px = JSON.parse(JSON.stringify(effects), (k, v) =>
      ['radius', 'distance', 'blur'].includes(k) ? v / SCALE : v,
    );
    const frame = { x: 0, y: 0, w: 200, h: 100, rotation: 0 };
    const shape: ShapeElement = { id: 'a', type: 'shape', frame, data: { kind: 'rect', effects: px } };
    const text: TextElement = { id: 't', type: 'text', frame, data: { blocks: [], effects: px } as TextElement['data'] };
    const group: GroupElement = { id: 'g', type: 'group', frame, data: { children: [shape, { ...shape, id: 'b' }], refSize: { w: 200, h: 100 }, effects: px } };
    for (const xml of [shapeToXml(shape), textElementToXml(text), groupToXml(group, {} as Parameters<typeof groupToXml>[1])]) {
      const el = await again(xml);
      expect(near((el as ShapeElement).data.effects)).toEqual(near(effects));
    }
  });

  it('keeps bevels, depth and the camera, though not drawn', async () => {
    const solid = `<a:scene3d><a:camera prst="perspectiveLeft" fov="2700000" zoom="50000"><a:rot lat="60000" lon="21540000" rev="0"/></a:camera>
      <a:lightRig rig="sunset" dir="tl"><a:rot lat="0" lon="0" rev="1200000"/></a:lightRig></a:scene3d>
      <a:sp3d z="-6350" extrusionH="63500" contourW="12700" prstMaterial="metal"><a:bevelT/><a:bevelB w="12700" h="6350" prst="artDeco"/>
      <a:extrusionClr><a:srgbClr val="112233"/></a:extrusionClr><a:contourClr><a:schemeClr val="accent2"/></a:contourClr></a:sp3d>`;
    // As the exporter writes them: longer than a slide is cut.
    const read = async (xml: string) => ((await parse(xml, false, 1 / SCALE)).elements[0] as ShapeElement).data.effects?.threeD;
    const threeD = await read(sp(RED + solid));
    expect(near(threeD)).toEqual({
      scene: {
        camera: { preset: 'perspectiveLeft', fov: 0.785, zoom: 0.5, rot: { lat: 0.017, lon: 6.266, rev: 0 } },
        light: { rig: 'sunset', dir: 'tl', rot: { lat: 0, lon: 0, rev: 0.349 } },
      },
      shape: {
        bevelTop: { w: 12, h: 12, preset: 'circle' }, bevelBottom: { w: 2, h: 1, preset: 'artDeco' },
        z: -1, depth: 10, contour: 2, material: 'metal',
        depthColor: { kind: 'srgb', value: '#112233' }, contourColor: { kind: 'role', role: 'accent2' },
      },
    });
    const frame = { x: 0, y: 0, w: 200, h: 100, rotation: 0 };
    const shape: ShapeElement = { id: 'a', type: 'shape', frame, data: { kind: 'rect', effects: { threeD } } };
    expect(near(await read(shapeToXml(shape)))).toEqual(near(threeD));
    // A group takes the scene only.
    const group: GroupElement = { id: 'g', type: 'group', frame, data: { children: [shape], refSize: { w: 200, h: 100 }, effects: { threeD } } };
    const xml = groupToXml(group, {} as Parameters<typeof groupToXml>[1]);
    expect(xml.match(/<a:scene3d>/g)).toHaveLength(2);
    expect(xml.match(/<a:sp3d/g)).toHaveLength(1);
  });

  it('writes no 3-D setting that the schema does not know', () => {
    const junk = [
      1, 'x', { scene: 1, shape: [] },
      { scene: { camera: { preset: '"/><x' }, light: { rig: 'flat', dir: 't' } } },
      { scene: { camera: { preset: 'constructor' }, light: {} }, shape: { bevelTop: { w: 'x', h: 1 }, depth: NaN, material: '"', z: Infinity, depthColor: '#fff' } },
    ];
    for (const threeD of junk) {
      const xml = shapeToXml({ id: 'a', type: 'shape', frame: { x: 0, y: 0, w: 9, h: 9, rotation: 0 }, data: { kind: 'rect', effects: { threeD } as never } });
      expect(xml).not.toMatch(/3d/);
    }
  });

  it('keeps lines, arrowheads and freeform parts', async () => {
    const data: ShapeElement['data'] = {
      kind: 'freeform',
      path: {
        commands: [
          { c: 'M', x: 0, y: 0.5 }, { c: 'A', cx: 0.5, cy: 0.5, rx: 0.5, ry: 0.5, start: Math.PI, sweep: 1 },
          { c: 'M', x: 0, y: 0 }, { c: 'L', x: 1, y: 1 },
        ],
        rule: 'evenodd',
        parts: [{ count: 2, fill: 'none' }, { count: 2, stroke: false }],
        textRect: { l: 0.1, t: 0.2, r: 0.9, b: 0.5 },
      },
      stroke: {
        color: { kind: 'srgb', value: '#FF0000' }, width: 4, dash: 'custom', dashes: [8, 3, 1, 3],
        compound: 'thickThin', align: 'inside',
      },
      arrowheads: { end: { kind: 'triangle', size: 'md', width: 'md' } },
    };
    const el = await again(shapeToXml({ id: 'a', type: 'shape', frame: { x: 0, y: 0, w: 200, h: 100, rotation: 0 }, data }));
    expect(near((el as ShapeElement).data)).toEqual(near({ ...data, stroke: { ...data.stroke, width: 4 * SCALE } }));
  });
});
