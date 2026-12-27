// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { importPptx } from '../../../src/import/pptx/index';
import type { ShapeElement, TableElement, TextElement } from '../../../src/model/element';
import type { SlidesDocument } from '../../../src/model/presentation';
import { resolveBackgroundImage, slideStaticElements } from '../../../src/model/presentation';
import {
  buildOfficePptx,
  DEFAULT_SLIDE,
  para,
  picture,
  rect,
  sp,
  tx,
  xfrm,
  type OfficeParts,
} from './__fixtures__/build-office-pptx';

const uploadImage = async (): Promise<string> => 'cdn://logo.png';

async function load(parts: OfficeParts = {}): Promise<SlidesDocument> {
  return (await importPptx(await buildOfficePptx(parts), { uploadImage })).document;
}

const texts = (doc: SlidesDocument, slide = 0): TextElement[] =>
  doc.slides[slide].elements.filter((e): e is TextElement => e.type === 'text');

const slide = (...shapes: string[]): OfficeParts => ({ slides: [{ shapes: shapes.join('') }] });

const BOX = `${xfrm(0, 0, 3000000, 1000000)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;

const DARK = '<p:clrMap bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2"/>';

describe('placeholder geometry', () => {
  it('falls through a frameless layout placeholder to the master', async () => {
    const [title, body] = texts(await load());
    expect(title.frame).toMatchObject({ x: 132, y: 57.5, w: 1656 });
    expect(body.frame).toMatchObject({ x: 132, y: 287.5, w: 1656 });
    expect(title.placeholderRef).toEqual({ type: 'title', index: 0 });
    expect(body.placeholderRef).toEqual({ type: 'body', index: 1 });
  });

  it('prefers the layout frame, matched by idx among same-typed placeholders', async () => {
    const doc = await load({
      layoutPlaceholders:
        sp('<p:ph sz="half" idx="1"/>', xfrm(635000, 0, 635000, 635000)) +
        sp('<p:ph sz="half" idx="2"/>', xfrm(1270000, 0, 635000, 635000)),
      ...slide(sp('<p:ph idx="2"/>', '', tx(para('right'))), sp('<p:ph idx="1"/>', '', tx(para('left')))),
    });
    expect(texts(doc).map((t) => t.frame.x)).toEqual([200, 100]);
  });

  it('keeps an empty body placeholder from matching a footer that shares its idx', async () => {
    const doc = await load({
      layoutPlaceholders:
        sp('<p:ph type="ftr" idx="1"/>', xfrm(635000, 0, 635000, 635000)) +
        sp('<p:ph type="body" idx="1"/>', xfrm(1270000, 0, 635000, 635000)),
      ...slide(sp('<p:ph type="body" idx="1"/>', '', tx(para('body')))),
    });
    expect(texts(doc)[0].frame.x).toBe(200);
  });
});

describe('text cascade', () => {
  it('takes size, weight, color and theme font from the master title style', async () => {
    const run = texts(await load())[0].data.blocks[0].inlines[0].style;
    expect(run).toMatchObject({
      fontSize: 44,
      bold: true,
      fontFamily: 'Calibri Light',
      color: { kind: 'role', role: 'accent1' },
    });
  });

  it('makes bulleted lists with per-level indent, spacing and run style', async () => {
    const blocks = texts(await load())[1].data.blocks;
    expect(blocks.map((b) => [b.type, b.listLevel ?? 0])).toEqual([
      ['list-item', 0],
      ['list-item', 0],
      ['list-item', 1],
    ]);
    expect(blocks[1].style).toMatchObject({ marginLeft: 24, textIndent: -24 });
    expect(blocks[1].style.marginTop).toBeCloseTo(10 * (96 / 72), 5);
    // 90%, against 1.2 for a paragraph that inherits no spacing.
    expect(blocks[1].style.lineHeight).toBeLessThan(1.2);
    expect(blocks[2].style.marginLeft).toBe(72);
    expect(blocks[1].inlines[0].style).toMatchObject({ fontSize: 28, fontFamily: 'Calibri' });
    expect(blocks[2].inlines[0].style).toMatchObject({ fontSize: 24, italic: true });
    expect(blocks[1].inlines[0].style.italic).toBeUndefined();
  });

  it('drops the inherited space above the first paragraph, as PowerPoint does', async () => {
    expect(texts(await load())[1].data.blocks[0].style.marginTop).toBe(0);
  });

  it('honours buNone on the paragraph and on a nearer level of the cascade', async () => {
    const doc = await load(
      slide(
        sp('<p:ph idx="1"/>', '', tx(para('plain', '<a:pPr marL="0" indent="0"><a:buNone/></a:pPr>') + para('bullet'))),
        sp('<p:ph idx="1"/>', '', tx(para('plain'), undefined, '<a:lvl1pPr><a:buNone/></a:lvl1pPr>')),
      ),
    );
    const [a, b] = texts(doc).map((t) => t.data.blocks.map((x) => x.type));
    expect(a).toEqual(['paragraph', 'list-item']);
    expect(b).toEqual(['paragraph']);
  });

  it('overlays master ← layout ← shape list style ← run', async () => {
    const lvl = (sz: number, extra = ''): string => `<a:lvl1pPr ${extra}><a:defRPr sz="${sz}"/></a:lvl1pPr>`;
    const layout = sp('<p:ph type="title"/>', '', tx(para('x'), undefined, lvl(6000, 'algn="ctr"')));
    const doc = await load({
      layoutPlaceholders: layout,
      ...slide(
        sp('<p:ph type="title"/>', '', tx(para('layout'))),
        sp('<p:ph type="title"/>', '', tx(para('shape'), undefined, lvl(3000))),
        sp('<p:ph type="title"/>', '', tx(`<a:p><a:r><a:rPr sz="1200" b="0"/><a:t>run</a:t></a:r></a:p>`)),
      ),
    });
    const got = texts(doc).map((t) => t.data.blocks[0]);
    expect(got.map((b) => b.inlines[0].style.fontSize)).toEqual([60, 30, 12]);
    // What the nearer level leaves out still comes from further up.
    expect(got.map((b) => b.style.alignment)).toEqual(['center', 'center', 'center']);
    expect(got[1].inlines[0].style.color).toEqual({ kind: 'role', role: 'accent1' });
    expect(got[2].inlines[0].style.bold).not.toBe(true);
  });

  it('sizes non-placeholder text and table cells at the 18pt default', async () => {
    const table =
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="900" name="t"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
      `<p:xfrm><a:off x="0" y="0"/><a:ext cx="3000000" cy="370840"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">` +
      `<a:tbl><a:tblPr/><a:tblGrid><a:gridCol w="3000000"/></a:tblGrid><a:tr h="370840"><a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${para('cell')}</a:txBody><a:tcPr/></a:tc></a:tr></a:tbl>` +
      `</a:graphicData></a:graphic></p:graphicFrame>`;
    const doc = await load(slide(sp('', BOX, tx(para('shape'))), table));
    const [shape, tbl] = doc.slides[0].elements;
    expect((shape as ShapeElement).data.text!.blocks[0].inlines[0].style).toMatchObject({
      fontSize: 18,
      fontFamily: 'Calibri',
    });
    if (tbl.type !== 'table') throw new Error(tbl.type);
    expect(tbl.data.rows[0].cells[0].body.blocks[0].inlines[0].style.fontSize).toBe(18);
  });

  it('resolves theme font references on a run', async () => {
    const doc = await load(
      slide(sp('', BOX, tx(para('a', '', '<a:latin typeface="+mj-lt"/>') + para('b', '', '<a:latin typeface="Arial"/>')))),
    );
    const blocks = (doc.slides[0].elements[0] as ShapeElement).data.text!.blocks;
    expect(blocks.map((b) => b.inlines[0].style.fontFamily)).toEqual(['Calibri Light', 'Arial']);
  });

  it('puts the shape style font color above the defaults and below the run', async () => {
    const style =
      '<p:style><a:lnRef idx="0"/><a:fillRef idx="0"/><a:effectRef idx="0"/><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style>';
    const red = '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>';
    const doc = await load(slide(sp('', BOX, tx(para('a') + para('b', '', red)), style)));
    const blocks = (doc.slides[0].elements[0] as ShapeElement).data.text!.blocks;
    expect(blocks.map((b) => b.inlines[0].style.color)).toEqual([
      { kind: 'role', role: 'background' },
      { kind: 'srgb', value: '#FF0000' },
    ]);
  });
});

