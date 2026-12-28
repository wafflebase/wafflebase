// @vitest-environment jsdom

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  createWorksheet,
  exportXlsxWorkbook,
  getWorksheetCell,
  importXlsxWorkbook,
  parseRef,
  writeWorksheetCell,
  type Cell,
  type ConditionalFormatRule,
  type Range,
  type Worksheet,
} from '../../src';
import { text, xlsxFixture } from '../import/xlsx-fixture';

const range = (from: string, to = from): Range => [parseRef(from), parseRef(to)];

function sheet(cells: Record<string, Cell>, rules?: ConditionalFormatRule[]) {
  const ws = createWorksheet(rules ? { conditionalFormats: rules } : {});
  for (const [ref, cell] of Object.entries(cells)) {
    writeWorksheetCell(ws, parseRef(ref), cell);
  }
  return ws;
}

async function exported(ws: Worksheet) {
  const { bytes, report } = await exportXlsxWorkbook(
    { tabs: { t: { id: 't', name: 'S', type: 'sheet' } }, tabOrder: ['t'], sheets: { t: ws } },
    { locale: 'en-US' },
  );
  const zip = await JSZip.loadAsync(bytes);
  const read = async (path: string) => {
    const xml = (await zip.file(path)?.async('string')) ?? '<none/>';
    return new DOMParser().parseFromString(xml, 'application/xml');
  };
  return {
    bytes,
    report,
    dom: await read('xl/worksheets/sheet1.xml'),
    styles: await read('xl/styles.xml'),
    rels: await read('xl/worksheets/_rels/sheet1.xml.rels'),
  };
}

const withoutIds = (ws: Worksheet) =>
  (ws.conditionalFormats ?? []).map(({ id: _, ...rule }) => rule);

const rule = (
  op: ConditionalFormatRule['op'],
  rest: Partial<ConditionalFormatRule> = {},
): ConditionalFormatRule => ({
  id: op, op, ranges: [range('B2', 'B9')], style: { bg: '#FFC7CE' }, ...rest,
});

describe('XLSX conditional formatting export', () => {
  it('brings every rule back in order', async () => {
    const rules = [
      rule('isEmpty', { style: { b: true, i: false, u: true, tc: '#123456' } }),
      rule('isNotEmpty', { ranges: [range('B2', 'B9'), range('D4', 'E9')] }),
      rule('textContains', { value: 'a~*?"<b>' }),
      rule('greaterThan', { value: '-2.5' }),
      rule('between', { value: '1', value2: '10' }),
      rule('dateBefore', { value: '2024-02-01' }),
      rule('dateAfter', { value: '2024-02-01' }),
    ];
    const out = await exported(sheet({ B2: { v: '3' } }, rules));
    expect(out.report.conditionalFormats).toBe(0);
    const [back] = await importXlsxWorkbook(out.bytes);
    expect(back.skippedConditionalFormats).toBeUndefined();
    expect(withoutIds(back.worksheet)).toEqual(
      rules.map(({ id: _, ...rest }) => rest),
    );
  });

  it('writes what Excel expects', async () => {
    const { dom, styles } = await exported(
      sheet({}, [
        rule('greaterThan', { value: '1,000' }),
        rule('dateAfter', { value: '2024-02-01', style: { b: true } }),
      ]),
    );
    const [date, number] = [...dom.querySelectorAll('cfRule')].sort(
      (a, b) => Number(a.getAttribute('priority')) - Number(b.getAttribute('priority')),
    );
    // The last rule wins in the grid, so it goes first in Excel.
    expect(date.getAttribute('priority')).toBe('1');
    expect(date.textContent).toBe('AND(ISNUMBER(B2),INT(B2)>45323)');
    expect(number.getAttribute('operator')).toBe('greaterThan');
    expect(number.textContent).toBe('1000');
    expect(number.hasAttribute('stopIfTrue')).toBe(false);
    const dxfs = styles.querySelectorAll('dxf');
    expect(dxfs[Number(number.getAttribute('dxfId'))].querySelector('bgColor')?.getAttribute('rgb')).toBe('FFFFC7CE');
  });

  it('splits a rule whose ranges have no common first cell', async () => {
    const { dom } = await exported(
      sheet({}, [rule('isEmpty', { ranges: [range('C1', 'C3'), range('A5', 'A9')] })]),
    );
    expect(
      [...dom.querySelectorAll('conditionalFormatting')].map((el) => [
        el.getAttribute('sqref'), el.textContent,
      ]),
    ).toEqual([
      ['C1:C3', 'LEN(TRIM(C1))=0'],
      ['A5:A9', 'LEN(TRIM(A5))=0'],
    ]);
  });

  it('reports the rules Excel cannot hold', async () => {
    const { dom, report } = await exported(
      sheet({}, [
        rule('greaterThan', { value: 'x' }),
        rule('dateBefore', { value: '1800-01-01' }),
        rule('textContains', { value: 'x'.repeat(300) }),
        rule('isEmpty', { ranges: [range('XFE1')] }),
        rule('isEmpty', { style: { tc: 'var(--x)' } }),
      ]),
    );
    expect(report.conditionalFormats).toBe(5);
    expect(dom.querySelector('conditionalFormatting')).toBeNull();
  });
});

