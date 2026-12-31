// @vitest-environment jsdom

import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import {
  createWorksheet,
  exportXlsxWorkbook,
  getWorksheetCell,
  importXlsxWorkbook,
  makeWorksheetSparse,
  parseRef,
  resolveWorksheetCellStyle,
  writeWorksheetCell,
  type Cell,
  type SpreadsheetDocument,
  type Worksheet,
} from '../../src';
import { FunctionCatalog } from '../../src/formula/function-catalog';
import { toXlsxSheetNames } from '../../src/export/xlsx-exporter';
import { toXlsxFormula } from '../../src/export/xlsx-formula';
import { toXlsxSerial } from '../../src/export/xlsx-value';

function sheet(
  cells: Record<string, Cell | string>,
  overrides: Partial<Worksheet> = {},
): Worksheet {
  const ws = createWorksheet(overrides);
  for (const [sref, cell] of Object.entries(cells)) {
    writeWorksheetCell(
      ws,
      parseRef(sref),
      typeof cell === 'string' ? { v: cell } : cell,
    );
  }
  return ws;
}

function book(sheets: Record<string, Worksheet>): SpreadsheetDocument {
  const doc: SpreadsheetDocument = { tabs: {}, tabOrder: [], sheets: {} };
  Object.entries(sheets).forEach(([name, ws], i) => {
    const id = `t${i}`;
    doc.tabs[id] = { id, name, type: 'sheet' };
    doc.tabOrder.push(id);
    doc.sheets[id] = ws;
  });
  return doc;
}

async function exported(doc: SpreadsheetDocument) {
  const { bytes, report } = await exportXlsxWorkbook(doc, { locale: 'en-US' });
  const zip = await JSZip.loadAsync(bytes);
  const read = async (path: string) => {
    const xml = await zip.file(path)?.async('string');
    if (xml === undefined) throw new Error(`no ${path}`);
    const dom = new DOMParser().parseFromString(xml, 'application/xml');
    expect(dom.getElementsByTagName('parsererror')).toHaveLength(0);
    return dom;
  };
  const sheets = await Promise.all(
    doc.tabOrder
      .filter((id) => doc.tabs[id].type === 'sheet')
      .map((_, i) => read(`xl/worksheets/sheet${i + 1}.xml`)),
  );
  const styles = await read('xl/styles.xml');
  const strings = [
    ...(await read('xl/sharedStrings.xml')).getElementsByTagName('t'),
  ].map((t) => t.textContent);
  const cell = (ref: string, index = 0) =>
    sheets[index].querySelector(`c[r="${ref}"]`);
  /** Value as `type:text`, with shared strings looked up. */
  const value = (ref: string, index = 0) => {
    const el = cell(ref, index);
    const v = el?.querySelector('v')?.textContent;
    if (v === undefined) return undefined;
    const type = el!.getAttribute('t') ?? 'n';
    return `${type}:${type === 's' ? strings[Number(v)] : v}`;
  };
  const xf = (ref: string, index = 0) =>
    styles.querySelectorAll('cellXfs > xf')[
      Number(cell(ref, index)?.getAttribute('s') ?? 0)
    ];
  const formatCode = (ref: string) => {
    const id = xf(ref).getAttribute('numFmtId');
    return id === '0'
      ? 'General'
      : styles
          .querySelector(`numFmt[numFmtId="${id}"]`)
          ?.getAttribute('formatCode');
  };
  const part = (ref: string, table: 'font' | 'fill' | 'border') =>
    styles.querySelectorAll(`${table}s > ${table}`)[
      Number(xf(ref).getAttribute(`${table}Id`))
    ].innerHTML.replace(/ xmlns="[^"]*"/g, '');
  return {
    bytes, report, zip, read, sheets, styles, cell, value, xf, formatCode, part,
  };
}

const formulaOf = (el: Element | null | undefined) =>
  el?.querySelector('f')?.textContent;