describe('table text', () => {
  const cell = (pPr = '') =>
    `<a:tc><a:txBody><a:bodyPr/><a:p>${pPr}<a:r><a:rPr/><a:t>x</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc>`;
  const frame = (tc: string) =>
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="t"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
      <p:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="400000"/></p:xfrm>
      <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl>
        <a:tblPr><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr>
        <a:tblGrid><a:gridCol w="1000000"/></a:tblGrid><a:tr h="400000">${tc}</a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  const block = async (tc: string, parts: OfficeParts = {}) => {
    const doc = await load({ ...parts, ...slide(frame(tc)) });
    return (doc.slides[0].elements[0] as TableElement).data.rows[0].cells[0].body.blocks[0];
  };

  it("takes the table style's dark text over the light default of a dark master", async () => {
    const run = (await block(cell(), { clrMap: DARK })).inlines[0].style;
    expect(run.color).toBeUndefined();
  });

  it('drops the space below the last paragraph of a cell', async () => {
    const spaced = cell('<a:pPr><a:spcAft><a:spcPts val="1800"/></a:spcAft></a:pPr>');
    expect((await block(spaced)).style.marginBottom).toBe(0);
  });
});

describe('body properties', () => {
  it('inherits anchor, insets and autofit, and spells out the OOXML defaults', async () => {
    const doc = await load({
      masterBodyPr: '<a:bodyPr lIns="0" anchor="b"><a:normAutofit/></a:bodyPr>',
    });
    const [title, body] = texts(doc);
    expect(title.data).toMatchObject({ verticalAnchor: 'bottom', autofit: 'shrink' });
    expect(title.data.inset!.left).toBe(0);
    expect(title.data.inset!.right).toBeCloseTo(14.4, 5);
    expect(body.data.inset!.left).toBeCloseTo(14.4, 5);
    expect(body.data.inset!.top).toBeCloseTo(7.2, 5);
  });

  it('records how far text may shrink below the scale PowerPoint saved', async () => {
    const min = async (ph: string, fit: string) =>
      texts(await load(slide(sp(ph, '', tx(para('x'), `<a:bodyPr>${fit}</a:bodyPr>`)))))[0].data.autofitSaved?.min;
    const title = '<p:ph type="title"/>';
    const body = '<p:ph idx="1"/>';
    expect(await min(title, '<a:normAutofit fontScale="90000"/>')).toBe(1);
    expect(await min(title, '<a:normAutofit/>')).toBe(0.9);
    expect(await min(body, '<a:normAutofit fontScale="62500"/>')).toBeCloseTo(0.4, 6);
    expect(await min(body, '<a:normAutofit/>')).toBe(0.25);
    expect(await min(title, '<a:spAutoFit/>')).toBeUndefined();
  });

  it('records the size a box has once its group has scaled it', async () => {
    const child = sp('', BOX, tx(para('x'), '<a:bodyPr><a:normAutofit/></a:bodyPr>'));
    const group =
      '<p:grpSp><p:nvGrpSpPr><p:cNvPr id="9" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/>' +
      `<a:ext cx="1500000" cy="250000"/><a:chOff x="0" y="0"/><a:chExt cx="3000000" cy="1000000"/></a:xfrm></p:grpSpPr>${child}</p:grpSp>`;
    const [outer] = (await load(slide(group))).slides[0].elements;
    const el = (outer.type === 'group' ? outer.data.children[0] : outer) as ShapeElement;
    expect(el.data.text!.autofitSaved!.w).toBeCloseTo(el.frame.w, 5);
    expect(el.data.text!.autofitSaved!.h).toBeCloseTo(el.frame.h, 5);
  });

  it('counts only a scale baked into the text, not an inherited one', async () => {
    const doc = await load({
      masterBodyPr: '<a:bodyPr><a:normAutofit fontScale="90000"/></a:bodyPr>',
    });
    expect(texts(doc)[0].data).toMatchObject({ autofit: 'shrink', autofitSaved: { min: 0.9 } });
  });

  it('lets the slide body override one inherited property at a time', async () => {
    const doc = await load(
      slide(sp('<p:ph type="title"/>', '', tx(para('x'), '<a:bodyPr anchor="t"><a:noAutofit/></a:bodyPr>'))),
    );
    expect(texts(doc)[0].data).toMatchObject({ verticalAnchor: 'top', autofit: 'none' });
  });

  it('anchors unanchored shape text at the top', async () => {
    const doc = await load(slide(sp('', BOX, tx(para('x')))));
    expect((doc.slides[0].elements[0] as ShapeElement).data.text!.verticalAnchor).toBe('top');
  });

  it("paints a layout placeholder's fill behind the slide's text", async () => {
    const doc = await load({
      layoutPlaceholders: sp(
        '<p:ph type="title"/>',
        '<a:solidFill><a:schemeClr val="accent2"/></a:solidFill>',
        tx(para('x')),
      ),
    });
    expect(texts(doc)[0].data.fill).toEqual({ kind: 'role', role: 'accent2' });
  });

  it("keeps an empty placeholder that its layout fills, and drops one it does not", async () => {
    const fill = '<a:solidFill><a:schemeClr val="accent2"/></a:solidFill>';
    const parts = (props: string): OfficeParts => ({
      layoutPlaceholders: sp('<p:ph type="pic" idx="1"/>', xfrm(0, 0, 635000, 635000) + props),
      ...slide(sp('<p:ph type="pic" idx="1"/>', '')),
    });
    const [band] = (await load(parts(fill))).slides[0].elements as ShapeElement[];
    expect(band).toMatchObject({ type: 'shape', frame: { w: 100 }, data: { kind: 'rect', fill: { role: 'accent2' } } });
    expect((await load(parts(''))).slides[0].elements).toEqual([]);
  });
});

