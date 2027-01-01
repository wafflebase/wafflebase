// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { setLocale } from '@wafflebase/core/i18n';
import { HwpxExporter } from '../../src/export/hwpx/index.js';
import { HwpImporter } from '../../src/import/hwp/index.js';
import { regionKeyAt } from '../../src/model/page-regions.js';
import { cellListLabels } from '../../src/view/layout.js';
import { webSpaceEm } from '../../src/view/word-widths.js';
import { blockTextIndents, listMarkerX } from '../../src/model/list-geometry.js';
import type { Block, BlockStyle, Document, ImageData, Inline, InlineStyle, TableCell } from '../../src/model/types.js';

// jsdom's Blob shim lacks arrayBuffer(); polyfill via FileReader.
if (typeof Blob.prototype.arrayBuffer !== 'function') {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (Blob.prototype as any).arrayBuffer = function arrayBuffer(this: Blob): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

let ids = 0;
const STYLE: BlockStyle = { alignment: 'left', lineHeight: 1.5, marginTop: 0, marginBottom: 8, textIndent: 0, marginLeft: 0 };
const run = (text: string, style: InlineStyle = {}): Inline => ({ text, style });
const block = (extra: Partial<Block>, style: Partial<BlockStyle> = {}): Block =>
  ({ id: `b${ids++}`, type: 'paragraph', inlines: [run('')], ...extra, style: { ...STYLE, ...style } });
const para = (text: string, style: InlineStyle = {}, blockStyle: Partial<BlockStyle> = {}): Block =>
  block({ inlines: [run(text, style)] }, blockStyle);
const item = (text: string, listKind: 'ordered' | 'unordered', listLevel = 0, extra: Partial<Block> = {}): Block =>
  block({ type: 'list-item', listKind, listLevel, inlines: [run(text)], ...extra });
const cell = (text: string, extra: Partial<TableCell> = {}): TableCell => ({ blocks: [para(text)], style: {}, ...extra });
const picture = (image: Partial<ImageData> = {}): Block =>
  block({ inlines: [run('\ufffc', { image: { src: 'a.png', width: 100, height: 50, ...image } })] });

const table = (extra: Partial<NonNullable<Block['tableData']>> = {}): Block => block({
  type: 'table',
  tableData: {
    columnWidths: [0.25, 0.25, 0.5],
    rowHeights: [40, 60],
    rows: [
      { cells: [cell('a', { colSpan: 2, style: { backgroundColor: '#ff0000', verticalAlign: 'middle', padding: 8 } }), cell('', { colSpan: 0 }), cell('b', { rowSpan: 2 })] },
      { cells: [cell('c', { style: { borderTop: { width: 2, color: '#0000ff', style: 'dashed' }, borderLeft: { width: 0, color: '#000000', style: 'none' } } }), cell('d'), cell('', { colSpan: 0 })] },
    ],
    ...extra,
  },
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const fetchPng = async (_src: string) => new Blob([PNG]);

async function open(doc: Document | Block[], fetcher: (url: string) => Promise<Blob> = fetchPng) {
  const { blob, report } = await HwpxExporter.export(Array.isArray(doc) ? { blocks: doc } : doc, fetcher);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const zip = await JSZip.loadAsync(bytes);
  const xml = async (path: string) => {
    const parsed = new DOMParser().parseFromString(await zip.file(path)!.async('string'), 'application/xml');
    expect(parsed.getElementsByTagName('parsererror')).toHaveLength(0);
    return parsed;
  };
  return { bytes, zip, report, xml, header: await xml('Contents/header.xml'), section: await xml('Contents/section0.xml') };
}
const all = (root: globalThis.Document | Element, name: string) => [...root.getElementsByTagName(name)];
const children = (element: Element) => [...element.children].map((child) => child.tagName);
const num = (element: Element, name: string) => Number(element.getAttribute(name));

async function reimport(doc: Document | Block[], fetcher = fetchPng) {
  const { blob } = await HwpxExporter.export(Array.isArray(doc) ? { blocks: doc } : doc, fetcher);
  return HwpImporter.import(await blob.arrayBuffer(), { imageUploader: async () => 'uploaded' });
}
const text = (b: Block) => b.inlines.map((inline) => inline.text).join('');

/** Everything a reader follows by number must be there, once, and counted. */
function assertReferences(header: globalThis.Document, section: globalThis.Document) {
  const idsOf = (name: string) => all(header, name).map((e) => e.getAttribute('id'));
  const known: Record<string, Set<string | null>> = {};
  for (const [name, base] of [
    ['hh:charPr', 0], ['hh:paraPr', 0], ['hh:tabPr', 0], ['hh:style', 0], ['hh:borderFill', 1], ['hh:numbering', 1], ['hh:bullet', 1],
  ] as const) {
    const list = idsOf(name);
    expect(list, name).toEqual(list.map((_, i) => String(i + base)));
    known[name] = new Set(list);
  }
  const NONE = '4294967295';
  const check = (attribute: string, target: string) => {
    for (const root of [header, section]) {
      for (const e of [...root.querySelectorAll('*')]) {
        const value = e.getAttribute(attribute);
        if (value !== null && value !== NONE) expect(known[target], `${e.tagName}@${attribute}=${value}`).toContain(value);
      }
    }
  };
  check('charPrIDRef', 'hh:charPr');
  check('paraPrIDRef', 'hh:paraPr');
  check('styleIDRef', 'hh:style');
  check('nextStyleIDRef', 'hh:style');
  check('borderFillIDRef', 'hh:borderFill');
  check('tabPrIDRef', 'hh:tabPr');
  check('outlineShapeIDRef', 'hh:numbering');
  for (const heading of all(header, 'hh:heading')) {
    const type = heading.getAttribute('type');
    if (type === 'NUMBER') expect(known['hh:numbering']).toContain(heading.getAttribute('idRef'));
    if (type === 'BULLET') expect(known['hh:bullet']).toContain(heading.getAttribute('idRef'));
  }
  for (const list of [...header.querySelectorAll('[itemCnt]')]) expect(num(list, 'itemCnt'), list.tagName).toBe(list.children.length);
  const faces = all(header, 'hh:fontface');
  expect(faces.map((face) => face.getAttribute('lang'))).toEqual(['HANGUL', 'LATIN', 'HANJA', 'JAPANESE', 'OTHER', 'SYMBOL', 'USER']);
  for (const face of faces) {
    const fonts = all(face, 'hh:font');
    expect(num(face, 'fontCnt')).toBe(fonts.length);
    expect(fonts.map((font) => font.getAttribute('id'))).toEqual(fonts.map((_, i) => String(i)));
  }
  for (const ref of all(header, 'hh:fontRef')) {
    for (const { value } of [...ref.attributes]) expect(Number(value)).toBeLessThan(num(faces[0], 'fontCnt'));
  }
  for (const name of ['hp:p', 'hp:tbl', 'hp:pic']) {
    const list = all(section, name).map((e) => e.getAttribute('id'));
    expect(new Set(list).size, name).toBe(list.length);
  }
}

describe('what an import from Hangul has', () => {
  const HANGUL = { hangulWidths: true, spacingOverflow: true, authoredMarginTop: true, authoredMarginBottom: true };

  it('keeps a pitch below the font size, the mark of a paragraph and hidden empty lines', async () => {
    const { document: doc } = await reimport([
      para('close', { fontSize: 10 }, { ...HANGUL, lineHeightPt: 7 }),
      para('mark', { fontSize: 10 }, { ...HANGUL, markFontSize: 20 }),
      para('', { fontSize: 10 }, { ...HANGUL, hideAtPageTop: true }),
    ]);
    expect(doc.blocks[0].style.lineHeightPt).toBe(7);
    expect(doc.blocks[1].style.markFontSize).toBe(20);
    expect(doc.blocks[2].style.hideAtPageTop).toBe(true);
  });

  it('keeps how far the next line comes up over a table', async () => {
    const table = (marginBottom: number) => block({
      type: 'table', inlines: [], tableData: { rows: [{ cells: [cell('x')] }], columnWidths: [1], keepTogether: true, cellLayout: 'hwp' },
    }, { ...HANGUL, marginBottom });
    const bottom = async (px: number) => (await reimport([table(px), para('after')])).document.blocks[0].style.marginBottom;
    expect(await bottom(-4)).toBeCloseTo(-4, 0);
    expect(await bottom(6)).toBeCloseTo(6, 0);
  });
});

const everything = (): Document => ({
  blocks: [
    block({ type: 'title', inlines: [run('Title')] }),
    block({ type: 'subtitle', inlines: [run('Subtitle')] }),
    block({ type: 'heading', headingLevel: 2, inlines: [run('Heading')] }),
    para('Styled 가나다', { bold: true, italic: true, underline: true, strikethrough: true, backgroundColor: '#ffff00' }),
    item('one', 'ordered'), item('two', 'ordered'), item('dot', 'unordered'), item('nine', 'ordered', 8),
    para('tabs\tand\nbreaks', {}, { tabStops: [{ pos: 100, align: 'right', leader: 'dot' }] }),
    block({ inlines: [run('see '), run('site', { href: 'https://example.com/?a=1&b=2' })] }),
    block({ type: 'horizontal-rule' }),
    block({
      type: 'table',
      tableData: {
        columnWidths: [0.25, 0.75],
        rows: [
          { cells: [cell('merged', { colSpan: 2 }), cell('', { colSpan: 0 })], repeatHeader: true },
          { cells: [cell('left'), { blocks: [block({ type: 'table', tableData: { columnWidths: [1], rows: [{ cells: [cell('inner')] }] } }), para('after')], style: {} }] },
        ],
      },
    }),
    picture(),
    block({ type: 'page-break' }),
    para('last'),
  ],
  header: { blocks: [para('head')], marginFromEdge: 48 },
  footer: { blocks: [block({ inlines: [run('page '), run('#', { pageNumber: true })] })], marginFromEdge: 48 },
});

describe('HWPX package', () => {
  it('starts with a stored mimetype and lists its parts in order', async () => {
    const { bytes, zip, xml } = await open(everything());
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint16(8, true)).toBe(0); // stored
    expect(new TextDecoder().decode(bytes.slice(30, 38 + 19))).toBe('mimetypeapplication/hwp+zip');
    expect(Object.keys(zip.files)).toEqual([
      'mimetype', 'version.xml', 'META-INF/container.xml', 'META-INF/manifest.xml', 'Contents/content.hpf',
      'Contents/header.xml', 'Contents/section0.xml', 'BinData/image1.png', 'settings.xml',
    ]);
    expect((await xml('version.xml')).documentElement.getAttribute('tagetApplication')).toBe('WORDPROCESSOR');
    const root = all(await xml('META-INF/container.xml'), 'ocf:rootfile')[0];
    expect(zip.file(root.getAttribute('full-path')!)).not.toBeNull();
    const hpf = await xml('Contents/content.hpf');
    const items = all(hpf, 'opf:item');
    for (const part of items) expect(zip.file(part.getAttribute('href')!), part.getAttribute('href')!).not.toBeNull();
    const manifest = items.map((part) => part.getAttribute('id'));
    expect(all(hpf, 'opf:itemref').map((ref) => ref.getAttribute('idref'))).toEqual(['header', 'section0']);
    expect(manifest).toEqual(expect.arrayContaining(['header', 'section0', 'settings', 'image1']));
    await xml('settings.xml');
    await xml('META-INF/manifest.xml');
  });

  it('keeps every reference and count consistent', async () => {
    const { header, section, report } = await open(everything());
    assertReferences(header, section);
    expect(report.notices()).toEqual([]);
  });

  it('orders the parts of the header, a character shape and a paragraph shape as OWPML does', async () => {
    const { header } = await open(everything());
    expect(children(header.documentElement)).toEqual([
      'hh:beginNum', 'hh:refList', 'hh:compatibleDocument', 'hh:docOption', 'hh:trackchageConfig',
    ]);
    expect(children(all(header, 'hh:refList')[0])).toEqual([
      'hh:fontfaces', 'hh:borderFills', 'hh:charProperties', 'hh:tabProperties', 'hh:numberings', 'hh:bullets', 'hh:paraProperties', 'hh:styles',
    ]);
    const styled = all(header, 'hh:charPr').find((e) => ['hh:italic', 'hh:bold'].every((name) => all(e, name).length))!;
    expect(children(styled)).toEqual([
      'hh:fontRef', 'hh:ratio', 'hh:spacing', 'hh:relSz', 'hh:offset', 'hh:italic', 'hh:bold', 'hh:underline', 'hh:strikeout', 'hh:outline', 'hh:shadow',
    ]);
    expect(children(all(header, 'hh:paraPr')[0])).toEqual([
      'hh:align', 'hh:heading', 'hh:breakSetting', 'hh:autoSpacing', 'hp:switch', 'hh:border',
    ]);
    for (const numbering of all(header, 'hh:numbering')) expect(numbering.children).toHaveLength(10);
  });

  it('keeps where Korean lines break', async () => {
    const blocks = [para('가나다', {}, { breakCjk: true }), para('가나다')];
    const { header, section } = await open(blocks);
    const units = all(section, 'hp:p').map((p) => {
      const shape = all(header, 'hh:paraPr').find((e) => e.getAttribute('id') === p.getAttribute('paraPrIDRef'))!;
      return all(shape, 'hh:breakSetting')[0].getAttribute('breakNonLatinWord');
    });
    expect(units).toEqual(['KEEP_WORD', 'BREAK_WORD']);
    const { document } = await reimport(blocks);
    expect(document.blocks.map((b) => b.style.breakCjk)).toEqual([true, undefined]);
  });

  it('keeps the Latin break unit, fixed-width spaces and boxed numbers', async () => {
    const boxed = '1.\u2007가 3\u20DE 20\u20DE 21\u20DE';
    const blocks = [para(boxed, {}, { breakLatin: true }), para('나')];
    const { section } = await open(blocks);
    expect(all(section, 'hp:fwSpace')).toHaveLength(1);
    // Hangul has a character for 0 to 9, and two that it joins for 10 to 99.
    expect(section.documentElement.textContent).toContain('\u{F02B3} \u{F02BB}\u{F02C3} \u{F02BB}\u{F02C4}');
    expect((await open([para('51\u20DD 7\u20DD 151\u20DD')])).section.documentElement.textContent)
      .toContain('\u{F028D}\u{F0293} \u{F028F} 151\u20DD');
    // The end of a longer number is none of them.
    expect((await open([para('123\u20DE')])).section.documentElement.textContent).toContain('123\u20DE');
    const { document } = await reimport(blocks);
    expect(document.blocks.map((b) => b.style.breakLatin)).toEqual([true, undefined]);
    expect(text(document.blocks[0])).toBe(boxed);
    // Filling in a form asked for whole words.
    const filled = await reimport([para('나 120,000', {}, { breakLatin: true, keepWords: true })]);
    expect(filled.document.blocks[0].style.breakLatin).toBeUndefined();
  });

  it('keeps the minimum space and the right margin', async () => {
    const { document } = await reimport([para('가', {}, { spaceSqueeze: 25, marginRight: 20 }), para('가')]);
    expect(document.blocks.map((b) => b.style.spaceSqueeze)).toEqual([25, undefined]);
    expect(document.blocks.map((b) => b.style.marginRight)).toEqual([20, undefined]);
  });

  it('shares equal shapes', async () => {
    const one = await open([para('a')]);
    const many = await open(Array.from({ length: 20 }, () => para('a')));
    for (const name of ['hh:charPr', 'hh:paraPr', 'hh:borderFill', 'hh:tabPr']) {
      expect(all(many.header, name)).toHaveLength(all(one.header, name).length);
    }
  });

  it('writes a document without blocks as one empty paragraph', async () => {
    const { header, section } = await open([]);
    assertReferences(header, section);
    expect(all(section, 'hp:p')).toHaveLength(1);
    expect(all(section, 'hp:secPr')).toHaveLength(1);
  });

  it('escapes markup and drops what XML cannot hold', async () => {
    const { section } = await open([para('<a> & "b"\u0000\u0008\ud800x\ufffe😀')]);
    expect(all(section, 'hp:t').map((t) => t.textContent)).toContain('<a> & "b"x😀');
  });
});

describe('HWPX round trip', () => {
  /** What a reader sees, without the ids and the markers a style leaves. */
  const look = (blocks: Block[]): unknown => blocks.map(({ type, style, inlines, headingLevel, listKind, listLevel, tableData }) => ({
    type, style, inlines, headingLevel, listKind, listLevel,
    table: tableData && { ...tableData, rows: tableData.rows.map((row) => row.cells.map((c) => ({ ...c, blocks: look(c.blocks) }))) },
  }));

  it('settles after one trip: exporting what was imported changes nothing', async () => {
    const once = (await reimport(everything())).document;
    const twice = (await reimport(once)).document;
    expect(look(twice.blocks)).toEqual(look(once.blocks));
    expect(twice.pageSetup).toEqual(once.pageSetup);
  });

  it('keeps list items where they were', async () => {
    const blocks = [item('a', 'ordered'), item('b', 'unordered', 2)];
    const { document } = await reimport(blocks);
    document.blocks.forEach((b, i) => {
      expect(listMarkerX(b)).toBeCloseTo(listMarkerX(blocks[i]), 1);
      // The file only says where the marker is; Hangul puts the text after it.
      const moved = blockTextIndents(b).marginLeft - blockTextIndents(blocks[i]).marginLeft;
      expect(Math.abs(moved)).toBeLessThan(2);
    });
  });
});

describe('HWPX page', () => {
  const section = async (doc: Partial<Document>) => (await open({ blocks: [para('x')], ...doc })).section;

  it('writes the section properties first, in order', async () => {
    const [secPr] = all(await section({}), 'hp:secPr');
    const first = secPr.parentElement!;
    expect(first.tagName).toBe('hp:run');
    expect(children(first)).toEqual(['hp:secPr', 'hp:ctrl']);
    expect(first.parentElement!.firstElementChild).toBe(first);
    expect(children(secPr)).toEqual([
      'hp:grid', 'hp:startNum', 'hp:visibility', 'hp:lineNumberShape', 'hp:pagePr', 'hp:footNotePr', 'hp:endNotePr',
      'hp:pageBorderFill', 'hp:pageBorderFill', 'hp:pageBorderFill',
    ]);
  });

  it('gives sizes in HWPUNIT and keeps a landscape sheet upright', async () => {
    const pageSetup = (orientation: 'portrait' | 'landscape') => ({
      paperSize: { name: 'A4', width: 794, height: 1123 }, orientation, margins: { top: 96, bottom: 72, left: 48, right: 24 },
    });
    const [portrait] = all(await section({ pageSetup: pageSetup('portrait') }), 'hp:pagePr');
    expect([portrait.getAttribute('landscape'), num(portrait, 'width'), num(portrait, 'height')]).toEqual(['WIDELY', 59528, 84188]);
    const [margin] = all(portrait, 'hp:margin');
    expect(['top', 'header', 'bottom', 'footer', 'left', 'right'].map((side) => num(margin, side))).toEqual([7200, 0, 5400, 0, 3600, 1778]);
    // The text is as wide as on our sheet of 794 px, which is 22 units wider.
    expect(59528 - 3600 - 1778).toBe((794 - 48 - 24) * 75);
    const [landscape] = all(await section({ pageSetup: pageSetup('landscape') }), 'hp:pagePr');
    expect([landscape.getAttribute('landscape'), num(landscape, 'width'), num(landscape, 'height')]).toEqual(['NARROWLY', 59528, 84188]);
  });

  it('splits the margin into the edge and the band of the header', async () => {
    const [margin] = all(await section({ header: { blocks: [para('h')], marginFromEdge: 40 } }), 'hp:margin');
    expect([num(margin, 'top'), num(margin, 'header')]).toEqual([3000, 4200]);
  });

  it('takes the band from the headers it writes', async () => {
    const doc = {
      header: { blocks: [para('h')], marginFromEdge: 48 },
      firstHeader: { blocks: [para('')], marginFromEdge: 20 },
      evenHeader: { blocks: [para('')], marginFromEdge: 10 },
    };
    const { document } = await reimport({ blocks: [para('x')], ...doc });
    expect(document.header!.marginFromEdge).toBe(48);
  });

  it('assigns headers to odd and even pages, and hides an empty first one', async () => {
    const region = (value: string) => ({ blocks: [para(value)], marginFromEdge: 48 });
    const { section: xml, report } = await open({
      blocks: [para('x')], header: region('odd'), evenHeader: region('even'), firstHeader: region(''), footer: region('f'), firstFooter: region('first'),
    });
    expect(all(xml, 'hp:header').map((h) => [h.getAttribute('applyPageType'), h.textContent])).toEqual([['ODD', 'odd'], ['EVEN', 'even']]);
    expect(all(xml, 'hp:footer').map((h) => h.getAttribute('applyPageType'))).toEqual(['BOTH']);
    const [visibility] = all(xml, 'hp:visibility');
    expect([num(visibility, 'hideFirstHeader'), num(visibility, 'hideFirstFooter')]).toEqual([1, 0]);
    expect(report.notices()).toEqual([{ kind: 'firstPageRegions', count: 1 }]);
  });

  it('leaves even pages bare for an empty even header, as the editor does', async () => {
    const region = (value: string) => ({ blocks: [para(value)], marginFromEdge: 48 });
    const doc = { blocks: [para('x')], header: region('odd'), evenHeader: region('') };
    expect(regionKeyAt(doc, 'header', 1)).toBe('evenHeader');
    const { section: xml } = await open(doc);
    expect(all(xml, 'hp:header').map((h) => h.getAttribute('applyPageType'))).toEqual(['ODD']);
  });

  it('reads the headers of even pages and a bare first page back', async () => {
    const region = (value: string) => ({ blocks: [para(value)], marginFromEdge: 48 });
    const { document } = await reimport({
      blocks: [para('x')], header: region('odd'), evenHeader: region('even'), firstHeader: region(''), footer: region('f'), evenFooter: region(''),
    });
    const texts = (key: 'header' | 'evenHeader' | 'firstHeader' | 'footer' | 'evenFooter') => document[key]!.blocks.map(text);
    expect([texts('header'), texts('evenHeader'), texts('firstHeader'), texts('footer'), texts('evenFooter')])
      .toEqual([['odd'], ['even'], [''], ['f'], ['']]);
    expect(document.firstFooter).toBeUndefined();
  });

  it('names the faces of the text around symbols for them', async () => {
    const symbol = para('\u279c', { fontFamily: 'Noto Sans Symbols 2', hangulFaces: '맑은 고딕|맑은 고딕|맑은 고딕|맑은 고딕' }, { hangulWidths: true });
    const { document } = await reimport([symbol]);
    expect(document.blocks[0].inlines[0].style).toMatchObject(symbol.inlines[0].style);
  });

  it('round-trips page setup, headers, footers and page numbers', async () => {
    const pageSetup = { paperSize: { name: 'A4', width: 794, height: 1123 }, orientation: 'landscape' as const, margins: { top: 96, bottom: 72, left: 48, right: 24 } };
    const { document } = await reimport({ ...everything(), pageSetup });
    expect(document.pageSetup!.orientation).toBe('landscape');
    expect(document.pageSetup!.paperSize).toMatchObject({ width: 794, height: 1123 });
    expect(document.pageSetup!.margins).toEqual(pageSetup.margins);
    expect(document.header!.marginFromEdge).toBe(48);
    expect(text(document.header!.blocks[0])).toBe('head');
    expect(document.footer!.blocks[0].inlines.some((inline) => inline.style.pageNumber)).toBe(true);
  });

  it('puts a page break on the paragraph after it, and keeps blank pages', async () => {
    const br = () => block({ type: 'page-break' });
    const breaks = async (blocks: Block[]) =>
      all((await open(blocks)).section, 'hp:p').map((p) => [p.textContent, p.getAttribute('pageBreak')]);
    expect(await breaks([para('a'), br(), para('b')])).toEqual([['a', '0'], ['b', '1']]);
    expect(await breaks([para('a'), br(), br(), para('b')])).toEqual([['a', '0'], ['', '1'], ['b', '1']]);
    expect(await breaks([br()])).toEqual([['', '0'], ['', '1']]);
    const { document } = await reimport([para('a'), br(), para('b')]);
    expect(document.blocks.map((b) => b.type)).toEqual(['paragraph', 'page-break', 'paragraph']);
  });
});

describe('HWPX text', () => {
  const shapeOf = async (style: InlineStyle) => {
    const { header, section } = await open([para('x', style)]);
    const ref = all(section, 'hp:run').at(-1)!.getAttribute('charPrIDRef');
    return all(header, 'hh:charPr').find((e) => e.getAttribute('id') === ref)!;
  };

  it('writes heights in 1/100 pt, colours as #RRGGBB and spacing as a percentage', async () => {
    const shape = await shapeOf({ fontSize: 10.5, color: '#ff0000', backgroundColor: '#00ff00', letterSpacing: -1.05, charScale: 0.9 });
    expect(num(shape, 'height')).toBe(1050);
    expect([shape.getAttribute('textColor'), shape.getAttribute('shadeColor')]).toEqual(['#FF0000', '#00FF00']);
    expect(num(all(shape, 'hh:ratio')[0], 'latin')).toBe(90);
    expect(num(all(shape, 'hh:spacing')[0], 'hangul')).toBe(-10);
  });

  it('names dotted and dashed lines as Hangul draws them', async () => {
    const underline = async (underlineStyle: InlineStyle['underlineStyle']) =>
      all(await shapeOf({ underline: true, underlineStyle }), 'hh:underline')[0].getAttribute('shape');
    expect(await underline('dotted')).toBe('DASH');
    expect(await underline('dashed')).toBe('DOT');
    expect(await underline('double')).toBe('DOUBLE_SLIM');
  });

  it('round-trips run formatting', async () => {
    const style: InlineStyle = {
      fontFamily: 'Roboto', fontSize: 14, bold: true, italic: true, underline: true, strikethrough: true, color: '#123456', backgroundColor: '#ffff00',
    };
    const { document } = await reimport([block({
      inlines: [run('a', style), run('b', { superscript: true }), run('c', { subscript: true }), run('d', { fontSize: 10, letterSpacing: 1 })],
    })]);
    const [a, b, c, d] = document.blocks[0].inlines;
    expect({ ...a.style, color: String(a.style.color).toLowerCase(), backgroundColor: String(a.style.backgroundColor).toLowerCase() }).toMatchObject(style);
    expect(a.style.wordSpacing).toBeUndefined();
    expect(b.style.superscript).toBe(true);
    expect(c.style.subscript).toBe(true);
    expect(d.style.letterSpacing).toBeCloseTo(1);
  });

  it('gives back the faces an HWP import named, and the letter spacing without their widths', async () => {
    const hangulFaces = 'Noto Serif KR|휴먼명조|HCI Poppy|한양신명조|+';
    // 1.05 em a syllable at 자간 -10 %: 1.05 × 0.9 - 1.
    const source = para('가 1', { fontFamily: 'Noto Serif KR', fontSize: 10, bold: true, letterSpacing: -0.55, hangulFaces }, { hangulWidths: true });
    const { header, section } = await open([source]);
    const ref = all(section, 'hp:run').at(-1)!.getAttribute('charPrIDRef');
    const shape = all(header, 'hh:charPr').find((e) => e.getAttribute('id') === ref)!;
    expect(num(all(shape, 'hh:spacing')[0], 'hangul')).toBe(-10);
    const { style } = (await reimport([source])).document.blocks[0].inlines[0];
    expect(style).toMatchObject({ fontFamily: 'Noto Serif KR', hangulFaces, letterSpacing: -0.55 });
    // 한양견고딕 is painted bold for its weight, and is not bold in the file.
    const heavy = { fontFamily: 'Gothic A1', fontSize: 10, bold: true, hangulFaces: 'Gothic A1|한양견고딕|한양견고딕|한양중고딕' };
    expect(all(await shapeOf(heavy), 'hh:bold')).toHaveLength(0);
    expect(all(await shapeOf({ ...heavy, hangulFaces: `${heavy.hangulFaces}|+` }), 'hh:bold')).toHaveLength(1);
    // Not for a run given another font since.
    const other = await shapeOf({ fontFamily: 'Arial', fontSize: 10, letterSpacing: -1, hangulFaces });
    expect(num(all(other, 'hh:spacing')[0], 'hangul')).toBe(-10);
  });

  it('keeps the kind of space of a run with letter spacing', async () => {
    const source = [para('a b', { fontFamily: 'Arial', fontSize: 10, letterSpacing: 1 })];
    const once = (await reimport(source)).document;
    const twice = (await reimport(once)).document;
    expect(once.blocks[0].inlines[0].style.wordSpacing).toBe(-0.75);
    expect(twice.blocks[0].inlines[0].style.wordSpacing).toBe(-0.75);
    // Half-em spaces of the importer stay half an em.
    const half = [para('a b', { fontFamily: 'Arial', fontSize: 10, letterSpacing: 1, wordSpacing: 2 })];
    expect((await reimport(half)).document.blocks[0].inlines[0].style.wordSpacing).toBe(2);
  });

  it('tells apart the spaces of an older import, solved against 0.25 em for 맑은 고딕', async () => {
    const fontSpaces = async (em: number, percent: number) => {
      const letterSpacing = percent / 10;
      const wordSpacing = 10 * (em * (1 + percent / 100) - 0.25) - letterSpacing;
      const shape = await shapeOf({ fontFamily: '맑은 고딕', fontSize: 10, letterSpacing, wordSpacing });
      return num(shape, 'useFontSpace');
    };
    for (const percent of [-50, -40, -10, 0, 10, 40]) {
      expect(await fontSpaces(0.5, percent), `half em at ${percent} %`).toBe(0);
      expect(await fontSpaces(0.25, percent), `own space at ${percent} %`).toBe(1);
    }
  });

  it('solves the spaces of a hangulWidths paragraph also where they need no spacing of their own', async () => {
    // 맑은 고딕 at 장평 125 %, 자간 37 %: half an em is the letter spacing over its own space.
    const { header, section } = await open([
      para('x', { fontFamily: '맑은 고딕', fontSize: 10, charScale: 1.25, letterSpacing: 3.7 }, { hangulWidths: true }),
    ]);
    const ref = all(section, 'hp:run').at(-1)!.getAttribute('charPrIDRef');
    expect(num(all(header, 'hh:charPr').find((e) => e.getAttribute('id') === ref)!, 'useFontSpace')).toBe(0);
  });

  it('solves the spaces of a hangulWidths paragraph against the faces kept by name', async () => {
    const fontSpaces = async (own: number, em: number, percent: number, fontFamily: string) => {
      const letterSpacing = percent / 10;
      const wordSpacing = 10 * (em * (1 + percent / 100) - own) - letterSpacing;
      const { header, section } = await open([
        para('x', { fontFamily, fontSize: 10, letterSpacing, wordSpacing }, { hangulWidths: true }),
      ]);
      const ref = all(section, 'hp:run').at(-1)!.getAttribute('charPrIDRef');
      return num(all(header, 'hh:charPr').find((e) => e.getAttribute('id') === ref)!, 'useFontSpace');
    };
    for (const [face, own] of [['돋움', 0.333], ['맑은 고딕', 0.352]] as const) {
      // Against 0.25 em the half em at −40 % and below would read as the font's own.
      for (const percent of [-50, -40, -10, 10, 40]) {
        expect(await fontSpaces(own, 0.5, percent, face), `${face} half em at ${percent} %`).toBe(0);
        expect(await fontSpaces(own, own, percent, face), `${face} own space at ${percent} %`).toBe(1);
      }
    }
  });

  it('round-trips tabs, line breaks and links', async () => {
    const { document } = await reimport([
      block({ inlines: [run('a\tb\nc\u00a0d')] }),
      block({ inlines: [run('go '), run('here', { href: 'https://example.com/x?a=1;b=2&c' }), run(' now')] }),
    ]);
    expect(text(document.blocks[0])).toBe('a\tb\nc\u00a0d');
    expect(document.blocks[1].inlines.map(({ text: t, style }) => [t, style.href])).toEqual([
      ['go ', undefined], ['here', 'https://example.com/x?a=1;b=2&c'], [' now', undefined],
    ]);
  });

  it('drops a link that is no address, and says so', async () => {
    const { section, report } = await open([para('x', { href: 'javascript:alert(1)' })]);
    expect(all(section, 'hp:fieldBegin')).toHaveLength(0);
    expect(section.documentElement.textContent).toBe('x');
    expect(report.linksDropped).toBe(1);
  });

  it('pairs every field', async () => {
    const link = (t: string) => run(t, { href: 'https://example.com' });
    const { section } = await open([block({ inlines: [link('a'), { ...link('b'), style: { ...link('b').style, bold: true } }] }), block({ inlines: [link('c')] })]);
    const begins = all(section, 'hp:fieldBegin').map((e) => e.getAttribute('id'));
    expect(begins).toHaveLength(2);
    expect(all(section, 'hp:fieldEnd').map((e) => e.getAttribute('beginIDRef'))).toEqual(begins);
    for (const parameters of all(section, 'hp:parameters')) expect(num(parameters, 'cnt')).toBe(parameters.children.length);
  });

  it('writes capitals as they look, and reports them', async () => {
    const { section, report } = await open([para('abc', { caps: 'all' })]);
    expect(section.documentElement.textContent).toBe('ABC');
    expect(report.textEffects).toBe(1);
  });
});

describe('HWPX paragraphs', () => {
  const shapeOf = async (b: Block) => {
    const { header, section } = await open([b]);
    const ref = all(section, 'hp:p')[0].getAttribute('paraPrIDRef');
    return all(header, 'hh:paraPr').find((e) => e.getAttribute('id') === ref)!;
  };

  it('names distributed text apart from justified', async () => {
    const align = async (style: Partial<BlockStyle>) =>
      all(await shapeOf(para('x', {}, { alignment: 'justify', ...style })), 'hh:align')[0].getAttribute('horizontal');
    expect(await align({ justifyKind: 'distribute' })).toBe('DISTRIBUTE');
    expect(await align({ justifyKind: 'divide' })).toBe('DISTRIBUTE_SPACE');
    expect(await align({})).toBe('JUSTIFY');
  });

  it('doubles lengths, not percentages, for readers without the physical unit', async () => {
    const shape = await shapeOf(para('x', {}, { marginLeft: 40, textIndent: 20, marginTop: 10, authoredMarginTop: true }));
    const [inCase, otherwise] = ['hp:case', 'hp:default'].map((name) => all(shape, name)[0]);
    const values = (root: Element) => ['intent', 'left', 'right', 'prev'].map((name) => num(all(root, `hc:${name}`)[0], 'value'));
    expect(values(inCase)).toEqual([1500, 3000, 0, 750]);
    expect(values(otherwise)).toEqual([3000, 6000, 0, 1500]);
    const spacing = (root: Element) => all(root, 'hh:lineSpacing')[0].getAttribute('value');
    expect(spacing(inCase)).toBe(spacing(otherwise));
  });

  it('writes exact and least pitches in points', async () => {
    const spacing = async (style: Partial<BlockStyle>) => {
      const e = all(await shapeOf(para('x', {}, style)), 'hh:lineSpacing')[0];
      return [e.getAttribute('type'), num(e, 'value')];
    };
    expect(await spacing({ lineHeightPt: 18 })).toEqual(['FIXED', 1800]);
    expect(await spacing({ minLineHeightPt: 12 })).toEqual(['AT_LEAST', 1200]);
  });

  it('round-trips alignment, indents and spacing', async () => {
    const style = { alignment: 'center' as const, marginLeft: 40, textIndent: -20, marginTop: 12, marginBottom: 16, lineHeight: 2, authoredLineHeight: true, authoredMarginTop: true, authoredMarginBottom: true };
    const { document } = await reimport([para('x', {}, style)]);
    const out = document.blocks[0].style;
    expect(out).toMatchObject({ alignment: 'center', marginLeft: 40, textIndent: -20, marginTop: 12, marginBottom: 16 });
    expect(out.lineHeight).toBeCloseTo(2, 1);
  });

  it('round-trips headings, with the styles Hangul knows', async () => {
    const blocks = ([1, 2, 3, 4, 5, 6] as const).map((headingLevel) => block({ type: 'heading', headingLevel, inlines: [run(`h${headingLevel}`)] }));
    const { header } = await open(blocks);
    expect(all(header, 'hh:style').map((s) => s.getAttribute('engName'))).toEqual([
      'Normal', 'Outline 1', 'Outline 2', 'Outline 3', 'Outline 4', 'Outline 5', 'Outline 6', 'Title', 'Subtitle',
    ]);
    // Headings are not numbered here, so the outline must not print numbers.
    expect(all(all(header, 'hh:numbering')[0], 'hh:paraHead').map((head) => head.textContent)).toEqual(Array(10).fill(''));
    const { document } = await reimport(blocks);
    expect(document.blocks.map((b) => [b.type, b.headingLevel, text(b)])).toEqual(blocks.map((b) => ['heading', b.headingLevel, text(b)]));
  });

  it('round-trips lists and their levels', async () => {
    const blocks = [item('a', 'ordered'), item('b', 'ordered', 1), item('c', 'unordered'), item('d', 'unordered', 2)];
    const { document } = await reimport(blocks);
    expect(document.blocks.map((b) => [b.type, b.listKind, b.listLevel, text(b)])).toEqual(blocks.map((b) => ['list-item', b.listKind, b.listLevel, text(b)]));
  });

  it('starts a list over with a numbering of its own', async () => {
    const { header, section } = await open([item('1', 'ordered'), item('2', 'ordered'), para('between'), item('1', 'ordered')]);
    const shapes = new Map(all(header, 'hh:paraPr').map((e) => [e.getAttribute('id'), all(e, 'hh:heading')[0].getAttribute('idRef')]));
    const [first, second, , restarted] = all(section, 'hp:p').map((p) => shapes.get(p.getAttribute('paraPrIDRef')));
    expect(first).toBe(second);
    expect(restarted).not.toBe(first);
  });

  it('round-trips a list of a cell that goes on behind a paragraph', async () => {
    const on = { marker: { numbering: 'arabicPeriod', startAt: 3 } };
    const blocks = [item('a', 'ordered'), item('b', 'ordered'), para('x'), item('c', 'ordered', 0, on), item('d', 'ordered', 0, on)];
    const { document } = await reimport([table({ columnWidths: [1], rowHeights: undefined, rows: [{ cells: [{ blocks, style: {} }] }] })]);
    const back = document.blocks.find((b) => b.tableData)!.tableData!.rows[0].cells[0].blocks;
    const labels = cellListLabels(back);
    expect(back.map((b) => (labels.get(b.id) ?? '') + text(b))).toEqual(['1.a', '2.b', 'x', '3.c', '4.d']);
  });

  it('writes a numbering scheme with its start, and reports one Hangul lacks', async () => {
    const scheme = (numbering: string, startAt?: number) => item('x', 'ordered', 0, { marker: { numbering, startAt } });
    const known = await open([scheme('romanUcParenR', 4)]);
    const head = all(all(known.header, 'hh:numbering')[1], 'hh:paraHead')[0];
    expect([head.getAttribute('numFormat'), num(head, 'start'), head.textContent]).toEqual(['ROMAN_CAPITAL', 4, '^1)']);
    expect(known.report.hasNotices()).toBe(false);
    const other = await open([scheme('hebrew2Minus'), scheme('arabicDbPeriod')]);
    expect(other.report.listMarkers).toBe(2);
    // The text around the number is the editor's even so.
    expect(all(other.header, 'hh:numbering').slice(1).map((e) => all(e, 'hh:paraHead')[0].textContent)).toEqual(['^1-', '^1．']);
  });
});

describe('HWPX tables', () => {
  it('keeps which cells hold their text on one line', async () => {
    const line = cell('', { blocks: [para('a', {}, { oneLine: true })] });
    const blocks = [table({ columnWidths: [0.5, 0.5], rowHeights: undefined, rows: [{ cells: [line, cell('b')] }] })];
    const { section } = await open(blocks);
    expect(all(section, 'hp:tc').map((tc) => all(tc, 'hp:subList')[0].getAttribute('lineWrap'))).toEqual(['SQUEEZE', 'BREAK']);
    const { document } = await reimport(blocks);
    const cells = document.blocks.find((b) => b.type === 'table')!.tableData!.rows[0].cells;
    expect(cells.map((c) => c.blocks[0].style.oneLine)).toEqual([true, undefined]);
  });

  it('keeps which paragraphs stay on one line, next to others in the cell', async () => {
    const mixed = cell('', { blocks: [para('a', {}, { oneLine: true }), para('b')] });
    const { document } = await reimport([
      para('c', {}, { oneLine: true }), para('d'), table({ columnWidths: [1], rowHeights: undefined, rows: [{ cells: [mixed] }] }),
    ]);
    expect(document.blocks.slice(0, 2).map((b) => b.style.oneLine)).toEqual([true, undefined]);
    const [{ blocks }] = document.blocks.find((b) => b.type === 'table')!.tableData!.rows[0].cells;
    expect(blocks.map((b) => b.style.oneLine)).toEqual([true, undefined]);
  });

  it('keeps the width of an imported table that runs into the padding of its cell', async () => {
    const width = async (share: number) => {
      const inner = table({ columnWidths: [share], rowHeights: undefined, cellLayout: 'hwp', rows: [{ cells: [cell('in')] }] });
      const outer = table({ columnWidths: [0.5], rowHeights: undefined, cellLayout: 'hwp', rows: [{ cells: [cell('', { blocks: [inner], style: { padding: 10 } })] }] });
      const [around, within] = all((await open([outer])).section, 'hp:sz').map((size) => num(size, 'width') / 75);
      return within / (around - 20);
    };
    expect(await width(1.01)).toBeCloseTo(1.01, 3);
    expect(await width(1.5)).toBeLessThan(1.05);
  });

  it('has next to no line for the section before a table that starts the document', async () => {
    const wide = table({ columnWidths: [1], rowHeights: undefined, keepTogether: true, cellLayout: 'hwp', rows: [{ cells: [cell('a')] }] });
    const { document } = await reimport([wide]);
    const [first] = document.blocks;
    expect(first.type).toBe('table');
    // Hangul sets what does not show on a line of its own: 1 pt high, not the 11 pt of text.
    expect(first.style.marginTop).toBeLessThan(2);
  });

  it('writes owning cells only, with sizes that add up', async () => {
    const { header, section } = await open([table()]);
    assertReferences(header, section);
    const [tbl] = all(section, 'hp:tbl');
    expect(children(tbl)).toEqual(['hp:sz', 'hp:pos', 'hp:outMargin', 'hp:inMargin', 'hp:tr', 'hp:tr']);
    const cells = all(tbl, 'hp:tc');
    expect(cells).toHaveLength(4);
    expect(children(cells[0])).toEqual(['hp:subList', 'hp:cellAddr', 'hp:cellSpan', 'hp:cellSz', 'hp:cellMargin']);
    const width = 624 * 75;
    expect(num(all(tbl, 'hp:sz')[0], 'width')).toBe(width);
    const covered = cells.reduce((sum, tc) => {
      const [span, size] = [all(tc, 'hp:cellSpan')[0], all(tc, 'hp:cellSz')[0]];
      expect(num(size, 'height')).toBe({ 1: num(all(tc, 'hp:cellAddr')[0], 'rowAddr') === 0 ? 3000 : 4500, 2: 7500 }[num(span, 'rowSpan')]);
      return sum + num(size, 'width') * num(size, 'height');
    }, 0);
    expect(covered).toBe(width * 7500);
    expect(num(all(cells[0], 'hp:cellMargin')[0], 'left')).toBe(600);
  });

  it('snaps borders to the widths Hangul has, and draws an unnamed one', async () => {
    const { header, section } = await open([table()]);
    const fillOf = (i: number) => {
      const id = all(section, 'hp:tc')[i].getAttribute('borderFillIDRef');
      return all(header, 'hh:borderFill').find((e) => e.getAttribute('id') === id)!;
    };
    const edge = (i: number, side: string) => {
      const e = all(fillOf(i), `hh:${side}Border`)[0];
      return [e.getAttribute('type'), e.getAttribute('width'), e.getAttribute('color')];
    };
    expect(edge(2, 'top')).toEqual(['DOT', '0.5 mm', '#0000FF']);
    expect(edge(2, 'left')[0]).toBe('NONE');
    expect(edge(2, 'right')).toEqual(['SOLID', '0.25 mm', '#000000']);
    expect(all(fillOf(0), 'hc:winBrush')[0].getAttribute('faceColor')).toBe('#FF0000');
  });

  it('round-trips the diagonals of a cell', async () => {
    const line = { width: 1.13, color: '#b2b2b2', style: 'solid' as const };
    const source = table();
    const [a, , b] = source.tableData!.rows[0].cells;
    a.style.borderDiagonalUp = line;
    b.style = { ...b.style, borderDiagonalUp: line, borderDiagonalDown: line };
    source.tableData!.rows[1].cells[0].style.borderDiagonalDown = { ...line, style: 'none' };
    const { document } = await reimport([source]);
    const [first, second] = document.blocks.find((x) => x.type === 'table')!.tableData!.rows;
    expect(first.cells[0].style.borderDiagonalUp).toEqual(line);
    expect(first.cells[0].style).not.toHaveProperty('borderDiagonalDown');
    expect(first.cells[2].style).toMatchObject({ borderDiagonalUp: line, borderDiagonalDown: line });
    for (const c of second.cells.slice(0, 2)) {
      expect(c.style).not.toHaveProperty('borderDiagonalUp');
      expect(c.style).not.toHaveProperty('borderDiagonalDown');
    }
  });

  it('round-trips merges, widths, heights, fills and nesting without extra paragraphs', async () => {
    const nested = table();
    nested.tableData!.rows[1].cells[1].blocks = [table(), para('tail')];
    const { document } = await reimport([para('before'), nested, para('after')]);
    expect(document.blocks.map((b) => b.type)).toEqual(['paragraph', 'table', 'paragraph']);
    const data = document.blocks[1].tableData!;
    data.columnWidths.forEach((w, i) => expect(w).toBeCloseTo([0.25, 0.25, 0.5][i], 3));
    expect(data.rowHeights!.map((h) => Math.round(h!))).toEqual([40, 60]);
    expect(data.rows[0].cells[0]).toMatchObject({ colSpan: 2 });
    expect(data.rows[0].cells[2]).toMatchObject({ rowSpan: 2 });
    expect(String(data.rows[0].cells[0].style.backgroundColor).toLowerCase()).toBe('#ff0000');
    expect(data.rows[0].cells[0].style.verticalAlign).toBe('middle');
    expect(data.rows[1].cells[0].style.borderTop).toMatchObject({ style: 'dashed' });
    expect(data.rows[1].cells[1].blocks.map((b) => b.type)).toEqual(['table', 'paragraph']);
  });

  it('round-trips the room around an imported table, and rows as low as their text', async () => {
    for (const keepTogether of [true, undefined]) {
      const source = table({ keepTogether, cellLayout: 'hwp', rowHeights: [40, undefined] });
      Object.assign(source.style, { marginTop: 4, marginBottom: 12, authoredMarginTop: true, authoredMarginBottom: true });
      const { document } = await reimport([source, para('after')]);
      const again = document.blocks.find((b) => b.type === 'table')!;
      expect(again.style).toMatchObject({ marginTop: 4, marginBottom: 12 });
      expect(again.tableData!.rowHeights).toEqual([40, undefined]);
    }
    // The editor's own tables have none, whatever their unused default says.
    const { section } = await open([table()]);
    expect(num(all(section, 'hp:outMargin')[0], 'bottom')).toBe(0);
  });

  it('round-trips a box that hangs into the bottom margin', async () => {
    const { document } = await reimport([para('above'), table({ keepTogether: true, anchorHeight: 20 }), para('below')]);
    expect(document.blocks.find((b) => b.type === 'table')!.tableData).toMatchObject({ keepTogether: true, anchorHeight: 20 });
  });

  it('round-trips a bullet and where its text starts', async () => {
    const bullet = (textIndent: number, textRoom?: number) => {
      const b = item('text', 'unordered', 0, { marker: { char: '-', marginLevel: 0, ...(textRoom && { textRoom }) } });
      Object.assign(b.style, { marginLeft: 60, textIndent });
      b.inlines[0].style = { fontSize: 12 };
      return b;
    };
    const { document } = await reimport([bullet(-16), bullet(-40, 1)]);
    const [own, hanging] = document.blocks;
    expect([own.marker, hanging.marker]).toEqual([{ char: '-', marginLevel: 0 }, { char: '-', marginLevel: 0, textRoom: 1 }]);
    for (const [b, start] of [[own, 60], [hanging, 36]] as const) {
      const { marginLeft, textIndent } = blockTextIndents(b);
      expect(marginLeft).toBeCloseTo(60, 0);
      expect(marginLeft + textIndent).toBeCloseTo(start, 0);
    }
  });

  it('round-trips lines closer than their font is high', async () => {
    const { document } = await reimport([para('가', { fontSize: 10 }, { lineHeightPt: 9 })]);
    expect(document.blocks[0].style.lineHeightPt).toBe(9);
  });

  it('keeps the width and place of a narrow table in a cell', async () => {
    for (const keepTogether of [true, undefined]) {
      const narrow = table({ columnWidths: [0.05, 0.05, 0.1], keepTogether });
      narrow.style.marginLeft = 200;
      const outer = table({ columnWidths: [1], rowHeights: undefined, rows: [{ cells: [cell('', { blocks: [narrow, para('')], style: { padding: 12 } })] }] });
      const { section } = await open([outer]);
      // A fifth of the 600 px inside the cell.
      expect(num(all(all(section, 'hp:tbl')[1], 'hp:sz')[0], 'width')).toBe(120 * 75);
      const { document } = await reimport([outer]);
      const again = document.blocks[0].tableData!.rows[0].cells[0].blocks[0];
      again.tableData!.columnWidths.forEach((w, i) => expect(w).toBeCloseTo([0.05, 0.05, 0.1][i], 3));
      expect(again.style.marginLeft).toBeCloseTo(200, 0);
    }
  });

  it('indents a table in the line by its paragraph', async () => {
    const indented = table({ keepTogether: true });
    indented.style.marginLeft = 40;
    const { header, section } = await open([indented]);
    const id = all(section, 'hp:tbl')[0].closest('p')?.getAttribute('paraPrIDRef')
      ?? all(section, 'hp:tbl')[0].parentElement!.parentElement!.getAttribute('paraPrIDRef');
    const shape = all(header, 'hh:paraPr').find((e) => e.getAttribute('id') === id)!;
    expect(all(shape, 'hc:left').map((e) => num(e, 'value'))).toContain(3000);
  });

  it('keeps margins below 0, and takes spacing below 0 off the spacing above', async () => {
    const { header } = await open([para('x', {}, { marginLeft: -20, marginRight: -40, marginTop: 10, marginBottom: -4 })]);
    const values = (tag: string) => all(header, tag).map((e) => num(e, 'value'));
    expect(values('hc:left')).toContain(-1500);
    expect(values('hc:right')).toContain(-3000);
    expect(values('hc:prev')).toContain(450);
    expect(Math.min(...values('hc:next'))).toBe(0);
  });

  it('writes header rows and row splitting, and reports mixed rules', async () => {
    const rows = (flags: object[]) => flags.map((flag) => ({ cells: [cell('x')], ...flag }));
    const attrs = async (flags: object[], extra = {}) => {
      const { section, report } = await open([table({ columnWidths: [1], rowHeights: undefined, rows: rows(flags), ...extra })]);
      const [tbl] = all(section, 'hp:tbl');
      return [tbl.getAttribute('pageBreak'), tbl.getAttribute('repeatHeader'), all(section, 'hp:tc').map((c) => num(c, 'header')), report.tableRowRules];
    };
    expect(await attrs([{ repeatHeader: true }, {}])).toEqual(['CELL', '1', [1, 0], 0]);
    expect(await attrs([{ cantSplit: true }, { cantSplit: true }])).toEqual(['TABLE', '0', [0, 0], 0]);
    expect(await attrs([{ cantSplit: true }, {}])).toEqual(['CELL', '0', [0, 0], 1]);
    expect(await attrs([{}], { keepTogether: true })).toEqual(['NONE', '0', [0], 0]);
  });
});

describe('HWPX of an imported document', () => {
  it('gives the face, spacing and spaces of Hangul back', async () => {
    // As the importer solves them, at 10 pt and 장평 100 %.
    const imported = (syllable: number, percent: number, bold?: boolean) => {
      const advance = 1 + percent / 100;
      const letterSpacing = Math.round(1000 * (syllable * advance - 1)) / 100;
      const own = webSpaceEm('Noto Serif KR', bold === true);
      const wordSpacing = Math.round(1000 * (0.5 * advance - own) - 100 * letterSpacing) / 100;
      return para('가 나', { fontFamily: 'Noto Serif KR', fontSize: 10, letterSpacing, wordSpacing, bold }, { hangulWidths: true });
    };
    const blocks = [imported(1, -5), imported(0.97, 0), imported(0.97, -8), imported(1.05, -5, true)];
    const { header, section } = await open(blocks);
    const faces = all(all(header, 'hh:fontface')[0], 'hh:font').map((e) => e.getAttribute('face'));
    const shapes = all(section, 'hp:p').map((p) => {
      const ref = all(p, 'hp:run').at(-1)!.getAttribute('charPrIDRef');
      const shape = all(header, 'hh:charPr').find((e) => e.getAttribute('id') === ref)!;
      return [faces[num(all(shape, 'hh:fontRef')[0], 'hangul')], num(all(shape, 'hh:spacing')[0], 'hangul'), num(shape, 'useFontSpace')];
    });
    expect(shapes).toEqual([['HY신명조', -5, 0], ['함초롬바탕', 0, 0], ['함초롬바탕', -8, 0], ['한양신명조', -5, 0]]);
    const { document } = await reimport(blocks);
    document.blocks.forEach((b, i) => expect(b.inlines[0].style).toMatchObject(JSON.parse(JSON.stringify(blocks[i].inlines[0].style))));
    // Text that is not from Hangul keeps the face it names.
    const plain = await open([para('가', { fontFamily: 'Noto Serif KR' })]);
    expect(all(plain.header, 'hh:font').map((e) => e.getAttribute('face'))).toContain('Noto Serif KR');
  });

  it('keeps the indents of a list item and of a line that starts in the margin', async () => {
    const own = item('one', 'unordered', 0, { marker: { marginLevel: 0 } });
    Object.assign(own.style, { marginLeft: 30, textIndent: -12 });
    const { document } = await reimport([own, para('hang', {}, { marginLeft: 0, textIndent: -12, hangulWidths: true })]);
    expect(document.blocks.map(({ style }) => [style.marginLeft, style.textIndent])).toEqual([[30, -12], [0, -12]]);
  });

  it('keeps a table that runs on into the margin as wide as it is', async () => {
    const wide = table({ columnWidths: [0.5, 0.25, 0.3], cellLayout: 'hwp' });
    const { document } = await reimport([wide]);
    document.blocks[0].tableData!.columnWidths.forEach((w, i) => expect(w).toBeCloseTo([0.5, 0.25, 0.3][i], 3));
  });

  it('keeps the height of a row without a cell of its own', async () => {
    const tall = table({
      columnWidths: [0.5, 0.5], cellLayout: 'hwp', rowHeights: [20, 35, 50],
      rows: [
        { cells: [cell('a', { rowSpan: 2 }), cell('b')] },
        { cells: [cell('', { colSpan: 0 }), cell('c', { rowSpan: 2 })] },
        { cells: [cell('d'), cell('', { colSpan: 0 })] },
      ],
    });
    const { document } = await reimport([tall]);
    expect(document.blocks[0].tableData!.rowHeights).toEqual([20, 35, 50]);
  });

  it('keeps that rows repeat, and that they do not split in a table kept together', async () => {
    const { document } = await reimport([table({
      columnWidths: [1], keepTogether: true, rowHeights: undefined,
      rows: [{ cells: [cell('head')], repeatHeader: true, cantSplit: true }, { cells: [cell('body')], cantSplit: true }],
    })]);
    const { rows, keepTogether } = document.blocks[0].tableData!;
    expect(rows.map((row) => [row.repeatHeader, row.cantSplit])).toEqual([[true, true], [undefined, true]]);
    expect(keepTogether).toBe(true);
  });

  it('gives an empty first paragraph its own look', async () => {
    const { document } = await reimport([para('', { fontSize: 6, fontFamily: '바탕' }), para('x')]);
    expect(document.blocks[0].inlines[0].style).toMatchObject({ fontSize: 6, fontFamily: '바탕' });
  });
});

describe('HWPX images', () => {
  it('orders the parts of a picture and states its size and crop', async () => {
    const { section } = await open([picture({ originalWidth: 400, originalHeight: 200, cropLeft: 0.25, alt: 'a <b>' })]);
    const [pic] = all(section, 'hp:pic');
    expect(children(pic)).toEqual([
      'hp:offset', 'hp:orgSz', 'hp:curSz', 'hp:flip', 'hp:rotationInfo', 'hp:renderingInfo', 'hp:imgRect', 'hp:imgClip', 'hp:inMargin',
      'hp:imgDim', 'hc:img', 'hp:effects', 'hp:sz', 'hp:pos', 'hp:outMargin', 'hp:shapeComment',
    ]);
    expect([num(all(pic, 'hp:sz')[0], 'width'), num(all(pic, 'hp:sz')[0], 'height')]).toEqual([7500, 3750]);
    const [clip] = all(pic, 'hp:imgClip');
    expect(['left', 'right', 'top', 'bottom'].map((side) => num(clip, side))).toEqual([7500, 30000, 0, 15000]);
    expect(all(pic, 'hp:shapeComment')[0].textContent).toBe('a <b>');
  });

  it('reads the place, layer and description of a picture back', async () => {
    const floats = [{ x: 30, y: 12, behind: true as const }, { x: -20, y: 200, fromPage: true as const }];
    const { document } = await reimport([
      picture({ alt: 'A cat\nasleep', float: floats[0] }), picture({ float: floats[1] }), picture(),
    ]);
    const images = document.blocks.map((b) => b.inlines[0].style.image!);
    expect(images.map((image) => image.float)).toEqual([...floats, undefined]);
    expect(images[0].alt).toBe('A cat\nasleep');
  });

  it('keeps the link of a picture', async () => {
    const linked = picture();
    linked.inlines[0].style.href = 'https://example.com';
    const { section } = await open([linked]);
    const [begin] = all(section, 'hp:fieldBegin');
    expect(begin.getAttribute('type')).toBe('HYPERLINK');
    expect(all(section, 'hp:pic')).toHaveLength(1);
  });

  it('keeps the pitch of a line with only a picture in it', async () => {
    const line = picture();
    Object.assign(line.style, { hangulWidths: true, lineHeight: 0.55, lineHeightPt: 21.6, authoredLineHeight: true });
    const { document } = await reimport([line]);
    expect(document.blocks[0].style.lineHeightPt).toBe(21.6);
  });

  it('names pictures as Hangul does', async () => {
    const jpeg = await open([picture()], async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])]));
    const items = all(await jpeg.xml('Contents/content.hpf'), 'opf:item');
    expect(items.map((e) => e.getAttribute('media-type'))).toContain('image/jpg');
  });

  it('fetches each source once, also in cells and headers, and reports progress', async () => {
    const fetcher = vi.fn((src: string) => fetchPng(src));
    const progress: [number, number][] = [];
    const { blob } = await HwpxExporter.export({
      blocks: [picture(), picture(), block({ type: 'table', tableData: { columnWidths: [1], rows: [{ cells: [{ blocks: [picture({ src: 'b' })], style: {} }] }] } })],
      header: { blocks: [picture({ src: 'c' })], marginFromEdge: 48 },
    }, fetcher, (done, total) => progress.push([done, total]));
    expect(fetcher.mock.calls.map(([src]) => src)).toEqual(['a.png', 'b', 'c']);
    expect(progress).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
    const { document } = await HwpImporter.import(await blob.arrayBuffer(), { imageUploader: async () => 'uploaded' });
    expect(document.blocks[0].inlines[0].style.image).toMatchObject({ src: 'uploaded', width: 100, height: 50 });
  });

  it('fails on an image that cannot be fetched unless the caller takes it', async () => {
    const fail = async () => { throw new Error('gone'); };
    await expect(HwpxExporter.export({ blocks: [picture()] }, fail)).rejects.toThrow('gone');
    await expect(HwpxExporter.export({ blocks: [picture()] })).rejects.toThrow(/imageFetcher/);
    const onError = vi.fn<(src: string, error: unknown) => void>();
    const { report } = await HwpxExporter.export({ blocks: [picture()] }, fail, undefined, onError);
    expect(onError).toHaveBeenCalledOnce();
    expect(report.notices()).toEqual([{ kind: 'imagesSkipped', count: 1 }]);
  });

  it('leaves out formats Hangul cannot open, and floats a floating picture', async () => {
    const webp = await open([picture()], async () => new Blob(['RIFF....WEBP']));
    expect(all(webp.section, 'hp:pic')).toHaveLength(0);
    expect(webp.report.unsupportedImages).toBe(1);
    const { section, report } = await open([picture({ rotation: 90, float: { x: 10, y: 20, behind: true } })]);
    const [pos] = all(section, 'hp:pos');
    expect(all(section, 'hp:pic')[0].getAttribute('textWrap')).toBe('BEHIND_TEXT');
    expect([num(pos, 'treatAsChar'), num(pos, 'horzOffset'), num(pos, 'vertOffset')]).toEqual([0, 750, 1500]);
    expect(report.notices()).toEqual([]);
  });

  it('turns a picture around the middle of its box', async () => {
    const { section } = await open([picture({ rotation: 90 })]);
    const [pic] = all(section, 'hp:pic');
    const size = (name: string) => all(pic, name).map((e) => [num(e, 'width'), num(e, 'height')])[0];
    expect([size('hp:sz'), size('hp:curSz')]).toEqual([[7500, 3750], [3750, 7500]]);
    const [info] = all(pic, 'hp:rotationInfo');
    expect(['angle', 'centerX', 'centerY'].map((name) => num(info, name))).toEqual([90, 3750, 1875]);
    const [matrix] = all(pic, 'hc:rotMatrix');
    const [e1, e2, e3, e4, e5, e6] = [1, 2, 3, 4, 5, 6].map((n) => num(matrix, `e${n}`));
    // The top left corner of the picture is at the top right of the box.
    expect([e3, e6]).toEqual([7500, 0]);
    expect([e1 * 3750 + e2 * 7500 + e3, e4 * 3750 + e5 * 7500 + e6]).toEqual([0, 3750]);
    const { document } = await reimport([picture({ rotation: 90 }), picture({ rotation: 30 })]);
    expect(document.blocks.map((b) => b.inlines[0].style.image)).toMatchObject([
      { width: 100, height: 50, rotation: 90 }, { width: 100, height: 50, rotation: 30 },
    ]);
  });
});