describe('exportXlsxWorkbook fonts', () => {
  it('writes family and size, and Arial 10 where none is set', async () => {
    const longName = 'A'.repeat(40);
    const out = await exported(
      book({
        S: sheet({
          A1: 'plain',
          A2: { v: 'x', s: { ff: '맑은 고딕', fs: 10.5, b: true } },
          A3: { v: 'x', s: { ff: `${longName}&` } },
          A4: { v: 'x', s: { fs: 24 } },
        }),
      }),
    );
    expect(out.part('A1', 'font')).toBe(
      '<sz val="10"/><name val="Arial"/><family val="2"/>',
    );
    expect(out.part('A2', 'font')).toBe(
      '<b/><sz val="10.5"/><name val="맑은 고딕"/>',
    );
    expect(out.part('A3', 'font')).toContain(`"${longName.slice(0, 31)}"`);

    const [back] = await importXlsxWorkbook(out.bytes);
    const styleOf = (ref: string) =>
      resolveWorksheetCellStyle(back.worksheet, parseRef(ref)) ?? {};
    expect(styleOf('A1')).not.toHaveProperty('fs');
    expect(styleOf('A1')).not.toHaveProperty('ff');
    expect(styleOf('A2')).toMatchObject({ ff: '맑은 고딕', fs: 10.5, b: true });
    expect(styleOf('A4')).toMatchObject({ fs: 24 });
    expect(styleOf('A4')).not.toHaveProperty('ff');
  });
});

describe('exportXlsxWorkbook values', () => {
  it('writes each value with the type the sheet infers', async () => {
    const out = await exported(
      book({
        S: sheet({
          A1: '42',
          A2: '-1.5e-7',
          A3: '007',
          A4: 'TRUE',
          A5: 'false',
          A6: 'hello',
          A7: '#N/A',
          A8: '#ERROR!',
          A9: '4111111111111111',
          A10: '1,234',
          A11: '3/4',
          A12: '50%',
          A13: { v: '4111111111111111', s: { nf: 'number', dp: 0 } },
        }),
      }),
    );
    expect(out.value('A1')).toBe('n:42');
    expect(out.value('A2')).toBe('n:-1.5e-7');
    expect(out.value('A3')).toBe('s:007');
    expect(out.value('A4')).toBe('b:1');
    expect(out.value('A5')).toBe('b:0');
    expect(out.value('A6')).toBe('s:hello');
    expect(out.value('A7')).toBe('e:#N/A');
    expect(out.value('A8')).toBe('s:#ERROR!');
    // 16 digits: Excel would show the last as 0.
    expect(out.value('A9')).toBe('s:4111111111111111');
    expect(out.value('A10')).toBe('s:1,234');
    expect(out.value('A11')).toBe('s:3/4');
    expect(out.value('A12')).toBe('s:50%');
    expect(out.value('A13')).toBe('n:4111111111111111');
  });

  it('turns stored dates and times into serials with a date format', async () => {
    const out = await exported(
      book({
        S: sheet({
          A1: { v: '2024-01-15', s: { nf: 'date' } },
          A2: { v: '2024-01-15 12:00:00', s: { nf: 'date' } },
          A3: { v: '2024-01-15 06:00:00', s: { nf: 'time' } },
          A4: { v: '2024-01-15', s: { nf: 'datetime' } },
          A5: '2024-01-15',
          A6: { v: '18:00:00', s: { nf: 'date' } },
          A7: { v: '1899-12-31', s: { nf: 'date' } },
          A8: '2024-02-31',
        }),
      }),
    );
    expect(out.value('A1')).toBe('n:45306');
    expect(out.formatCode('A1')).toBe('yyyy\\-mm\\-dd');
    expect(out.value('A2')).toBe('n:45306.5');
    expect(out.formatCode('A2')).toBe('yyyy\\-mm\\-dd\\ hh:mm:ss');
    expect(out.value('A3')).toBe('n:45306.25');
    expect(out.formatCode('A3')).toBe('hh:mm:ss');
    expect(out.formatCode('A4')).toBe('yyyy\\-mm\\-dd\\ hh:mm:ss');
    expect(out.value('A5')).toBe('n:45306');
    expect(out.formatCode('A5')).toBe('yyyy\\-mm\\-dd');
    expect(out.value('A6')).toBe('n:0.75');
    // Before Excel's first day, and not a day at all.
    expect(out.value('A7')).toBe('s:1899-12-31');
    expect(out.value('A8')).toBe('s:2024-02-31');
  });

  it("counts Excel's phantom leap day", () => {
    expect(toXlsxSerial('1900-01-01')).toBe(1);
    expect(toXlsxSerial('1900-02-28')).toBe(59);
    expect(toXlsxSerial('1900-03-01')).toBe(61);
    expect(toXlsxSerial('1970-01-01')).toBe(25569);
    expect(toXlsxSerial('9999-12-31')).toBe(2958465);
  });

  it('escapes markup and drops characters XML cannot hold', async () => {
    const out = await exported(
      book({
        S: sheet({
          A1: ' <b>&"\u0001\ud800x</b> ',
          A2: '😀 한글',
          A3: 'one\r\ntwo',
          A4: 'a_x0041_b',
          A5: { f: '=A1&"<\u00e9>"', v: '<é>' },
        }),
      }),
    );
    expect(out.value('A1')).toBe('s: <b>&"x</b> ');
    expect(out.value('A2')).toBe('s:😀 한글');
    expect(out.value('A3')).toBe('s:one\ntwo');
    expect(out.xf('A3').querySelector('alignment')?.getAttribute('wrapText')).toBe('1');
    expect(out.value('A4')).toBe('s:a_x005F_x0041_b');
    expect(out.value('A5')).toBe('str:<é>');
    expect(formulaOf(out.cell('A5'))).toBe('A1&"<é>"');
  });

  it('cuts text to the length Excel allows, and says so', async () => {
    const out = await exported(book({ S: sheet({ A1: 'x'.repeat(40000) }) }));
    expect(out.value('A1')).toHaveLength(2 + 32767);
    expect(out.report.truncatedCells).toBe(1);
  });
});

