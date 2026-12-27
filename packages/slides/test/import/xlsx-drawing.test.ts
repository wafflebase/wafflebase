// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  parseXlsxDrawingObject,
  type XlsxDrawingObjectInput,
} from '../../src/import/xlsx-drawing';
import type { Element as SlideElement } from '../../src/model/element';
import { resolveColor, type Theme } from '../../src/model/theme';

/**
 * Spreadsheet DrawingML objects as Excel 365 writes them for Insert >
 * Shapes. Sheets are in CSS px, so 1 px = 9525 EMU.
 */
const EMU = 9525;
const NS =
  'xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

const OFFICE_THEME = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements>
<a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
<a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1>
<a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4>
<a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink>
<a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>
<a:fmtScheme name="Office"><a:fillStyleLst/>
<a:lnStyleLst><a:ln w="6350"/><a:ln w="12700"/><a:ln w="19050"/></a:lnStyleLst>
</a:fmtScheme></a:themeElements></a:theme>`;

/** The same palette as a slides `Theme`, for computing expected modifiers. */
const OFFICE: Theme = {
  id: 'office',
  name: 'Office',
  colors: {
    text: '#000000',
    background: '#FFFFFF',
    textSecondary: '#44546A',
    backgroundAlt: '#E7E6E6',
    accent1: '#4472C4',
    accent2: '#ED7D31',
    accent3: '#A5A5A5',
    accent4: '#FFC000',
    accent5: '#5B9BD5',
    accent6: '#70AD47',
    hyperlink: '#0563C1',
    visitedHyperlink: '#954F72',
  },
  fonts: { heading: 'Calibri Light', body: 'Calibri' },
};

const DEFAULT_STYLE =
  '<xdr:style><a:lnRef idx="2"><a:schemeClr val="accent1"><a:shade val="50000"/></a:schemeClr></a:lnRef>' +
  '<a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef>' +
  '<a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef>' +
  '<a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></xdr:style>';

function xfrm(x: number, y: number, w: number, h: number, extra = ''): string {
  return (
    `<a:xfrm${extra}><a:off x="${x * EMU}" y="${y * EMU}"/>` +
    `<a:ext cx="${w * EMU}" cy="${h * EMU}"/></a:xfrm>`
  );
}

function body(text: string, rPr = '<a:rPr lang="en-US" sz="1100"/>'): string {
  return (
    '<xdr:txBody><a:bodyPr vertOverflow="clip" horzOverflow="clip" rtlCol="0" anchor="ctr"/>' +
    `<a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r>${rPr}<a:t>${text}</a:t></a:r></a:p></xdr:txBody>`
  );
}

function sp(opts: {
  id?: number;
  frame?: [number, number, number, number];
  geom?: string;
  fillLn?: string;
  style?: string;
  txBody?: string;
  nvExtra?: string;
  xfrmExtra?: string;
  spAttrs?: string;
  ns?: boolean;
}): string {
  const [x, y, w, h] = opts.frame ?? [200, 100, 120, 80];
  const ns = opts.ns === false ? '' : ` ${NS}`;
  return (
    `<xdr:sp${ns} ${opts.spAttrs ?? 'macro="" textlink=""'}><xdr:nvSpPr>` +
    `<xdr:cNvPr id="${opts.id ?? 2}" name="Shape"/><xdr:cNvSpPr${opts.nvExtra ?? ''}/></xdr:nvSpPr>` +
    `<xdr:spPr>${xfrm(x, y, w, h, opts.xfrmExtra)}` +
    `${opts.geom ?? '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'}${opts.fillLn ?? ''}</xdr:spPr>` +
    `${opts.style ?? DEFAULT_STYLE}${opts.txBody ?? ''}</xdr:sp>`
  );
}

function input(
  objectXml: string,
  overrides: Partial<XlsxDrawingObjectInput> = {},
): XlsxDrawingObjectInput {
  return {
    objectXml,
    drawingPartPath: 'xl/drawings/drawing1.xml',
    rels: new Map(),
    themeXml: OFFICE_THEME,
    readBytes: async () => undefined,
    width: 209,
    height: 80,
    ...overrides,
  };
}

async function parse(
  objectXml: string,
  overrides: Partial<XlsxDrawingObjectInput> = {},
): Promise<SlideElement> {
  const el = await parseXlsxDrawingObject(input(objectXml, overrides));
  expect(el).not.toBeNull();
  // Sheets has no theme roles: every color must come out as literal sRGB.
  expect(JSON.stringify(el)).not.toContain('"kind":"role"');
  return el!;
}

function runs(el: SlideElement) {
  const blocks =
    el.type === 'text' ? el.data.blocks : el.type === 'shape' ? el.data.text!.blocks : [];
  return blocks.flatMap((b) => b.inlines);
}

const srgb = (value: string) => ({ kind: 'srgb', value });

describe('parseXlsxDrawingObject', () => {
  it('resolves an Excel default-styled rect from its <xdr:style> refs', async () => {
    const el = await parse(sp({ txBody: body('S1 default style') }));
    expect(el.type).toBe('shape');
    if (el.type !== 'shape') return;
    expect(el.frame).toEqual({ x: 0, y: 0, w: 209, h: 80, rotation: 0 });
    expect(el.data.kind).toBe('rect');
    expect(el.data.fill).toEqual(srgb('#4472C4'));
    expect(el.data.stroke!.color).toEqual(
      srgb(resolveColor({ kind: 'role', role: 'accent1', mods: 'shade 50000' }, OFFICE)),
    );
    expect(el.data.stroke!.color).toEqual(srgb('#2F528F'));
    // lnRef idx 2 ⇒ theme lnStyleLst[1] = 12700 EMU.
    expect(el.data.stroke!.width).toBeCloseTo(12700 / EMU);
    expect(runs(el).map((r) => r.text).join('')).toBe('S1 default style');
    expect(runs(el)[0].style.color).toEqual(srgb('#FFFFFF'));
  });

  it('keeps an explicit roundRect fill, dashed outline and run color', async () => {
    const el = await parse(
      sp({
        geom: '<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 30000"/></a:avLst></a:prstGeom>',
        fillLn:
          '<a:solidFill><a:srgbClr val="FFC000"/></a:solidFill>' +
          '<a:ln w="28575"><a:solidFill><a:srgbClr val="7F6000"/></a:solidFill><a:prstDash val="dash"/></a:ln>',
        txBody: body(
          'S2 bold red',
          '<a:rPr lang="en-US" sz="1400" b="1"><a:solidFill><a:srgbClr val="C00000"/></a:solidFill></a:rPr>',
        ),
      }),
    );
    if (el.type !== 'shape') throw new Error('expected shape');
    expect(el.data.kind).toBe('roundRect');
    expect(el.data.adjustments).toEqual([30000]);
    expect(el.data.fill).toEqual(srgb('#FFC000'));
    expect(el.data.stroke).toEqual({ color: srgb('#7F6000'), width: 3, dash: 'dash' });
    expect(runs(el)[0].style).toMatchObject({ bold: true, fontSize: 14, color: srgb('#C00000') });
  });

  it('resolves gradient stops (including theme stops) and honors <a:ln><a:noFill/>', async () => {
    const el = await parse(
      sp({
        geom: '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>',
        fillLn:
          '<a:gradFill rotWithShape="1"><a:gsLst>' +
          '<a:gs pos="0"><a:srgbClr val="5B9BD5"/></a:gs>' +
          '<a:gs pos="100000"><a:schemeClr val="accent2"><a:lumMod val="75000"/></a:schemeClr></a:gs>' +
          '</a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill><a:ln><a:noFill/></a:ln>',
      }),
    );
    if (el.type !== 'shape') throw new Error('expected shape');
    expect(el.data.kind).toBe('ellipse');
    expect(el.data.fill).toEqual({
      kind: 'gradient',
      type: 'linear',
      angle: Math.PI / 2,
      blend: 'bell',
      stops: [
        { pos: 0, color: srgb('#5B9BD5') },
        { pos: 1, color: srgb(resolveColor({ kind: 'role', role: 'accent2', lumMod: 0.75 }, OFFICE)) },
      ],
    });
    expect(el.data.stroke).toBeUndefined();
  });

  it('keeps rotation on the normalized frame', async () => {
    const el = await parse(
      sp({
        geom: '<a:prstGeom prst="rightArrow"><a:avLst/></a:prstGeom>',
        fillLn: '<a:solidFill><a:srgbClr val="70AD47"/></a:solidFill>',
        xfrmExtra: ' rot="1800000"',
      }),
      { width: 128, height: 60 },
    );
    expect(el.frame).toEqual({ x: 0, y: 0, w: 128, h: 60, rotation: Math.PI / 6 });
  });

  it('keeps flipH on the normalized frame', async () => {
    const el = await parse(
      sp({
        geom: '<a:prstGeom prst="star5"><a:avLst/></a:prstGeom>',
        xfrmExtra: ' flipH="1"',
      }),
      { width: 100, height: 100 },
    );
    if (el.type !== 'shape') throw new Error('expected shape');
    expect(el.data.kind).toBe('star5');
    expect(el.frame).toEqual({ x: 0, y: 0, w: 100, h: 100, rotation: 0, flipH: true });
  });

  it('uses the anchor box over a stale <a:xfrm>', async () => {
    const el = await parse(
      sp({ frame: [0, 0, 50, 50], geom: '<a:prstGeom prst="hexagon"><a:avLst/></a:prstGeom>' }),
      { width: 128, height: 60 },
    );
    expect(el.frame).toEqual({ x: 0, y: 0, w: 128, h: 60, rotation: 0 });
  });

  it('turns a txBox shape into a text element with literal fill / border', async () => {
    const tb =
      '<xdr:txBody><a:bodyPr wrap="square" rtlCol="0" anchor="t"/><a:lstStyle/>' +
      '<a:p><a:r><a:rPr lang="en-US" sz="1100" i="1"/><a:t>line 1</a:t></a:r></a:p>' +
      '<a:p><a:r><a:rPr lang="ko-KR" sz="1100"><a:solidFill><a:srgbClr val="0070C0"/></a:solidFill></a:rPr>' +
      '<a:t>둘째 줄</a:t></a:r></a:p></xdr:txBody>';
    const el = await parse(
      sp({
        nvExtra: ' txBox="1"',
        style: '',
        fillLn:
          '<a:solidFill><a:schemeClr val="lt1"/></a:solidFill>' +
          '<a:ln w="9525" cmpd="sng"><a:solidFill><a:schemeClr val="lt1"><a:shade val="50000"/></a:schemeClr></a:solidFill></a:ln>',
        txBody: tb,
      }),
      { width: 128, height: 80 },
    );
    if (el.type !== 'text') throw new Error('expected text');
    expect(el.frame).toEqual({ x: 0, y: 0, w: 128, h: 80, rotation: 0 });
    expect(el.data.fill).toEqual(srgb('#FFFFFF'));
    expect(el.data.stroke).toEqual({ color: srgb('#BCBCBC'), width: 1 });
    expect(el.data.blocks).toHaveLength(2);
    expect(el.data.blocks[0].inlines[0].style.italic).toBe(true);
    expect(el.data.blocks[1].inlines[0].style.color).toEqual(srgb('#0070C0'));
  });

  it('keeps a group with both children inside the anchor box', async () => {
    // Group xfrm is 200×100 at (64,280); the anchor is twice as large.
    const grp =
      `<xdr:grpSp ${NS}><xdr:nvGrpSpPr><xdr:cNvPr id="9" name="Group"/><xdr:cNvGrpSpPr/></xdr:nvGrpSpPr>` +
      `<xdr:grpSpPr><a:xfrm><a:off x="${64 * EMU}" y="${280 * EMU}"/><a:ext cx="${200 * EMU}" cy="${100 * EMU}"/>` +
      `<a:chOff x="${64 * EMU}" y="${280 * EMU}"/><a:chExt cx="${200 * EMU}" cy="${100 * EMU}"/></a:xfrm></xdr:grpSpPr>` +
      sp({
        id: 10,
        ns: false,
        frame: [74, 290, 90, 80],
        fillLn: '<a:solidFill><a:srgbClr val="7030A0"/></a:solidFill>',
        txBody: body('grp A'),
      }) +
      sp({
        id: 11,
        ns: false,
        frame: [174, 290, 80, 80],
        geom: '<a:prstGeom prst="triangle"><a:avLst/></a:prstGeom>',
      }) +
      '</xdr:grpSp>';
    const el = await parse(grp, { width: 400, height: 200 });
    if (el.type !== 'group') throw new Error('expected group');
    expect(el.frame).toEqual({ x: 0, y: 0, w: 400, h: 200, rotation: 0 });
    // Children stay in the group's own 200×100 space; the renderer scales
    // them by frame / refSize, so the whole group fills the anchor.
    expect(el.data.refSize).toEqual({ w: 200, h: 100 });
    expect(el.data.children).toHaveLength(2);
    const [a, b] = el.data.children;
    expect(a.frame).toMatchObject({ x: 10, y: 10, w: 90, h: 80 });
    expect(b.frame).toMatchObject({ x: 110, y: 10, w: 80, h: 80 });
    if (a.type !== 'shape' || b.type !== 'shape') throw new Error('expected shapes');
    expect(a.data.fill).toEqual(srgb('#7030A0'));
    expect(runs(a)[0].style.color).toEqual(srgb('#FFFFFF'));
    expect(b.data.kind).toBe('triangle');
    expect(b.data.fill).toEqual(srgb('#4472C4'));
  });

  it('parses a custGeom freeform', async () => {
    const cust =
      '<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/>' +
      '<a:pathLst><a:path w="1000" h="1000"><a:moveTo><a:pt x="0" y="1000"/></a:moveTo>' +
      '<a:lnTo><a:pt x="500" y="0"/></a:lnTo><a:lnTo><a:pt x="1000" y="1000"/></a:lnTo>' +
      '<a:close/></a:path></a:pathLst></a:custGeom>';
    const el = await parse(
      sp({ geom: cust, fillLn: '<a:solidFill><a:srgbClr val="ED7D31"/></a:solidFill>' }),
    );
    if (el.type !== 'shape') throw new Error('expected shape');
    expect(el.data.kind).toBe('freeform');
    expect(el.data.path?.commands.length).toBeGreaterThan(0);
    expect(el.data.fill).toEqual(srgb('#ED7D31'));
  });

  function cxn(opts: { xfrmExtra?: string; ln?: string } = {}): string {
    return (
      `<xdr:cxnSp ${NS} macro=""><xdr:nvCxnSpPr><xdr:cNvPr id="8" name="Connector"/><xdr:cNvCxnSpPr>` +
      '<a:stCxn id="2" idx="2"/><a:endCxn id="4" idx="0"/></xdr:cNvCxnSpPr></xdr:nvCxnSpPr>' +
      `<xdr:spPr>${xfrm(273, 100, 60, 40, opts.xfrmExtra)}` +
      '<a:prstGeom prst="straightConnector1"><a:avLst/></a:prstGeom>' +
      `${opts.ln ?? '<a:ln w="19050"><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:tailEnd type="triangle"/></a:ln>'}` +
      '</xdr:spPr><xdr:style><a:lnRef idx="1"><a:schemeClr val="accent1"/></a:lnRef>' +
      '<a:fillRef idx="0"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef>' +
      '<a:fontRef idx="minor"><a:schemeClr val="tx1"/></a:fontRef></xdr:style></xdr:cxnSp>'
    );
  }

  it('frees connector endpoints attached to shapes in other anchors', async () => {
    const el = await parse(cxn(), { width: 120, height: 80 });
    if (el.type !== 'connector') throw new Error('expected connector');
    expect(el.frame).toEqual({ x: 0, y: 0, w: 120, h: 80, rotation: 0 });
    expect(el.start).toEqual({ kind: 'free', x: 0, y: 0 });
    expect(el.end).toEqual({ kind: 'free', x: 120, y: 80 });
    expect(el.routing).toBe('straight');
    expect(el.stroke).toEqual({ color: srgb('#000000'), width: 2 });
    expect(el.arrowheads.end).toEqual({ kind: 'triangle', size: 'md', width: 'md' });
  });

  it('mirrors free connector endpoints for flipH / flipV', async () => {
    const el = await parse(cxn({ xfrmExtra: ' flipH="1"' }), { width: 120, height: 80 });
    if (el.type !== 'connector') throw new Error('expected connector');
    expect(el.start).toEqual({ kind: 'free', x: 120, y: 0 });
    expect(el.end).toEqual({ kind: 'free', x: 0, y: 80 });
    const v = await parse(cxn({ xfrmExtra: ' flipV="1"' }), { width: 120, height: 80 });
    if (v.type !== 'connector') throw new Error('expected connector');
    expect(v.start).toEqual({ kind: 'free', x: 0, y: 80 });
    expect(v.end).toEqual({ kind: 'free', x: 120, y: 0 });
  });

  it('strokes a connector from its lnRef when <a:ln> has no fill', async () => {
    const el = await parse(cxn({ ln: '<a:ln><a:tailEnd type="triangle"/></a:ln>' }));
    if (el.type !== 'connector') throw new Error('expected connector');
    expect(el.stroke!.color).toEqual(srgb('#4472C4'));
    expect(el.stroke!.width).toBeCloseTo(6350 / EMU);
  });

  it('keeps the cached text of a cell-linked (textlink) shape', async () => {
    const linked =
      '<xdr:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/>' +
      '<a:p><a:pPr algn="ctr"/><a:fld id="{A1B2C3D4-0000-4000-8000-000000000001}" type="TxLink">' +
      '<a:rPr lang="en-US" sz="1100"/><a:pPr algn="ctr"/><a:t>Linked A1</a:t></a:fld>' +
      '<a:endParaRPr lang="en-US" sz="1100"/></a:p></xdr:txBody>';
    const el = await parse(sp({ txBody: linked, spAttrs: 'macro="" textlink="$A$1"' }));
    if (el.type !== 'shape') throw new Error('expected shape');
    expect(runs(el).map((r) => r.text).join('')).toBe('Linked A1');
    expect(runs(el)[0].style.color).toEqual(srgb('#FFFFFF'));
  });

  it('resolves run hyperlinks through the drawing rels (full Type URIs)', async () => {
    const rPr =
      '<a:rPr lang="en-US"><a:hlinkClick r:id="rId3"/></a:rPr>';
    const el = await parse(sp({ txBody: body('link', rPr) }), {
      rels: new Map([
        [
          'rId3',
          {
            type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink',
            target: 'https://example.com/',
            external: true,
          },
        ],
      ]),
    });
    expect(runs(el)[0].style.href).toBe('https://example.com/');
  });

  it('returns null for a graphicFrame (chart) or a picture', async () => {
    const gf =
      `<xdr:graphicFrame ${NS} macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="3" name="Chart 2"/>` +
      '<xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>' +
      '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">' +
      '<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId1"/>' +
      '</a:graphicData></a:graphic></xdr:graphicFrame>';
    expect(await parseXlsxDrawingObject(input(gf))).toBeNull();
    const pic =
      `<xdr:pic ${NS}><xdr:nvPicPr><xdr:cNvPr id="16" name="Picture"/><xdr:cNvPicPr/></xdr:nvPicPr>` +
      '<xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>' +
      `<xdr:spPr>${xfrm(0, 0, 10, 10)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>`;
    expect(await parseXlsxDrawingObject(input(pic))).toBeNull();
  });

  it('returns null for an sp with nothing to render', async () => {
    const empty = sp({ geom: '', style: '' });
    expect(await parseXlsxDrawingObject(input(empty))).toBeNull();
  });

  it('falls back to the default Office palette without a theme part', async () => {
    const el = await parse(sp({ txBody: body('no theme') }), { themeXml: undefined });
    if (el.type !== 'shape') throw new Error('expected shape');
    expect(el.data.fill).toEqual(srgb('#4472C4'));
    // No lnStyleLst either: idx 2 ⇒ 2 × 6350 EMU.
    expect(el.data.stroke!.color).toEqual(srgb('#2F528F'));
    expect(el.data.stroke!.width).toBeCloseTo(12700 / EMU);
    expect(runs(el)[0].style.color).toEqual(srgb('#FFFFFF'));
  });

  it('reads the palette from the workbook theme', async () => {
    const custom = OFFICE_THEME.replace('<a:srgbClr val="4472C4"/>', '<a:srgbClr val="112233"/>');
    const el = await parse(sp({}), { themeXml: custom });
    if (el.type !== 'shape') throw new Error('expected shape');
    expect(el.data.fill).toEqual(srgb('#112233'));
  });

  it('keeps alpha when resolving a theme color', async () => {
    const el = await parse(
      sp({
        fillLn:
          '<a:solidFill><a:schemeClr val="accent6"><a:alpha val="50000"/></a:schemeClr></a:solidFill>',
      }),
    );
    if (el.type !== 'shape') throw new Error('expected shape');
    expect(el.data.fill).toEqual({ kind: 'srgb', value: '#70AD47', alpha: 0.5 });
  });
});
