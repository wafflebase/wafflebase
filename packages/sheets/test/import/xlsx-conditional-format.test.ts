// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import { importXlsxWorkbook } from '../../src';
import { resolveConditionalFormatStyleAt } from '../../src/model/worksheet/conditional-format';
import { xlsxFixture } from './xlsx-fixture';

const DXFS = [
  '<dxf><font><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf>',
  '<dxf><font><b/><i val="0"/></font></dxf>',
  '<dxf><fill><patternFill patternType="solid"><fgColor rgb="FF00FF00"/><bgColor rgb="FF00FF00"/></patternFill></fill></dxf>',
  '<dxf><border><left style="thin"/></border></dxf>',
  '<dxf><fill><patternFill><bgColor theme="5" tint="0.4"/></patternFill></fill><font><b/></font></dxf>',
].join('');
const RED = { tc: '#9C0006', bg: '#FFC7CE' };
const BOLD = { b: true, i: false };
const GREEN = { bg: '#00FF00' };

const cf = (sqref: string, ...rules: string[]) =>
  `<conditionalFormatting sqref="${sqref}">${rules.join('')}</conditionalFormatting>`;
const rule = (attrs: string, ...formulas: string[]) =>
  `<cfRule ${attrs}>${formulas.map((f) => `<formula>${f}</formula>`).join('')}</cfRule>`;
const more = (n: string, attrs: string) =>
  rule(`type="cellIs" operator="greaterThan" ${attrs}`, n);

async function imported(
  tail: string,
  rows?: Record<number, string>,
  date1904?: boolean,
) {
  const [sheet] = await importXlsxWorkbook(
    await xlsxFixture({ tail, dxfs: DXFS, rows, date1904 }),
  );
  return {
    rules: (sheet.worksheet.conditionalFormats ?? []).map(
      ({ id, ...rest }) => {
        expect(id).toBeTruthy();
        return rest;
      },
    ),
    raw: sheet.worksheet.conditionalFormats ?? [],
    skipped: sheet.skippedConditionalFormats ?? 0,
  };
}

const A1_A9 = [{ r: 1, c: 1 }, { r: 9, c: 1 }];

