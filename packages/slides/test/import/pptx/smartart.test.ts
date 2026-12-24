// @vitest-environment jsdom
/** SmartArt laid out from its definition, as Office did not save the shapes. */
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { importPptx } from '../../../src/import/pptx';
import { layOutSmartArt } from '../../../src/import/pptx/smartart';
import { child, children, descendant, attrInt, attr, parseXml, textOf } from '../../../src/import/pptx/xml';
import type { GroupElement, ShapeElement } from '../../../src/model/element';
import { buildDataModel, COLORS, cycleWith, LAYOUTS, STYLE, type Item } from './__fixtures__/build-smartart';
import { buildOfficePptx } from './__fixtures__/build-office-pptx';

const root = (xml: string): Element => parseXml(xml).documentElement;
const items = (...texts: string[]): Item[] => texts.map((text) => ({ text }));

interface Shape {
  prst?: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  sz?: number;
  el: Element;
}
function lay(layout: keyof typeof LAYOUTS | { xml: string }, list: Item[] | string, w = 8_229_600, h = 4_525_963): Shape[] {
  const { tree } = layOutSmartArt(
    {
      data: root(typeof list === 'string' ? list : buildDataModel(list)),
      layout: root(typeof layout === 'string' ? LAYOUTS[layout] : layout.xml), colors: root(COLORS), style: root(STYLE),
    },
    w, h,
  );
  return children(tree, 'sp').map((el) => {
    const xfrm = descendant(el, 'xfrm')!;
    const n = (tag: string, name: string): number => attrInt(child(xfrm, tag)!, name)!;
    const geometry = descendant(el, 'prstGeom');
    const run = descendant(el, 'rPr');
    return {
      el, prst: geometry && attr(geometry, 'prst'), text: textOf(el), rot: attrInt(xfrm, 'rot')!, sz: run && attrInt(run, 'sz'),
      x: n('off', 'x'), y: n('off', 'y'), w: n('ext', 'cx'), h: n('ext', 'cy'),
    };
  });
}

