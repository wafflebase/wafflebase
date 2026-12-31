// @vitest-environment jsdom

import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWorksheet,
  exportXlsxWorkbook,
  importXlsxWorkbook,
  parseRef,
  writeWorksheetCell,
  type SheetChart,
  type SheetImage,
  type SheetShape,
  type SpreadsheetDocument,
  type Worksheet,
  type XlsxExportOptions,
} from '../../src';
import { chartPartXml } from '../../src/export/xlsx-chart';
import { DefaultCellHeight, DefaultCellWidth } from '../../src/view/layout';

vi.mock('../../src/export/xlsx-chart', () => ({ chartPartXml: vi.fn() }));

const EMU = 9525;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const WEBP = new TextEncoder().encode('RIFF0000WEBPVP8 ');

const place = { anchor: 'B2', offsetX: 3, offsetY: 4, width: 200, height: 100 };

const image = (id: string, extra: Partial<SheetImage> = {}): SheetImage => ({
  id,
  src: `/images/${id}`,
  ...place,
  originalWidth: 1,
  originalHeight: 1,
  ...extra,
});
const chart = (id: string, extra: Partial<SheetChart> = {}): SheetChart => ({
  id,
  type: 'bar',
  sourceTabId: 't0',
  sourceRange: 'A1:B2',
  ...place,
  ...extra,
});
const shape = (id: string, extra: Partial<SheetShape> = {}): SheetShape => ({
  id,
  ...place,
  element: { type: 'shape' },
  ...extra,
});
const byId = <T extends { id: string }>(...items: T[]) =>
  Object.fromEntries(items.map((item) => [item.id, item]));

/** A shape as the serializer writes one, its box where `xfrm` says. */
const sp = (xfrm = '', off = [0, 0], ext = [200, 100]) =>
  '<xdr:sp xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
  '<xdr:nvSpPr><xdr:cNvPr id="1" name="S"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr>' +
  `<a:xfrm${xfrm}><a:off x="${off[0] * EMU}" y="${off[1] * EMU}"/><a:ext cx="${ext[0] * EMU}" cy="${ext[1] * EMU}"/></a:xfrm>` +
  '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:sp>';

function book(...sheets: Array<Partial<Worksheet>>): SpreadsheetDocument {
  const doc: SpreadsheetDocument = { tabs: {}, tabOrder: [], sheets: {} };
  sheets.forEach((overrides, i) => {
    const ws = createWorksheet(overrides);
    writeWorksheetCell(ws, parseRef('A1'), { v: 'x' });
    doc.tabs[`t${i}`] = { id: `t${i}`, name: `Sheet${i + 1}`, type: 'sheet' };
    doc.tabOrder.push(`t${i}`);
    doc.sheets[`t${i}`] = ws;
  });
  return doc;
}

async function exported(doc: SpreadsheetDocument, options: XlsxExportOptions = {}) {
  const { bytes, report } = await exportXlsxWorkbook(doc, options);
  const zip = await JSZip.loadAsync(bytes);
  const read = async (path: string) => {
    const xml = await zip.file(path)!.async('string');
    const dom = new DOMParser().parseFromString(xml, 'application/xml');
    expect(dom.getElementsByTagName('parsererror')).toHaveLength(0);
    return dom;
  };
  return { bytes, report, zip, read };
}

const text = (node: Document | Element, tag: string) =>
  Array.from(node.getElementsByTagName(tag), (el) => el.textContent);
const attrs = (node: Document | Element, tag: string, name: string) =>
  Array.from(node.getElementsByTagName(tag), (el) => el.getAttribute(name));

/** The `from` marker of the only anchor, in px. */
function from(drawing: Document) {
  const at = drawing.getElementsByTagName('xdr:from')[0];
  const n = (tag: string) => Number(text(at, tag)[0]);
  return {
    col: n('xdr:col'),
    x: n('xdr:colOff') / EMU,
    row: n('xdr:row'),
    y: n('xdr:rowOff') / EMU,
  };
}

const fetchImage = async () => PNG;