describe('exportXlsxWorkbook formulas', () => {
  const one = async (f: string, v = '1') => {
    const out = await exported(book({ S: sheet({ A1: { f, v } }), Other: sheet({}) }));
    return { ...out, f: out.cell('A1')?.querySelector('f') };
  };

  it('keeps the cached value with its type', async () => {
    const out = await exported(
      book({
        S: sheet({
          A1: { f: '=1+2', v: '3' },
          A2: { f: '="a"&"b"', v: 'ab' },
          A3: { f: '=1=1', v: 'TRUE' },
          A4: { f: '=1/0', v: '#DIV/0!' },
          A5: { f: '=DATE(2024,1,15)', v: '2024-01-15', s: { nf: 'date' } },
          A6: { f: '=TIME(6,0,0)', v: '06:00:00' },
          A7: { f: '=1+1' },
        }),
      }),
    );
    expect(out.value('A1')).toBe('n:3');
    expect(out.value('A2')).toBe('str:ab');
    expect(out.value('A3')).toBe('b:1');
    expect(out.value('A4')).toBe('e:#DIV/0!');
    expect(out.value('A5')).toBe('n:45306');
    expect(out.value('A6')).toBe('n:0.25');
    expect(out.formatCode('A6')).toBe('hh:mm:ss');
    expect(formulaOf(out.cell('A7'))).toBe('1+1');
    expect(out.value('A7')).toBeUndefined();
    expect(out.report.formulas).toBe(0);
  });

  const names = new Map([['S', 'S'], ['OTHER', 'Other'], ["Q1: '26", 'x']]);
  const text = (f: string) => toXlsxFormula(f, names)?.text;

  it('writes a sheet name however the formula spelled it', () => {
    const tabs = new Map([["BOB'S", "Bob's"], ['둘째', '둘째'], ['A:B', 'A_B']]);
    const f = (formula: string) => toXlsxFormula(formula, tabs);
    expect(f("='bob''s'!$A$1")?.text).toBe("'Bob''s'!$A$1");
    expect(f('=둘째!A1')?.text).toBe("'둘째'!A1");
    // The `:` belongs to the name, so this is one cell and not an array.
    expect(f("='a:b'!A1*2")).toEqual({ text: "'A_B'!A1*2", array: false });
  });

  it('prefixes functions newer than Excel 2007', () => {
    expect(text('=xlookup(1,A:A,B:B)')).toBe('_xlfn.XLOOKUP(1,A:A,B:B)');
    expect(text('=SUM(FILTER(A1:A3,B1:B3))')).toBe(
      'SUM(_xlfn._xlws.FILTER(A1:A3,B1:B3))',
    );
    expect(text('=STDEV.S (A1:A3)')).toBe('_xlfn.STDEV.S(A1:A3)');
    expect(text('=NETWORKDAYS.INTL(A1,A2)')).toBe('NETWORKDAYS.INTL(A1,A2)');
    expect(text('=LET(x,2,f,LAMBDA(n,n*x),f(3))')).toBe(
      '_xlfn.LET(_xlpm.x,2,_xlpm.f,_xlfn.LAMBDA(_xlpm.n,_xlpm.n*_xlpm.x),_xlpm.f(3))',
    );
    // A file imported before the importer dropped the prefix still has it.
    expect(text('=_xlfn.CONCAT("_xlfn.",A1)')).toBe('_xlfn.CONCAT("_xlfn.",A1)');
  });

  it('takes a name for a parameter only where it is one', () => {
    // The evaluator calls the built-in whatever a parameter is named.
    expect(text('=LET(SUM,2,SUM)+SUM(1,2)')).toBe('_xlfn.LET(_xlpm.SUM,2,_xlpm.SUM)+SUM(1,2)');
    expect(text('=LET(SUM,2,SUM(1,SUM))')).toBe('_xlfn.LET(_xlpm.SUM,2,SUM(1,_xlpm.SUM))');
    expect(text('=LET(x,1,x)+x')).toBeUndefined();
    expect(text('=LET(x,x,1)')).toBeUndefined();
    expect(text('=LET(a,1,b,,a+b)')).toBe('_xlfn.LET(_xlpm.a,1,_xlpm.b,,_xlpm.a+_xlpm.b)');
    expect(text('=LET(f,LAMBDA(n,n),f(1))+f(1)')).toBe(
      '_xlfn.LET(_xlpm.f,_xlfn.LAMBDA(_xlpm.n,_xlpm.n),_xlpm.f(1))+F(1)',
    );
  });

  it('drops a storage prefix only at the start of a name', () => {
    expect(text('=LET(myvar,1,my_xlfn.var,2,myvar)')).toBe(
      '_xlfn.LET(_xlpm.myvar,1,_xlpm.my_xlfn.var,2,_xlpm.myvar)',
    );
    expect(text('=_xlfn._xlws.SORT(A1:A3)')).toBe('_xlfn._xlws.SORT(A1:A3)');
  });

  it('refuses what Excel would reject', () => {
    for (const f of [
      '=COUNTUNIQUE(A1:A3)',
      '=EQ(1,1)',
      '=1+',
      '=foo',
      '=SUM()',
      '=IFS(TRUE,1,FALSE)',
      '=COUNTIF({1,2},1)',
      '=SUMIF(A1:A3*2,1)',
      '={A1,2}',
      '={1,2;3}',
      '=Missing!A1',
      '=XFE1',
      '=A1048577',
      `="${'x'.repeat(256)}"`,
      `=${'(1)+'.repeat(3000)}1`,
    ]) {
      expect(text(f), f.slice(0, 40)).toBeUndefined();
    }
  });

  it('completes shapes Excel is stricter about', () => {
    expect(text('=ROUND(A1)')).toBe('ROUND(A1,0)');
    expect(text('=CEILING(SUM(A1,A2))+ROUND(A1,2)')).toBe(
      'CEILING(SUM(A1,A2),1)+ROUND(A1,2)',
    );
    expect(text('=SUM(B2:B)')).toBe('SUM(B2:B1048576)');
    expect(text('=SUM($A$1:3)')).toBe('SUM($A$1:XFD3)');
    expect(text('=SUM(A:B,1:2)')).toBe('SUM(A:B,1:2)');
    expect(text('=IF(A1,,2)')).toBe('IF(A1,,2)');
    expect(text('=LOG10(100)')).toBe('LOG10(100)');
  });

  it('writes every catalog function in a form or refuses it', () => {
    // The names Excel does not have are the whole of what is refused for a
    // call with plain cell arguments.
    const refused = FunctionCatalog.filter((info) => {
      if (info.name === 'LET' || info.name === 'LAMBDA') return false;
      const count = info.args.filter((arg) => !arg.optional).length;
      return !text(`=${info.name}(${Array(count).fill('A1').join(',')})`);
    }).map((info) => info.name);
    expect(refused.sort()).toEqual(
      `ADD COUNTUNIQUE DIVIDE EQ FLATTEN GT GTE ISBETWEEN ISDATE ISURL JOIN
      LOGNORMAL.DIST LOGNORMAL.INV LT LTE MINUS MULTIPLY NE POW REGEXEXTRACT
      REGEXMATCH REGEXREPLACE SPLIT UMINUS UNARY_PERCENT UPLUS`.split(/\s+/),
    );
  });

  it('keeps the value of a formula Excel lacks, and reports it', async () => {
    const { f, value, report } = await one('=COUNTUNIQUE(B1:B3)', '2');
    expect(f).toBeNull();
    expect(value('A1')).toBe('n:2');
    expect(report.formulas).toBe(1);
    expect(report.formulaCells).toEqual([
      { sheet: 'S', ref: 'A1', formula: '=COUNTUNIQUE(B1:B3)' },
    ]);
  });

  it('stores array arithmetic as an array formula', async () => {
    const plain = await one('=SUMPRODUCT((B1:B3>1)*C1:C3)+SUM(B1:B3)*2');
    expect(plain.f?.getAttribute('t')).toBeNull();
    const array = await one('=SUM(B1:B3*2)');
    expect(array.f?.getAttribute('t')).toBe('array');
    expect(array.f?.getAttribute('ref')).toBe('A1');
    expect(array.cell('A1')?.getAttribute('cm')).toBeNull();
  });

  it('writes a spilled array as one dynamic array formula', async () => {
    const out = await exported(
      book({
        S: sheet({
          B2: { f: '=TRANSPOSE(A1:B1)', v: '1', spillRows: 2, spillCols: 1 },
          B3: { v: '2', spillAnchor: 'B2' },
        }),
      }),
    );
    const anchor = out.cell('B2');
    expect(anchor?.getAttribute('cm')).toBe('1');
    expect(anchor?.querySelector('f')?.getAttribute('ref')).toBe('B2:B3');
    expect(out.value('B3')).toBe('n:2');
    expect(formulaOf(out.cell('B3'))).toBeUndefined();
    await out.read('xl/metadata.xml');
    const types = await out.zip.file('[Content_Types].xml')!.async('string');
    expect(types).toContain('/xl/metadata.xml');
  });

  it('does not claim cells that belong to something else', async () => {
    const out = await exported(
      book({
        S: sheet({
          A1: { f: '=SEQUENCE(2)', v: '#REF!', spillRows: 2, spillCols: 1, spillBlocked: true },
          A2: 'mine',
          C1: { f: '=SEQUENCE(2)', v: '1', spillRows: 2, spillCols: 1 },
          C2: { f: '=1', v: '1' },
        }),
      }),
    );
    expect(out.cell('A1')?.querySelector('f')?.getAttribute('ref')).toBe('A1');
    expect(out.value('A2')).toBe('s:mine');
    expect(out.cell('C1')?.querySelector('f')?.getAttribute('ref')).toBe('C1');
    expect(formulaOf(out.cell('C2'))).toBe('1');
  });
});

