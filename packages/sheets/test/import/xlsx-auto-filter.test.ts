// @vitest-environment jsdom

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { importXlsxWorkbook } from '../../src';
import { text, xlsxFixture } from './xlsx-fixture';

/** A sheet with a header in row 1, and the rows of `hidden` hidden. */
async function read(
  filter: string,
  cells: string[],
  hidden: number[] = [],
  extra: Record<number, string> = {},
) {
  const rows: Record<number, string> = { 1: text('A1', 'Head') + text('B1', 'Other') };
  cells.forEach((cell, i) => (rows[i + 2] = cell));
  const zip = await JSZip.loadAsync(
    await xlsxFixture({ rows: { ...rows, ...extra }, tail: filter }),
  );
  const path = 'xl/worksheets/sheet1.xml';
  let xml = await zip.file(path)!.async('string');
  for (const r of hidden) xml = xml.replace(`<row r="${r}"`, `<row r="${r}" hidden="1"`);
  zip.file(path, xml);
  const [sheet] = await importXlsxWorkbook(await zip.generateAsync({ type: 'uint8array' }));
  return {
    skipped: sheet.skippedFilters ?? 0,
    filter: sheet.worksheet.filter,
    hiddenRows: sheet.worksheet.hiddenRows,
  };
}

const auto = (columns = '', ref = 'A1:B4') =>
  `<autoFilter ref="${ref}">${columns}</autoFilter>`;
const column = (criterion: string, colId: number | string = 0) =>
  `<filterColumn colId="${colId}">${criterion}</filterColumn>`;
const custom = (val: string, operator = '') =>
  `<customFilters><customFilter ${operator && `operator="${operator}"`} val="${val}"/></customFilters>`;
const Cells = [text('A2', 'Apple'), text('A3', 'Banana'), text('A4', 'Cherry')];

describe('XLSX filter import', () => {
  it('reads a filter without conditions', async () => {
    expect(await read(auto(), Cells, [3])).toEqual({
      skipped: 0,
      filter: { startRow: 1, endRow: 4, startCol: 1, endCol: 2, columns: {}, hiddenRows: [] },
      hiddenRows: [3],
    });
  });

  it('gives the filter the rows it hides', async () => {
    const { filter, hiddenRows, skipped } = await read(
      auto(column('<filters><filter val="apple"/><filter val="Cherry"/></filters>')),
      Cells,
      [3, 4, 6],
      { 6: text('A6', 'below') },
    );
    expect(skipped).toBe(0);
    expect(filter?.columns).toEqual({ '1': { op: 'in', values: ['Apple', 'Cherry'] } });
    expect(filter?.hiddenRows).toEqual([3]);
    // Row 4 passes, so it was hidden by hand.
    expect(hiddenRows).toEqual([4, 6]);
  });

  it('finds the values behind the texts Excel shows', async () => {
    const { filter } = await read(
      auto(column('<filters><filter val="1,234"/><dateGroupItem year="2024" month="1" day="1" dateTimeGrouping="day"/></filters>')),
      ['<c r="A2" s="1"><v>45292.5</v></c>', '<c r="A3" s="1"><v>45293</v></c>', text('A4', '1,234')],
      [3],
    );
    expect(filter?.columns['1'].values?.sort()).toEqual(['1,234', '2024-01-01 12:00:00']);
    expect(filter?.hiddenRows).toEqual([3]);
  });

  it('counts conditions without an equivalent and keeps their rows hidden', async () => {
    const criteria = [
      '<top10 val="1"/>',
      '<colorFilter dxfId="0"/>',
      '<iconFilter iconSet="3Arrows"/>',
      '<dynamicFilter type="aboveAverage"/>',
      '<extLst/>',
      '<filters/>',
      '<filters><dateGroupItem year="2024" dateTimeGrouping="year"/></filters>',
      custom('5', 'greaterThan'),
      custom('a*'),
      custom('*'),
      custom('*a?b*'),
      '<customFilters and="1"><customFilter val="*a*"/><customFilter val="*b*"/></customFilters>',
      '<customFilters/>',
    ];
    for (const criterion of criteria) {
      const out = await read(auto(column(criterion)), Cells, [3]);
      expect(out, criterion).toMatchObject({ skipped: 1, hiddenRows: [3] });
      expect(out.filter, criterion).toMatchObject({ columns: {}, hiddenRows: [] });
    }
  });

  it('leaves out a condition that would hide rows the file shows', async () => {
    // Nothing here reads "5 pcs", so the format behind it is unknown.
    const { filter, skipped } = await read(
      auto(column('<filters><filter val="5 pcs"/></filters>')),
      ['<c r="A2"><v>5</v></c>', '<c r="A3"><v>6</v></c>'],
      [3],
    );
    expect(skipped).toBe(1);
    expect(filter?.columns).toEqual({});
  });

  it('does not search in numbers, as Excel does not', async () => {
    const numbers = ['<c r="A2"><v>12</v></c>', text('A3', 'x1')];
    expect((await read(auto(column(custom('*1*'))), numbers, [2])).skipped).toBe(1);
  });

  it('ignores a hidden button and survives a damaged filter', async () => {
    expect(
      (await read(auto('<filterColumn colId="0" hiddenButton="1"/>'), Cells)).skipped,
    ).toBe(0);
    const blank = '<filters blank="1"/>';
    expect(
      (await read(auto(column(blank, 'x') + column(blank, 9) + column(blank) + column(blank)), Cells)),
    ).toMatchObject({ skipped: 3, filter: { columns: { '1': { op: 'isEmpty' } } } });
    for (const ref of ['', 'A:B', 'A1:B1', 'A1:A3 C1:C3']) {
      expect(await read(auto('', ref), Cells), ref).toMatchObject({
        skipped: 1,
        filter: undefined,
      });
    }
  });

  it('ignores the filter of a saved view', async () => {
    const { filter, skipped } = await read(
      `<customSheetViews><customSheetView>${auto()}</customSheetView></customSheetViews>`,
      Cells,
    );
    expect(filter).toBeUndefined();
    expect(skipped).toBe(0);
  });
});
