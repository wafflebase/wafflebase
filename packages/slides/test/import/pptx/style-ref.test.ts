// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseSlide } from '../../../src/import/pptx/slide';
import { ImportReport } from '../../../src/import/pptx/report';
import type { ImageParseContext } from '../../../src/import/pptx/image';
import { defaultLight } from '../../../src/themes/default-light';
import type { PptxArchive } from '../../../src/import/pptx/unzip';
import type { Element as SlideElement } from '../../../src/model/element';

/**
 * `<p:style>` references: PowerPoint (and Excel's `<xdr:style>`) write a
 * default-styled shape with no explicit fill / line in `<p:spPr>` — the
 * look comes entirely from `<a:fillRef>` / `<a:lnRef>` / `<a:fontRef>`.
 */

const STYLE = `<p:style>
  <a:lnRef idx="2"><a:schemeClr val="accent1"><a:shade val="50000"/></a:schemeClr></a:lnRef>
  <a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef>
  <a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef>
  <a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef>
</p:style>`;

const XFRM = '<a:xfrm><a:off x="0" y="0"/><a:ext cx="1270000" cy="635000"/></a:xfrm>';

function slideXml(inner: string): string {
  return `<?xml version="1.0"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
       xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree>
    <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
    <p:grpSpPr/>
    ${inner}
  </p:spTree></p:cSld>
</p:sld>`;
}

function sp(spPrExtra: string, style = STYLE, text = 'Hi', rPr = '<a:rPr lang="en-US"/>'): string {
  return `<p:sp>
    <p:nvSpPr><p:cNvPr id="2" name="S"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
    <p:spPr>${XFRM}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${spPrExtra}</p:spPr>
    ${style}
    <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r>${rPr}<a:t>${text}</a:t></a:r></a:p></p:txBody>
  </p:sp>`;
}

async function parseOne(
  inner: string,
  lineStyleWidths?: Array<number | undefined>,
): Promise<SlideElement> {
  const files: Record<string, string> = { 'ppt/slides/slide1.xml': slideXml(inner) };
  const archive: PptxArchive = {
    readText: async (path) => files[path],
    readBytes: async () => undefined,
    list: () => [],
  };
  const slide = await parseSlide({
    archive,
    partPath: 'ppt/slides/slide1.xml',
    layoutMap: new Map(),
    // 12700 EMU (1 pt) → 1 px, so stroke widths read in points.
    scale: { sx: 1 / 12700, sy: 1 / 12700 },
    report: new ImportReport(),
    clrMap: new Map(),
    theme: lineStyleWidths && {
      theme: defaultLight,
      lineStyleWidths,
      fillStyles: { fills: [], backgrounds: [], imageCtx: {} as ImageParseContext },
    },
  });
  expect(slide!.elements).toHaveLength(1);
  return slide!.elements[0];
}