describe('exportXlsxWorkbook sheets', () => {
  it('makes names Excel accepts', () => {
    expect(
      toXlsxSheetNames([
        'a/b:c*d?[e]\\f',
        'x'.repeat(40),
        'x'.repeat(35),
        'Data',
        'DATA (2)',
        "'quoted'",
        'History',
        '',
      ]),
    ).toEqual([
      'a_b_c_d__e__f',
      'x'.repeat(31),
      `${'x'.repeat(27)} (2)`,
      'Data',
      'DATA (2)',
      'quoted',
      'History_',
      'Sheet1',
    ]);
    // A tab with a usable name keeps it, though an earlier one wants it.
    expect(toXlsxSheetNames(['a/b', 'a_b'])).toEqual(['a_b (2)', 'a_b']);
  });

  it('keeps tab order and points references at the new names', async () => {
    const doc = book({
      'P&L: 2026/Q1': sheet({ A1: '5' }),
      Sum: sheet({
        A1: { f: "='P&L: 2026/Q1'!$A$1*2", v: '10' },
        A2: { f: '=Warehouse!A1', v: '7' },
      }),
    });
    doc.tabs.w = { id: 'w', name: 'Warehouse', type: 'datasource' };
    doc.tabOrder.unshift('w');
    doc.tabOrder.reverse();
    const out = await exported(doc);
    const workbook = await out.read('xl/workbook.xml');
    expect(
      [...workbook.getElementsByTagName('sheet')].map((s) => s.getAttribute('name')),
    ).toEqual(['Sum', 'P&L_ 2026_Q1']);
    expect(formulaOf(out.cell('A1'))).toBe("'P&L_ 2026_Q1'!$A$1*2");
    expect(out.value('A2')).toBe('n:7');
    expect(out.report).toMatchObject({
      tabs: ['Warehouse'],
      formulas: 1,
      renamedSheets: [{ from: 'P&L: 2026/Q1', to: 'P&L_ 2026_Q1' }],
    });
  });

  it('reports what it leaves out', async () => {
    const ws = sheet({ A1: '1', XFE1: 'far' });
    const any = {} as never;
    ws.charts = { a: any };
    ws.images = { a: any, b: any };
    ws.shapes = { a: any };
    ws.comments = { a: any };
    ws.conditionalFormats = [any];
    ws.dataValidations = [any, any];
    ws.pivotTable = any;
    ws.filter = {
      startRow: 1, endRow: 3, startCol: 1, endCol: 1, hiddenRows: [2],
      columns: { '1': { op: 'in', values: [] } },
    };
    const { report } = await exported(book({ S: ws }));
    expect(report).toMatchObject({
      charts: 1, images: 2, shapes: 1, comments: 1, conditionalFormats: 1,
      dataValidations: 2, pivotTables: 1, filters: 1, cellsOutsideGrid: 1,
    });
  });

  it('throws without a sheet tab', async () => {
    await expect(
      exportXlsxWorkbook({ tabs: {}, tabOrder: [], sheets: {} }),
    ).rejects.toThrow();
  });

  it('writes sizes, hidden rows and columns, and frozen panes', async () => {
    const out = await exported(
      book({
        S: sheet(
          { A1: '1' },
          {
            colWidths: { '2': 140 },
            rowHeights: { '3': 40 },
            hiddenRows: [5],
            hiddenColumns: [4],
            filter: {
              startRow: 1, endRow: 9, startCol: 1, endCol: 1, columns: {}, hiddenRows: [7],
            },
            frozenRows: 1,
            frozenCols: 2,
          },
        ),
      }),
    );
    const [dom] = out.sheets;
    const col = dom.querySelector('col[min="2"]');
    expect(col?.getAttribute('width')).toBe('20');
    expect(col?.getAttribute('customWidth')).toBe('1');
    expect(dom.querySelector('col[min="4"]')?.getAttribute('hidden')).toBe('1');
    expect(dom.querySelector('row[r="3"]')?.getAttribute('ht')).toBe('30');
    expect(dom.querySelector('row[r="5"]')?.getAttribute('hidden')).toBe('1');
    expect(dom.querySelector('row[r="7"]')?.getAttribute('hidden')).toBe('1');
    const pane = dom.querySelector('pane');
    expect(pane?.getAttribute('xSplit')).toBe('2');
    expect(pane?.getAttribute('ySplit')).toBe('1');
    expect(pane?.getAttribute('topLeftCell')).toBe('C2');
    expect(pane?.getAttribute('state')).toBe('frozen');
  });

  it('does not write a merge that overlaps another', async () => {
    const out = await exported(
      book({
        S: sheet({ A1: '1' }, { merges: { A1: { rs: 2, cs: 2 }, B2: { rs: 2, cs: 2 } } }),
      }),
    );
    expect(
      [...out.sheets[0].querySelectorAll('mergeCell')].map((m) => m.getAttribute('ref')),
    ).toEqual(['A1:B2']);
    expect(out.report.merges).toBe(1);
  });

  it('hides what a merge it leaves out covers, as the grid does', async () => {
    const out = await exported(
      book({
        S: sheet(
          { A1: 'a', C3: 'hidden', D4: 'd' },
          { merges: { A1: { rs: 2, cs: 2 }, B2: { rs: 2, cs: 2 } } },
        ),
      }),
    );
    expect(out.value('A1')).toBe('s:a');
    expect(out.value('C3')).toBeUndefined();
    expect(out.value('D4')).toBe('s:d');
  });
});