describe('drawing part of an exported sheet', () => {
  beforeEach(() => {
    vi.mocked(chartPartXml).mockReset().mockReturnValue('<c:chartSpace xmlns:c="c"/>');
  });

  it('writes no part for a sheet whose objects are all left out', async () => {
    const { report, zip } = await exported(
      book({ images: byId(image('i')), shapes: byId(shape('s')) }),
    );
    expect(report).toMatchObject({ images: 1, shapes: 1, charts: 0 });
    expect(zip.file(/drawing/)).toHaveLength(0);
    expect(await zip.file('xl/worksheets/sheet1.xml')!.async('string')).not.toContain('<drawing');
  });

  it('writes images, then shapes, then charts, as the app stacks them', async () => {
    const { report, read, zip } = await exported(
      book({
        charts: byId(chart('c', { title: 'Sales', altText: 'A <bar> chart' })),
        shapes: byId(shape('s')),
        images: byId(image('i', { alt: 'A "logo"' })),
      }),
      { fetchImage, serializeShape: async () => sp(), locale: 'ko-KR' },
    );
    expect(report).toMatchObject({ images: 0, shapes: 0, charts: 0 });

    const drawing = await read('xl/drawings/drawing1.xml');
    const objects = Array.from(drawing.documentElement.children, (a) => a.children[2].nodeName);
    expect(objects).toEqual(['xdr:pic', 'xdr:sp', 'xdr:graphicFrame']);
    expect(attrs(drawing, 'xdr:cNvPr', 'id')).toEqual(['2', '3', '4']);
    expect(attrs(drawing, 'xdr:cNvPr', 'descr')).toEqual(['A "logo"', null, 'A <bar> chart']);
    expect(attrs(drawing, 'xdr:ext', 'cx')).toEqual(Array(3).fill(String(200 * EMU)));
    expect(from(drawing)).toEqual({ col: 1, x: 3, row: 1, y: 4 });

    const rels = await read('xl/drawings/_rels/drawing1.xml.rels');
    const targets = Object.fromEntries(
      Array.from(rels.documentElement.children, (r) => [r.getAttribute('Id'), r.getAttribute('Target')]),
    );
    expect(targets[attrs(drawing, 'a:blip', 'r:embed')[0]!]).toBe('../media/image1.png');
    expect(targets[attrs(drawing, 'c:chart', 'r:id')[0]!]).toBe('../charts/chart1.xml');
    expect(await zip.file('xl/media/image1.png')!.async('uint8array')).toEqual(PNG);

    const types = await zip.file('[Content_Types].xml')!.async('string');
    expect(types).toContain('PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"');
    expect(types).toContain('PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"');
    expect(types).toContain('Extension="png" ContentType="image/png"');

    const sheetRels = await read('xl/worksheets/_rels/sheet1.xml.rels');
    const id = attrs(await read('xl/worksheets/sheet1.xml'), 'drawing', 'r:id')[0];
    const rel = Array.from(sheetRels.documentElement.children).find((r) => r.getAttribute('Id') === id);
    expect(rel?.getAttribute('Target')).toBe('../drawings/drawing1.xml');
    expect(vi.mocked(chartPartXml).mock.calls[0][1]).toMatchObject({ sheetName: 'Sheet1', locale: 'ko-KR' });
  });

  it('writes no part of a chart it cannot place', async () => {
    const { report, zip } = await exported(book({ charts: byId(chart('a', { anchor: 'XFE1' })) }));
    expect(report.charts).toBe(1);
    expect(zip.file(/chart|drawing/)).toHaveLength(0);
  });

  it('leaves out a chart without a source in the file, and one that cannot be written', async () => {
    const doc = book({ charts: byId(chart('a', { sourceTabId: 'gone' }), chart('b'), chart('c')) });
    vi.mocked(chartPartXml).mockReturnValueOnce(undefined);
    const { report, zip } = await exported(doc);
    expect(report.charts).toBe(2);
    expect(zip.file(/xl\/charts\/chart/)).toHaveLength(1);
  });

  it('fetches an image once per workbook, a few at a time, and survives failures', async () => {
    let running = 0;
    let peak = 0;
    const fetched = vi.fn(async (src: string) => {
      peak = Math.max(peak, ++running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running -= 1;
      if (src === 'bad') throw new Error('404');
      return src === 'webp' ? WEBP : src === 'svg' ? new TextEncoder().encode('<svg/>') : src === 'jpeg' ? JPEG : PNG;
    });
    const many = Array.from({ length: 20 }, (_, i) => image(`m${i}`));
    const { report, read, zip } = await exported(
      book(
        { images: byId(image('a', { src: 'same' }), image('b', { src: 'same' }), image('c', { src: 'bad' }), image('d', { src: 'webp' }), image('e', { src: 'svg' }), ...many) },
        { images: byId(image('f', { src: 'same' }), image('g', { src: 'jpeg' }), image('h', { src: 'bad' })) },
      ),
      { fetchImage: fetched },
    );
    // Excel shows neither WebP nor SVG on its own.
    expect(report.images).toBe(4);
    expect(fetched).toHaveBeenCalledTimes(25);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(6);
    expect(zip.file(/xl\/media\//)).toHaveLength(22);
    const targets = (doc: Document) => attrs(doc, 'Relationship', 'Target');
    const first = targets(await read('xl/drawings/_rels/drawing1.xml.rels'));
    const second = targets(await read('xl/drawings/_rels/drawing2.xml.rels'));
    expect(first[0]).toBe(second[0]);
    expect(second[1]).toMatch(/\.jpeg$/);
  });

  describe('anchors', () => {
    const anchorOf = async (at: Partial<SheetImage>, ws: Partial<Worksheet> = {}) => {
      const { read, report } = await exported(book({ ...ws, images: byId(image('i', at)) }), { fetchImage });
      return report.images ? undefined : from(await read('xl/drawings/drawing1.xml'));
    };
    const W = DefaultCellWidth;
    const H = DefaultCellHeight;

    it('moves an offset past the anchor cell into the cell it falls in', async () => {
      expect(await anchorOf({ anchor: 'A1', offsetX: 2 * W + 5, offsetY: H })).toEqual({ col: 2, x: 5, row: 1, y: 0 });
    });

    it('goes by custom sizes and skips hidden rows and columns', async () => {
      const at = await anchorOf(
        { anchor: 'A1', offsetX: 310, offsetY: H + 1 },
        {
          colWidths: { 1: 300 },
          hiddenColumns: [2],
          hiddenRows: [2],
          filter: { startRow: 1, endRow: 9, startCol: 1, endCol: 1, columns: {}, hiddenRows: [3] },
        },
      );
      expect(at).toEqual({ col: 2, x: 10, row: 3, y: 1 });
    });

    it('keeps an object on a hidden cell it starts at', async () => {
      expect(await anchorOf({ anchor: 'B2', offsetX: 0, offsetY: 0 }, { hiddenRows: [2] })).toEqual({ col: 1, x: 0, row: 1, y: 0 });
    });

    it('moves a negative offset back, up to the edge of the sheet', async () => {
      expect(await anchorOf({ anchor: 'C2', offsetX: -10, offsetY: -999 })).toEqual({ col: 1, x: W - 10, row: 0, y: 0 });
    });

    it('leaves out what lies outside the grid of Excel or has no size', async () => {
      expect(await anchorOf({ anchor: 'XFE1' })).toBeUndefined();
      expect(await anchorOf({ anchor: 'XFD1', offsetX: W + 1 })).toBeUndefined();
      expect(await anchorOf({ anchor: 'nonsense' })).toBeUndefined();
      expect(await anchorOf({ width: NaN })).toBeUndefined();
    });
  });

  describe('shapes', () => {
    const drawn = async (xml: string | undefined, at: Partial<SheetShape> = {}) =>
      exported(book({ shapes: byId(shape('s', at)) }), { serializeShape: async () => xml });

    it('counts a shape that cannot be written, be it by an error', async () => {
      expect((await drawn(undefined)).report.shapes).toBe(1);
      const { report } = await exported(book({ shapes: byId(shape('s')) }), {
        serializeShape: async () => {
          throw new Error('no');
        },
      });
      expect(report.shapes).toBe(1);
    });

    it('keeps the ids of a group unique, with those its connectors name', async () => {
      const group =
        '<xdr:grpSp xmlns:xdr="x" xmlns:a="a"><xdr:cNvPr id="1" name="g"/><a:xfrm><a:off x="0" y="0"/><a:ext cx="9" cy="9"/></a:xfrm>' +
        '<xdr:cNvPr id="2" name="a"/><xdr:cNvPr id="3" name="c"/><a:stCxn id="2" idx="0"/></xdr:grpSp>';
      const { read } = await exported(book({ shapes: byId(shape('a'), shape('b')) }), { serializeShape: async () => group });
      const drawing = await read('xl/drawings/drawing1.xml');
      expect(attrs(drawing, 'xdr:cNvPr', 'id')).toEqual(['2', '3', '4', '5', '6', '7']);
      expect(attrs(drawing, 'a:stCxn', 'id')).toEqual(['3', '6']);
    });

    it('makes a relationship of the address of a link', async () => {
      const { read } = await drawn(
        sp().replace('<xdr:cNvPr id="1" name="S"/>', '<xdr:cNvPr id="1" name="S"><a:hlinkClick r:id="https://a.b/?c=1&amp;d=2"/></xdr:cNvPr>'),
      );
      const [rel] = Array.from((await read('xl/drawings/_rels/drawing1.xml.rels')).documentElement.children);
      expect(rel.getAttribute('Target')).toBe('https://a.b/?c=1&d=2');
      expect(rel.getAttribute('TargetMode')).toBe('External');
      expect(attrs(await read('xl/drawings/drawing1.xml'), 'a:hlinkClick', 'r:id')).toEqual([rel.getAttribute('Id')]);
    });

    it('anchors the box the serializer drew', async () => {
      const drawing = await (await drawn(sp('', [10, 5], [90, 0]))).read('xl/drawings/drawing1.xml');
      expect(from(drawing)).toMatchObject({ x: 13, y: 9 });
      const ext = drawing.getElementsByTagName('xdr:ext')[0];
      expect([ext.getAttribute('cx'), ext.getAttribute('cy')]).toEqual([String(90 * EMU), '0']);
    });

    // Numbers and Quick Look place objects by it.
    it.each([
      ['', 'an upright'],
      [' rot="5400000"', 'a turned'],
    ])('writes the place on the sheet into the xfrm (%s) of %s shape', async (rot) => {
      const ws = { colWidths: { 1: 200 }, hiddenRows: [3], shapes: byId(shape('s', { anchor: 'C10' })) };
      const { read } = await exported(book(ws), { serializeShape: async () => sp(rot) });
      const off = (await read('xl/drawings/drawing1.xml')).getElementsByTagName('a:off')[0];
      expect(Number(off.getAttribute('x')) / EMU).toBeCloseTo(200 + DefaultCellWidth + 3, 3);
      expect(Number(off.getAttribute('y')) / EMU).toBeCloseTo(8 * DefaultCellHeight + 4, 3);
    });

    it.each([0, 30, 60, 90, 134, 135, 270, -90])('comes back in its place turned by %s°', async (degrees) => {
      const at = { anchor: 'E20', offsetX: 6, offsetY: 7, width: 200, height: 100 };
      const { bytes } = await drawn(sp(` rot="${degrees * 60_000}"`), at);
      const [sheet] = await importXlsxWorkbook(bytes.buffer as ArrayBuffer, {
        parseDrawingObject: async () => ({ type: 'shape' }),
      });
      const [back] = Object.values(sheet.worksheet.shapes ?? {});
      expect(back.anchor).toBe(at.anchor);
      for (const key of ['offsetX', 'offsetY', 'width', 'height'] as const) {
        expect(back[key]).toBeCloseTo(at[key], 3);
      }
    });
  });
});
