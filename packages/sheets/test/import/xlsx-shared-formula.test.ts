import { describe, expect, it } from 'vitest';
import { parseRef } from '../../src/model/core/coordinates';
import { SharedFormulas } from '../../src/import/xlsx-shared-formula';

/** `formula` written at `from`, as the cell at `to` gets it. */
function moved(formula: string, from: string, to: string): string | undefined {
  const shared = new SharedFormulas({ chars: 1_000_000 });
  shared.define('0', parseRef(from), formula, true);
  return shared.expand('0', parseRef(to));
}

describe('SharedFormulas', () => {
  it.each([
    ['=A1*2', '=B3*2'],
    ['=$A$1+$A1+A$1', '=$A$1+$A3+B$1'],
    ['=SUM(A1:B2)', '=SUM(B3:C4)'],
    ['=SUM(A$1:A1)', '=SUM(B$1:B3)'],
    ['=SUM(A:A)+SUM($A:B)', '=SUM(B:B)+SUM($A:C)'],
    ['=SUM(1:1)+SUM($1:2)', '=SUM(3:3)+SUM($1:4)'],
    ['=a1+Sum(b:b)', '=B3+Sum(C:C)'],
  ])('moves the relative parts of %s', (formula, expected) => {
    expect(moved(formula, 'C1', 'D3')).toBe(expected);
  });

  it.each([
    ['=Data!A1+Data!$A$1', '=Data!B3+Data!$A$1'],
    ["='Q1 A1'!A1", "='Q1 A1'!B3"],
    ["='It''s A1'!A1:B2", "='It''s A1'!B3:C4"],
    ["='A1'!A:A", "='A1'!B:B"],
    ['=매출!A1', '=매출!B3'],
    ['=[1]Data!A1', '=[1]Data!B3'],
    ["='[1]A 1'!A1", "='[1]A 1'!B3"],
    ['=SUM(Jan:Mar!A1)', '=SUM(Jan:Mar!B3)'],
    ['=SUM(Data!A1:Data!B2)', '=SUM(Data!B3:Data!C4)'],
  ])('moves references to other sheets, not their names: %s', (formula, expected) => {
    expect(moved(formula, 'C1', 'D3')).toBe(expected);
  });

  it.each([
    ['="A1 ""B2"" "&A1', '="A1 ""B2"" "&B3'],
    ['=LOG10(A1)', '=LOG10(B3)'],
    ['=log10 (A1)', '=log10 (B3)'],
    ['=SUM(A1 (A1:B2))', '=SUM(B3 (B3:C4))'],
    ['=SUM(A1:INDEX(A:A,5))', '=SUM(B3:INDEX(B:B,5))'],
    ['=Rate_A1*A1+합계A1+_A1', '=Rate_A1*B3+합계A1+_A1'],
    ['=ZZZ1+A1', '=ZZZ1+B3'],
    ['=SUM(T[Q1],T[[#This Row],[Q2]],A1)', '=SUM(T[Q1],T[[#This Row],[Q2]],B3)'],
    ['=1E5+A1+#REF!', '=1E5+B3+#REF!'],
  ])('leaves what only looks like a reference: %s', (formula, expected) => {
    expect(moved(formula, 'C1', 'D3')).toBe(expected);
  });

  it('writes #REF! for a reference moved off the grid', () => {
    expect(moved('=A2+$A$2', 'B3', 'B1')).toBe('=#REF!+$A$2');
    expect(moved('=SUM(A2:B9)', 'C3', 'C1')).toBe('=SUM(#REF!)');
    expect(moved('=Data!A1', 'C3', 'B3')).toBe('=Data!#REF!');
    expect(moved('=XFD1', 'A1', 'B1')).toBe('=#REF!');
    expect(moved('=A1048576', 'B1', 'B2')).toBe('=#REF!');
  });

  it('keeps odd text without throwing', () => {
    for (const formula of ['=', '="A1', "='A1", '=[[A1', '=A0+$+:A1:', '=😀']) {
      expect(() => moved(formula, 'C1', 'D3')).not.toThrow();
    }
  });

  it('follows the master before a cell, or else the first one', () => {
    const shared = new SharedFormulas({ chars: 1_000 });
    shared.define('0', parseRef('B1'), '=A1', true);
    // A cell that repeats the text is not a new master.
    shared.define('0', parseRef('B2'), '=A2+0', false);
    expect(shared.expand('0', parseRef('B3'))).toBe('=A3');
    shared.define('0', parseRef('C1'), '=A1*3', true);
    expect(shared.expand('0', parseRef('C2'))).toBe('=A2*3');
    expect(shared.expandFirst('0', parseRef('B4'))).toBe('=A4');
    expect(shared.expand('__proto__', parseRef('B3'))).toBeUndefined();
    expect(shared.expand(null, parseRef('B3'))).toBeUndefined();
  });

  it('stops once the text it may write is spent', () => {
    const budget = { chars: 16 };
    const shared = new SharedFormulas(budget);
    shared.define('0', parseRef('B1'), '=A1*2', true);
    expect(shared.expand('0', parseRef('B2'))).toBe('=A2*2');
    expect(shared.expand('0', parseRef('B3'))).toBe('=A3*2');
    shared.define('0', parseRef('C1'), '=A1*200000', true);
    expect(shared.expand('0', parseRef('C2'))).toBeUndefined();
    expect(shared.expandFirst('0', parseRef('C2'))).toBeUndefined();
  });
});
