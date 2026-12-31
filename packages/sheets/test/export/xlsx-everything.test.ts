// @vitest-environment jsdom

import JSZip from 'jszip';
import { expect, it } from 'vitest';
import {
  createWorksheet,
  exportXlsxWorkbook,
  getWorksheetCell,
  importXlsxWorkbook,
  parseRef,
  writeWorksheetCell,
  type Range,
  type SpreadsheetDocument,
} from '../../src';

const range = (from: string, to: string): Range => [parseRef(from), parseRef(to)];
const Png = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  ),
  (char) => char.charCodeAt(0),
);
const Shape =
  '<xdr:sp xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" macro="" textlink="">' +
  '<xdr:nvSpPr><xdr:cNvPr id="1" name="Box"/><xdr:cNvSpPr/></xdr:nvSpPr>' +
  '<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2857500" cy="1905000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:sp>';

/** Two sheets with one of everything a drawing, a rule or a link can be. */
function workbook(): SpreadsheetDocument {
  const sheet = () => {
    const ws = createWorksheet({ frozenRows: 1 });
    const rows = [
      ['Month', 'Sales', 'Site'],
      ['Jan', '10', 'https://example.com/a'],
      ['Feb', '20', 'https://example.com/b'],
      ['Mar', '30', ''],
    ];
    rows.forEach((row, r) =>
      row.forEach((v, c) => {
        if (v) writeWorksheetCell(ws, { r: r + 1, c: c + 1 }, { v });
      }),
    );
    writeWorksheetCell(ws, parseRef('B6'), { v: '60', f: '=SUM(B2:B4)' });
    ws.dataValidations = [
      { id: 'v', kind: 'list', ranges: [range('E2', 'E9')], list: ['Open', 'Done'], showArrow: true, onInvalid: 'reject' },
    ];
    ws.conditionalFormats = [
      { id: 'c', op: 'greaterThan', value: '15', ranges: [range('B2', 'B4')], style: { bg: '#FFC7CE' } },
    ];
    ws.filter = {
      startRow: 1, endRow: 4, startCol: 1, endCol: 2, hiddenRows: [3],
      columns: { '1': { op: 'in', values: ['Jan', 'Mar'] } },
    };
    ws.comments = {
      t1: {
        id: 't1',
        anchor: { kind: 'sheet-cell', tabId: 't', rowId: (ws.rowOrder as string[])[1], colId: (ws.colOrder as string[])[0] },
        comments: [
          { id: 'a', author: { userId: '1', username: 'Ann' }, body: 'Check this', createdAt: Date.UTC(2026, 0, 2) },
          { id: 'b', author: { userId: '2', username: 'Bo' }, body: 'Done', createdAt: Date.UTC(2026, 0, 3) },
        ],
        resolved: true,
        createdAt: Date.UTC(2026, 0, 2),
      },
    };
    ws.merges = { G6: { rs: 2, cs: 2 } };
    const place = { offsetX: 4, offsetY: 5, width: 300, height: 200 };
    ws.charts = {
      c: { id: 'c', type: 'bar', title: 'Sales', sourceTabId: 't', sourceRange: 'A1:B4', anchor: 'D8', ...place },
    };
    ws.images = {
      i: { id: 'i', src: '/images/a', anchor: 'A8', ...place, originalWidth: 1, originalHeight: 1, alt: 'Logo' },
    };
    ws.shapes = { s: { id: 's', anchor: 'A20', ...place, element: { type: 'shape' } } };
    return ws;
  };
  return {
    tabs: {
      t: { id: 't', name: "Q1's data", type: 'sheet' },
      u: { id: 'u', name: 'Copy', type: 'sheet' },
    },
    tabOrder: ['t', 'u'],
    sheets: { t: sheet(), u: sheet() },
  };
}

