// @vitest-environment jsdom

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  createWorksheet,
  exportXlsxWorkbook,
  importXlsxWorkbook,
  parseRef,
  type DataValidationRule,
  type Range,
} from '../../src';

const range = (from: string, to = from): Range => [parseRef(from), parseRef(to)];

const rule = (rest: Partial<DataValidationRule>): DataValidationRule => ({
  id: 'r',
  kind: 'number',
  ranges: [range('B2', 'B9')],
  onInvalid: 'warning',
  ...rest,
});

async function exported(rules: DataValidationRule[]) {
  const { bytes, report } = await exportXlsxWorkbook({
    tabs: { t: { id: 't', name: 'S', type: 'sheet' } },
    tabOrder: ['t'],
    sheets: { t: createWorksheet({ dataValidations: rules }) },
  });
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  const dom = new DOMParser().parseFromString(xml, 'application/xml');
  const items = [...dom.querySelectorAll('dataValidation')].map((el) => ({
    sqref: el.getAttribute('sqref'),
    type: el.getAttribute('type'),
    operator: el.getAttribute('operator'),
    formulas: [...el.children].map((child) => child.textContent),
    el,
  }));
  return { bytes, dom, items, leftOut: report.dataValidations };
}

async function roundTrip(rules: DataValidationRule[]) {
  const { bytes, leftOut } = await exported(rules);
  const [sheet] = await importXlsxWorkbook(bytes);
  return {
    leftOut,
    skipped: sheet.skippedDataValidations ?? 0,
    rules: (sheet.worksheet.dataValidations ?? []).map(({ id: _, ...rest }) =>
      JSON.parse(JSON.stringify(rest)),
    ),
  };
}

const D = ['2024-02-01', '2024-02-10'];
const Operators: Array<Partial<DataValidationRule>> = [
  { kind: 'date', operator: 'dateValid' },
  { kind: 'date', operator: 'dateEquals', values: [D[0]] },
  { kind: 'date', operator: 'dateBefore', values: [D[0]] },
  { kind: 'date', operator: 'dateOnOrBefore', values: [D[0]] },
  { kind: 'date', operator: 'dateAfter', values: [D[0]] },
  { kind: 'date', operator: 'dateOnOrAfter', values: [D[0]] },
  { kind: 'date', operator: 'dateBetween', values: D },
  { kind: 'date', operator: 'dateNotBetween', values: D },
  { kind: 'date', operator: 'dateNotBetween', values: [D[0], D[0]] },
  { kind: 'number', operator: 'numberValid' },
  { kind: 'number', operator: 'numberEquals', values: ['-1.5'] },
  { kind: 'number', operator: 'numberNotEquals', values: ['0'] },
  { kind: 'number', operator: 'numberGreater', values: ['1'] },
  { kind: 'number', operator: 'numberGreaterEq', values: ['1'] },
  { kind: 'number', operator: 'numberLess', values: ['1'] },
  { kind: 'number', operator: 'numberLessEq', values: ['1'] },
  { kind: 'number', operator: 'numberBetween', values: ['1', '10'] },
  { kind: 'number', operator: 'numberNotBetween', values: ['1', '10'] },
  { kind: 'text', operator: 'textContains', values: ['a~*?"<b> &'] },
  { kind: 'text', operator: 'textNotContains', values: ['x,"y"'] },
  { kind: 'text', operator: 'textEquals', values: ['It is "so" *'] },
  { kind: 'text', operator: 'textIsEmail' },
];

