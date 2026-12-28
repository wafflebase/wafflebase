import { describe, it, expect } from 'vitest';
import { MemStore } from '../../src/store/memory';
import { Sheet } from '../../src/model/worksheet/sheet';
import { Cell, Grid, Sref } from '../../src/model/core/types';
import {
  extractReferences,
  extractTokens,
  findReferenceTokenAtCursor,
  normalizeFormulaOnCommit,
} from '../../src/formula/formula';
import {
  formatCrossSheetRef,
  parseCrossSheetRef,
  toSrefs,
} from '../../src/model/core/coordinates';
import {
  moveFormula,
  redirectFormula,
  relocateFormula,
  shiftFormula,
} from '../../src/model/worksheet/shifting';

/** A sheet named `current` that sees `tabs` the way the frontend does. */
function createSheet(tabs: Record<string, Grid>, current = 'Sheet1'): Sheet {
  const sheet = new Sheet(new MemStore());
  const find = (key: string) =>
    Object.entries(tabs).find(([name]) => name.toUpperCase() === key)?.[1];
  sheet.setGridResolver((key: string, refs: Set<Sref>) => {
    const tab = find(key);
    if (!tab) return undefined;
    const grid: Grid = new Map();
    for (const ref of refs) {
      const cell = tab.get(ref);
      if (cell) grid.set(ref, cell);
    }
    return grid;
  });
  sheet.setFormulaResolver((key: string) => {
    const tab = find(key);
    if (!tab) return undefined;
    const formulas = new Map<Sref, string>();
    for (const [ref, cell] of tab) if (cell.f) formulas.set(ref, cell.f);
    return formulas;
  }, current);
  return sheet;
}

function cells(values: Record<string, Cell>): Grid {
  return new Map(Object.entries(values));
}

async function valueOf(formula: string, tabName: string): Promise<string> {
  const sheet = createSheet({
    [tabName]: cells({ A1: { v: '7' }, A2: { v: '5' } }),
  });
  await sheet.setData({ r: 3, c: 3 }, formula);
  return sheet.toDisplayString({ r: 3, c: 3 });
}

// Tab name, and how a formula spells it.
const Names: Array<[tab: string, spelled: string]> = [
  ['Two', 'Two'],
  ['Two', "'Two'"],
  ['Two', "'tWO'"],
  ['My Sheet', "'My Sheet'"],
  ['My Sheet', "'my sheet'"],
  ['2024', "'2024'"],
  ['A1', "'A1'"],
  ['둘째', "'둘째'"],
  ['둘째', '둘째'],
  ['시트2', '시트2'],
  ['売上2024', '売上2024'],
  ['𠮷野', '𠮷野'],
  ['Año', 'Año'],
  ['Año', 'AÑO'],
  ['Straße', 'Straße'],
  ['Straße', "'Straße'"],
  ['हिन्दी', 'हिन्दी'],
  ['my_data', 'my_data'],
  ['_raw', '_raw'],
  ['v1.2', 'v1.2'],
  ["Bob's", "'Bob''s'"],
  ["'''", "''''''''"],
  ['Wow!', "'Wow!'"],
  ['a:b', "'a:b'"],
  ['$5', "'$5'"],
  ['Sheet1 (2)', "'Sheet1 (2)'"],
  ['5" pipe', `'5" pipe'`],
  ['a,,b(,)', "'a,,b(,)'"],
  ['🍎 fruit', "'🍎 fruit'"],
];