describe('parseSpTree — <p:style> references', () => {
  it('fills, strokes and colors text from the style refs when spPr is bare', async () => {
    const el = await parseOne(sp(''));
    if (el.type !== 'shape') throw new Error('expected shape');
    expect(el.data.fill).toEqual({ kind: 'role', role: 'accent1' });
    // lnRef idx 2 ⇒ the second line style width (12700 EMU = 1 pt).
    expect(el.data.stroke).toEqual({
      color: { kind: 'role', role: 'accent1', mods: 'shade 50000' },
      width: 1,
    });
    expect(el.data.text!.blocks[0].inlines[0].style.color).toEqual({
      kind: 'role',
      role: 'background',
    });
  });

  it('sizes the lnRef outline from the theme <a:lnStyleLst>', async () => {
    // Office 2007 theme widths: 0.75 / 2 / 3 pt.
    const el = await parseOne(sp(''), [9525, 25400, 38100]);
    if (el.type !== 'shape') throw new Error('expected shape');
    expect(el.data.stroke?.width).toBe(2);
  });

  it('lets explicit spPr fill / line / run color win over the refs', async () => {
    const el = await parseOne(
      sp(
        '<a:solidFill><a:srgbClr val="FFC000"/></a:solidFill>' +
          '<a:ln w="25400"><a:solidFill><a:srgbClr val="7F6000"/></a:solidFill></a:ln>',
        STYLE,
        'Hi',
        '<a:rPr lang="en-US"><a:solidFill><a:srgbClr val="C00000"/></a:solidFill></a:rPr>',
      ),
    );
    if (el.type !== 'shape') throw new Error('expected shape');
    expect(el.data.fill).toEqual({ kind: 'srgb', value: '#FFC000' });
    expect(el.data.stroke).toEqual({ color: { kind: 'srgb', value: '#7F6000' }, width: 2 });
    expect(el.data.text!.blocks[0].inlines[0].style.color).toEqual({
      kind: 'srgb',
      value: '#C00000',
    });
  });

  it('honors explicit <a:noFill/> and <a:ln><a:noFill/></a:ln> over the refs', async () => {
    const el = await parseOne(sp('<a:noFill/><a:ln><a:noFill/></a:ln>'));
    if (el.type !== 'shape') throw new Error('expected shape');
    expect(el.data.fill).toBeUndefined();
    expect(el.data.stroke).toBeUndefined();
  });

  it('takes the ref color for an <a:ln> that sets width / dash but no fill', async () => {
    const el = await parseOne(sp('<a:ln w="38100"><a:prstDash val="dash"/></a:ln>'));
    if (el.type !== 'shape') throw new Error('expected shape');
    expect(el.data.stroke).toEqual({
      color: { kind: 'role', role: 'accent1', mods: 'shade 50000' },
      width: 3,
      dash: 'dash',
    });
  });

  it('treats fillRef / lnRef idx 0 as no fill / no line', async () => {
    const style = `<p:style>
      <a:lnRef idx="0"><a:schemeClr val="accent1"/></a:lnRef>
      <a:fillRef idx="0"><a:schemeClr val="accent1"/></a:fillRef>
      <a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef>
      <a:fontRef idx="minor"><a:schemeClr val="tx1"/></a:fontRef>
    </p:style>`;
    const el = await parseOne(sp('', style));
    if (el.type !== 'shape') throw new Error('expected shape');
    expect(el.data.fill).toBeUndefined();
    expect(el.data.stroke).toBeUndefined();
  });

  it('strokes a connector from its lnRef when <a:ln> has no fill', async () => {
    const el = await parseOne(`<p:cxnSp>
      <p:nvCxnSpPr><p:cNvPr id="3" name="C"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>
      <p:spPr>${XFRM}<a:prstGeom prst="straightConnector1"><a:avLst/></a:prstGeom>
        <a:ln><a:tailEnd type="triangle"/></a:ln></p:spPr>
      <p:style>
        <a:lnRef idx="1"><a:schemeClr val="accent2"/></a:lnRef>
        <a:fillRef idx="0"><a:schemeClr val="accent2"/></a:fillRef>
        <a:effectRef idx="0"><a:schemeClr val="accent2"/></a:effectRef>
        <a:fontRef idx="minor"><a:schemeClr val="tx1"/></a:fontRef>
      </p:style>
    </p:cxnSp>`);
    if (el.type !== 'connector') throw new Error('expected connector');
    expect(el.stroke).toEqual({ color: { kind: 'role', role: 'accent2' }, width: 0.5 });
    expect(el.arrowheads.end).toEqual({ kind: 'triangle', size: 'md', width: 'md' });
  });

  it('leaves shapes without <p:style> untouched', async () => {
    const el = await parseOne(sp('', ''));
    if (el.type !== 'shape') throw new Error('expected shape');
    expect(el.data.fill).toBeUndefined();
    expect(el.data.stroke).toBeUndefined();
    expect(el.data.text!.blocks[0].inlines[0].style.color).toBeUndefined();
  });
});
