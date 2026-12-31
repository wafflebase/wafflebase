// @vitest-environment jsdom

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  createWorksheet,
  exportXlsxWorkbook,
  importXlsxWorkbook,
  parseRef,
  writeWorksheetCell,
  type Cell,
  type FilterCondition,
  type Worksheet,
} from '../../src';

/** A column from B2 down, filtered by `condition` with a header in B2. */
function sheet(
  cells: Array<string | Cell>,
  condition?: FilterCondition,
  hiddenRows: number[] = [],
): Worksheet {
  const ws = createWorksheet();
  ['Head', ...cells].forEach((cell, i) => {
    const value = typeof cell === 'string' ? { v: cell } : cell;
    if (value.v) writeWorksheetCell(ws, { r: i + 2, c: 2 }, value);
  });
  ws.filter = {
    startRow: 2,
    endRow: cells.length + 2,
    startCol: 1,
    endCol: 3,
    columns: condition ? { '2': condition } : {},
    hiddenRows,
  };
  return ws;
}

async function exported(ws: Worksheet, name = 'S') {
  const { bytes, report } = await exportXlsxWorkbook({
    tabs: {
      o: { id: 'o', name: 'Other', type: 'sheet' },
      t: { id: 't', name, type: 'sheet' },
    },
    tabOrder: ['o', 't'],
    sheets: { o: createWorksheet(), t: ws },
  });
  const zip = await JSZip.loadAsync(bytes);
  const read = async (path: string) =>
    new DOMParser().parseFromString(
      await zip.file(path)!.async('string'),
      'application/xml',
    );
  const dom = await read('xl/worksheets/sheet2.xml');
  return {
    bytes,
    leftOut: report.filters,
    filter: dom.querySelector('autoFilter'),
    workbook: await read('xl/workbook.xml'),
  };
}

async function roundTrip(ws: Worksheet) {
  const { bytes, leftOut } = await exported(ws);
  const [, back] = await importXlsxWorkbook(bytes);
  return {
    leftOut,
    skipped: back.skippedFilters ?? 0,
    filter: back.worksheet.filter,
    hiddenRows: back.worksheet.hiddenRows,
  };
}

const Fruits = ['Apple', 'Banana', '', 'a*b?~"<c>'];