describe('exportXlsxWorkbook styles', () => {
  it('writes every style field', async () => {
    const out = await exported(
      book({
        S: sheet({
          A1: {
            v: 'x',
            s: {
              b: true, i: true, u: true, st: true, tc: '#ff0000', bg: '#0F0',
              al: 'center', va: 'middle', bt: true, bl: true,
            },
          },
        }),
      }),
    );
    expect(out.part('A1', 'font')).toBe(
      '<b/><i/><strike/><u/><sz val="10"/><color rgb="FFFF0000"/><name val="Arial"/><family val="2"/>',
    );
    expect(out.part('A1', 'fill')).toContain('<fgColor rgb="FF00FF00"/>');
    expect(out.part('A1', 'border')).toBe(
      '<left style="thin"><color auto="1"/></left><right/><top style="thin"><color auto="1"/></top><bottom/><diagonal/>',
    );
    const alignment = out.xf('A1').querySelector('alignment');
    expect(alignment?.getAttribute('horizontal')).toBe('center');
    expect(alignment?.getAttribute('vertical')).toBe('center');
  });

  it('writes number formats', async () => {
    const styles: Record<string, Cell['s']> = {
      '#,##0.00': { nf: 'number' },
      '#,##0': { nf: 'number', dp: 0 },
      '0.0%': { nf: 'percent', dp: 1 },
      '0.00E+00': { nf: 'scientific' },
      '#,##0.00_);\\(#,##0.00\\)': { nf: 'financial' },
      '[$₩-412]#,##0': { nf: 'currency', cu: 'KRW' },
      '[$$-409]#,##0.00': { nf: 'currency' },
      '"CA$"#,##0.00': { nf: 'currency', cu: 'CAD' },
      '[$€-2]#,##0.0_);\\([$€-2]#,##0.0\\);[$€-2]\\ \\-_)': {
        nf: 'accounting', cu: 'EUR', dp: 1,
      },
      General: { nf: 'plain' },
    };
    const cells = Object.fromEntries(
      Object.values(styles).map((s, i) => [`A${i + 1}`, { v: '1', s }]),
    );
    cells.B1 = { v: 'text', s: { nf: 'plain' } };
    const out = await exported(book({ S: sheet(cells) }));
    expect(Object.values(styles).map((_, i) => out.formatCode(`A${i + 1}`))).toEqual(
      Object.keys(styles),
    );
    expect(out.formatCode('B1')).toBe('@');
  });

  it('leaves a bare number as it is under a time format', async () => {
    const out = await exported(
      book({
        S: sheet({
          A1: { v: '42', s: { nf: 'time' } },
          A2: { v: '42', s: { nf: 'datetime' } },
          A3: { v: '06:00:00', s: { nf: 'time' } },
        }),
      }),
    );
    expect(out.value('A1')).toBe('n:42');
    expect(out.formatCode('A1')).toBe('General');
    expect(out.formatCode('A2')).toBe('General');
    expect(out.formatCode('A3')).toBe('hh:mm:ss');
  });

  it('layers styles as the grid does, on empty cells too', async () => {
    const ws = sheet(
      { C3: { v: '1', s: { i: true } } },
      {
        sheetStyle: { bg: '#111111', b: true },
        colStyles: { '3': { bg: '#222222', tc: '#222222' } },
        rowStyles: { '3': { bg: '#333333' } },
        rangeStyles: [
          { range: [{ r: 3, c: 3 }, { r: 4, c: 4 }], style: { bg: '#444444' } },
          { range: [{ r: 4, c: 3 }, { r: 4, c: 3 }], style: { bg: '#555555' } },
        ],
      },
    );
    const out = await exported(book({ S: ws }));
    const [imported] = await importXlsxWorkbook(out.bytes);
    for (const sref of ['C3', 'D3', 'C4', 'D4']) {
      const { va, ...style } =
        resolveWorksheetCellStyle(imported.worksheet, parseRef(sref)) ?? {};
      expect(va).toBe('top');
      expect(style, sref).toEqual(resolveWorksheetCellStyle(ws, parseRef(sref)));
    }
    // Everything else inherits from `<row>` and `<col>`.
    const fillOf = (s: string | null | undefined) =>
      out.styles.querySelectorAll('cellXfs > xf')[Number(s)].getAttribute('fillId');
    const fills = [...out.styles.querySelectorAll('fill fgColor')].map((c) => c.getAttribute('rgb'));
    const [dom] = out.sheets;
    const color = (s: string | null | undefined) => fills[Number(fillOf(s)) - 2];
    expect(color(dom.querySelector('row[r="3"]')?.getAttribute('s'))).toBe('FF333333');
    expect(color(dom.querySelector('col[min="3"]')?.getAttribute('style'))).toBe('FF222222');
    const rest = dom.querySelector('col[min="4"]');
    expect(rest?.getAttribute('max')).toBe('16384');
    expect(color(rest?.getAttribute('style'))).toBe('FF111111');
  });

  it("draws a merge with its anchor's borders on every cell of it", async () => {
    const out = await exported(
      book({
        S: sheet({ A1: { v: '1', s: { br: true } } }, { merges: { A1: { rs: 1, cs: 2 } } }),
      }),
    );
    expect(out.cell('B1')?.getAttribute('s')).toBe(out.cell('A1')?.getAttribute('s'));
  });
});

