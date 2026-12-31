// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import { importXlsxWorkbook, parseRef, type Range } from '../../src';
import { xlsxFixture } from './xlsx-fixture';

const range = (from: string, to = from): Range => [parseRef(from), parseRef(to)];

const dv = (attributes: string, ...formulas: string[]) =>
  `<dataValidation sqref="B2:B9" ${attributes}>${formulas
    .map((f, i) => `<formula${i + 1}>${f}</formula${i + 1}>`)
    .join('')}</dataValidation>`;

async function read(
  items: string,
  parts: Parameters<typeof xlsxFixture>[0] = {},
) {
  const [sheet] = await importXlsxWorkbook(
    await xlsxFixture({ tail: `<dataValidations>${items}</dataValidations>`, ...parts }),
  );
  return {
    skipped: sheet.skippedDataValidations ?? 0,
    rules: sheet.worksheet.dataValidations ?? [],
  };
}

describe('XLSX data validation import', () => {
  it('reads what Excel writes', async () => {
    const { rules, skipped } = await read(
      dv('type="list" allowBlank="1" showErrorMessage="1"', '"Yes, No,Yes,"') +
        dv('type="list" errorStyle="warning" showErrorMessage="1" showDropDown="1"', '"a"') +
        dv('type="list"', '"TRUE,FALSE"') +
        dv('type="decimal" operator="notEqual" showErrorMessage="1" errorStyle="information"', '1.5') +
        dv('type="decimal"', '1', '2') +
        dv('type="whole" operator="equal"', '4') +
        dv('type="date" operator="lessThanOrEqual"', '45323') +
        dv('type="date" operator="notEqual"', '45323'),
    );
    expect(skipped).toBe(0);
    expect(rules).toMatchObject([
      { kind: 'list', list: ['Yes', 'No'], showArrow: true, onInvalid: 'reject', ranges: [range('B2', 'B9')] },
      { kind: 'list', list: ['a'], showArrow: false, onInvalid: 'warning' },
      { kind: 'checkbox' },
      { operator: 'numberNotEquals', values: ['1.5'], onInvalid: 'warning' },
      { operator: 'numberBetween', values: ['1', '2'] },
      { operator: 'numberEquals', values: ['4'] },
      { operator: 'dateOnOrBefore', values: ['2024-02-01'] },
      { operator: 'dateNotBetween', values: ['2024-02-01', '2024-02-01'] },
    ]);
    expect(new Set(rules.map(({ id }) => id)).size).toBe(8);
  });

  it('counts the rules without an equivalent', async () => {
    const items = [
      dv('type="list"', '$A$1:$A$5'),
      dv('type="list"', 'Names'),
      dv('type="list"', '","'),
      dv('type="list"'),
      dv('type="whole"', '1', '9'),
      dv('type="decimal" operator="greaterThan"', '$A$1'),
      dv('type="decimal"', '9', '1'),
      dv('type="decimal"', '9'),
      dv('type="date" operator="greaterThan"', 'TODAY()'),
      dv('type="date" operator="greaterThan"', '45323.5'),
      dv('type="date" operator="lessThan"', '30'),
      dv('type="time" operator="greaterThan"', '0.5'),
      dv('type="textLength" operator="lessThan"', '9'),
      dv('type="custom"', 'A1&gt;5'),
      dv('type="custom"', 'ISNUMBER(B3)'),
      dv('type="custom"', 'ISNUMBER(SEARCH("a*",B2))'),
      dv('type="custom"', 'EXACT(B2," a")'),
      dv('type="bogus"', '1'),
      '<dataValidation type="decimal" sqref="??"><formula1>1</formula1><formula2>2</formula2></dataValidation>',
      '<dataValidation type="decimal"/>',
    ];
    const { rules, skipped } = await read(items.join(''));
    expect(rules).toEqual([]);
    expect(skipped).toBe(items.length);
  });

  it('ignores a prompt without a rule and counts the newer rules', async () => {
    const { skipped } = await read('', {
      tail:
        `<dataValidations>${dv('prompt="Hi" showInputMessage="1"')}</dataValidations>` +
        '<extLst><ext><x:dataValidations xmlns:x="x14"><x:dataValidation type="list"><x:formula1/></x:dataValidation></x:dataValidations></ext></extLst>',
    });
    expect(skipped).toBe(1);
  });

  it('reads dates of the 1904 system', async () => {
    const { rules } = await read(
      dv('type="date" operator="greaterThanOrEqual"', '43861'),
      { date1904: true, tail: `<dataValidations>${dv('type="date" operator="greaterThanOrEqual"', '43861')}</dataValidations>` },
    );
    expect(rules).toMatchObject([
      { operator: 'dateOnOrAfter', values: ['2024-02-01'] },
    ]);
  });

  it('knows the first day of the 1904 system', async () => {
    const { rules } = await read('', {
      date1904: true,
      tail: `<dataValidations>${['0', '1'].map((n) => dv('type="date" operator="greaterThanOrEqual"', n)).join('')}</dataValidations>`,
    });
    expect(rules).toMatchObject([
      { operator: 'dateValid' },
      { operator: 'dateOnOrAfter', values: ['1904-01-02'] },
    ]);
  });

  it('leaves out a day limit over cells with a time', async () => {
    // Excel refuses the afternoon of the last day, and sheets would not.
    const { rules, skipped } = await read('', {
      rows: { 3: '<c r="B3" s="1"><v>45323.75</v></c>' },
      tail: `<dataValidations>${
        dv('type="date" operator="lessThanOrEqual"', '45323') +
        dv('type="date" operator="lessThan"', '45323')
      }</dataValidations>`,
    });
    expect(skipped).toBe(1);
    expect(rules).toMatchObject([{ operator: 'dateBefore' }]);
  });

  it('bounds the ranges of a sheet', async () => {
    const many = Array.from({ length: 3000 }, (_, i) => `A${i + 1}`).join(' ');
    const { rules, skipped } = await read(
      `<dataValidation type="list" sqref="${many}"><formula1>"a"</formula1></dataValidation>` +
        dv('type="list"', '"a"'),
    );
    expect(skipped).toBe(1);
    expect(rules).toHaveLength(1);
  });
});