describe('XLSX conditional formatting import', () => {
  it('maps each rule the sheet can express', async () => {
    const { rules, skipped } = await imported(
      cf('A1:A9', rule('type="containsBlanks" dxfId="0" priority="6"', 'LEN(TRIM(A1))=0')) +
        cf('A1:A9', rule('type="notContainsBlanks" dxfId="1" priority="5"', 'LEN(TRIM(A1))&gt;0')) +
        cf('A1:A9', rule('type="containsText" operator="containsText" text="late" dxfId="2" priority="4"', 'NOT(ISERROR(SEARCH("late",A1)))')) +
        cf('A1:A9', more('-1.5E3', 'dxfId="0" priority="3"')) +
        cf('A1:A9 C2', rule('type="cellIs" operator="between" dxfId="0" priority="2"', '1', '10')),
    );
    expect(skipped).toBe(0);
    expect(rules).toEqual([
      { op: 'isEmpty', ranges: [A1_A9], style: RED },
      { op: 'isNotEmpty', ranges: [A1_A9], style: BOLD },
      { op: 'textContains', value: 'late', ranges: [A1_A9], style: GREEN },
      { op: 'greaterThan', value: '-1500', ranges: [A1_A9], style: RED },
      {
        op: 'between', value: '1', value2: '10', style: RED,
        ranges: [A1_A9, [{ r: 2, c: 3 }, { r: 2, c: 3 }]],
      },
    ]);
  });

  it('lets the first priority win, wherever it is in the file', async () => {
    const { raw } = await imported(
      cf('A1:A9', more('100', 'dxfId="0" priority="1"'), more('1', 'dxfId="2" priority="3"')) +
        cf('A1:A9', more('10', 'dxfId="1" priority="2"')),
    );
    expect(raw.map((r) => r.value)).toEqual(['1', '10', '100']);
    expect(resolveConditionalFormatStyleAt(raw, 1, 1, { v: '500' })).toEqual({
      ...RED, ...BOLD,
    });
  });

  it('reads a comparison of dates as a date rule', async () => {
    const dates = { 1: '<c r="A1" s="1"><v>45292</v></c>' };
    const less = rule('type="cellIs" operator="lessThan" dxfId="0" priority="2"', '45323');
    const tail = cf('A1:A9', less, more('45323', 'dxfId="0" priority="1"'));
    const { rules } = await imported(tail, dates);
    expect(rules).toMatchObject([
      { op: 'dateBefore', value: '2024-02-01' },
      { op: 'dateAfter', value: '2024-02-01' },
    ]);
    expect((await imported(tail, dates, true)).rules).toMatchObject([
      { op: 'dateBefore', value: '2028-02-02' },
      { op: 'dateAfter', value: '2028-02-02' },
    ]);
    // Without a date it compares numbers, and there is no "less than" here.
    const numbers = await imported(tail, { 1: '<c r="A1"><v>5</v></c>' });
    expect(numbers.rules).toMatchObject([{ op: 'greaterThan', value: '45323' }]);
    expect(numbers.skipped).toBe(1);
    // Times and mixed columns have no rule with that meaning.
    for (const cells of [
      '<c r="A1" s="1"><v>45292.5</v></c>',
      '<c r="A1" s="1"><v>45292</v></c><c r="B1"><v>1</v></c>',
    ]) {
      const mixed = await imported(
        cf('A1:B9', less, more('45323', 'dxfId="0" priority="1"')),
        { 1: cells },
      );
      expect(mixed).toMatchObject({ rules: [], skipped: 2 });
    }
  });

  it.each([
    ['color scale', '<cfRule type="colorScale" priority="1"><colorScale/></cfRule>'],
    ['formula', rule('type="expression" dxfId="0" priority="1"', 'A1&gt;B1')],
    ['operator', rule('type="cellIs" operator="equal" dxfId="0" priority="1"', '1')],
    ['reference', more('$B$1', 'dxfId="0" priority="1"')],
    ['text comparison', more('"a"', 'dxfId="0" priority="1"')],
    ['reversed between', rule('type="cellIs" operator="between" dxfId="0" priority="1"', '9', '1')],
    ['wildcard', rule('type="containsText" text="a*b" dxfId="0" priority="1"', 'x')],
    ['text by reference', rule('type="containsText" dxfId="0" priority="1"', 'NOT(ISERROR(SEARCH($B$1,A1)))')],
    ['border only', more('1', 'dxfId="3" priority="1"')],
    ['unknown color', more('1', 'dxfId="4" priority="1"')],
    ['no format', more('1', 'priority="1"')],
  ])('skips and counts a rule it cannot express: %s', async (_, xml) => {
    expect(await imported(cf('A1:A9', xml))).toMatchObject({
      rules: [], skipped: 1,
    });
  });

  it('keeps stopIfTrue only where it changes nothing', async () => {
    // The stopping rule sets all the lower one does.
    const covered = await imported(
      cf('A1:A9', more('9', 'dxfId="0" priority="1" stopIfTrue="1"'), more('1', 'dxfId="2" priority="2"')),
    );
    expect(covered.rules.map((r) => r.value)).toEqual(['1', '9']);
    expect(covered.skipped).toBe(0);
    // Here the lower rule's bold would show through, so it goes.
    const shows = await imported(
      cf('A1:A9', more('9', 'dxfId="0" priority="1" stopIfTrue="1"'), more('1', 'dxfId="1" priority="2"')) +
        cf('B1:B9', more('1', 'dxfId="1" priority="3"')),
    );
    expect(shows.rules.map((r) => r.ranges[0][0].c)).toEqual([2, 1]);
    expect(shows.skipped).toBe(1);
    // A skipped rule still stops the ones below it.
    const blind = await imported(
      cf('A1:A9', rule('type="expression" priority="1" stopIfTrue="1"', 'A1=""'), more('1', 'dxfId="0" priority="2"')),
    );
    expect(blind).toMatchObject({ rules: [], skipped: 2 });
    // Which cells it stops is unknown, so nothing below it is kept.
    const lost = await imported(
      cf('?', more('9', 'dxfId="0" priority="1" stopIfTrue="1"')) +
        cf('A1:A9', more('1', 'dxfId="0" priority="2"')),
    );
    expect(lost).toMatchObject({ rules: [], skipped: 2 });
  });

  it('counts a data bar once and the rules only newer Excel has', async () => {
    const x14 = 'xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"';
    const { skipped } = await imported(
      cf('A1:A9', `<cfRule type="dataBar" priority="1"><dataBar/><extLst><ext ${x14}><x14:id>{1}</x14:id></ext></extLst></cfRule>`) +
        `<extLst><ext ${x14}><x14:conditionalFormattings>` +
        '<x14:conditionalFormatting><x14:cfRule type="dataBar" id="{1}"/><xm:sqref>A1:A9</xm:sqref></x14:conditionalFormatting>' +
        '<x14:conditionalFormatting><x14:cfRule type="iconSet" priority="2" id="{2}"/><xm:sqref>B1:B9</xm:sqref></x14:conditionalFormatting>' +
        '</x14:conditionalFormattings></ext></extLst>',
    );
    expect(skipped).toBe(2);
  });

  it('bounds the ranges of a hostile file', async () => {
    const sqref = Array.from({ length: 1500 }, (_, i) => `A${2 * i + 1}`).join(' ');
    const { rules, skipped } = await imported(
      cf(sqref, more('1', 'dxfId="0" priority="1"'), more('2', 'dxfId="0" priority="2"')),
    );
    expect(rules).toHaveLength(1);
    expect(skipped).toBe(1);
    // A rule left out anyway takes no room from the ones below it.
    const scale = '<cfRule type="colorScale" priority="1"><colorScale/></cfRule>';
    const below = await imported(
      cf(sqref, scale) + cf(sqref, more('2', 'dxfId="0" priority="2"')),
    );
    expect(below).toMatchObject({ rules: [{ value: '2' }], skipped: 1 });
  });
});