describe('exportXlsxWorkbook size', () => {
  it('handles a sparse sheet without walking its empty rows', async () => {
    const ws = sheet({ A1: '1', B1000000: '2' });
    expect(ws.axisVersion).toBe(2);
    const out = await exported(book({ S: ws }));
    expect(out.value('B1000000')).toBe('n:2');
    expect(out.sheets[0].getElementsByTagName('row')).toHaveLength(2);
  });

  it('reads moved rows of a sparse sheet from its axis', async () => {
    const ws = sheet({ A1: '1', A2: '2' });
    makeWorksheetSparse(ws);
    const out = await exported(book({ S: ws }));
    expect([out.value('A1'), out.value('A2')]).toEqual(['n:1', 'n:2']);
  });

  it('bounds the empty cells it writes for a huge range format', async () => {
    const ws = sheet(
      { A1: '1', C2: '2' },
      {
        rangeStyles: [
          { range: [{ r: 1, c: 1 }, { r: 1000000, c: 10 }], style: { bg: '#123456' } },
        ],
      },
    );
    const out = await exported(book({ S: ws }));
    expect(out.sheets[0].getElementsByTagName('c')).toHaveLength(6);
    expect(out.report.emptyCellFormats).toBe(true);
  });

  it('reports progress from zero to the end', async () => {
    const cells: Record<string, string> = {};
    for (let r = 1; r <= 3000; r++) cells[`A${r}`] = String(r);
    const onProgress = vi.fn();
    await exportXlsxWorkbook(book({ S: sheet(cells) }), { onProgress });
    const done = onProgress.mock.calls.map(([n]) => n as number);
    expect(onProgress.mock.calls[0]).toEqual([0, 3000, 'cells']);
    expect(onProgress.mock.calls.at(-1)).toEqual([3000, 3000, 'cells']);
    expect(done).toEqual([...done].sort((a, b) => a - b));
  });
});

