import { describe, expect, it } from 'vitest';
import { formatNumber, isDateFormat } from '../../src/model/chart-number-format';

describe('formatNumber', () => {
  it.each([
    [1234.5, undefined, '1234.5'],
    [0.1 + 0.2, 'General', '0.3'],
    [1234567.891, '#,##0.00', '1,234,567.89'],
    [0.425, '0%', '43%'],
    [0.425, '0.0%', '42.5%'],
    [-1234, '#,##0;(#,##0)', '(1,234)'],
    [-0.2, '0', '0'],
    [0, '0;-0;"-"', '-'],
    [1500, '"$"#,##0', '$1,500'],
    [1500, '[$€-407]#,##0', '€1,500'],
    [2_500_000, '0.0,,"M"', '2.5M'],
    [12345, '0.00E+00', '1.23E+04'],
    [5, '[>=10]"high";"low"', 'low'],
    [1.005, '0.00', '1.01'],
    [44197, 'mmm\\-yy', 'Jan-21'],
    [44197, 'yyyy-mm-dd', '2021-01-01'],
    [44197.75, 'h:mm AM/PM', '6:00 PM'],
  ])('%s as %s', (value, code, shown) => {
    expect(formatNumber(value as number, code as string | undefined)).toBe(shown);
  });

  it('never throws on codes and values no spreadsheet would hold', () => {
    const codes = ['0'.repeat(300), `0.${'0'.repeat(200)}`, '%'.repeat(200) + '0', '"', '\\', '[', '[$', '[>', ';;;;', 'E+', 'mmmmmmmm', '', '*', '_'];
    for (const code of codes) {
      for (const value of [0, -1, 1e300, -1e300, 5e-324, NaN, Infinity]) {
        expect(typeof formatNumber(value, code)).toBe('string');
      }
    }
  });

  it('tells dates from numbers', () => {
    expect(isDateFormat('d/m/yy')).toBe(true);
    expect(isDateFormat('0 "days"')).toBe(false);
    expect(isDateFormat('General')).toBe(false);
  });
});