describe('XLSX filter export', () => {
  it.each<[FilterCondition, number[]]>([
    [{ op: 'in', values: ['Apple', ''] }, [4, 6]],
    [{ op: 'in', values: ['a*b?~"<c>'] }, [3, 4, 5]],
    [{ op: 'contains', value: 'AN' }, [3, 5, 6]],
    [{ op: 'contains', value: '*b?~"<' }, [3, 4, 5]],
    [{ op: 'notContains', value: 'an' }, [4]],
    [{ op: 'equals', value: 'apple' }, [4, 5, 6]],
    [{ op: 'notEquals', value: 'apple' }, [3]],
    [{ op: 'isEmpty' }, [3, 4, 6]],
    [{ op: 'isNotEmpty' }, [5]],
  ])('brings back %j', async (condition, hidden) => {
    const ws = sheet(Fruits, condition, hidden);
    const out = await roundTrip(ws);
    expect(out).toMatchObject({ leftOut: 0, skipped: 0 });
    const expected = structuredClone(ws.filter!);
    out.filter?.columns['2'].values?.sort();
    expected.columns['2'].values?.sort();
    expect(out.filter).toEqual(expected);
    // Clearing the filter has to show them again.
    expect(out.hiddenRows).toBeUndefined();
  });

  it('writes what Excel expects', async () => {
    const { filter, workbook } = await exported(
      sheet(Fruits, { op: 'contains', value: 'a*' }),
      "It's",
    );
    expect(filter?.getAttribute('ref')).toBe('A2:C6');
    expect(filter?.querySelector('filterColumn')?.getAttribute('colId')).toBe('1');
    expect(filter?.querySelector('customFilter')?.getAttribute('val')).toBe('*a~**');
    const name = workbook.querySelector('definedName');
    expect(name?.textContent).toBe("'It''s'!$A$2:$C$6");
    expect(name?.getAttribute('name')).toBe('_xlnm._FilterDatabase');
    expect(name?.getAttribute('localSheetId')).toBe('1');
    expect(name?.getAttribute('hidden')).toBe('1');
  });

  it('writes a filter without conditions', async () => {
    const { filter, leftOut } = await exported(sheet(Fruits));
    expect(filter?.children).toHaveLength(0);
    expect(leftOut).toBe(0);
    expect((await roundTrip(sheet(Fruits))).filter?.columns).toEqual({});
  });

  it('lists values as Excel shows them', async () => {
    const cells: Cell[] = [
      { v: '1234.5', s: { nf: 'currency', cu: 'USD' } },
      { v: '0.5', s: { nf: 'percent', dp: 0 } },
      { v: '2024-02-01', s: { nf: 'date' } },
      { v: '2024-02-02 10:30:00', s: { nf: 'date' } },
      { v: '7' },
      { v: '8' },
    ];
    const condition: FilterCondition = {
      op: 'in',
      values: cells.slice(0, 5).map(({ v }) => v!),
    };
    const ws = sheet(cells, condition, [8]);
    const { filter, leftOut } = await exported(ws);
    expect(leftOut).toBe(0);
    expect(
      [...filter!.querySelectorAll('filter')].map((el) => el.getAttribute('val')),
    ).toEqual(['$1,234.50', '50%', '7']);
    expect(
      [...filter!.querySelectorAll('dateGroupItem')].map((el) =>
        [...el.attributes].map(({ value }) => value).join(' '),
      ),
    ).toEqual(['2024 2 1 day', '2024 2 2 10 30 0 second']);
    const back = await roundTrip(ws);
    expect(back.filter?.columns['2'].values?.sort()).toEqual(
      condition.values!.sort(),
    );
    expect(back.filter?.hiddenRows).toEqual([8]);
  });

  it.each<[string, Array<string | Cell>, FilterCondition]>([
    ['a search in numbers', ['12', '3'], { op: 'contains', value: '1' }],
    ['a list that tells case apart', ['Apple', 'apple'], { op: 'in', values: ['Apple'] }],
    [
      'numbers that look alike',
      [{ v: '1.001', s: { nf: 'number' } }, { v: '1.002', s: { nf: 'number' } }],
      { op: 'in', values: ['1.001'] },
    ],
    [
      'a day apart from its hours',
      [{ v: '2024-02-01', s: { nf: 'date' } }, { v: '2024-02-01 10:00:00', s: { nf: 'date' } }],
      { op: 'in', values: ['2024-02-01'] },
    ],
    [
      'a list beside a value whose text in Excel is unknown',
      [{ v: '5' }, { v: '7', s: { nf: 'currency', cu: 'ZZZ' } }],
      { op: 'in', values: ['5'] },
    ],
    [
      'one of two looks of a value',
      [{ v: '0.5' }, { v: '0.5', s: { nf: 'percent', dp: 0 } }, { v: '7', s: { nf: 'currency', cu: 'ZZZ' } }],
      { op: 'in', values: ['0.5'] },
    ],
    ['an empty list', ['a'], { op: 'in', values: [] }],
    ['a long text', ['a'], { op: 'contains', value: 'x'.repeat(300) }],
  ])('leaves out %s', async (_, cells, condition) => {
    const { filter, leftOut } = await exported(sheet(cells, condition));
    expect(leftOut).toBe(1);
    expect(filter?.children).toHaveLength(0);
  });

  it('writes a day that a cell equals', async () => {
    const ws = sheet(
      [{ v: '2024-02-01', s: { nf: 'date' } }, { v: '2024-02-02', s: { nf: 'date' } }],
      { op: 'equals', value: '2024-02-01' },
      [4],
    );
    const { filter, leftOut } = await roundTrip(ws);
    expect(leftOut).toBe(0);
    expect(filter?.columns).toEqual({ '2': { op: 'in', values: ['2024-02-01'] } });
  });

  it('stays inside the grid of Excel and survives a partial state', async () => {
    const ws = sheet(Fruits, { op: 'isEmpty' });
    ws.filter!.endCol = 20000;
    ws.filter!.columns['19000'] = { op: 'isEmpty' };
    const wide = await exported(ws);
    expect(wide.filter?.getAttribute('ref')).toBe('A2:XFD6');
    expect(wide.leftOut).toBe(1);

    const partial = sheet(Fruits);
    partial.filter = { startRow: 2, endRow: 4, startCol: 1, endCol: 2 } as Worksheet['filter'];
    expect((await exported(partial)).filter?.getAttribute('ref')).toBe('A2:B4');
    partial.filter = {} as Worksheet['filter'];
    expect(await exported(partial)).toMatchObject({ filter: null, leftOut: 1 });
    const outside = sheet(Fruits);
    outside.filter = { ...outside.filter!, startCol: 17000, endCol: 17001 };
    expect(await exported(outside)).toMatchObject({ filter: null, leftOut: 1 });
  });

  it('keeps rows hidden by hand apart', async () => {
    const ws = sheet(Fruits, { op: 'contains', value: 'a' }, [5]);
    ws.hiddenRows = [3, 20];
    const back = await roundTrip(ws);
    expect(back.filter?.hiddenRows).toEqual([5]);
    expect(back.hiddenRows).toEqual([3, 20]);
  });

  it('does not take a merged cell for a filled one', async () => {
    const ws = sheet(['x', '', 'y'], { op: 'equals', value: 'x' });
    ws.merges = { B3: { rs: 2, cs: 1 } };
    expect(parseRef('B3')).toEqual({ r: 3, c: 2 });
    expect((await exported(ws)).leftOut).toBe(1);
  });
});