describe('xlsx round trip', () => {
  it('imports its own export back', async () => {
    const ws = sheet(
      {
        A1: { v: 'Name', s: { b: true, bg: '#FFF2CC' } },
        B1: { v: 'Due', s: { b: true } },
        A2: '한글 & <tags>',
        B2: { v: '2024-02-29', s: { nf: 'date' } },
        C2: { v: '0.25', s: { nf: 'percent', dp: 1 } },
        D2: { f: '=XLOOKUP(1,A:A,B:B)', v: '9' },
        E2: { f: "='Other sheet'!A1", v: 'TRUE' },
        A3: { v: '5', s: { nf: 'currency', cu: 'KRW', dp: 0 } },
      },
      {
        merges: { A5: { rs: 2, cs: 3 } },
        colWidths: { '1': 187, '2': 33 },
        rowHeights: { '2': 41 },
        hiddenRows: [4],
        hiddenColumns: [3],
        frozenRows: 1,
      },
    );
    const { bytes } = await exportXlsxWorkbook(
      book({ Main: ws, 'Other sheet': sheet({ A1: 'TRUE' }) }),
    );
    const imported = await importXlsxWorkbook(bytes);
    expect(imported.map((s) => s.name)).toEqual(['Main', 'Other sheet']);
    const back = imported[0].worksheet;
    for (const sref of ['A1', 'B1', 'A2', 'B2', 'C2', 'D2', 'E2', 'A3']) {
      const { v, f } = getWorksheetCell(ws, parseRef(sref))!;
      expect(getWorksheetCell(back, parseRef(sref)), sref).toEqual({
        ...(v !== undefined && { v }),
        ...(f !== undefined && { f }),
      });
      const { va: _va, ...style } =
        resolveWorksheetCellStyle(back, parseRef(sref)) ?? {};
      expect(style, sref).toEqual(
        resolveWorksheetCellStyle(ws, parseRef(sref)) ?? {},
      );
    }
    expect(back.merges).toEqual(ws.merges);
    expect(back.colWidths).toEqual(ws.colWidths);
    expect(back.rowHeights).toEqual(ws.rowHeights);
    expect(back.hiddenRows).toEqual([4]);
    expect(back.hiddenColumns).toEqual([3]);
  });
});