describe('SmartArt layout', () => {
  it('breaks blocks into the rows that leave them largest', () => {
    // As PowerPoint places five in a frame of this size.
    const shapes = lay('blocks', items('One', 'Two', 'Three', 'Four', 'Five'));
    expect(shapes.map(({ x, y, w, h }) => [x, y, w, h].map((v) => Math.round(v / 100)))).toEqual([
      [0, 5913, 25718, 15431], [28289, 5913, 25718, 15431], [56579, 5913, 25718, 15431],
      [14145, 23916, 25718, 15431], [42434, 23916, 25718, 15431],
    ]);
    // One size for all, which the longest sets.
    expect(new Set(shapes.map((s) => s.sz)).size).toBe(1);
  });

  it('points an arrow from each step to the next', () => {
    const shapes = lay('process', items('a', 'b', 'c'));
    expect(shapes.map((s) => s.prst ?? '')).toEqual(['roundRect', 'rightArrow', 'roundRect', 'rightArrow', 'roundRect']);
    const [a, arrow, b] = shapes;
    const gap = b.x - a.x - a.w;
    expect(gap / a.w).toBeCloseTo(0.4, 3);
    expect((arrow.x - a.x - a.w) / gap).toBeCloseTo(0.25, 3);
    expect(arrow.w / gap).toBeCloseTo(0.53, 3);
    expect(arrow.y + arrow.h / 2).toBeCloseTo(a.y + a.h / 2, -2);
    expect(descendant(a.el, 'gd')!.getAttribute('fmla')).toBe('val 10000');
  });

  it('spreads a cycle evenly and turns its arrows', () => {
    const shapes = lay('cycle', items('a', 'b', 'c', 'd'));
    const nodes = shapes.filter((s) => s.prst === 'ellipse');
    const middle = [nodes[1].x + nodes[3].x, nodes[0].y + nodes[2].y];
    expect(nodes[0].x * 2).toBeCloseTo(middle[0], -2);
    expect(nodes[1].y * 2).toBeCloseTo(middle[1], -2);
    expect(shapes.filter((s) => s.prst === 'rightArrow').map((s) => s.rot / 60_000)).toEqual([45, 135, 225, 315]);
    expect(Math.max(...nodes.map((s) => s.y + s.h))).toBeLessThanOrEqual(4_525_964);
  });

  it('centers parents over their children and joins them by lines', () => {
    const shapes = lay('tree', [{ text: 'top', items: [{ text: 'l', items: items('x', 'y') }, { text: 'r' }] }]);
    const at = (text: string) => shapes.find((s) => s.text === text)!;
    const center = (s: Shape) => s.x + s.w / 2;
    expect(center(at('l'))).toBeCloseTo((center(at('x')) + center(at('y'))) / 2, -2);
    expect(center(at('top'))).toBeCloseTo((center(at('l')) + center(at('r'))) / 2, -2);
    expect(at('l').y).toBeGreaterThan(at('top').y + at('top').h);
    const lines = shapes.filter((s) => descendant(s.el, 'custGeom'));
    expect(lines).toHaveLength(4);
    expect(children(descendant(lines[0].el, 'path')!, 'lnTo')).toHaveLength(3);
  });

  it('cuts a pyramid into slices', () => {
    const shapes = lay('pyramid', items('a', 'b', 'c'), 6_000_000, 3_000_000);
    expect(shapes.map((s) => [s.w, s.h, s.y])).toEqual([
      [2_000_000, 1_000_000, 0], [4_000_000, 1_000_000, 1_000_000], [6_000_000, 1_000_000, 2_000_000],
    ]);
    // Each leans in by half the width of the tip.
    expect(descendant(shapes[1].el, 'gd')!.getAttribute('fmla')).toBe('val 100000');
  });

  it('writes lists with bullets under their heading', () => {
    const shapes = lay('lists', [{ text: 'Head', items: [{ text: 'one', items: items('deep') }, { text: 'two' }] }]);
    expect(shapes.map((s) => s.text)).toEqual(['Head', 'onedeeptwo']);
    const paragraphs = children(descendant(shapes[1].el, 'txBody')!, 'p').map((p) => child(p, 'pPr')!);
    expect(paragraphs.map((p) => [attrInt(p, 'lvl'), attrInt(p, 'marL'), attr(p, 'algn')])).toEqual([
      [0, 285_750, 'l'], [1, 571_500, 'l'], [0, 285_750, 'l'],
    ]);
    expect(child(paragraphs[0], 'buChar')).toBeDefined();
    expect(shapes[1].y).toBe(shapes[0].y + shapes[0].h);
  });

  it('colors by place and keeps what was set by hand', () => {
    const pres =
      '<dgm:pt modelId="x" type="pres"><dgm:prSet presAssocID="n2" presName="node" custScaleX="50000"/>' +
      '<dgm:spPr><a:solidFill><a:srgbClr val="123456"/></a:solidFill></dgm:spPr></dgm:pt>';
    const shapes = lay('blocks', buildDataModel(items('a', 'b', 'c'), pres));
    const fill = (s: Shape): string | undefined => descendant(child(s.el, 'style')!, 'fillRef')!.firstElementChild!.getAttribute('val') ?? undefined;
    expect(shapes.map(fill)).toEqual(['accent1', 'accent2', 'accent1']);
    expect(child(child(shapes[1].el, 'spPr')!, 'solidFill')).toBeDefined();
    expect(shapes[1].w).toBe(Math.round(shapes[0].w / 2));
  });

  describe('rules', () => {
    const LONG = 'Several words that need more room than one line of their box has to give';
    const D = 'xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"';
    const one = (rules: string, text: string) =>
      lay({ xml: `<dgm:layoutDef ${D}><dgm:layoutNode name="r"><dgm:alg type="composite"/><dgm:constrLst><dgm:constr type="w" for="ch" val="50"/><dgm:constr type="h" for="ch" val="20"/>` +
        `<dgm:constr type="primFontSz" for="ch" val="40"/></dgm:constrLst><dgm:forEach axis="ch" ptType="node"><dgm:layoutNode name="n"><dgm:alg type="tx"/><dgm:shape type="rect"/>` +
        `<dgm:presOf axis="self"/><dgm:ruleLst>${rules}</dgm:ruleLst></dgm:layoutNode></dgm:forEach></dgm:layoutNode></dgm:layoutDef>` }, items(text))[0];
    const mm = (v: number) => v / 36_000;

    it('are tried in order, each to its end', () => {
      expect(one('<dgm:rule type="primFontSz" val="5"/>', 'a')).toMatchObject({ sz: 4000, h: 720_000 });
      // The font is enough.
      const small = one('<dgm:rule type="primFontSz" val="5"/><dgm:rule type="h" val="INF"/>', LONG);
      expect(small.sz).toBeLessThan(1800);
      expect(mm(small.h)).toBeCloseTo(20);
      // It may go to 18, and then the box grows as far as it must.
      const tall = one('<dgm:rule type="primFontSz" val="18"/><dgm:rule type="h" val="INF"/>', LONG);
      expect(tall.sz).toBe(1800);
      expect(mm(tall.h)).toBeGreaterThan(24);
      expect(mm(tall.h)).toBeLessThan(50);
      // By half at most, and then the font again.
      const both = one('<dgm:rule type="primFontSz" val="30"/><dgm:rule type="h" fact="1.5"/><dgm:rule type="primFontSz" val="5"/>', LONG);
      expect(mm(both.h)).toBeCloseTo(30, 1);
      expect(both.sz).toBeLessThan(3000);
      expect(both.sz).toBeGreaterThan(small.sz!);
      expect(mm(one('<dgm:rule type="h" val="INF" max="25"/>', LONG).h)).toBeCloseTo(25, 1);
      // Without any, all stays as it was.
      expect(one('', LONG)).toMatchObject({ sz: 4000, h: 720_000 });
    });

    it('shrink what boxes are made from until they fit below each other', () => {
      const few = lay('bars', items('One', 'Two'));
      expect(few.map((s) => s.sz)).toEqual([6500, 6500]);
      // More than the 0.52 mm a point it starts from: a line and the margins need it.
      expect(mm(few[0].h) / 65).toBeGreaterThan(0.6);
      expect(mm(few[0].h) / 65).toBeLessThan(0.7);
      const many = lay('bars', items('One', 'Two', 'Three', LONG, 'Five', 'Six'));
      const size = many[0].sz! / 100;
      expect(size).toBeLessThan(40);
      expect(mm(many[0].h) / size).toBeCloseTo(mm(few[0].h) / 65, 1);
      expect(many[0].w).toBe(8_229_600);
      expect(many[3].h).toBeGreaterThan(many[0].h);
      const last = many[many.length - 1];
      expect(last.y + last.h).toBeLessThanOrEqual(4_525_964);
      expect(last.y + last.h - many[0].y).toBeGreaterThan(4_525_963 * 0.85);
    });

    it('make columns narrower and leave their height', () => {
      const shapes = lay('columns', items('One', 'Two', 'Three', 'Four'));
      for (const s of shapes) {
        expect(s.w / 2_057_400).toBeCloseTo(1, 1);
        expect(s.h).toBe(4_525_963);
      }
      expect(new Set(shapes.map((s) => s.sz)).size).toBe(1);
    });

    it('end, whatever they say', () => {
      const start = performance.now();
      const odd = ['INF', '-INF', 'NaN', '1e308', '-5', '0'].flatMap((v) => ['primFontSz', 'h', 'w', 'lMarg', 'secFontSz', 'x'].map((t) => `<dgm:rule type="${t}" val="${v}" fact="${v}" max="${v}"/>`)).join('');
      expect(() => one(odd, LONG)).not.toThrow();
      const many = Array.from({ length: 300 }, (_, i) => ({ text: `${LONG} ${i}` }));
      const nested = LAYOUTS.bars.replace('<dgm:ruleLst>', `<dgm:ruleLst>${odd.replace(/type="/g, 'for="des" type="')}`);
      expect(() => lay({ xml: nested }, many)).not.toThrow();
      expect(performance.now() - start).toBeLessThan(10_000);
    }, 30_000);
  });

  it('bends connectors around the circle', () => {
    const lines = lay({ xml: cycleWith({ dim: '1D', connRout: 'curve' }) }, items('a', 'b', 'c', 'd')).filter((s) => descendant(s.el, 'custGeom'));
    expect(lines).toHaveLength(4);
    const path = descendant(lines[0].el, 'path')!;
    expect(children(path, 'cubicBezTo')).toHaveLength(1);
    // From the right of the first at the top to over the second on the right.
    const [from, , , to] = Array.from(path.getElementsByTagName('a:pt')).map((p) => [attrInt(p, 'x')!, attrInt(p, 'y')!]);
    expect([from[0], from[1]]).toEqual([0, 0]);
    expect(to).toEqual([lines[0].w, lines[0].h]);

    const arrows = lay({ xml: cycleWith({ connRout: 'curve' }) }, items('a', 'b')).filter((s) => descendant(s.el, 'custGeom'));
    expect(arrows).toHaveLength(2);
    expect(child(descendant(arrows[0].el, 'path')!, 'close')).toBeDefined();
    // Two boxes above each other: one arrow right of them, one left.
    expect(arrows[0].x).toBeGreaterThan(arrows[1].x + arrows[1].w / 2);
  });

  it('says when it guessed or simplified', () => {
    const near = (layout: string, list: Item[]) =>
      layOutSmartArt({ data: root(buildDataModel(list)), layout: root(layout) }, 8_229_600, 4_525_963).approximate;
    expect(near(LAYOUTS.blocks, items('a'))).toBe(false);
    expect(near(LAYOUTS.blocks, items('A text that is far too long for the size it wants to have, whatever its box may be'))).toBe(true);
    expect(near(cycleWith({ connRout: 'curve' }), items('', '', ''))).toBe(false);
    expect(near(cycleWith({ connRout: 'longCurve' }), items('', '', ''))).toBe(true);
  });

  it('ends on hostile rules', () => {
    const D = 'xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"';
    const def = (body: string) => ({ xml: `<dgm:layoutDef ${D}><dgm:layoutNode name="r">${body}</dgm:layoutNode></dgm:layoutDef>` });
    const many = buildDataModel(Array.from({ length: 1500 }, (_, i) => ({ text: `t${i}` })));
    const start = performance.now();
    // A loop that calls itself, loops in loops, boxes without end, sizes that are none.
    expect(() => lay(def('<dgm:forEach name="a" axis="self"><dgm:layoutNode name="n"><dgm:forEach ref="a"/></dgm:layoutNode></dgm:forEach>'), items('a'))).toThrow();
    expect(() => lay(def('<dgm:forEach axis="des"><dgm:forEach axis="root des"><dgm:forEach axis="root des"/></dgm:forEach></dgm:forEach>'), many)).toThrow();
    expect(() => lay('process', many)).toThrow();
    const branches = `<dgm:choose name="c">${'<dgm:if func="var" arg="dir" op="equ" val="x"/>'.repeat(4000)}</dgm:choose>`;
    expect(() => lay(def(`<dgm:forEach axis="ch">${branches}</dgm:forEach>`), many)).toThrow('too long');
    const odd = def('<dgm:alg type="lin"/><dgm:constrLst><dgm:constr type="w" for="ch" val="1e300"/><dgm:constr type="h" for="ch" refType="w" fact="NaN"/><dgm:constr type="w" for="ch" val="-5"/></dgm:constrLst><dgm:forEach axis="ch" ptType="node"><dgm:layoutNode name="n"><dgm:shape type="rect"/></dgm:layoutNode></dgm:forEach>');
    expect(lay(odd, items('a', 'b'))).toEqual([]);
    expect(performance.now() - start).toBeLessThan(15_000);
  }, 30_000);
});

