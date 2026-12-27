// @vitest-environment jsdom
/** Picture fills, tiles and duotones: PPTX → model → PPTX → model. */
import { describe, expect, it } from 'vitest';
import { exportPptx } from '../../../src/export/pptx';
import { elementToXml, type ElementXmlCtx } from '../../../src/export/pptx/group';
import { slideToXml } from '../../../src/export/pptx/slide';
import { importPptx } from '../../../src/import/pptx';
import { readBackground } from '../../../src/import/pptx/background';
import { DEFAULT_WIDESCREEN_EMU, emuScale } from '../../../src/import/pptx/geometry';
import { ImportReport } from '../../../src/import/pptx/report';
import { parseSpTree, type SlideParseContext } from '../../../src/import/pptx/shape';
import { parseTableStyleList } from '../../../src/import/pptx/table-style';
import { parseXml } from '../../../src/import/pptx/xml';
import type { Element as El, ImageElement, ShapeElement, TableElement, TextElement } from '../../../src/model/element';
import { DEFAULT_MASTER } from '../../../src/model/master';
import type { Slide, SlidesDocument } from '../../../src/model/presentation';
import { picturesOf } from '../../../src/model/picture';
import type { PaintedColor } from '../../../src/model/theme';
import { defaultLight } from '../../../src/themes/default-light';

const NS =
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

/** Header of a 48 × 24 px PNG that states no density: half an inch wide. */
const PNG = new Uint8Array(33);
PNG.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 48, 0, 0, 0, 24]);

const rel = (target: string) => new Map([['r1', { type: 'image', target, external: false }]]);

function makeCtx(styles = ''): SlideParseContext {
  const base = {
    archive: { readText: async () => undefined, readBytes: async () => PNG, list: () => [] },
    uploadImage: async () => 'up',
    scale: emuScale(DEFAULT_WIDESCREEN_EMU),
    report: new ImportReport(),
  };
  return {
    ...base,
    slidePartPath: 'ppt/slides/slide1.xml',
    rels: rel('../media/a.png'),
    clrMap: new Map(),
    themeColors: defaultLight.colors,
    ...(styles && {
      tableStyles: parseTableStyleList(`<a:tblStyleLst ${NS}>${styles}</a:tblStyleLst>`),
      tableStyleImages: { ...base, slidePartPath: 'ppt/tableStyles.xml', rels: rel('media/b.png') },
    }),
  };
}

async function parseAll(xml: string, ctx = makeCtx()): Promise<El[]> {
  return parseSpTree(parseXml(`<p:spTree ${NS}>${xml}</p:spTree>`).documentElement, ctx);
}
const parse = async <T>(xml: string, ctx?: SlideParseContext) => (await parseAll(xml, ctx))[0] as T;

const xmlCtx: ElementXmlCtx = {
  resolveImageRId: () => 'r1',
  resolveImageSize: () => ({ w: 48, h: 24 }),
  resolvePicture: () => ({ rId: 'r1', size: { w: 48, h: 24 } }),
  connectorFrame: () => ({ x: 0, y: 0, w: 0, h: 0, rotation: 0 }),
  resolveHyperlinkRId: () => 'r9',
};
const reparse = <T>(el: El) => parse<T>(elementToXml(el, xmlCtx));

const DUO = '<a:duotone><a:schemeClr val="accent1"><a:shade val="45000"/></a:schemeClr><a:prstClr val="white"/></a:duotone>';
const duotone = {
  kind: 'duotone',
  dark: { kind: 'role', role: 'accent1', mods: 'shade 45000' },
  light: { kind: 'srgb', value: '#FFFFFF' },
};
const STRETCH = '<a:stretch><a:fillRect/></a:stretch>';
const TILE = '<a:tile tx="63500" ty="-12700" sx="50000" sy="200000" flip="xy" algn="ctr"/>';
// 48 px at 96 dpi is 457200 EMU, 72 deck px on a 1920 px slide.
const tile = { w: 36, h: 72, x: 10, y: -2, flip: 'xy', align: 'ctr' };
const blip = (mode = STRETCH, effects = '') => `<a:blipFill><a:blip r:embed="r1">${effects}</a:blip>${mode}</a:blipFill>`;