it('takes a workbook with everything out and back in', async () => {
  const { bytes, report } = await exportXlsxWorkbook(workbook(), {
    locale: 'en-US',
    fetchImage: async () => Png,
    serializeShape: async () => Shape,
  });
  const { renamedSheets, tabs, formulaCells, emptyCellFormats, ...counts } = report;
  expect([renamedSheets, tabs, formulaCells, emptyCellFormats]).toEqual([[], [], [], false]);
  expect(Object.values(counts).every((n) => n === 0), JSON.stringify(counts)).toBe(true);

  // Everything a part refers to is there, and has a type.
  const zip = await JSZip.loadAsync(bytes);
  const types = await zip.file('[Content_Types].xml')!.async('string');
  for (const path of Object.keys(zip.files)) {
    if (path === '[Content_Types].xml' || zip.files[path].dir) continue;
    const extension = path.slice(path.lastIndexOf('.') + 1);
    expect(types.includes(`PartName="/${path}"`) || types.includes(`Extension="${extension}"`), path).toBe(true);
    if (extension !== 'rels') continue;
    const base = `/${path.replace(/_rels\/[^/]*$/, '')}`;
    const xml = await zip.file(path)!.async('string');
    for (const [rel, target] of xml.matchAll(/<Relationship [^>]*Target="([^"]*)"[^>]*>/g)) {
      if (rel.includes('TargetMode="External"')) continue;
      const resolved = new URL(target, `http://zip${base}`).pathname.slice(1);
      expect(zip.file(resolved), `${path} → ${target}`).not.toBeNull();
    }
  }

  // The order the schema wants; Excel repairs a file without it.
  const sheetXml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  const { children } = new DOMParser().parseFromString(sheetXml, 'application/xml').documentElement;
  const names = Array.from(children, (el) => el.localName);
  expect(names.slice(names.indexOf('sheetData'))).toEqual([
    'sheetData', 'autoFilter', 'mergeCells', 'conditionalFormatting',
    'dataValidations', 'hyperlinks', 'drawing', 'legacyDrawing',
  ]);

  const imported = await importXlsxWorkbook(bytes, {
    uploadImage: async () => '/images/new',
    parseDrawingObject: async () => ({ type: 'shape' }),
  });
  expect(imported.map((s) => s.name)).toEqual(["Q1's data", 'Copy']);
  for (const { worksheet: ws, ...rest } of imported) {
    expect(Object.keys(rest).filter((key) => key.startsWith('skipped'))).toEqual([]);
    expect(ws.frozenRows).toBe(1);
    expect(getWorksheetCell(ws, parseRef('B6'))).toMatchObject({ f: '=SUM(B2:B4)', v: '60' });
    expect(ws.dataValidations).toMatchObject([{ kind: 'list', list: ['Open', 'Done'], onInvalid: 'reject' }]);
    expect(ws.conditionalFormats).toMatchObject([{ op: 'greaterThan', value: '15' }]);
    expect(ws.filter).toMatchObject({ startRow: 1, endRow: 4, hiddenRows: [3], columns: { '1': { op: 'in', values: ['Jan', 'Mar'] } } });
    expect(ws.hiddenRows ?? []).toEqual([]);
    const threads = Object.values(ws.comments!);
    expect(threads).toMatchObject([
      { resolved: true, comments: [{ body: 'Check this', author: { username: 'Ann' } }, { body: 'Done', author: { username: 'Bo' } }] },
    ]);
    expect(Object.values(ws.charts!)).toMatchObject([
      { type: 'bar', title: 'Sales', sourceTabId: 'tab-1', anchor: 'D8', offsetX: 4, offsetY: 5, width: 300, height: 200 },
    ]);
    expect(Object.values(ws.images!)).toMatchObject([{ src: '/images/new', alt: 'Logo', anchor: 'A8', width: 300 }]);
    expect(Object.values(ws.shapes!)).toMatchObject([{ anchor: 'A20', width: 300, height: 200 }]);
  }
});