describe('HwpxExportReport', () => {
  afterEach(() => setLocale('en'));

  it('says what was left out, in the language of the UI', async () => {
    const { report } = await open([para('x', { href: 'file:///etc' })]);
    expect(report.summary('en')).toBe('Exported with 1 link(s) reduced to text.');
    setLocale('ko');
    expect(report.summary()).toContain('링크 1개');
    expect((await open([para('x')])).report.hasNotices()).toBe(false);
  });
});

describe('HWPX losses and defaults', () => {
  it('does not fetch pictures of a first-page header it leaves out', async () => {
    const fetcher = vi.fn(fetchPng);
    const { report, zip } = await open({
      blocks: [para('body')],
      firstHeader: { blocks: [picture()], marginFromEdge: 20 },
    } as Document, fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    expect(Object.keys(zip.files).some((name) => name.startsWith('BinData/image'))).toBe(false);
    expect(report.firstPageRegions).toBe(1);
  });

  it('counts margin changes in the body and lists notices in display order', async () => {
    const { report } = await open([
      para('a', { href: 'javascript:x' }),
      // In the middle of a page, where no section can begin.
      para('b', {}, { pageTop: 10, pageBottom: 10 }),
    ]);
    expect(report.notices().map(({ kind }) => kind)).toEqual(['pageMarginChanges', 'linksDropped']);
    expect(report.summary('en')).toBe('Exported with 1 change(s) of page margins ignored, 1 link(s) reduced to text.');
  });

  it('begins a section where the page margins change', async () => {
    const doc: Document = {
      blocks: [
        para('a', {}, { pageTop: 60, pageBottom: 70 }), block({ type: 'page-break' }),
        para('b', {}, { pageTop: 120, pageBottom: 70 }), block({ type: 'page-break' }), para('c'),
      ],
      header: { blocks: [para('head')], marginFromEdge: 40 },
    };
    const { zip, header, xml, report } = await open(doc);
    expect(Object.keys(zip.files).filter((name) => name.includes('section'))).toEqual(['Contents/section0.xml', 'Contents/section1.xml']);
    expect(header.documentElement.getAttribute('secCnt')).toBe('2');
    const hpf = await xml('Contents/content.hpf');
    expect(all(hpf, 'opf:itemref').map((e) => e.getAttribute('idref'))).toEqual(['header', 'section0', 'section1']);
    const parts = [await xml('Contents/section0.xml'), await xml('Contents/section1.xml')];
    for (const part of parts) assertReferences(header, part);
    // The header is as far from the edge in both; its band takes up the rest.
    expect(parts.map((part) => ['top', 'header', 'bottom'].map((side) => num(all(part, 'hp:margin')[0], side))))
      .toEqual([[3000, 1500, 5250], [3000, 6000, 5250]]);
    expect(parts.map((part) => all(part, 'hp:header').length)).toEqual([1, 1]);
    // The section is the break: there is no second one.
    expect(all(parts[1], 'hp:p').map((p) => num(p, 'pageBreak'))).toEqual([0, 0, 1]);
    expect(report.hasNotices()).toBe(false);

    const { document } = await reimport(doc);
    expect(document.blocks.map(({ type, style }) => [type, style.pageTop])).toEqual([
      ['paragraph', undefined], ['page-break', undefined], ['paragraph', 120], ['page-break', undefined], ['paragraph', undefined],
    ]);
    expect(document.pageSetup!.margins).toMatchObject({ top: 60, bottom: 70 });
  });

  it('counts what a header loses once, however many sections repeat it', async () => {
    const { report } = await open({
      blocks: [
        para('a', {}, { pageTop: 60, pageBottom: 70 }), block({ type: 'page-break' }), para('b', {}, { pageTop: 120, pageBottom: 70 }),
      ],
      header: { blocks: [para('head', { href: 'javascript:x' })], marginFromEdge: 40 },
    });
    expect(report.notices()).toEqual([{ kind: 'linksDropped', count: 1 }]);
  });

  it('reads a rule back as one', async () => {
    const { document } = await reimport([para('a'), block({ type: 'horizontal-rule', inlines: [] }), para('b')]);
    expect(document.blocks.map((b) => b.type)).toEqual(['paragraph', 'horizontal-rule', 'paragraph']);
  });

  it('draws a rule as a bottom border and keeps an East Asian face', async () => {
    const { header } = await open([
      block({ type: 'horizontal-rule', inlines: [] }),
      para('가', { fontFamily: 'Arial', eaFontFamily: 'Batang' }),
    ]);
    expect(all(header, 'hh:bottomBorder').map((e) => e.getAttribute('type'))).toContain('SOLID');
    expect(all(header, 'hh:font').map((e) => e.getAttribute('face'))).toEqual(expect.arrayContaining(['Arial', 'Batang']));
  });
});