const TEXT = '<p:txBody><a:bodyPr/><a:p><a:r><a:t>Caption</a:t></a:r></a:p></p:txBody>';
const sp = (fill: string, { text = '', txBox = false, prst = 'ellipse' } = {}) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="s"/><p:cNvSpPr${txBox ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr><p:spPr>` +
  `<a:xfrm><a:off x="0" y="0"/><a:ext cx="1270000" cy="635000"/></a:xfrm><a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>${fill}</p:spPr>${text}</p:sp>`;
const picture = (more = {}) => ({ kind: 'srgb', paint: { kind: 'picture', src: 'up', ...more } });
const words = (body: { blocks: Array<{ inlines: Array<{ text: string }> }> }) => body.blocks[0].inlines[0].text;

describe('a picture fill under text', () => {
  it('stays one shape that keeps both, there and back', async () => {
    const parsed = await parseAll(sp(blip(TILE, DUO), { text: TEXT }));
    expect(parsed).toHaveLength(1);
    const s = parsed[0] as ShapeElement;
    for (const el of [s, await reparse<ShapeElement>(s)]) {
      expect(el).toMatchObject({ type: 'shape', data: { kind: 'ellipse', fill: picture({ tile, recolor: duotone }) } });
      expect(words(el.data.text!)).toBe('Caption');
    }
  });

  it('is kept on a text box too', async () => {
    const t = await parse<TextElement>(sp(blip(), { text: TEXT, txBox: true, prst: 'rect' }));
    for (const el of [t, await reparse<TextElement>(t)]) {
      expect(el).toMatchObject({ type: 'text', data: { fill: picture() } });
      expect(words(el.data)).toBe('Caption');
    }
  });

  it('leaves the text when the picture cannot be loaded', async () => {
    const ctx = { ...makeCtx(), uploadImage: undefined };
    const s = await parse<ShapeElement>(sp(blip(), { text: TEXT }), ctx);
    expect(s.data.fill).toBeUndefined();
    expect(words(s.data.text!)).toBe('Caption');
    expect(ctx.report.skippedImages).toBe(1);
  });
});

describe('<a:tile> and <a:duotone> on a shape without text', () => {
  it('make a tiled, recolored image element cut to the outline, there and back', async () => {
    const i = await parse<ImageElement>(sp(blip(TILE, DUO)));
    for (const el of [i, await reparse<ImageElement>(i)]) {
      expect(el).toMatchObject({ type: 'image', data: { src: 'up', clip: { kind: 'ellipse' }, tile, recolor: duotone } });
    }
    // PowerPoint tiles a shape's fill; a `<p:pic>` is always stretched.
    expect(elementToXml(i, xmlCtx)).toMatch(/^<p:sp>/);
  });

  it('size a tile by the part srcRect leaves, and by the density of the fill', async () => {
    const half = blip('<a:srcRect r="50000"/><a:tile/>').replace('<a:blipFill>', '<a:blipFill dpi="192">');
    const i = await parse<ImageElement>(sp(half));
    expect(i.data).toMatchObject({ crop: { x: 0, y: 0, w: 0.5, h: 1 }, tile: { w: 18, h: 18, x: 0, y: 0 } });
    expect((await reparse<ImageElement>(i)).data).toMatchObject({ crop: i.data.crop, tile: i.data.tile });
  });

  it('stretch, and report, a picture whose size cannot be read', async () => {
    const ctx = makeCtx();
    ctx.archive = { ...ctx.archive, readBytes: async () => new Uint8Array([1]) };
    const i = await parse<ImageElement>(sp(blip(TILE)), ctx);
    expect(i.data).toMatchObject({ src: 'up' });
    expect(i.data.tile).toBeUndefined();
    expect(ctx.report.picturesApproximated).toBe(1);
  });
});

describe('the fill behind a picture', () => {
  const pic = (fill: string) =>
    `<p:pic><p:nvPicPr><p:cNvPr id="2" name="p"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>${blip().replaceAll('a:blipFill', 'p:blipFill')}` +
    `<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1270000" cy="635000"/></a:xfrm><a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>${fill}</p:spPr></p:pic>`;

  it('shows through its transparent parts, there and back', async () => {
    const i = await parse<ImageElement>(pic('<a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:ln w="12700"><a:noFill/></a:ln>'));
    for (const el of [i, await reparse<ImageElement>(i)]) {
      expect(el).toMatchObject({ type: 'image', data: { src: 'up', clip: { kind: 'ellipse' }, fill: { kind: 'role', role: 'accent1' } } });
    }
  });

  it('may be a gradient or another picture, which is then exported too', async () => {
    const grad = '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"/></a:gs><a:gs pos="100000"><a:srgbClr val="0000FF"/></a:gs></a:gsLst><a:lin ang="0"/></a:gradFill>';
    const g = await parse<ImageElement>(pic(grad));
    expect((await reparse<ImageElement>(g)).data.fill).toMatchObject({ paint: { kind: 'gradient' } });
    const p = await parse<ImageElement>(pic(blip()));
    expect((await reparse<ImageElement>(p)).data.fill).toMatchObject(picture());
    expect(picturesOf([p])).toHaveLength(2);
  });

  it('is absent without one', async () => {
    expect((await parse<ImageElement>(pic('<a:noFill/>'))).data).not.toHaveProperty('fill');
    expect((await parse<ImageElement>(pic(''))).data).not.toHaveProperty('fill');
  });
});