describe('SmartArt without its drawing', () => {
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const load = async (layout: string) => {
    const frame =
      '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="g"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>' +
      '<p:xfrm><a:off x="635000" y="1270000"/><a:ext cx="5080000" cy="2540000"/></p:xfrm>' +
      '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram">' +
      '<dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="d1" r:lo="d2" r:qs="d3" r:cs="d4"/>' +
      '</a:graphicData></a:graphic></p:graphicFrame>';
    const zip = await JSZip.loadAsync(await buildOfficePptx({ slides: [{ shapes: frame }] }));
    const path = 'ppt/slides/_rels/slide1.xml.rels';
    const parts = { d1: ['diagramData', buildDataModel(items('One', 'Two'))], d2: ['diagramLayout', layout], d3: ['diagramQuickStyle', STYLE], d4: ['diagramColors', COLORS] };
    let rels = '';
    for (const [id, [type, xml]] of Object.entries(parts)) {
      rels += `<Relationship Id="${id}" Type="${REL}/${type}" Target="../diagrams/${id}.xml"/>`;
      zip.file(`ppt/diagrams/${id}.xml`, xml);
    }
    zip.file(path, (await zip.file(path)!.async('string')).replace('</Relationships>', `${rels}</Relationships>`));
    return importPptx(await zip.generateAsync({ type: 'arraybuffer' }), {});
  };

  it('becomes a group of ordinary shapes', async () => {
    const { document, report } = await load(LAYOUTS.process);
    const group = document.slides[0].elements[0] as GroupElement;
    expect(group.frame.x).toBeCloseTo(100);
    expect(group.frame.w).toBeCloseTo(800);
    expect(group.frame.y + group.frame.h / 2).toBeCloseTo(400);
    const [one, arrow] = group.data.children as ShapeElement[];
    expect(one).toMatchObject({ type: 'shape', data: { kind: 'roundRect', fill: { kind: 'role', role: 'accent1' } } });
    expect(arrow.data.kind).toBe('rightArrow');
    expect(one.data.text!.blocks[0].inlines[0]).toMatchObject({ text: 'One', style: { color: { role: 'background' } } });
    // Their text is as large as we guess it can be.
    expect(report.notices()).toEqual([{ kind: 'smartArtApproximated', count: 1 }]);
  });

  it('is a box, and counted, when the rules cannot be followed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { document, report } = await load('<x/>');
    expect(document.slides[0].elements).toHaveLength(1);
    expect(report.notices()).toEqual([{ kind: 'smartArtPlaceholders', count: 1 }]);
  });
});