describe('color map', () => {

  it('resolves bgRef and the default text color of a dark master', async () => {
    const doc = await load({
      clrMap: DARK,
      slides: [{ shapes: DEFAULT_SLIDE + sp('', BOX, tx(para('shape'))) }],
    });
    expect(doc.masters[0].background.fill).toEqual({ kind: 'role', role: 'text' });
    const light = { kind: 'role', role: 'background' };
    expect(texts(doc)[1].data.blocks[0].inlines[0].style.color).toEqual(light);
    const shape = doc.slides[0].elements[2] as ShapeElement;
    expect(shape.data.text!.blocks[0].inlines[0].style.color).toEqual(light);
  });

  it('re-reads the inherited background through a slide color map override', async () => {
    const ovr =
      '<p:clrMapOvr><a:overrideClrMapping bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2"/></p:clrMapOvr>';
    const doc = await load({ slides: [{ shapes: DEFAULT_SLIDE, tail: ovr }, { shapes: DEFAULT_SLIDE }] });
    expect(doc.slides[0].background.fill).toEqual({ kind: 'role', role: 'text' });
    expect(texts(doc)[1].data.blocks[0].inlines[0].style.color).toEqual({
      kind: 'role',
      role: 'background',
    });
    expect(doc.slides[1].background.fill).toEqual({ kind: 'role', role: 'background' });
  });

  it('lets a plain background hide a picture on the master', async () => {
    const white = '<p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></p:bgPr></p:bg>';
    const doc = await load({
      masterBg: '<p:bg><p:bgPr><a:blipFill><a:blip r:embed="rImg"/><a:stretch><a:fillRect/></a:stretch></a:blipFill></p:bgPr></p:bg>',
      slides: [{ shapes: DEFAULT_SLIDE, bg: white }, { shapes: DEFAULT_SLIDE }],
    });
    expect(doc.slides.map((s) => resolveBackgroundImage(s, doc)?.src)).toEqual([undefined, 'cdn://logo.png']);
  });

  it('lets a light layout background hide a dark master one', async () => {
    const doc = await load({
      clrMap: DARK,
      layoutBg: '<p:bg><p:bgPr><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></p:bgPr></p:bg>',
    });
    const fill = doc.slides[0].background.fill;
    expect(fill).toMatchObject({ kind: 'role', role: 'background' });
    // Not the bare role, which the model reads as "inherit the master".
    expect(fill).not.toEqual({ kind: 'role', role: 'background' });
  });
});