describe('sheet names in formulas', () => {
  it.each(Names)('reads tab %s spelled %s', async (tab, spelled) => {
    expect(await valueOf(`=${spelled}!A1`, tab)).toBe('7');
    expect(await valueOf(`=${spelled}!$A$1`, tab)).toBe('7');
    expect(await valueOf(`=${spelled}!A$1+1`, tab)).toBe('8');
    expect(await valueOf(`=SUM(${spelled}!A1:A2)`, tab)).toBe('12');
    expect(await valueOf(`=SUM(${spelled}!$A$1,${spelled}!A2)`, tab)).toBe(
      '12',
    );
    expect(await valueOf(`=IF(1,,${spelled}!A1)&${spelled}!A1`, tab)).toBe(
      '07',
    );
    expect(await valueOf(`=SUM(${spelled}!A1:A2*2)`, tab)).toBe('24');
    expect(await valueOf(`=ROW(${spelled}!A2)`, tab)).toBe('2');
    expect(await valueOf(`=COLUMN(${spelled}!A1:B2)`, tab)).toBe('1');
    expect(await valueOf(`=ROWS(${spelled}!A1:A2)`, tab)).toBe('2');
    expect(await valueOf(`=VLOOKUP(5,${spelled}!A1:A2,1,FALSE)`, tab)).toBe(
      '5',
    );
  });

  it('keys one cell the same way however its sheet is spelled', () => {
    expect(
      Array.from(
        extractReferences("=Two!A1+'Two'!A1+'two'!A1+'My Sheet'!A1+둘째!A1"),
      ),
    ).toEqual(['TWO!A1', "'MY SHEET'!A1", '둘째!A1']);
    expect(Array.from(toSrefs(["'BOB''S'!$A$1:A2", "'TWO'!$B$1"]))).toEqual([
      "'BOB''S'!A1",
      "'BOB''S'!A2",
      'TWO!B1',
    ]);
  });

  it.each(Names)('round-trips the name of tab %s', (tab) => {
    expect(parseCrossSheetRef(formatCrossSheetRef(tab, 'A1'))).toEqual({
      sheetName: tab,
      localRef: 'A1',
    });
  });

  it('refreshes when the other sheet changes', async () => {
    const other = cells({ A1: { v: '7' } });
    const sheet = createSheet({ "Bob's 둘째": other });
    await sheet.setData({ r: 1, c: 1 }, "='Bob''s 둘째'!A1");
    await sheet.setData({ r: 1, c: 2 }, '=A1*2');
    other.set('A1', { v: '9' });
    await sheet.recalculateCrossSheetFormulas();
    expect(await sheet.toDisplayString({ r: 1, c: 1 })).toBe('9');
    expect(await sheet.toDisplayString({ r: 1, c: 2 })).toBe('18');
  });

  it('finds a cycle when each sheet spells the names its own way', async () => {
    const sheet = createSheet(
      {
        둘째: cells({ B1: { v: '', f: "='sheet three'!C1" } }),
        'Sheet Three': cells({
          C1: { v: '', f: '=D1' },
          D1: { v: '', f: "='BOB''S'!A1" },
        }),
      },
      "Bob's",
    );
    await sheet.setData({ r: 1, c: 1 }, "='둘째'!B1");
    await sheet.recalculateCrossSheetFormulas();
    expect(await sheet.toDisplayString({ r: 1, c: 1 })).toBe('#REF!');
  });

  it.each(['둘째!A1', "'Bob''s'!$A$1", "'a:b'!A1", 'v1.2!A1:B2'])(
    'leaves %s alone when local references move',
    (ref) => {
      const formula = `=A2+${ref}`;
      expect(shiftFormula(formula, 'row', 1, 1)).toBe(`=A3+${ref}`);
      expect(shiftFormula(formula, 'row', 2, -1)).toBe(`=#REF!+${ref}`);
      expect(moveFormula(formula, 'row', 2, 1, 5)).toBe(`=A4+${ref}`);
      expect(relocateFormula(formula, 1, 1)).toBe(`=B3+${ref}`);
      expect(redirectFormula(formula, new Map([['A2', 'C9']]))).toBe(
        `=C9+${ref}`,
      );
    },
  );

  it('takes the whole reference as one token for the formula bar', () => {
    expect(findReferenceTokenAtCursor("=1+'Bob''s'!A1", 6)).toEqual({
      start: 3,
      end: 14,
      text: "'Bob''s'!A1",
    });
    expect(findReferenceTokenAtCursor('=둘째!A1', 2)?.text).toBe('둘째!A1');
  });

  it('closes a parenthesis after a sheet name that holds one', () => {
    expect(normalizeFormulaOnCommit("=SUM('a(b'!A1,1")).toBe(
      "=SUM('a(b'!A1,1)",
    );
  });

  it('does not change how anything else is read', async () => {
    const types = (formula: string) =>
      extractTokens(formula).map(({ type, text }) => `${type} ${text}`);
    expect(types('=STDEV.S(A1:A2)')).toEqual([
      'FUNCNAME STDEV.S',
      'STRING (',
      'REFERENCE A1:A2',
      'STRING )',
    ]);
    expect(types('=my_name.x+A1')).toEqual([
      'FUNCNAME my_name.x',
      'ADD +',
      'REFERENCE A1',
    ]);
    expect(await valueOf('=STDEV.S(1,3)', 'x')).toMatch(/^1\.414/);
    expect(await valueOf('=LET(a.b,2,a.b*3)', 'x')).toBe('6');
    // Bare text was, and stays, not a formula.
    expect(await valueOf('=둘째', 'x')).toBe('#ERROR!');
    expect(await valueOf('=_raw', 'x')).toBe('#ERROR!');
    expect(await valueOf('=합계(1)', 'x')).toBe('#ERROR!');
    expect(await valueOf('둘째!A1', 'x')).toBe('둘째!A1');
    // A name that starts with a digit needs its quotes, as in Excel.
    expect(await valueOf('=2024!A1', '2024')).toBe('#ERROR!');
  });
});