describe('table cells', () => {
  const ID = '{11111111-2222-3333-4444-555555555555}';
  const tbl = (tcPr: string, tblPr = '') =>
    `<p:graphicFrame><p:xfrm><a:off x="0" y="0"/><a:ext cx="1270000" cy="635000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">` +
    `<a:tbl>${tblPr}<a:tblGrid><a:gridCol w="1270000"/></a:tblGrid><a:tr h="635000"><a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>Caption</a:t></a:r></a:p></a:txBody>${tcPr}</a:tc></a:tr></a:tbl>` +
    `</a:graphicData></a:graphic></p:graphicFrame>`;
  const styled = (tcStyle: string) =>
    `<a:tblStyle styleId="${ID}"><a:wholeTbl><a:tcStyle>${tcStyle}</a:tcStyle></a:wholeTbl></a:tblStyle>`;
  const tblPr = `<a:tblPr><a:tableStyleId>${ID}</a:tableStyleId></a:tblPr>`;
  const cellOf = (t: TableElement) => t.data.rows[0].cells[0];

  it('keep a picture fill of their own, there and back', async () => {
    const t = await parse<TableElement>(tbl(`<a:tcPr>${blip(TILE, `<a:alphaModFix amt="50000"/>${DUO}`)}</a:tcPr>`));
    for (const el of [t, await reparse<TableElement>(t)]) {
      expect(cellOf(el).style.fill).toMatchObject(picture({ opacity: 0.5, tile, recolor: duotone }));
      expect(words(cellOf(el).body)).toBe('Caption');
    }
  });

  it('take one from the table style, through the rels of the styles part', async () => {
    const ctx = makeCtx(styled(`<a:fill>${blip()}</a:fill>`));
    const reads: string[] = [];
    ctx.tableStyleImages!.archive = { ...ctx.archive, readBytes: async (p) => (reads.push(p), PNG) };
    const t = await parse<TableElement>(tbl('<a:tcPr/>', tblPr), ctx);
    expect(cellOf(t).style.fill).toMatchObject(picture());
    expect(reads).toContain('ppt/media/b.png');
    // The cell's own fill still wins.
    const own = await parse<TableElement>(tbl('<a:tcPr><a:noFill/></a:tcPr>', tblPr), ctx);
    expect(cellOf(own).style.fill).toBeUndefined();
  });

  it('take a theme picture behind a style fillRef, on the reference color', async () => {
    const ctx = makeCtx(styled('<a:fillRef idx="1"><a:schemeClr val="accent2"/></a:fillRef>'));
    const fills = Array.from(parseXml(`<a:x ${NS}>${blip()}</a:x>`).documentElement.childNodes) as Element[];
    ctx.fillStyles = { fills, backgrounds: [], imageCtx: { ...ctx.tableStyleImages!, slidePartPath: 'ppt/theme/theme1.xml' } };
    const t = await parse<TableElement>(tbl('<a:tcPr/>', tblPr), ctx);
    expect(cellOf(t).style.fill).toMatchObject({ kind: 'role', role: 'accent2', paint: { kind: 'picture', src: 'up' } });
  });
});