describe('XLSX data validation export', () => {
  it.each(Operators)('brings back $operator $values', async (source) => {
    for (const onInvalid of ['reject', 'warning'] as const) {
      const out = await roundTrip([rule({ ...source, onInvalid })]);
      expect(out).toMatchObject({ leftOut: 0, skipped: 0 });
      const { id: _, ...expected } = rule({ ...source, onInvalid });
      expect(out.rules).toEqual([expected]);
    }
  });

  it('brings back dropdowns and checkboxes', async () => {
    const list = ['Yes', 'No "way"', '5'];
    const ranges = [range('A1')];
    const { rules } = await roundTrip([
      rule({ kind: 'list', list, onInvalid: 'reject', showArrow: false }),
      rule({ kind: 'list', list: [' TRUE', 'FALSE'], ranges: [range('C1')], onInvalid: undefined }),
      { id: 'c', kind: 'checkbox', ranges },
      { id: 'd', kind: 'checkbox', ranges: [range('D1')], checkedValue: 'Done' },
    ]);
    expect(rules).toEqual([
      { kind: 'list', list, showArrow: false, onInvalid: 'reject', ranges: [range('B2', 'B9')] },
      { kind: 'list', list: ['TRUE', 'FALSE'], showArrow: true, onInvalid: 'warning', ranges: [range('C1')] },
      { kind: 'checkbox', ranges },
      { kind: 'list', list: ['Done', 'FALSE'], showArrow: true, onInvalid: 'warning', ranges: [range('D1')] },
    ]);
  });

  it('writes what Excel expects', async () => {
    const { dom, items } = await exported([
      rule({ kind: 'list', list: ['a', 'b'], showArrow: false, onInvalid: 'reject' }),
      rule({ kind: 'date', operator: 'dateBetween', values: [D[1], D[0]], ranges: [range('C1')] }),
      { id: 'c', kind: 'checkbox', ranges: [range('D1')] },
      rule({ kind: 'date', operator: 'dateBefore', values: [D[0]], ranges: [range('E1')] }),
    ]);
    expect(dom.querySelector('dataValidations')?.getAttribute('count')).toBe('4');
    const [list, date, box, before] = items;
    expect(list.formulas).toEqual(['"a,b"']);
    // Excel's name for it says the opposite of what it does.
    expect(list.el.getAttribute('showDropDown')).toBe('1');
    expect(list.el.getAttribute('allowBlank')).toBe('1');
    expect(list.el.getAttribute('showErrorMessage')).toBe('1');
    expect(list.el.hasAttribute('errorStyle')).toBe(false);
    // Without an operator it is `between`.
    expect(date).toMatchObject({ type: 'date', operator: null });
    expect(date.formulas).toEqual(['45323', '45332.999995']);
    expect(date.el.getAttribute('errorStyle')).toBe('warning');
    expect(box.formulas).toEqual(['"TRUE,FALSE"']);
    // A checkbox refuses nothing.
    expect(box.el.hasAttribute('showErrorMessage')).toBe(false);
    expect(before).toMatchObject({ operator: 'lessThan', formulas: ['45323'] });
  });

  it('writes a formula for the first cell of its ranges', async () => {
    const text: Partial<DataValidationRule> = {
      kind: 'text', operator: 'textContains', values: ['x'],
    };
    const { items } = await exported([
      rule({ ...text, ranges: [range('B2', 'C3'), range('D4')] }),
      rule({ ...text, ranges: [range('H1', 'H3'), range('F5', 'F9')] }),
    ]);
    expect(items.map(({ sqref, formulas }) => [sqref, formulas[0]])).toEqual([
      ['B2:C3 D4', 'ISNUMBER(SEARCH("x",B2))'],
      ['H1:H3', 'ISNUMBER(SEARCH("x",H1))'],
      ['F5:F9', 'ISNUMBER(SEARCH("x",F5))'],
    ]);
  });

  it('gives a cell only the last rule that covers it', async () => {
    const { items, leftOut } = await exported([
      rule({ operator: 'numberGreater', values: ['1'], ranges: [range('A1', 'A9')] }),
      rule({ operator: 'numberGreater', values: ['2'], ranges: [range('A3', 'A4')] }),
      // Excel has no such rule, and must not apply the one below it here.
      rule({ kind: 'text', operator: 'textIsUrl', ranges: [range('A7')] }),
    ]);
    expect(leftOut).toBe(1);
    expect(items.map(({ sqref, formulas }) => [sqref, formulas[0]])).toEqual([
      ['A1:A2 A5:A6 A8:A9', '1'],
      ['A3:A4', '2'],
    ]);
  });

  it('checks the kind only while an operand is missing', async () => {
    const { rules } = await roundTrip([
      rule({ operator: 'numberBetween', values: ['1', ''] }),
      { id: 'd', kind: 'date', ranges: [range('A1')], operator: 'dateAfter' },
    ]);
    expect(rules.map((r) => r.operator)).toEqual(['numberValid', 'dateValid']);
  });

  it('counts the rules Excel cannot hold', async () => {
    const at = (n: number) => [range(`A${n}`)];
    const { dom, leftOut } = await exported([
      rule({ kind: 'list', list: ['a,b', 'c'], ranges: at(1) }),
      rule({ kind: 'list', list: ['x'.repeat(200), 'y'.repeat(60)], ranges: at(2) }),
      rule({ kind: 'list', list: undefined, ranges: at(3) }),
      rule({ kind: 'text', operator: 'textIsUrl', ranges: at(4) }),
      rule({ kind: 'text', operator: 'textContains', values: ['x'.repeat(250)], ranges: at(5) }),
      rule({ kind: 'text', operator: 'textContains', ranges: at(6) }),
      rule({ kind: 'date', operator: 'dateAfter', values: ['1800-01-01'], ranges: at(7) }),
      rule({ ranges: [range('XFE1')] }),
      { id: 'c', kind: 'checkbox', checkedValue: 'a,b', ranges: at(9) },
    ]);
    expect(leftOut).toBe(9);
    expect(dom.querySelector('dataValidations')).toBeNull();
  });

  it('leaves spaces around a text out of account, as the sheet does', async () => {
    const long = 'x'.repeat(120);
    const { items } = await exported([
      rule({ kind: 'text', operator: 'textEquals', values: ['a'] }),
      rule({ kind: 'text', operator: 'textEquals', values: [long], ranges: [range('C1')] }),
      rule({ kind: 'text', operator: 'textIsEmail', ranges: [range('D1')] }),
    ]);
    expect(items[0].formulas[0]).toContain('EXACT(TRIM(B2)');
    expect(items[1].formulas).toEqual([`EXACT(C1,"${long}")`]);
    expect(items[2].formulas[0]).toContain('FIND(CHAR(9),D1)');
    const back = await roundTrip([rule({ kind: 'text', operator: 'textEquals', values: [long] })]);
    expect(back.rules).toMatchObject([{ operator: 'textEquals', values: [long] }]);
  });

  it('stops cutting ranges that split each other into too many pieces', async () => {
    const rows = Array.from({ length: 700 }, (_, i) => range(`A${2 * i + 1}`, `ZZ${2 * i + 1}`));
    const columns = Array.from({ length: 700 }, (_, i): Range => [{ r: 1, c: 2 * i + 1 }, { r: 1400, c: 2 * i + 1 }]);
    const out = await exported([
      rule({ ranges: [range('A1', 'ZZ1500')], operator: 'numberValid' }),
      rule({ ranges: columns, operator: 'numberValid' }),
      rule({ ranges: rows, operator: 'numberValid' }),
    ]);
    // Nothing under the one left out shows through on its cells.
    expect(out.leftOut).toBe(2);
  });

  it('lets no rule show through one that has too many ranges', async () => {
    const many = Array.from({ length: 5001 }, (_, i) => range(`A${2 * i + 1}`));
    const { items, leftOut } = await exported([
      rule({ operator: 'numberValid', ranges: [range('A1')] }),
      rule({ operator: 'numberValid', ranges: many }),
      rule({ operator: 'numberValid', ranges: [range('C1')] }),
    ]);
    expect(items.map(({ sqref }) => sqref)).toEqual(['C1']);
    expect(leftOut).toBe(2);
  });
});