describe('XLSX export of stored documents', () => {
  it('reads a tab without a type as a sheet', async () => {
    const doc = book({ Old: sheet({ A1: 'x' }) });
    delete (doc.tabs.t0 as Partial<(typeof doc.tabs)[string]>).type;
    const { report } = await exportXlsxWorkbook(doc);
    expect(report.tabs).toEqual([]);
  });

  it('reports a sheet tab that has no worksheet', async () => {
    const doc = book({ Kept: sheet({ A1: 'x' }), Lost: sheet({}) });
    delete doc.sheets.t1;
    expect((await exportXlsxWorkbook(doc)).report.tabs).toEqual(['Lost']);
  });

  it('leaves out what a merge covers', async () => {
    const { value, cell } = await exported(
      book({
        S: sheet(
          { A1: 'top', B1: { f: '=1+1', v: '2' } },
          { merges: { A1: { rs: 1, cs: 2 } } },
        ),
      }),
    );
    expect(value('A1')).toBe('s:top');
    expect(value('B1')).toBeUndefined();
    expect(cell('B1')?.querySelector('f') ?? null).toBeNull();
  });

  it('types the value of a refused formula as a literal', async () => {
    const digits = '12345678901234567';
    const { value, report } = await exported(
      book({ S: sheet({ A1: { f: '=REGEXEXTRACT(B1,"x")', v: digits } }) }),
    );
    expect(report.formulas).toBe(1);
    expect(value('A1')).toBe(`s:${digits}`);
  });
});