describe('backgrounds', () => {
  const slide = (background: Slide['background'], elements: El[] = []): Slide => ({
    id: 's', layoutId: 'blank', background, elements, notes: [],
  });

  it('keep a tile and a duotone, there and back', async () => {
    const ctx = makeCtx();
    const read = async (bg: string) =>
      readBackground(parseXml(`<p:bg ${NS}>${bg}</p:bg>`).documentElement, ctx.clrMap, ctx);
    const bg = (await read(`<p:bgPr>${blip(TILE, DUO)}</p:bgPr>`))!;
    expect(bg.image).toEqual({ src: 'up', tile, recolor: duotone });
    const xml = slideToXml(slide(bg), xmlCtx);
    const back = await read(/<p:bg>(.*)<\/p:bg>/.exec(xml)![1]);
    expect(back!.image).toEqual(bg.image);
  });

  const rgb = (value: string): PaintedColor => ({ kind: 'srgb', value });
  const deck = (s: Slide, extra: Partial<SlidesDocument> = {}): SlidesDocument => ({
    meta: { title: 't', themeId: defaultLight.id, masterId: 'default', pxPerPt: 2 },
    themes: [defaultLight],
    masters: [DEFAULT_MASTER],
    layouts: [],
    slides: [s],
    guides: [],
    ...extra,
  });
  const box = (id: string): ShapeElement => ({
    id, type: 'shape', frame: { x: 0, y: 0, w: 9, h: 9, rotation: 0 }, data: { kind: 'rect', fill: rgb('#00FF00') },
  });
  const trip = async (doc: SlidesDocument) => {
    const bytes = await exportPptx(doc, { fetchImage: async () => ({ bytes: PNG, mime: 'image/png' }) });
    return (await importPptx(bytes.slice().buffer as ArrayBuffer, { uploadImage: async () => 'up' })).document.slides[0];
  };

  it('keep the fill under a translucent picture, which becomes the lowest element', async () => {
    const s = await trip(deck(slide({ fill: rgb('#112233'), image: { src: 'a', opacity: 0.5 } }, [box('x')])));
    expect(s.background).toEqual({ fill: rgb('#112233') });
    expect(s.elements).toMatchObject([
      { type: 'image', frame: { x: 0, y: 0, w: 1920, h: 1080 }, data: { src: 'up', opacity: 0.5 } },
      { type: 'shape' },
    ]);
  });

  it('keep the decoration of the master above such a picture', async () => {
    const master = { ...DEFAULT_MASTER, staticElements: [{ ...box('logo'), frame: { x: 5, y: 5, w: 9, h: 9, rotation: 0 } }] };
    const s = await trip(deck(slide({ fill: rgb('#112233'), image: { src: 'a', opacity: 0.5 } }, [box('x')]), { masters: [master] }));
    expect(s.hideMasterShapes).toBe(true);
    expect(s.elements.map((e) => [e.type, e.frame.x])).toEqual([['image', 0], ['shape', 5], ['shape', 0]]);
  });

  it('do so for an inherited background too', async () => {
    const master = { ...DEFAULT_MASTER, background: { fill: rgb('#112233'), image: { src: 'a', opacity: 0.5 } } };
    const s = await trip(deck(slide({}), { masters: [master] }));
    expect(s.background).toEqual({ fill: rgb('#112233') });
    expect(s.elements).toHaveLength(1);
  });

  it('stay a plain background picture where nothing is lost', async () => {
    const cases: Array<Slide['background']> = [
      { fill: rgb('#112233'), image: { src: 'a' } },
      { fill: rgb('#FFFFFF'), image: { src: 'a', opacity: 0.5 } },
    ];
    for (const bg of cases) {
      const s = await trip(deck(slide(bg)));
      expect(s.background.image).toMatchObject({ src: 'up' });
      expect(s.elements).toHaveLength(0);
    }
  });
});

describe('a stroke', () => {
  it('never becomes a picture: a line has no such fill', () => {
    const el = { ...(({ id: 'l', type: 'shape', frame: { x: 0, y: 0, w: 9, h: 9, rotation: 0 } }) as const),
      data: { kind: 'rect' as const, stroke: { width: 1, color: { kind: 'srgb' as const, value: '#112233', paint: { kind: 'picture' as const, src: 'a' } } } } };
    expect(elementToXml(el, xmlCtx)).toContain('<a:ln w="6350"><a:solidFill><a:srgbClr val="112233"/>');
  });
});