describe('XLSX hyperlink export', () => {
  it('writes links as Excel hyperlinks on plain cells', async () => {
    const { dom, rels, report } = await exported(
      sheet({
        A1: { f: '=HYPERLINK("https://example.com/a?b=1&c=2#top","The ""docs""")', v: 'The "docs"' },
        A2: { v: 'www.example.com' },
        A3: { v: 'see https://example.com' },
        A4: { f: '=HYPERLINK("javascript:alert(1)","x")', v: 'x' },
        A5: { f: `=HYPERLINK("https://example.com/${'x'.repeat(300)}","long")`, v: 'long' },
        A6: { f: '=HYPERLINK("https://example.com",A3)', v: 'y' },
      }),
    );
    const targets = new Map(
      [...rels.querySelectorAll('Relationship')].map((el) => {
        expect(el.getAttribute('TargetMode')).toBe('External');
        return [el.getAttribute('Id'), el.getAttribute('Target')];
      }),
    );
    expect(
      [...dom.querySelectorAll('hyperlink')].map((el) => [
        el.getAttribute('ref'), targets.get(el.getAttribute('r:id')), el.getAttribute('location'),
      ]),
    ).toEqual([
      ['A1', 'https://example.com/a?b=1&c=2', 'top'],
      ['A2', 'https://www.example.com', null],
      ['A5', `https://example.com/${'x'.repeat(300)}`, null],
    ]);
    const formula = (ref: string) => dom.querySelector(`c[r="${ref}"] f`)?.textContent;
    expect(formula('A1')).toBeUndefined();
    expect(formula('A4')).toBe('HYPERLINK("javascript:alert(1)","x")');
    expect(formula('A6')).toBe('HYPERLINK("https://example.com",A3)');
    expect(report).toMatchObject({ formulas: 0, hyperlinks: 0 });
  });

  it('writes no hyperlinks part for a sheet without links', async () => {
    const { dom, rels } = await exported(sheet({ A1: { v: 'x' } }));
    expect(dom.querySelector('hyperlinks')).toBeNull();
    expect(rels.documentElement.localName).toBe('none');
  });
});

it('keeps rules and links through import, export and import', async () => {
  const first = await importXlsxWorkbook(
    await xlsxFixture({
      rows: {
        1: text('A1', 'Docs') + text('B1', 'https://example.com/b') + '<c r="C1" s="1"><v>45292</v></c>',
        2: '<c r="A2"><v>12</v></c>',
      },
      dxfs: '<dxf><font><b/><color rgb="FF9C0006"/></font></dxf><dxf><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf>',
      tail:
        '<mergeCells count="1"><mergeCell ref="A4:B5"/></mergeCells>' +
        '<conditionalFormatting sqref="A1:A9 D1:D9"><cfRule type="cellIs" operator="greaterThan" dxfId="0" priority="2"><formula>5</formula></cfRule><cfRule type="containsText" operator="containsText" text="Do" dxfId="1" priority="1"><formula>NOT(ISERROR(SEARCH("Do",A1)))</formula></cfRule></conditionalFormatting>' +
        '<conditionalFormatting sqref="C1:C9"><cfRule type="cellIs" operator="lessThan" dxfId="1" priority="3"><formula>45300</formula></cfRule></conditionalFormatting>' +
        '<hyperlinks><hyperlink ref="A1" r:id="l1"/><hyperlink ref="B1" r:id="l2"/><hyperlink ref="A2" r:id="l1"/></hyperlinks>',
      rels:
        '<Relationship Id="l1" Type="hyperlink" Target="https://example.com/a" TargetMode="External"/>' +
        '<Relationship Id="l2" Type="hyperlink" Target="https://example.com/b" TargetMode="External"/>',
    }),
  );
  const before = first[0].worksheet;
  expect(before.conditionalFormats).toHaveLength(3);
  const { bytes, dom, report } = await exported(before);
  expect(report).toMatchObject({ conditionalFormats: 0, hyperlinks: 0, formulas: 0 });
  // The order the schema wants; Excel repairs a file without it.
  expect([...dom.documentElement.children].map((el) => el.localName).slice(-5)).toEqual([
    'mergeCells', 'conditionalFormatting', 'conditionalFormatting', 'conditionalFormatting', 'hyperlinks',
  ]);
  const [{ worksheet: after }] = await importXlsxWorkbook(bytes);
  expect(withoutIds(after)).toEqual(withoutIds(before));
  for (const ref of ['A1', 'B1', 'C1', 'A2']) {
    expect(getWorksheetCell(after, parseRef(ref))).toEqual(
      getWorksheetCell(before, parseRef(ref)),
    );
  }
});