describe('layout and master decoration', () => {
  const decorated: OfficeParts = {
    masterShapes: rect(0, 0, 12192000, 635000, 'FF0000') + picture('rImg', 0, 0, 635000, 635000),
    layoutShapes: rect(0, 6223000, 12192000, 635000, '00FF00'),
  };
  const statics = (doc: SlidesDocument, i = 0) => slideStaticElements(doc.slides[i], doc);

  it('stores master shapes then layout shapes as static elements, without placeholders', async () => {
    const doc = await load(decorated);
    expect(statics(doc).map((e) => [e.type, e.frame.y])).toEqual([
      ['shape', 0],
      ['image', 0],
      ['shape', 980],
    ]);
    // Not slide content, and no prompt text anywhere.
    expect(doc.slides[0].elements).toHaveLength(2);
    expect(JSON.stringify(doc)).not.toContain('Click to edit');
  });

  it('adds one named layout, only when a slide needs it', async () => {
    const doc = await load({ ...decorated, slides: [{ shapes: DEFAULT_SLIDE }, { shapes: DEFAULT_SLIDE }] });
    const own = doc.layouts.filter((l) => l.staticElements.length > 0);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ name: 'Title and Content', masterId: doc.masters[0].id });
    expect(doc.slides.map((s) => s.layoutId)).toEqual([own[0].id, own[0].id]);
    expect((await load()).layouts.every((l) => l.staticElements.length === 0)).toBe(true);
  });

  it('honours showMasterSp on the layout and on the slide', async () => {
    const layoutOff = await load({ ...decorated, layoutAttrs: 'showMasterSp="0"' });
    expect(statics(layoutOff).map((e) => e.frame.y)).toEqual([980]);
    const slideOff = await load({
      ...decorated,
      slides: [{ shapes: DEFAULT_SLIDE, attrs: 'showMasterSp="false"' }, { shapes: DEFAULT_SLIDE }],
    });
    expect(statics(slideOff, 0)).toEqual([]);
    expect(slideOff.slides[0].layoutId).toBe('title-body');
    expect(statics(slideOff, 1)).toHaveLength(3);
  });
});