describe('color change and black-and-white', () => {
  const blip = (effects: string) =>
    `<p:pic><p:nvPicPr><p:cNvPr id="3" name="p"/></p:nvPicPr><p:blipFill><a:blip r:embed="r1">${effects}</a:blip></p:blipFill>` +
    '<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="635000" cy="635000"/></a:xfrm></p:spPr></p:pic>';
  const white = '<a:srgbClr val="FFFFFF"/>';
  const clear = '<a:srgbClr val="FFFFFF"><a:alpha val="0"/></a:srgbClr>';

  it('keeps Set Transparent Color through a round trip', async () => {
    const xml = blip(`<a:clrChange><a:clrFrom>${white}</a:clrFrom><a:clrTo>${clear}</a:clrTo></a:clrChange>`);
    const image = await parse<ImageElement>(xml);
    expect(image.data.colorChange).toEqual({
      from: { kind: 'srgb', value: '#FFFFFF' },
      to: { kind: 'srgb', value: '#FFFFFF', alpha: 0 },
    });
    expect((await reparse<ImageElement>(image)).data.colorChange).toEqual(image.data.colorChange);
    const opaque = await parse<ImageElement>(xml.replace('<a:clrChange>', '<a:clrChange useA="0">'));
    expect(opaque.data.colorChange?.to).toEqual({ kind: 'srgb', value: '#FFFFFF' });
  });

  it('keeps biLevel, as thousandths or a percentage', async () => {
    for (const thresh of ['25000', '25%']) {
      const image = await parse<ImageElement>(blip(`<a:biLevel thresh="${thresh}"/>`));
      expect(image.data.recolor).toEqual({ kind: 'biLevel', threshold: 0.25 });
      expect((await reparse<ImageElement>(image)).data.recolor).toEqual(image.data.recolor);
    }
  });

  it('round-trips recolorings in the order they apply', async () => {
    const ctx = makeCtx();
    const xml = blip('<a:hsl hue="5400000" sat="50000" lum="-20000"/><a:clrRepl><a:srgbClr val="112233"/></a:clrRepl>' +
      '<a:fillOverlay blend="mult"><a:solidFill><a:srgbClr val="FF8000"/></a:solidFill></a:fillOverlay>' +
      '<a:alphaBiLevel thresh="50000"/><a:alphaCeiling/><a:alphaFloor/><a:alphaInv/><a:alphaRepl a="40000"/>');
    const image = await parse<ImageElement>(xml, ctx);
    expect(ctx.report.pictureEffectsDropped).toBe(0);
    expect(image.data.filters).toEqual([
      { kind: 'hsl', hue: 90, sat: 0.5, lum: -0.2 },
      { kind: 'replace', color: { kind: 'srgb', value: '#112233' } },
      { kind: 'overlay', color: { kind: 'srgb', value: '#FF8000' }, blend: 'mult' },
      { kind: 'alpha', op: 'cut', value: 0.5 },
      { kind: 'alpha', op: 'ceil' }, { kind: 'alpha', op: 'floor' }, { kind: 'alpha', op: 'invert' },
      { kind: 'alpha', op: 'set', value: 0.4 },
    ]);
    expect((await reparse<ImageElement>(image)).data.filters).toEqual(image.data.filters);
  });

  it('round-trips a blur, a paint laid over, and a mask', async () => {
    const ctx = makeCtx();
    const stops = '<a:gsLst><a:gs pos="0"><a:srgbClr val="000000"/></a:gs><a:gs pos="100000"><a:srgbClr val="FFFFFF"><a:alpha val="0"/></a:srgbClr></a:gs></a:gsLst>';
    const gradient = `<a:gradFill>${stops}<a:lin ang="0"/></a:gradFill>`;
    const image = await parse<ImageElement>(blip(
      `<a:alphaMod><a:cont type="tree"><a:fill>${gradient}</a:fill></a:cont></a:alphaMod><a:blur rad="63500" grow="1"/>` +
      `<a:fillOverlay blend="screen">${gradient}</a:fillOverlay>` +
      '<a:fillOverlay blend="over"><a:blipFill><a:blip r:embed="r1"/><a:stretch/></a:blipFill></a:fillOverlay>'), ctx);
    expect(ctx.report.pictureEffectsDropped).toBe(0);
    const paint = { kind: 'gradient', type: 'linear' };
    expect(image.data.filters).toMatchObject([
      { kind: 'alphaMod', by: [{ kind: 'fill', color: { paint } }] },
      { kind: 'blur' },
      { kind: 'overlay', blend: 'screen', color: { paint } },
      { kind: 'overlay', blend: 'over', color: { paint: { kind: 'picture', src: image.data.src } } },
    ]);
    // Whatever loads, moves or exports the pictures of a deck finds it.
    expect(picturesOf([image])).toHaveLength(2);
    expect((await reparse<ImageElement>(image)).data.filters).toEqual(image.data.filters);
  });

  it('counts the effects it leaves out', async () => {
    const both = makeCtx();
    await parse(blip('<a:alphaMod><a:cont type="sib"><a:alphaCeiling/><a:alphaFloor/></a:cont></a:alphaMod>'), both);
    expect(both.report.pictureEffectsDropped).toBe(1);
    const ctx = makeCtx();
    await parse(blip('<a:hsl hue="100"/><a:tint amt="5000"/>'), ctx);
    await parse(blip('<a:grayscl/><a:extLst/>'), ctx);
    expect(ctx.report.pictureEffectsDropped).toBe(1);
  });
});
