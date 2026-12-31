// @vitest-environment jsdom

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { getWorksheetCell, type Cell, type Worksheet } from '../../src';
import { parseRef } from '../../src/model/core/coordinates';
import { recalculateGrid } from '../../src/model/worksheet/recalculate';
import { getWorksheetEntries } from '../../src/model/workbook/worksheet-grid';
import {
  importXlsxFile,
  importXlsxWorkbook,
} from '../../src/import/xlsx-importer';
import { xlsxFixture } from './xlsx-fixture';

async function buildWorkbook(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
    <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
      xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <sheets>
        <sheet name="Budget" sheetId="1" r:id="rId1"/>
        <sheet name="Ops" sheetId="2" r:id="rId2"/>
      </sheets>
    </workbook>`,
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
      <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml"/>
    </Relationships>`,
  );
  zip.file(
    'xl/sharedStrings.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
    <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <si><t>Item</t></si>
      <si><r><t>North</t></r><r><t> Team</t></r></si>
    </sst>`,
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <sheetData>
        <row r="1">
          <c r="A1" t="s"><v>0</v></c>
          <c r="B1" t="s"><v>1</v></c>
        </row>
        <row r="2">
          <c r="A2"><v>42</v></c>
          <c r="B2" t="b"><v>1</v></c>
          <c r="C2" t="str"><f>_xlfn.CONCAT(A2:A2)</f><v>42</v></c>
        </row>
        <row r="3">
          <c r="A3" t="inlineStr"><is><t>Inline</t></is></c>
          <c r="B3" t="e"><v>#DIV/0!</v></c>
        </row>
      </sheetData>
      <mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells>
    </worksheet>`,
  );
  zip.file(
    'xl/worksheets/sheet2.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <sheetData>
        <row r="1"><c r="A1" t="inlineStr"><is><t>Second sheet</t></is></c></row>
      </sheetData>
    </worksheet>`,
  );
  return zip.generateAsync({ type: 'uint8array' });
}

describe('importXlsxWorkbook', () => {
  it('converts workbook sheets into Wafflebase worksheets', async () => {
    const sheets = await importXlsxWorkbook(await buildWorkbook());

    expect(sheets).toHaveLength(2);
    expect(sheets[0].name).toBe('Budget');
    expect(sheets[0].cellCount).toBe(7);
    expect(sheets[0].rowCount).toBe(3);
    expect(sheets[0].columnCount).toBe(3);
    expect(getWorksheetCell(sheets[0].worksheet, { r: 1, c: 1 })?.v).toBe(
      'Item',
    );
    expect(getWorksheetCell(sheets[0].worksheet, { r: 1, c: 2 })?.v).toBe(
      'North Team',
    );
    expect(getWorksheetCell(sheets[0].worksheet, { r: 2, c: 1 })?.v).toBe('42');
    expect(getWorksheetCell(sheets[0].worksheet, { r: 2, c: 2 })?.v).toBe(
      'TRUE',
    );
    expect(getWorksheetCell(sheets[0].worksheet, { r: 2, c: 3 })).toEqual({
      f: '=CONCAT(A2:A2)',
      v: '42',
    });
    expect(getWorksheetCell(sheets[0].worksheet, { r: 3, c: 1 })?.v).toBe(
      'Inline',
    );
    expect(getWorksheetCell(sheets[0].worksheet, { r: 3, c: 2 })?.v).toBe(
      '#DIV/0!',
    );
    expect(sheets[0].worksheet.merges?.A1).toEqual({ rs: 1, cs: 2 });
    expect(getWorksheetCell(sheets[1].worksheet, { r: 1, c: 1 })?.v).toBe(
      'Second sheet',
    );
  });

  it('reads browser File-like objects', async () => {
    const workbook = await buildWorkbook();
    const file = {
      arrayBuffer: async () => workbook,
    };
    const sheets = await importXlsxFile(file);

    expect(sheets.map((sheet) => sheet.name).join(',')).toBe('Budget,Ops');
  });

  it('falls back to conventional worksheet paths without workbook relationships', async () => {
    const zip = new JSZip();
    zip.file(
      'xl/workbook.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheets>
          <sheet name="Fallback" sheetId="1"/>
        </sheets>
      </workbook>`,
    );
    zip.file(
      'xl/worksheets/sheet1.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1"><c r="A1"><v>1</v></c></row>
        </sheetData>
      </worksheet>`,
    );
    const workbook = await zip.generateAsync({ type: 'uint8array' });

    const sheets = await importXlsxWorkbook(workbook);

    expect(sheets).toHaveLength(1);
    expect(sheets[0].name).toBe('Fallback');
    expect(getWorksheetCell(sheets[0].worksheet, { r: 1, c: 1 })?.v).toBe('1');
  });

  it('rejects unresolved sheet relationship ids when workbook relationships exist', async () => {
    const zip = new JSZip();
    zip.file(
      'xl/workbook.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
        xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <sheets>
          <sheet name="Broken" sheetId="1" r:id="rIdMissing"/>
        </sheets>
      </workbook>`,
    );
    zip.file(
      'xl/_rels/workbook.xml.rels',
      `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rIdOther" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
      </Relationships>`,
    );
    zip.file(
      'xl/worksheets/sheet1.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1"><c r="A1"><v>wrong fallback</v></c></row>
        </sheetData>
      </worksheet>`,
    );
    const workbook = await zip.generateAsync({ type: 'uint8array' });

    await expect(importXlsxWorkbook(workbook)).rejects.toThrow(
      /unresolved worksheet relationship "rIdMissing" for sheet "Broken"/,
    );
  });

  it('rejects archives without workbook metadata', async () => {
    const zip = new JSZip();
    zip.file('xl/worksheets/sheet1.xml', '<worksheet/>');
    const workbook = await zip.generateAsync({ type: 'uint8array' });

    await expect(importXlsxWorkbook(workbook)).rejects.toThrow(
      /missing workbook metadata/,
    );
  });
});

const importRows = async (rows: Record<number, string>, tail = '') => {
  const [sheet] = await importXlsxWorkbook(await xlsxFixture({ rows, tail }));
  return sheet;
};
const cellAt = (ws: Worksheet, sref: string): Cell | undefined =>
  getWorksheetCell(ws, parseRef(sref));

describe('shared formulas', () => {
  it('gives every cell its own formula', async () => {
    const { worksheet, skippedFormulas } = await importRows({
      1: '<c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B3" si="0">_xlfn.CONCAT(A1,$A$1)</f><v>11</v></c>',
      2: '<c r="A2"><v>2</v></c><c r="B2"><f t="shared" si="0"/><v>21</v></c>',
      3: '<c r="A3"><v>3</v></c><c r="B3"><f t="shared" si="0"/></c>',
    });
    expect(cellAt(worksheet, 'B1')?.f).toBe('=CONCAT(A1,$A$1)');
    expect(cellAt(worksheet, 'B2')).toEqual({ f: '=CONCAT(A2,$A$1)', v: '21' });
    expect(cellAt(worksheet, 'B3')).toEqual({ f: '=CONCAT(A3,$A$1)' });
    expect(skippedFormulas).toBeUndefined();
  });

  it('reads a cell before its master, a reused index and own text', async () => {
    const { worksheet } = await importRows({
      1: '<c r="B1"><f t="shared" si="0"/><v>1</v></c>',
      2: '<c r="B2"><f t="shared" ref="B1:B3" si="0">A2*2</f><v>1</v></c>',
      3: '<c r="B3"><f t="shared" si="0">A3*9</f><v>1</v></c><c r="C3"><f t="shared" ref="C3:C4" si="0">A3+7</f><v>1</v></c>',
      4: '<c r="C4"><f t="shared" si="0"/><v>1</v></c>',
    });
    expect(cellAt(worksheet, 'B1')?.f).toBe('=A1*2');
    expect(cellAt(worksheet, 'B3')?.f).toBe('=A3*9');
    expect(cellAt(worksheet, 'C4')?.f).toBe('=A4+7');
  });

  it('keeps the value where there is no master, and counts it', async () => {
    const sheet = await importRows({
      1: '<c r="A1"><f t="shared" si="x"/><v>5</v></c><c r="B1"><f t="shared"/><v>6</v></c>',
      2: '<c r="A2"><f t="dataTable" ref="A2:A3" r1="B1"/><v>7</v></c>',
    });
    expect(cellAt(sheet.worksheet, 'A1')).toEqual({ v: '5' });
    expect(cellAt(sheet.worksheet, 'B1')).toEqual({ v: '6' });
    expect(cellAt(sheet.worksheet, 'A2')).toEqual({ v: '7' });
    expect(sheet.skippedFormulas).toBe(3);
  });
});

describe('array formulas', () => {
  const rows = (formula: string) => ({
    1: `<c r="A1"><v>1</v></c><c r="B1"><v>2</v></c><c r="D1"><f t="array" ref="D1:D2">${formula}</f><v>1</v></c>`,
    2: '<c r="D2"><v>2</v></c>',
  });
  const recalculated = async (ws: Worksheet) =>
    recalculateGrid(new Map(getWorksheetEntries(ws)));

  it('keeps a block the engine spills recalculable', async () => {
    const { worksheet } = await importRows(rows('TRANSPOSE(A1:B1)'));
    expect(cellAt(worksheet, 'D1')).toEqual({
      f: '=TRANSPOSE(A1:B1)',
      v: '1',
      spillRows: 2,
      spillCols: 1,
    });
    expect(cellAt(worksheet, 'D2')).toEqual({ v: '2', spillAnchor: 'D1' });
    const grid = await recalculated(worksheet);
    expect(grid.get('D1')?.v).toBe('1');
    expect(grid.get('D2')?.v).toBe('2');
  });

  it('marks the empty cells of a block too', async () => {
    const { worksheet } = await importRows({ ...rows('TRANSPOSE(A1:B1)'), 2: '' });
    expect(cellAt(worksheet, 'D2')).toEqual({ v: '', spillAnchor: 'D1' });
  });

  it('computes the matrix functions of usual sizes', async () => {
    const { worksheet } = await importRows(rows('MMULT(TRANSPOSE(A1:B1),A1:A1)'));
    expect(cellAt(worksheet, 'D1')).toMatchObject({ spillRows: 2, spillCols: 1 });
  });

  it('does not compute a result that could be huge', async () => {
    for (const formula of [
      'MMULT(A1:A10000,A1:NTP1)',
      'MMULT(A1:A10000,TRANSPOSE(A1:A10000))',
      'MUNIT(100000)',
      'MUNIT(A1*100000)',
      'MMULT(MUNIT(999),MUNIT(999))',
      'MINVERSE(MUNIT(999))',
      'TRANSPOSE(A1:A20000*TRANSPOSE(A1:A20000))',
    ]) {
      const { worksheet } = await importRows(rows(formula));
      expect(cellAt(worksheet, 'D1')).toEqual({ f: `=${formula}`, v: '1' });
    }
  });

  it('keeps the values of a block the engine would not fill', async () => {
    for (const formula of ['TRANSPOSE(A1:B1)*2', 'TRANSPOSE(Other!A1:B1)']) {
      const { worksheet } = await importRows(rows(formula));
      expect(cellAt(worksheet, 'D1')).toEqual({ f: `=${formula}`, v: '1' });
      expect(cellAt(worksheet, 'D2')).toEqual({ v: '2' });
    }
  });
});

describe('frozen panes', () => {
  const freezeOf = async (pane: string, tail = '') => {
    const { worksheet } = await importRows(
      {},
      `<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>${tail}`,
    );
    return [worksheet.frozenRows, worksheet.frozenCols];
  };

  it('reads the frozen rows and columns', async () => {
    expect(await freezeOf('<pane xSplit="2" ySplit="1" state="frozen"/>')).toEqual([1, 2]);
    expect(await freezeOf('<pane ySplit="3" state="frozenSplit"/>')).toEqual([3, 0]);
  });

  it('ignores a split and counts it cannot use', async () => {
    for (const pane of [
      '<pane xSplit="2400" ySplit="600"/>',
      '<pane xSplit="2400" ySplit="600" state="split"/>',
      '<pane xSplit="-1" ySplit="1.5" state="frozen"/>',
      '<pane xSplit="abc" ySplit="1e999" state="frozen"/>',
      '<pane ySplit="1001" state="frozen"/>',
    ]) {
      expect(await freezeOf(pane)).toEqual([0, 0]);
    }
  });

  it('does not cut a merged cell', async () => {
    expect(
      await freezeOf(
        '<pane ySplit="1" state="frozen"/>',
        '<mergeCells><mergeCell ref="A1:A3"/></mergeCells>',
      ),
    ).toEqual([3, 0]);
  });
});
