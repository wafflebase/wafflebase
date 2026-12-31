import { describe, it, expect, vi } from 'vitest';
import {
  evaluate,
  evaluateWithSpill,
  expandUnboundedRanges,
  extractFormulaRanges,
  extractReferences,
  extractTokens,
  isReferenceInsertPosition,
  findReferenceTokenAtCursor,
  normalizeFormulaOnCommit,
} from '../../src/formula/formula';
import { Grid, Cell, Range } from '../../src/model/core/types';

describe('Formula', () => {
  it('should correctly evaluate addition', () => {
    expect(evaluate('=1+2')).toBe('3');
    expect(evaluate('=10+5')).toBe('15');
    expect(evaluate('=100+200')).toBe('300');
  });

  it('should correctly evaluate unary postfix percentage operator', () => {
    expect(evaluate('=4%')).toBe('0.04');
    expect(evaluate('=4%*3')).toBe('0.12');
    expect(Number(evaluate('=5%+10%'))).toBeCloseTo(0.15);
    expect(evaluate('=4%3')).toBe('#ERROR!');
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '200' });
    expect(evaluate('=A1*5%', grid)).toBe('10');
  });

  it('should correctly evaluate subtraction', () => {
    expect(evaluate('=5-3')).toBe('2');
    expect(evaluate('=10-5')).toBe('5');
    expect(evaluate('=100-50')).toBe('50');
  });

  it('should correctly evaluate multiplication', () => {
    expect(evaluate('=2*3')).toBe('6');
    expect(evaluate('=10*5')).toBe('50');
    expect(evaluate('=100*2')).toBe('200');
  });

  it('should correctly evaluate division', () => {
    expect(evaluate('=6/2')).toBe('3');
    expect(evaluate('=10/5')).toBe('2');
    expect(evaluate('=100/4')).toBe('25');
  });

  it('should correctly evaluate complex formulas', () => {
    expect(evaluate('=2+3*4')).toBe('14');
    expect(evaluate('=(2+3)*4')).toBe('20');
    expect(evaluate('=10-5/2')).toBe('7.5');
    expect(evaluate('=(10-5)/2')).toBe('2.5');
  });

  it('should correctly evaluate exponentiation with ^', () => {
    expect(evaluate('=5^2')).toBe('25');
    expect(evaluate('=2^10')).toBe('1024');
    expect(Number(evaluate('=2^0.5'))).toBeCloseTo(Math.SQRT2);
    expect(evaluate('=2^0')).toBe('1');
    expect(evaluate('=0^0')).toBe('1');
  });

  it('should give ^ higher precedence than * and /', () => {
    expect(evaluate('=2*3^2')).toBe('18');
    expect(evaluate('=18/3^2')).toBe('2');
    expect(evaluate('=2+3^2')).toBe('11');
  });

  it('should bind unary minus tighter than ^', () => {
    // Matches Google Sheets / Excel: =-2^2 is (-2)^2 = 4, not -(2^2) = -4.
    expect(evaluate('=-2^2')).toBe('4');
    expect(evaluate('=-(2^2)')).toBe('-4');
    expect(evaluate('=-2^3')).toBe('-8');
  });

  it('should treat ^ as right-associative', () => {
    expect(evaluate('=2^3^2')).toBe('512');
    expect(evaluate('=(2^3)^2')).toBe('64');
  });

  it('should return #NUM! when ^ overflows', () => {
    expect(evaluate('=10^400')).toBe('#NUM!');
  });

  it('should correctly evaluate unary minus', () => {
    expect(evaluate('=-5')).toBe('-5');
    expect(evaluate('=-0')).toBe('0');
    expect(evaluate('=--5')).toBe('5');
    expect(evaluate('=---5')).toBe('-5');
  });

  it('should correctly evaluate unary plus', () => {
    expect(evaluate('=+5')).toBe('5');
    expect(evaluate('=+0')).toBe('0');
  });

  it('should give unary minus higher precedence than multiplication', () => {
    expect(evaluate('=-2*3')).toBe('-6');
    expect(evaluate('=-6/2')).toBe('-3');
    expect(evaluate('=2*-3')).toBe('-6');
  });

  it('should correctly evaluate unary minus with parentheses', () => {
    expect(evaluate('=-(2+3)')).toBe('-5');
    expect(evaluate('=-(10-3)')).toBe('-7');
  });

  it('should correctly evaluate unary minus with cell references', () => {
    const grid = {
      get: (ref: string) => {
        if (ref === 'A1') return { v: '10' } as Cell;
        return undefined;
      },
    } as unknown as Grid;
    expect(evaluate('=-A1', grid)).toBe('-10');
    expect(evaluate('=+A1', grid)).toBe('10');
  });

  it('should correctly evaluate string concatenation with &', () => {
    expect(evaluate('="hello"&" world"')).toBe('hello world');
    expect(evaluate('="a"&"b"&"c"')).toBe('abc');
    expect(evaluate('=""&""')).toBe('');
  });

  it('should coerce non-strings when using &', () => {
    expect(evaluate('=1&2')).toBe('12');
    expect(evaluate('=TRUE&FALSE')).toBe('TRUEFALSE');
    expect(evaluate('="count: "&5')).toBe('count: 5');
  });

  it('should give & lower precedence than arithmetic', () => {
    expect(evaluate('=1+2&3+4')).toBe('37');
  });

  it('should evaluate & with cell references', () => {
    const grid = {
      get: (ref: string) => {
        if (ref === 'A1') return { v: 'hello' } as Cell;
        if (ref === 'B1') return { v: 'world' } as Cell;
        return undefined;
      },
    } as unknown as Grid;
    expect(evaluate('=A1&" "&B1', grid)).toBe('hello world');
  });

  it('should return top-left value of array literal in scalar context', () => {
    expect(evaluate('={1,2,3}')).toBe('1');
    expect(evaluate('={10;20;30}')).toBe('10');
    expect(evaluate('={1,2;3,4}')).toBe('1');
    expect(evaluate('={"a","b"}')).toBe('a');
  });

  it('should use array literals with SUM', () => {
    expect(evaluate('=SUM({1,2,3})')).toBe('6');
    expect(evaluate('=SUM({1,2;3,4})')).toBe('10');
    expect(evaluate('=SUM({10;20;30})')).toBe('60');
  });

  it('should use array literals with AVERAGE and COUNT', () => {
    expect(evaluate('=AVERAGE({2,4,6})')).toBe('4');
    expect(evaluate('=COUNT({1,2,3})')).toBe('3');
  });

  it('should use boolean array products with SUMPRODUCT', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: 'North' } as Cell);
    grid.set('A2', { v: 'South' } as Cell);
    grid.set('A3', { v: 'North' } as Cell);
    grid.set('B1', { v: '10' } as Cell);
    grid.set('B2', { v: '20' } as Cell);
    grid.set('B3', { v: '30' } as Cell);

    expect(evaluate('=SUMPRODUCT((A1:A3="North")*B1:B3)', grid)).toBe('40');
  });

  it('should compare array literal cell references by value', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '5' } as Cell);
    grid.set('B1', { v: '10' } as Cell);

    expect(evaluate('={A1,B1}=10', grid)).toBe('FALSE');
    expect(evaluateWithSpill('={A1,B1}=10', grid)).toBe('FALSE');
    expect(evaluate('=SUMPRODUCT({A1,B1}=10,{1,1})', grid)).toBe('1');
  });

  it('should use array literal reference comparisons with SUMPRODUCT', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: 'North' } as Cell);
    grid.set('A2', { v: 'South' } as Cell);
    grid.set('B1', { v: '10' } as Cell);
    grid.set('B2', { v: '20' } as Cell);

    expect(evaluate('=SUMPRODUCT(({A1,A2}="North")*{B1,B2})', grid)).toBe('10');
  });

  it('should reject SUMPRODUCT arrays with different shapes', () => {
    expect(evaluate('=SUMPRODUCT({1,2,3,4},{1,2;3,4})')).toBe('#VALUE!');
  });

  it('should use array literals in arithmetic', () => {
    expect(evaluate('={1,2,3}+10')).toBe('11');
  });

  it('should handle scientific notation', () => {
    expect(evaluate('=1.5E3')).toBe('1500');
    expect(evaluate('=1E-3')).toBe('0.001');
    expect(evaluate('=2.5e+2')).toBe('250');
    expect(evaluate('=1E3+1E2')).toBe('1100');
  });

  it('should evaluate LET with single binding', () => {
    expect(evaluate('=LET(x, 5, x*2)')).toBe('10');
  });

  it('should evaluate LET with multiple bindings', () => {
    expect(evaluate('=LET(x, 1, y, 2, x+y)')).toBe('3');
    expect(evaluate('=LET(x, 5, y, x+1, x*y)')).toBe('30');
  });

  it('should evaluate LAMBDA with immediate call', () => {
    expect(evaluate('=LAMBDA(x, x*2)(5)')).toBe('10');
    expect(evaluate('=LAMBDA(x, y, x+y)(3, 4)')).toBe('7');
  });

  it('should coerce numeric strings to numbers in arithmetic', () => {
    expect(evaluate('=SUM("5","3")')).toBe('8');
    expect(evaluate('="10"+5')).toBe('15');
    expect(evaluate('="7"*2')).toBe('14');
  });

  it('should return #DIV/0! for division by zero', () => {
    expect(evaluate('=1/0')).toBe('#DIV/0!');
    expect(evaluate('=0/0')).toBe('#DIV/0!');
    expect(evaluate('=-5/0')).toBe('#DIV/0!');
  });

  it('should unescape doubled quotes in string literals', () => {
    expect(evaluate('="say ""hello"""')).toBe('say "hello"');
    expect(evaluate('=""""')).toBe('"');
    expect(evaluate('="no quotes"')).toBe('no quotes');
  });

  it('should handle empty args inside strings with escaped quotes', () => {
    expect(evaluate('=IF("a""b"="a""b",1,)')).toBe('1');
  });

  it('should handle empty arguments in IF', () => {
    expect(evaluate('=IF(TRUE,,1)')).toBe('0');
    expect(evaluate('=IF(FALSE,,1)')).toBe('1');
    expect(evaluate('=IF(TRUE,1,)')).toBe('1');
    expect(evaluate('=IF(FALSE,1,)')).toBe('0');
  });

  it('should handle empty arguments in SUM', () => {
    expect(evaluate('=SUM(1,,3)')).toBe('4');
    expect(evaluate('=SUM(,,5)')).toBe('5');
  });

  it('should treat empty condition as FALSE', () => {
    expect(evaluate('=IF(,1,2)')).toBe('2');
  });

  it('should correctly evaluate functions', () => {
    expect(evaluate('=SUM(0)')).toBe('0');
    expect(evaluate('=SUM(1,2,3)')).toBe('6');
    expect(evaluate('=SUM(true,false,true)')).toBe('2');
  });

  it('should handle reversed ranges (e.g. F6:A1)', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' });
    grid.set('A2', { v: '2' });
    grid.set('A3', { v: '3' });
    grid.set('B1', { v: '4' });
    grid.set('B2', { v: '5' });
    grid.set('B3', { v: '6' });
    grid.set('C1', { v: '7' });
    grid.set('C2', { v: '8' });
    grid.set('C3', { v: '9' });

    expect(evaluate('=SUM(A1:C3)', grid)).toBe('45');
    expect(evaluate('=SUM(A3:C1)', grid)).toBe('45');
    expect(evaluate('=SUM(C1:A3)', grid)).toBe('45');
    expect(evaluate('=SUM(C3:A1)', grid)).toBe('45');
    expect(evaluate('=SUM(A3:A1)', grid)).toBe('6');
    expect(evaluate('=SUM(B$3:B$1)', grid)).toBe('15');
    expect(evaluate('=SUM($C$3:$A$1)', grid)).toBe('45');

    expect(evaluate('=COUNT(C3:A1)', grid)).toBe('9');
    expect(evaluate('=AVERAGE(C3:A1)', grid)).toBe('5');
  });

  it('should correctly evaluate ABS function', () => {
    expect(evaluate('=ABS(-5)')).toBe('5');
    expect(evaluate('=ABS(5)')).toBe('5');
  });

  it('should correctly evaluate ROUND function', () => {
    expect(evaluate('=ROUND(1.234,2)')).toBe('1.23');
    expect(evaluate('=ROUND(1.235,2)')).toBe('1.24');
    expect(evaluate('=ROUND(-1.5)')).toBe('-2');
    expect(evaluate('=ROUND(1234,-2)')).toBe('1200');
  });

  it('should correctly evaluate ROUNDUP function', () => {
    expect(evaluate('=ROUNDUP(1.21,1)')).toBe('1.3');
    expect(evaluate('=ROUNDUP(-1.21,1)')).toBe('-1.3');
    expect(evaluate('=ROUNDUP(1234,-2)')).toBe('1300');
  });

  it('should correctly evaluate ROUNDDOWN function', () => {
    expect(evaluate('=ROUNDDOWN(1.29,1)')).toBe('1.2');
    expect(evaluate('=ROUNDDOWN(-1.29,1)')).toBe('-1.2');
    expect(evaluate('=ROUNDDOWN(1299,-2)')).toBe('1200');
  });

  it('should correctly evaluate INT function', () => {
    expect(evaluate('=INT(1.9)')).toBe('1');
    expect(evaluate('=INT(-1.1)')).toBe('-2');
  });

  it('should correctly evaluate MOD function', () => {
    expect(evaluate('=MOD(10,3)')).toBe('1');
    expect(evaluate('=MOD(-10,3)')).toBe('2');
    expect(evaluate('=MOD(10,-3)')).toBe('-2');
    expect(evaluate('=MOD(10,0)')).toBe('#DIV/0!');
  });

  it('should correctly evaluate SQRT function', () => {
    expect(evaluate('=SQRT(9)')).toBe('3');
    expect(evaluate('=SQRT(-1)')).toBe('#NUM!');
  });

  it('should return #NUM! on numeric overflow', () => {
    expect(evaluate('=1.5E308 * 10')).toBe('#NUM!');
    expect(evaluate('=1E300 / 1E-100')).toBe('#NUM!');
    expect(evaluate('=EXP(1000)')).toBe('#NUM!');
    expect(evaluate('=POWER(10,1000)')).toBe('#NUM!');
    expect(evaluate('=FACT(200)')).toBe('#NUM!');
    expect(evaluate('=PRODUCT(1E200, 1E200)')).toBe('#NUM!');
    expect(evaluate('=1E309')).toBe('#NUM!');
    expect(evaluate('=SUM(1E308, 1E308)')).toBe('#NUM!');
    expect(evaluate('=MULTIPLY(1E200, 1E200)')).toBe('#NUM!');
    expect(evaluate('=ADD(1.5E308, 1.5E308)')).toBe('#NUM!');
    expect(evaluate('=1 * "1E999"')).toBe('#NUM!');
  });

  it('should correctly evaluate POWER function', () => {
    expect(evaluate('=POWER(2,3)')).toBe('8');
    expect(evaluate('=POWER(9,0.5)')).toBe('3');
  });

  it('should correctly evaluate PRODUCT function', () => {
    expect(evaluate('=PRODUCT(2,3,4)')).toBe('24');
    expect(evaluate('=PRODUCT(10,0.5)')).toBe('5');
    expect(evaluate('=PRODUCT(TRUE,5)')).toBe('5');
  });

  it('should correctly evaluate MEDIAN function', () => {
    expect(evaluate('=MEDIAN(1,3,2)')).toBe('2');
    expect(evaluate('=MEDIAN(1,2,3,4)')).toBe('2.5');
    expect(evaluate('=MEDIAN(10)')).toBe('10');
  });

  it('should correctly evaluate RAND function', () => {
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.25);
    expect(evaluate('=RAND()')).toBe('0.25');
    randomSpy.mockRestore();
  });

  it('should correctly evaluate RANDBETWEEN function', () => {
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    expect(evaluate('=RANDBETWEEN(1,3)')).toBe('2');
    randomSpy.mockRestore();
    expect(evaluate('=RANDBETWEEN(3,1)')).toBe('#VALUE!');
  });

  it('should correctly evaluate comparison operators', () => {
    expect(evaluate('=1=1')).toBe('TRUE');
    expect(evaluate('=1=2')).toBe('FALSE');
    expect(evaluate('=1<>2')).toBe('TRUE');
    expect(evaluate('=1<>1')).toBe('FALSE');
    expect(evaluate('=1<2')).toBe('TRUE');
    expect(evaluate('=2<1')).toBe('FALSE');
    expect(evaluate('=2>1')).toBe('TRUE');
    expect(evaluate('=1>2')).toBe('FALSE');
    expect(evaluate('=1<=1')).toBe('TRUE');
    expect(evaluate('=1<=2')).toBe('TRUE');
    expect(evaluate('=2<=1')).toBe('FALSE');
    expect(evaluate('=1>=1')).toBe('TRUE');
    expect(evaluate('=2>=1')).toBe('TRUE');
    expect(evaluate('=1>=2')).toBe('FALSE');
  });

  it('should compare strings lexicographically', () => {
    expect(evaluate('="abc"="abc"')).toBe('TRUE');
    expect(evaluate('="abc"="def"')).toBe('FALSE');
    expect(evaluate('="a"<"b"')).toBe('TRUE');
    expect(evaluate('="b">"a"')).toBe('TRUE');
    expect(evaluate('="abc"<>"def"')).toBe('TRUE');
    expect(evaluate('="abc"<>"abc"')).toBe('FALSE');
    expect(evaluate('="a"<="a"')).toBe('TRUE');
    expect(evaluate('="a"<="b"')).toBe('TRUE');
    expect(evaluate('="b">="a"')).toBe('TRUE');
  });

  it('should compare strings case-insensitively', () => {
    expect(evaluate('="ABC"="abc"')).toBe('TRUE');
    expect(evaluate('="Hello"="hello"')).toBe('TRUE');
    expect(evaluate('="A"<"b"')).toBe('TRUE');
  });

  it('should return false for equality between different types', () => {
    expect(evaluate('=1="1"')).toBe('FALSE');
    expect(evaluate('=0=""')).toBe('FALSE');
  });

  it('should order numbers below strings in comparisons', () => {
    expect(evaluate('=1<"a"')).toBe('TRUE');
    expect(evaluate('="a">1')).toBe('TRUE');
  });

  it('should correctly evaluate string literals', () => {
    expect(evaluate('="hello"')).toBe('hello');
    expect(evaluate('="hello world"')).toBe('hello world');
  });

  it('should correctly evaluate IF function', () => {
    expect(evaluate('=IF(TRUE,1,2)')).toBe('1');
    expect(evaluate('=IF(FALSE,1,2)')).toBe('2');
    expect(evaluate('=IF(TRUE,"yes","no")')).toBe('yes');
    expect(evaluate('=IF(FALSE,"yes","no")')).toBe('no');
    expect(evaluate('=IF(1>0,10,20)')).toBe('10');
    expect(evaluate('=IF(1<0,10,20)')).toBe('20');
    expect(evaluate('=IF(TRUE,1)')).toBe('1');
    expect(evaluate('=IF(FALSE,1)')).toBe('FALSE');
  });

  it('should correctly evaluate IFS function', () => {
    expect(evaluate('=IFS(1=0,"a",2=2,"b")')).toBe('b');
    expect(evaluate('=IFS(TRUE,1,FALSE,2)')).toBe('1');
    expect(evaluate('=IFS(FALSE,1,FALSE,2)')).toBe('#N/A');
    expect(evaluate('=IFS(TRUE)')).toBe('#N/A');
  });

  it('should correctly evaluate SWITCH function', () => {
    expect(evaluate('=SWITCH(2,1,"a",2,"b","c")')).toBe('b');
    expect(evaluate('=SWITCH("x","y",1,"z",2,3)')).toBe('3');
    expect(evaluate('=SWITCH(1,2,"a")')).toBe('#N/A');
  });

  it('should correctly evaluate AND function', () => {
    expect(evaluate('=AND(TRUE,TRUE)')).toBe('TRUE');
    expect(evaluate('=AND(TRUE,FALSE)')).toBe('FALSE');
    expect(evaluate('=AND(FALSE,FALSE)')).toBe('FALSE');
    expect(evaluate('=AND(TRUE,TRUE,TRUE)')).toBe('TRUE');
    expect(evaluate('=AND(TRUE,TRUE,FALSE)')).toBe('FALSE');
    expect(evaluate('=AND(1,1)')).toBe('TRUE');
    expect(evaluate('=AND(1,0)')).toBe('FALSE');
  });

  it('should correctly evaluate OR function', () => {
    expect(evaluate('=OR(TRUE,TRUE)')).toBe('TRUE');
    expect(evaluate('=OR(TRUE,FALSE)')).toBe('TRUE');
    expect(evaluate('=OR(FALSE,FALSE)')).toBe('FALSE');
    expect(evaluate('=OR(FALSE,FALSE,TRUE)')).toBe('TRUE');
    expect(evaluate('=OR(0,0)')).toBe('FALSE');
    expect(evaluate('=OR(0,1)')).toBe('TRUE');
  });

  it('should correctly evaluate NOT function', () => {
    expect(evaluate('=NOT(TRUE)')).toBe('FALSE');
    expect(evaluate('=NOT(FALSE)')).toBe('TRUE');
    expect(evaluate('=NOT(1)')).toBe('FALSE');
    expect(evaluate('=NOT(0)')).toBe('TRUE');
  });

  it('should correctly evaluate combined logical formulas', () => {
    expect(evaluate('=IF(AND(1>0,2>1),"yes","no")')).toBe('yes');
    expect(evaluate('=IF(OR(1>2,2>1),"yes","no")')).toBe('yes');
    expect(evaluate('=IF(NOT(FALSE),1,2)')).toBe('1');
  });

  it('should display #ERROR! for invalid formulas', () => {
    expect(evaluate('=1+')).toBe('#ERROR!');
    expect(evaluate('=SUM(1,2,3')).toBe('#ERROR!');
  });

  it('should return #NAME? for unresolved names', () => {
    expect(evaluate('=UNKNOWNFUNC(1)')).toBe('#NAME?');
    expect(evaluate('=abc')).toBe('#NAME?');
    expect(evaluate('=FOO+1')).toBe('#NAME?');
    expect(evaluate('=NOTAFUNCTION()')).toBe('#NAME?');
  });

  it('should normalize missing trailing function parenthesis on commit', () => {
    expect(normalizeFormulaOnCommit('=SUM(1,2,3')).toBe('=SUM(1,2,3)');
  });

  it('should not normalize unrelated invalid formulas on commit', () => {
    expect(normalizeFormulaOnCommit('=1+')).toBe('=1+');
  });

  it('should display #N/A for invalid arguments', () => {
    expect(evaluate('=SUM()')).toBe('#N/A');
  });

  it('should correctly evaluate AVERAGE function', () => {
    expect(evaluate('=AVERAGE(1,2,3)')).toBe('2');
    expect(evaluate('=AVERAGE(10,20)')).toBe('15');
    expect(evaluate('=AVERAGE(5)')).toBe('5');
    expect(evaluate('=AVERAGE(1,2,3,4,5)')).toBe('3');
    expect(evaluate('=AVERAGE(0,0,0)')).toBe('0');
  });

  it('should correctly evaluate MIN function', () => {
    expect(evaluate('=MIN(1,2,3)')).toBe('1');
    expect(evaluate('=MIN(5,3,8,1,9)')).toBe('1');
    expect(evaluate('=MIN(-5,0,5)')).toBe('-5');
    expect(evaluate('=MIN(42)')).toBe('42');
  });

  it('should correctly evaluate MAX function', () => {
    expect(evaluate('=MAX(1,2,3)')).toBe('3');
    expect(evaluate('=MAX(5,3,8,1,9)')).toBe('9');
    expect(evaluate('=MAX(-5,0,5)')).toBe('5');
    expect(evaluate('=MAX(42)')).toBe('42');
  });

  it('should correctly evaluate COUNT function', () => {
    expect(evaluate('=COUNT(1,2,3)')).toBe('3');
    expect(evaluate('=COUNT(1,"hello",TRUE)')).toBe('2');
    expect(evaluate('=COUNT(TRUE,FALSE)')).toBe('2');
  });

  it('should correctly evaluate COUNTA function', () => {
    expect(evaluate('=COUNTA(1,"hello",TRUE)')).toBe('3');
    expect(evaluate('=COUNTA(1,2,3)')).toBe('3');
  });

  it('should correctly evaluate COUNTBLANK function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('A2', { v: '' });
    grid.set('A4', { v: 'hello' });

    expect(evaluate('=COUNTBLANK(A1:A4)', grid)).toBe('2');
    expect(evaluate('=COUNTBLANK("",A1)', grid)).toBe('1');
  });

  it('should correctly evaluate COUNTIF function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('A2', { v: '5' });
    grid.set('A3', { v: '15' });
    grid.set('A4', { v: 'apple' });
    grid.set('A5', { v: 'Apricot' });

    expect(evaluate('=COUNTIF(A1:A5,">=10")', grid)).toBe('2');
    expect(evaluate('=COUNTIF(A1:A5,"a*")', grid)).toBe('2');
    expect(evaluate('=COUNTIF(A1:A5,"<>5")', grid)).toBe('4');
  });

  it('should correctly evaluate SUMIF function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: 'east' });
    grid.set('A2', { v: 'west' });
    grid.set('A3', { v: 'east' });
    grid.set('B1', { v: '10' });
    grid.set('B2', { v: '20' });
    grid.set('B3', { v: '30' });

    expect(evaluate('=SUMIF(A1:A3,"east",B1:B3)', grid)).toBe('40');
    expect(evaluate('=SUMIF(B1:B3,">15")', grid)).toBe('50');
  });

  it('should correctly evaluate COUNTIFS function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: 'north' });
    grid.set('A2', { v: 'north' });
    grid.set('A3', { v: 'south' });
    grid.set('B1', { v: '10' });
    grid.set('B2', { v: '20' });
    grid.set('B3', { v: '30' });

    expect(evaluate('=COUNTIFS(A1:A3,"north",B1:B3,">15")', grid)).toBe('1');
    expect(evaluate('=COUNTIFS(A1:A3,"south",B1:B3,">15")', grid)).toBe('1');
  });

  it('should correctly evaluate SUMIFS function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: 'north' });
    grid.set('A2', { v: 'north' });
    grid.set('A3', { v: 'south' });
    grid.set('B1', { v: '10' });
    grid.set('B2', { v: '20' });
    grid.set('B3', { v: '30' });
    grid.set('C1', { v: '1' });
    grid.set('C2', { v: '2' });
    grid.set('C3', { v: '3' });

    expect(evaluate('=SUMIFS(B1:B3,A1:A3,"north",C1:C3,">1")', grid)).toBe(
      '20',
    );
    expect(evaluate('=SUMIFS(B1:B3,A1:A3,"south",C1:C3,">1")', grid)).toBe(
      '30',
    );
  });

  it('should correctly evaluate MATCH function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('A2', { v: '20' });
    grid.set('A3', { v: '30' });
    grid.set('B1', { v: '30' });
    grid.set('B2', { v: '20' });
    grid.set('B3', { v: '10' });
    grid.set('C1', { v: 'apple' });
    grid.set('C2', { v: 'banana' });
    grid.set('C3', { v: 'carrot' });

    expect(evaluate('=MATCH(20,A1:A3,0)', grid)).toBe('2');
    expect(evaluate('=MATCH("BANANA",C1:C3,0)', grid)).toBe('2');
    expect(evaluate('=MATCH(25,A1:A3,1)', grid)).toBe('2');
    expect(evaluate('=MATCH(25,B1:B3,-1)', grid)).toBe('1');
    expect(evaluate('=MATCH(25,A1:B3,0)', grid)).toBe('#N/A');
    // invalid search_type → #N/A
    expect(evaluate('=MATCH(20,A1:A3,2)', grid)).toBe('#N/A');
  });

  it('should correctly evaluate INDEX function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('B1', { v: '20' });
    grid.set('C1', { v: '30' });
    grid.set('A2', { v: '40' });
    grid.set('B2', { v: '50' });
    grid.set('C2', { v: '60' });

    expect(evaluate('=INDEX(A1:C2,2,3)', grid)).toBe('60');
    expect(evaluate('=INDEX(A1:C1,2)', grid)).toBe('20');
    expect(evaluate('=INDEX(A1:C2)', grid)).toBe('10');
    expect(evaluate('=INDEX(A1:C2,3,1)', grid)).toBe('#REF!');
    expect(evaluate('=INDEX(A1:C2,0,1)', grid)).toBe('#VALUE!');
  });

  it('should correctly evaluate VLOOKUP function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: 'A' });
    grid.set('A2', { v: 'B' });
    grid.set('A3', { v: 'C' });
    grid.set('B1', { v: '10' });
    grid.set('B2', { v: '20' });
    grid.set('B3', { v: '30' });
    grid.set('D1', { v: '1' });
    grid.set('D2', { v: '5' });
    grid.set('D3', { v: '10' });
    grid.set('E1', { v: '100' });
    grid.set('E2', { v: '500' });
    grid.set('E3', { v: '1000' });

    expect(evaluate('=VLOOKUP("b",A1:B3,2,FALSE)', grid)).toBe('20');
    expect(evaluate('=VLOOKUP(7,D1:E3,2,TRUE)', grid)).toBe('500');
    expect(evaluate('=VLOOKUP(0,D1:E3,2,TRUE)', grid)).toBe('#N/A');
    expect(evaluate('=VLOOKUP("z",A1:B3,2,FALSE)', grid)).toBe('#N/A');
    expect(evaluate('=VLOOKUP("A",A1:B3,3,FALSE)', grid)).toBe('#REF!');
  });

  it('should correctly evaluate HLOOKUP function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' });
    grid.set('B1', { v: '5' });
    grid.set('C1', { v: '10' });
    grid.set('A2', { v: '10' });
    grid.set('B2', { v: '50' });
    grid.set('C2', { v: '100' });
    grid.set('A3', { v: '100' });
    grid.set('B3', { v: '500' });
    grid.set('C3', { v: '1000' });

    expect(evaluate('=HLOOKUP(5,A1:C3,2,FALSE)', grid)).toBe('50');
    expect(evaluate('=HLOOKUP(7,A1:C3,3,TRUE)', grid)).toBe('500');
    expect(evaluate('=HLOOKUP(0,A1:C3,2,TRUE)', grid)).toBe('#N/A');
    expect(evaluate('=HLOOKUP(8,A1:C3,2,FALSE)', grid)).toBe('#N/A');
    expect(evaluate('=HLOOKUP(5,A1:C3,4,FALSE)', grid)).toBe('#REF!');
  });

  it('should correctly evaluate TRIM function', () => {
    expect(evaluate('=TRIM("  hello  ")')).toBe('hello');
    expect(evaluate('=TRIM("hello")')).toBe('hello');
    expect(evaluate('=TRIM("  spaces  ")')).toBe('spaces');
    expect(evaluate('=TRIM("  hello   world  ")')).toBe('hello world');
    expect(evaluate('=TRIM("hello   world")')).toBe('hello world');
    expect(evaluate('=TRIM("\thello\t\tworld\t")')).toBe('hello world');
    expect(evaluate('=TRIM("hello\n\nworld")')).toBe('hello world');
    expect(evaluate('=TRIM("  hello \t\n  world  ")')).toBe('hello world');
    expect(evaluate('=TRIM("")')).toBe('');
    expect(evaluate('=TRIM("   \t\n   ")')).toBe('');
  });

  it('should correctly evaluate LEN function', () => {
    expect(evaluate('=LEN("hello")')).toBe('5');
    expect(evaluate('=LEN("")')).toBe('0');
    expect(evaluate('=LEN("hello world")')).toBe('11');
  });

  it('should correctly evaluate LEFT function', () => {
    expect(evaluate('=LEFT("hello",3)')).toBe('hel');
    expect(evaluate('=LEFT("hello",1)')).toBe('h');
    expect(evaluate('=LEFT("hello")')).toBe('h');
    expect(evaluate('=LEFT("hello",10)')).toBe('hello');
  });

  it('should correctly evaluate RIGHT function', () => {
    expect(evaluate('=RIGHT("hello",3)')).toBe('llo');
    expect(evaluate('=RIGHT("hello",1)')).toBe('o');
    expect(evaluate('=RIGHT("hello")')).toBe('o');
    expect(evaluate('=RIGHT("hello",10)')).toBe('hello');
  });

  it('should correctly evaluate MID function', () => {
    expect(evaluate('=MID("hello",2,3)')).toBe('ell');
    expect(evaluate('=MID("hello",1,5)')).toBe('hello');
    expect(evaluate('=MID("hello",3,1)')).toBe('l');
  });

  it('should correctly evaluate CONCATENATE function', () => {
    expect(evaluate('=CONCATENATE("hello"," ","world")')).toBe('hello world');
    expect(evaluate('=CONCATENATE("a","b")')).toBe('ab');
    expect(evaluate('=CONCATENATE("x","y","z")')).toBe('xyz');
  });

  it('should correctly evaluate CONCAT function', () => {
    expect(evaluate('=CONCAT("hello"," world")')).toBe('hello world');
    expect(evaluate('=CONCAT("a","b","c")')).toBe('abc');
  });

  it('should correctly evaluate FIND function', () => {
    expect(evaluate('=FIND("o","Hello")')).toBe('5');
    expect(evaluate('=FIND("l","Hello",4)')).toBe('4');
    expect(evaluate('=FIND("h","Hello")')).toBe('#VALUE!');
  });

  it('should correctly evaluate SEARCH function', () => {
    expect(evaluate('=SEARCH("h","Hello")')).toBe('1');
    expect(evaluate('=SEARCH("L","Hello",4)')).toBe('4');
    expect(evaluate('=SEARCH("?e*o","Hello")')).toBe('1');
    expect(evaluate('=SEARCH("z","Hello")')).toBe('#VALUE!');
  });

  it('should correctly evaluate LENB function', () => {
    expect(evaluate('=LENB("Hello")')).toBe('5');
    expect(evaluate('=LENB("café")')).toBe('5');
    expect(evaluate('=LENB("")')).toBe('0');
    expect(evaluate('=LENB("日本")')).toBe('6');
  });

  it('should correctly evaluate LEFTB function', () => {
    expect(evaluate('=LEFTB("Hello",3)')).toBe('Hel');
    expect(evaluate('=LEFTB("Hello")')).toBe('H');
    expect(evaluate('=LEFTB("Hello",10)')).toBe('Hello');
    // "café": c,a,f are 1 byte each; é is 2 bytes.
    expect(evaluate('=LEFTB("café",4)')).toBe('caf');
    expect(evaluate('=LEFTB("café",5)')).toBe('café');
    // A 3-byte ideograph does not fit in 2 bytes.
    expect(evaluate('=LEFTB("日本",2)')).toBe('');
    expect(evaluate('=LEFTB("日本",3)')).toBe('日');
    expect(evaluate('=LEFTB("Hello",-1)')).toBe('#VALUE!');
  });

  it('should correctly evaluate RIGHTB function', () => {
    expect(evaluate('=RIGHTB("Hello",3)')).toBe('llo');
    expect(evaluate('=RIGHTB("Hello")')).toBe('o');
    expect(evaluate('=RIGHTB("Hello",10)')).toBe('Hello');
    expect(evaluate('=RIGHTB("café",2)')).toBe('é');
    expect(evaluate('=RIGHTB("café",3)')).toBe('fé');
    expect(evaluate('=RIGHTB("日本",3)')).toBe('本');
  });

  it('should correctly evaluate MIDB function', () => {
    expect(evaluate('=MIDB("Hello",2,3)')).toBe('ell');
    expect(evaluate('=MIDB("Hello",1,5)')).toBe('Hello');
    expect(evaluate('=MIDB("café",4,2)')).toBe('é');
    expect(evaluate('=MIDB("café",1,4)')).toBe('caf');
    expect(evaluate('=MIDB("Hello",0,3)')).toBe('#VALUE!');
  });

  it('should correctly evaluate FINDB function', () => {
    expect(evaluate('=FINDB("l","Hello")')).toBe('3');
    expect(evaluate('=FINDB("l","Hello",4)')).toBe('4');
    expect(evaluate('=FINDB("z","Hello")')).toBe('#VALUE!');
    // "本" begins at byte 4 (each ideograph is 3 bytes).
    expect(evaluate('=FINDB("本","日本")')).toBe('4');
  });

  it('should correctly evaluate SEARCHB function', () => {
    expect(evaluate('=SEARCHB("L","Hello")')).toBe('3');
    expect(evaluate('=SEARCHB("h","Hello")')).toBe('1');
    expect(evaluate('=SEARCHB("?e*o","Hello")')).toBe('1');
    expect(evaluate('=SEARCHB("z","Hello")')).toBe('#VALUE!');
  });

  it('should correctly evaluate REPLACEB function', () => {
    expect(evaluate('=REPLACEB("Hello",2,3,"XY")')).toBe('HXYo');
    expect(evaluate('=REPLACEB("Hello",1,5,"World")')).toBe('World');
    // Replace the 3 bytes of "日" with "X".
    expect(evaluate('=REPLACEB("日本",1,3,"X")')).toBe('X本');
  });

  it('should correctly evaluate ASC function', () => {
    expect(evaluate('=ASC("ＨＥＬＬＯ")')).toBe('HELLO');
    expect(evaluate('=ASC("１２３")')).toBe('123');
    expect(evaluate('=ASC("Hello")')).toBe('Hello');
    expect(evaluate('=ASC("ｱｲｳ")')).toBe('ｱｲｳ');
    expect(evaluate('=ASC("アイウ")')).toBe('ｱｲｳ');
    expect(evaluate('=ASC("ガ")')).toBe('ｶﾞ');
  });

  it('should correctly evaluate TEXTJOIN function', () => {
    expect(evaluate('=TEXTJOIN("-",TRUE,"a","","b")')).toBe('a-b');
    expect(evaluate('=TEXTJOIN("-",FALSE,"a","","b")')).toBe('a--b');
    expect(evaluate('=TEXTJOIN(" ",TRUE,"hello","world")')).toBe('hello world');
  });

  it('should correctly evaluate LOWER function', () => {
    expect(evaluate('=LOWER("HeLLo")')).toBe('hello');
  });

  it('should correctly evaluate UPPER function', () => {
    expect(evaluate('=UPPER("HeLLo")')).toBe('HELLO');
  });

  it('should correctly evaluate PROPER function', () => {
    expect(evaluate('=PROPER("hello world")')).toBe('Hello World');
    expect(evaluate('=PROPER("mIxEd cAse")')).toBe('Mixed Case');
  });

  it('should correctly evaluate SUBSTITUTE function', () => {
    expect(evaluate('=SUBSTITUTE("abab","ab","x")')).toBe('xx');
    expect(evaluate('=SUBSTITUTE("ababab","ab","x",2)')).toBe('abxab');
    expect(evaluate('=SUBSTITUTE("hello","z","x",1)')).toBe('hello');
    expect(evaluate('=SUBSTITUTE("abc","a","x",0)')).toBe('#VALUE!');
  });

  it('should correctly evaluate TODAY function', () => {
    const result = evaluate('=TODAY()');
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('should correctly evaluate NOW function', () => {
    const result = evaluate('=NOW()');
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it('should correctly evaluate DATE function', () => {
    expect(evaluate('=DATE(2024,3,15)')).toBe('2024-03-15');
    expect(evaluate('=DATE(2024,13,1)')).toBe('2025-01-01');
  });

  it('should correctly evaluate TIME function', () => {
    expect(evaluate('=TIME(13,5,9)')).toBe('13:05:09');
    expect(evaluate('=TIME(25,0,0)')).toBe('01:00:00');
  });

  it('should correctly evaluate DAYS function', () => {
    expect(evaluate('=DAYS("2024-03-15","2024-03-10")')).toBe('5');
    expect(evaluate('=DAYS("invalid","2024-03-10")')).toBe('#VALUE!');
  });

  it('should correctly evaluate YEAR function', () => {
    expect(evaluate('=YEAR("2024-03-15")')).toBe('2024');
    expect(evaluate('=YEAR("invalid")')).toBe('#VALUE!');
  });

  it('should correctly evaluate MONTH function', () => {
    expect(evaluate('=MONTH("2024-03-15")')).toBe('3');
    expect(evaluate('=MONTH("invalid")')).toBe('#VALUE!');
  });

  it('should correctly evaluate DAY function', () => {
    expect(evaluate('=DAY("2024-03-15")')).toBe('15');
    expect(evaluate('=DAY("invalid")')).toBe('#VALUE!');
  });

  it('should correctly evaluate HOUR function', () => {
    expect(evaluate('=HOUR("13:45:30")')).toBe('13');
    expect(evaluate('=HOUR("2024-03-15T08:10:20")')).toBe('8');
    expect(evaluate('=HOUR("25:00:00")')).toBe('#VALUE!');
  });

  it('should correctly evaluate MINUTE function', () => {
    expect(evaluate('=MINUTE("13:45:30")')).toBe('45');
    expect(evaluate('=MINUTE("2024-03-15T08:10:20")')).toBe('10');
  });

  it('should correctly evaluate SECOND function', () => {
    expect(evaluate('=SECOND("13:45:30")')).toBe('30');
    expect(evaluate('=SECOND("2024-03-15T08:10:20")')).toBe('20');
  });

  it('should correctly evaluate WEEKDAY function', () => {
    expect(evaluate('=WEEKDAY("2024-03-17")')).toBe('1');
    expect(evaluate('=WEEKDAY("2024-03-17",2)')).toBe('7');
    expect(evaluate('=WEEKDAY("2024-03-17",3)')).toBe('6');
    expect(evaluate('=WEEKDAY("2024-03-17",9)')).toBe('#VALUE!');
  });

  it('should correctly evaluate ISBLANK function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '' });
    grid.set('A2', { v: 'value' });

    expect(evaluate('=ISBLANK(A1)', grid)).toBe('TRUE');
    expect(evaluate('=ISBLANK(A2)', grid)).toBe('FALSE');
    expect(evaluate('=ISBLANK("")')).toBe('FALSE');
  });

  it('should correctly evaluate ISNUMBER function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('A2', { v: 'hello' });

    expect(evaluate('=ISNUMBER(10)')).toBe('TRUE');
    expect(evaluate('=ISNUMBER("10")')).toBe('FALSE');
    expect(evaluate('=ISNUMBER(A1)', grid)).toBe('TRUE');
    expect(evaluate('=ISNUMBER(A2)', grid)).toBe('FALSE');
  });

  it('should correctly evaluate ISTEXT function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: 'hello' });
    grid.set('A2', { v: '10' });

    expect(evaluate('=ISTEXT("hello")')).toBe('TRUE');
    expect(evaluate('=ISTEXT(10)')).toBe('FALSE');
    expect(evaluate('=ISTEXT(A1)', grid)).toBe('TRUE');
    expect(evaluate('=ISTEXT(A2)', grid)).toBe('FALSE');
  });

  it('should correctly evaluate ISERROR function', () => {
    expect(evaluate('=ISERROR(SUM())')).toBe('TRUE');
    expect(evaluate('=ISERROR(10)')).toBe('FALSE');
  });

  it('should correctly evaluate ISERR function', () => {
    expect(evaluate('=ISERR(MOD(1,0))')).toBe('TRUE');
    expect(evaluate('=ISERR(SUM())')).toBe('FALSE');
  });

  it('should correctly evaluate ISNA function', () => {
    expect(evaluate('=ISNA(SUM())')).toBe('TRUE');
    expect(evaluate('=ISNA(MOD(1,0))')).toBe('FALSE');
  });

  it('should correctly evaluate ISLOGICAL function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: 'TRUE' });
    grid.set('A2', { v: '10' });

    expect(evaluate('=ISLOGICAL(TRUE)')).toBe('TRUE');
    expect(evaluate('=ISLOGICAL(A1)', grid)).toBe('TRUE');
    expect(evaluate('=ISLOGICAL(A2)', grid)).toBe('FALSE');
  });

  it('should correctly evaluate ISNONTEXT function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '' });
    grid.set('A2', { v: 'hello' });
    grid.set('A3', { v: '10' });
    grid.set('A4', { v: 'TRUE' });

    expect(evaluate('=ISNONTEXT(10)')).toBe('TRUE');
    expect(evaluate('=ISNONTEXT("hello")')).toBe('FALSE');
    expect(evaluate('=ISNONTEXT(A1)', grid)).toBe('TRUE');
    expect(evaluate('=ISNONTEXT(A2)', grid)).toBe('FALSE');
    expect(evaluate('=ISNONTEXT(A3)', grid)).toBe('TRUE');
    expect(evaluate('=ISNONTEXT(A4)', grid)).toBe('TRUE');
    expect(evaluate('=ISNONTEXT(SUM())')).toBe('TRUE');
  });

  it('should correctly evaluate IFERROR function', () => {
    expect(evaluate('=IFERROR(10,"error")')).toBe('10');
    expect(evaluate('=IFERROR("hello","error")')).toBe('hello');
    expect(evaluate('=IFERROR(1+2,"error")')).toBe('3');
    expect(evaluate('=IFERROR(SUM(),"fallback")')).toBe('fallback');

    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '#DIV/0!' });
    grid.set('A2', { v: '#N/A' });
    grid.set('A3', { v: 'plain' });

    expect(evaluate('=IFERROR(A1,"fallback")', grid)).toBe('fallback');
    expect(evaluate('=IFERROR(A2,"fallback")', grid)).toBe('fallback');
    expect(evaluate('=IFERROR(A3,"fallback")', grid)).toBe('plain');
  });

  it('should correctly evaluate IFNA function', () => {
    expect(evaluate('=IFNA(SUM(),"fallback")')).toBe('fallback');
    expect(evaluate('=IFNA(MOD(1,0),"fallback")')).toBe('#DIV/0!');
    expect(evaluate('=IFNA(10,"fallback")')).toBe('10');

    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '#DIV/0!' });
    grid.set('A2', { v: '#N/A' });

    expect(evaluate('=IFNA(A1,"fallback")', grid)).toBe('#DIV/0!');
    expect(evaluate('=IFNA(A2,"fallback")', grid)).toBe('fallback');
  });

  it('should correctly evaluate PI function', () => {
    expect(evaluate('=PI()')).toBe(String(Math.PI));
    expect(evaluate('=PI(1)')).toBe('#N/A');
  });

  it('should correctly evaluate SIGN function', () => {
    expect(evaluate('=SIGN(5)')).toBe('1');
    expect(evaluate('=SIGN(-3)')).toBe('-1');
    expect(evaluate('=SIGN(0)')).toBe('0');
  });

  it('should correctly evaluate EVEN function', () => {
    expect(evaluate('=EVEN(1)')).toBe('2');
    expect(evaluate('=EVEN(2)')).toBe('2');
    expect(evaluate('=EVEN(3)')).toBe('4');
    expect(evaluate('=EVEN(-1)')).toBe('-2');
    expect(evaluate('=EVEN(0)')).toBe('0');
    expect(evaluate('=EVEN(1.5)')).toBe('2');
  });

  it('should correctly evaluate ODD function', () => {
    expect(evaluate('=ODD(1)')).toBe('1');
    expect(evaluate('=ODD(2)')).toBe('3');
    expect(evaluate('=ODD(4)')).toBe('5');
    expect(evaluate('=ODD(-1)')).toBe('-1');
    expect(evaluate('=ODD(0)')).toBe('1');
    expect(evaluate('=ODD(1.5)')).toBe('3');
  });

  it('should correctly evaluate EXP function', () => {
    expect(evaluate('=EXP(0)')).toBe('1');
    expect(evaluate('=EXP(1)')).toBe(String(Math.E));
  });

  it('should correctly evaluate LN function', () => {
    expect(evaluate('=LN(1)')).toBe('0');
    expect(evaluate('=LN(EXP(1))')).toBe('1');
    expect(evaluate('=LN(0)')).toBe('#NUM!');
    expect(evaluate('=LN(-1)')).toBe('#NUM!');
  });

  it('should correctly evaluate LOG function', () => {
    expect(evaluate('=LOG(100)')).toBe('2');
    expect(evaluate('=LOG(8,2)')).toBe('3');
    expect(evaluate('=LOG(0)')).toBe('#NUM!');
    expect(evaluate('=LOG(10,0)')).toBe('#NUM!');
    expect(evaluate('=LOG(10,1)')).toBe('#DIV/0!');
  });

  it('should correctly evaluate TRUE and FALSE function', () => {
    expect(evaluate('=TRUE()')).toBe('TRUE');
    expect(evaluate('=FALSE()')).toBe('FALSE');
    expect(evaluate('=IF(TRUE(),"yes","no")')).toBe('yes');
    expect(evaluate('=IF(FALSE(),"yes","no")')).toBe('no');
    expect(evaluate('=AND(TRUE(),TRUE())')).toBe('TRUE');
    expect(evaluate('=OR(FALSE(),FALSE())')).toBe('FALSE');
    expect(evaluate('=NOT(TRUE())')).toBe('FALSE');

    // Computed booleans must not be callable — only TRUE()/FALSE() literals
    expect(evaluate('=(1=1)()')).toBe('#ERROR!');
    expect(evaluate('=(TRUE)()')).toBe('#ERROR!');
    expect(evaluate('=(1>0)()')).toBe('#ERROR!');

    // TRUE/FALSE with args should error
    expect(evaluate('=TRUE(1)')).toBe('#ERROR!');
    expect(evaluate('=FALSE(1)')).toBe('#ERROR!');
  });

  it('should correctly evaluate SIN function', () => {
    expect(evaluate('=SIN(0)')).toBe('0');
    expect(evaluate('=SIN(PI()/2)')).toBe('1');
  });

  it('should correctly evaluate COS function', () => {
    expect(evaluate('=COS(0)')).toBe('1');
    expect(evaluate('=COS(PI())')).toBe('-1');
  });

  it('should correctly evaluate TAN function', () => {
    expect(evaluate('=TAN(0)')).toBe('0');
  });

  it('should correctly evaluate ASIN function', () => {
    expect(evaluate('=ASIN(0)')).toBe('0');
    expect(evaluate('=ASIN(1)')).toBe(String(Math.PI / 2));
    expect(evaluate('=ASIN(2)')).toBe('#NUM!');
    expect(evaluate('=ASIN(-2)')).toBe('#NUM!');
  });

  it('should correctly evaluate ACOS function', () => {
    expect(evaluate('=ACOS(1)')).toBe('0');
    expect(evaluate('=ACOS(0)')).toBe(String(Math.PI / 2));
    expect(evaluate('=ACOS(2)')).toBe('#NUM!');
    expect(evaluate('=ACOS(-2)')).toBe('#NUM!');
  });

  it('should correctly evaluate ATAN function', () => {
    expect(evaluate('=ATAN(0)')).toBe('0');
    expect(evaluate('=ATAN(1)')).toBe(String(Math.PI / 4));
  });

  it('should correctly evaluate ATAN2 function', () => {
    expect(evaluate('=ATAN2(1,0)')).toBe('0');
    expect(evaluate('=ATAN2(0,1)')).toBe(String(Math.PI / 2));
    expect(evaluate('=ATAN2(0,0)')).toBe('#DIV/0!');
  });

  it('should correctly evaluate DEGREES function', () => {
    expect(evaluate('=DEGREES(PI())')).toBe('180');
    expect(evaluate('=DEGREES(0)')).toBe('0');
  });

  it('should correctly evaluate RADIANS function', () => {
    expect(evaluate('=RADIANS(180)')).toBe(String(Math.PI));
    expect(evaluate('=RADIANS(0)')).toBe('0');
  });

  it('should correctly evaluate CEILING function', () => {
    expect(evaluate('=CEILING(2.5,1)')).toBe('3');
    expect(evaluate('=CEILING(1.5,0.5)')).toBe('1.5');
    expect(evaluate('=CEILING(-2.5,1)')).toBe('-2');
    expect(evaluate('=CEILING(2.5,0)')).toBe('0');
    expect(evaluate('=CEILING(2.5,-1)')).toBe('#VALUE!');
  });

  it('should correctly evaluate FLOOR function', () => {
    expect(evaluate('=FLOOR(2.5,1)')).toBe('2');
    expect(evaluate('=FLOOR(1.7,0.5)')).toBe('1.5');
    expect(evaluate('=FLOOR(-2.5,1)')).toBe('-3');
    expect(evaluate('=FLOOR(2.5,0)')).toBe('0');
    expect(evaluate('=FLOOR(2.5,-1)')).toBe('#VALUE!');
  });

  it('should correctly evaluate TRUNC function', () => {
    expect(evaluate('=TRUNC(8.9)')).toBe('8');
    expect(evaluate('=TRUNC(-8.9)')).toBe('-8');
    expect(evaluate('=TRUNC(1.234,2)')).toBe('1.23');
    expect(evaluate('=TRUNC(1234,-2)')).toBe('1200');
  });

  it('should correctly evaluate MROUND function', () => {
    expect(evaluate('=MROUND(10,3)')).toBe('9');
    expect(evaluate('=MROUND(12,5)')).toBe('10');
    expect(evaluate('=MROUND(13,5)')).toBe('15');
    expect(evaluate('=MROUND(-10,-3)')).toBe('-9');
    expect(evaluate('=MROUND(10,-3)')).toBe('#VALUE!');
    expect(evaluate('=MROUND(10,0)')).toBe('0');
  });

  it('should read functions named like a cell as functions', () => {
    expect(evaluate('=LOG10(100)')).toBe('2');
    expect(evaluate('=log10 (100)')).toBe('2');
    expect(evaluate('=1+LOG10(LOG10(10^10))')).toBe('2');
    expect(evaluate('=BIN2DEC("101")')).toBe('5');
    expect(evaluate('=DEC2BIN(5)')).toBe('101');
    expect(evaluate('=ATAN2(1,0)')).toBe('0');
    expect(evaluate('=LOG10(1000)')).toBe('3');
    expect(evaluate('=LOG10(0)')).toBe('#NUM!');
    expect(evaluate('=LOG10(-1)')).toBe('#NUM!');
    expect(evaluate('=LOG10\t(100)')).toBe('2');
    const cells: Grid = new Map([['LOG10', { v: '7' }], ['A1', { v: '10' }]]);
    expect(evaluate('=LOG10+LOG10(A1)', cells)).toBe('8');
    expect([...extractReferences('=LOG10(A1)+LOG10')]).toEqual(['A1', 'LOG10']);
  });

  it('should correctly evaluate EXACT function', () => {
    expect(evaluate('=EXACT("hello","hello")')).toBe('TRUE');
    expect(evaluate('=EXACT("hello","Hello")')).toBe('FALSE');
    expect(evaluate('=EXACT("","")')).toBe('TRUE');
  });

  it('should correctly evaluate REPLACE function', () => {
    expect(evaluate('=REPLACE("abcdef",3,2,"XY")')).toBe('abXYef');
    expect(evaluate('=REPLACE("hello",1,5,"world")')).toBe('world');
    expect(evaluate('=REPLACE("abc",2,0,"X")')).toBe('aXbc');
  });

  it('should correctly evaluate REPT function', () => {
    expect(evaluate('=REPT("ab",3)')).toBe('ababab');
    expect(evaluate('=REPT("x",0)')).toBe('');
    expect(evaluate('=REPT("x",-1)')).toBe('#VALUE!');
  });

  it('should correctly evaluate T function', () => {
    expect(evaluate('=T("hello")')).toBe('hello');
    expect(evaluate('=T(123)')).toBe('');
  });

  it('should correctly evaluate VALUE function', () => {
    expect(evaluate('=VALUE("123")')).toBe('123');
    expect(evaluate('=VALUE("3.14")')).toBe('3.14');
    expect(evaluate('=VALUE("abc")')).toBe('#VALUE!');
    expect(evaluate('=VALUE("")')).toBe('#VALUE!');
  });

  it('should correctly evaluate TEXT function', () => {
    expect(evaluate('=TEXT(1234.5,"#,##0.00")')).toBe('1,234.50');
    expect(evaluate('=TEXT(0.75,"0%")')).toBe('75%');
    expect(evaluate('=TEXT(3.14159,"0.00")')).toBe('3.14');
    expect(evaluate('=TEXT(42,"0")')).toBe('42');
    expect(evaluate('=TEXT(42,"00000")')).toBe('00042');
    expect(evaluate('=TEXT(-42,"00000")')).toBe('-00042');
    expect(evaluate('=TEXT(12.3,"000.00")')).toBe('012.30');
    expect(evaluate('=TEXT(42,"##000")')).toBe('042');
    expect(evaluate('=TEXT(12.3,"###.##")')).toBe('12.3');
    expect(evaluate('=TEXT(12.3,"$###.##")')).toBe('$12.3');
    expect(evaluate('=TEXT(1234567,"000,000,000")')).toBe('001,234,567');
    expect(evaluate('=TEXT(1234567,"00,00,000")')).toBe('12,34,567');
    expect(evaluate('=TEXT(12,"0.#kg")')).toBe('12kg');
    expect(evaluate('=TEXT(12.3,"0.#kg")')).toBe('12.3kg');
    expect(evaluate('=TEXT(12.305,"00.00")')).toBe('12.31');
  });

  it('should correctly evaluate CHAR function', () => {
    expect(evaluate('=CHAR(65)')).toBe('A');
    expect(evaluate('=CHAR(97)')).toBe('a');
    expect(evaluate('=CHAR(65536)')).toBe('𐀀'); // U+10000, valid Unicode
    expect(evaluate('=CHAR(1114111)')).toBe('\u{10FFFF}'); // max valid code point
    expect(evaluate('=CHAR(0)')).toBe('#NUM!');
    expect(evaluate('=CHAR(1114112)')).toBe('#NUM!');
  });

  it('should correctly evaluate CODE function', () => {
    expect(evaluate('=CODE("A")')).toBe('65');
    expect(evaluate('=CODE("abc")')).toBe('97');
    expect(evaluate('=CODE("")')).toBe('#VALUE!');
  });

  it('should correctly evaluate AVERAGEIF function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('A2', { v: '20' });
    grid.set('A3', { v: '30' });

    expect(evaluate('=AVERAGEIF(A1:A3,">15")', grid)).toBe('25');
    expect(evaluate('=AVERAGEIF(A1:A3,">=10")', grid)).toBe('20');
  });

  it('should correctly evaluate AVERAGEIFS function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: 'north' });
    grid.set('A2', { v: 'north' });
    grid.set('A3', { v: 'south' });
    grid.set('B1', { v: '10' });
    grid.set('B2', { v: '20' });
    grid.set('B3', { v: '30' });

    expect(evaluate('=AVERAGEIFS(B1:B3,A1:A3,"north")', grid)).toBe('15');
  });

  it('should correctly evaluate LARGE function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('A2', { v: '30' });
    grid.set('A3', { v: '20' });

    expect(evaluate('=LARGE(A1:A3,1)', grid)).toBe('30');
    expect(evaluate('=LARGE(A1:A3,2)', grid)).toBe('20');
    expect(evaluate('=LARGE(A1:A3,3)', grid)).toBe('10');
    expect(evaluate('=LARGE(A1:A3,4)', grid)).toBe('#VALUE!');
  });

  it('should correctly evaluate SMALL function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('A2', { v: '30' });
    grid.set('A3', { v: '20' });

    expect(evaluate('=SMALL(A1:A3,1)', grid)).toBe('10');
    expect(evaluate('=SMALL(A1:A3,2)', grid)).toBe('20');
    expect(evaluate('=SMALL(A1:A3,3)', grid)).toBe('30');
    expect(evaluate('=SMALL(A1:A3,4)', grid)).toBe('#VALUE!');
  });

  it('should correctly evaluate N function', () => {
    expect(evaluate('=N(42)')).toBe('42');
    expect(evaluate('=N("hello")')).toBe('0');
    expect(evaluate('=N(TRUE)')).toBe('1');
    expect(evaluate('=N(FALSE)')).toBe('0');
  });

  it('should correctly evaluate SUMPRODUCT function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' });
    grid.set('A2', { v: '2' });
    grid.set('A3', { v: '3' });
    grid.set('B1', { v: '4' });
    grid.set('B2', { v: '5' });
    grid.set('B3', { v: '6' });

    expect(evaluate('=SUMPRODUCT(A1:A3,B1:B3)', grid)).toBe('32');
    expect(evaluate('=SUMPRODUCT(A1:A3)', grid)).toBe('6');
  });

  it('should correctly evaluate GCD function', () => {
    expect(evaluate('=GCD(12,8)')).toBe('4');
    expect(evaluate('=GCD(24,36,48)')).toBe('12');
    expect(evaluate('=GCD(7,13)')).toBe('1');
  });

  it('should correctly evaluate LCM function', () => {
    expect(evaluate('=LCM(4,6)')).toBe('12');
    expect(evaluate('=LCM(3,5,7)')).toBe('105');
    expect(evaluate('=LCM(5,0)')).toBe('0');
  });

  it('should correctly evaluate COMBIN function', () => {
    expect(evaluate('=COMBIN(5,2)')).toBe('10');
    expect(evaluate('=COMBIN(10,3)')).toBe('120');
    expect(evaluate('=COMBIN(5,0)')).toBe('1');
    expect(evaluate('=COMBIN(5,6)')).toBe('#NUM!');
    expect(evaluate('=COMBIN(-1,2)')).toBe('#NUM!');
    expect(evaluate('=COMBIN(2,-1)')).toBe('#NUM!');
  });

  it('should correctly evaluate FACT function', () => {
    expect(evaluate('=FACT(5)')).toBe('120');
    expect(evaluate('=FACT(0)')).toBe('1');
    expect(evaluate('=FACT(1)')).toBe('1');
    expect(evaluate('=FACT(-1)')).toBe('#NUM!');
  });

  it('should correctly evaluate QUOTIENT function', () => {
    expect(evaluate('=QUOTIENT(5,2)')).toBe('2');
    expect(evaluate('=QUOTIENT(-10,3)')).toBe('-3');
    expect(evaluate('=QUOTIENT(10,0)')).toBe('#DIV/0!');
  });

  it('should correctly evaluate XOR function', () => {
    expect(evaluate('=XOR(TRUE,FALSE)')).toBe('TRUE');
    expect(evaluate('=XOR(TRUE,TRUE)')).toBe('FALSE');
    expect(evaluate('=XOR(FALSE,FALSE)')).toBe('FALSE');
    expect(evaluate('=XOR(TRUE,TRUE,TRUE)')).toBe('TRUE');
  });

  it('should correctly evaluate CHOOSE function', () => {
    expect(evaluate('=CHOOSE(1,"a","b","c")')).toBe('a');
    expect(evaluate('=CHOOSE(3,"a","b","c")')).toBe('c');
    expect(evaluate('=CHOOSE(0,"a","b")')).toBe('#VALUE!');
    expect(evaluate('=CHOOSE(4,"a","b","c")')).toBe('#VALUE!');
  });

  it('should correctly evaluate TYPE function', () => {
    expect(evaluate('=TYPE(1)')).toBe('1');
    expect(evaluate('=TYPE("hello")')).toBe('2');
    expect(evaluate('=TYPE(TRUE)')).toBe('4');
    expect(evaluate('=TYPE(SUM())')).toBe('16');
  });

  it('should correctly evaluate EDATE function', () => {
    expect(evaluate('=EDATE("2024-01-31",1)')).toBe('2024-03-02');
    expect(evaluate('=EDATE("2024-03-15",-1)')).toBe('2024-02-15');
    expect(evaluate('=EDATE("2024-01-15",12)')).toBe('2025-01-15');
  });

  it('should correctly evaluate EOMONTH function', () => {
    expect(evaluate('=EOMONTH("2024-01-15",0)')).toBe('2024-01-31');
    expect(evaluate('=EOMONTH("2024-01-15",1)')).toBe('2024-02-29');
    expect(evaluate('=EOMONTH("2024-01-15",-1)')).toBe('2023-12-31');
  });

  it('should correctly evaluate NETWORKDAYS function', () => {
    expect(evaluate('=NETWORKDAYS("2024-03-11","2024-03-15")')).toBe('5');
    expect(evaluate('=NETWORKDAYS("2024-03-11","2024-03-17")')).toBe('5');
  });

  it('should correctly evaluate DATEVALUE function', () => {
    expect(evaluate('=DATEVALUE("2024-03-15")')).toBe('2024-03-15');
    expect(evaluate('=DATEVALUE("invalid")')).toBe('#VALUE!');
  });

  it('should correctly evaluate TIMEVALUE function', () => {
    expect(evaluate('=TIMEVALUE("12:00:00")')).toBe('0.5');
    expect(evaluate('=TIMEVALUE("06:00:00")')).toBe('0.25');
  });

  it('should correctly evaluate DATEDIF function', () => {
    expect(evaluate('=DATEDIF("2024-01-01","2024-12-31","D")')).toBe('365');
    expect(evaluate('=DATEDIF("2024-01-01","2024-06-01","M")')).toBe('5');
    expect(evaluate('=DATEDIF("2022-01-01","2024-06-01","Y")')).toBe('2');
    expect(evaluate('=DATEDIF("2024-06-01","2024-01-01","D")')).toBe('#VALUE!');
  });

  it('should correctly evaluate ROW function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A5', { v: '10' });
    expect(evaluate('=ROW(A5)', grid)).toBe('5');
    expect(evaluate('=ROW(B10)', grid)).toBe('10');
  });

  it('should correctly evaluate COLUMN function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('C1', { v: '10' });
    expect(evaluate('=COLUMN(A1)', grid)).toBe('1');
    expect(evaluate('=COLUMN(C1)', grid)).toBe('3');
  });

  it('should correctly evaluate ROWS function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' });
    expect(evaluate('=ROWS(A1:A5)', grid)).toBe('5');
    expect(evaluate('=ROWS(A1:C3)', grid)).toBe('3');
    expect(evaluate('=ROWS(A1)', grid)).toBe('1');
  });

  it('should correctly evaluate COLUMNS function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' });
    expect(evaluate('=COLUMNS(A1:C1)', grid)).toBe('3');
    expect(evaluate('=COLUMNS(A1:C3)', grid)).toBe('3');
    expect(evaluate('=COLUMNS(A1)', grid)).toBe('1');
  });

  it('should correctly evaluate ADDRESS function', () => {
    expect(evaluate('=ADDRESS(1,1)')).toBe('$A$1');
    expect(evaluate('=ADDRESS(1,1,2)')).toBe('A$1');
    expect(evaluate('=ADDRESS(1,1,3)')).toBe('$A1');
    expect(evaluate('=ADDRESS(1,1,4)')).toBe('A1');
    expect(evaluate('=ADDRESS(5,27)')).toBe('$AA$5');
  });

  it('should correctly evaluate HYPERLINK function', () => {
    expect(evaluate('=HYPERLINK("https://example.com","Click")')).toBe('Click');
    expect(evaluate('=HYPERLINK("https://example.com")')).toBe('https://example.com');
  });

  it('should correctly evaluate MINIFS function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('A2', { v: '20' });
    grid.set('A3', { v: '30' });
    grid.set('A4', { v: '5' });
    grid.set('B1', { v: 'yes' });
    grid.set('B2', { v: 'no' });
    grid.set('B3', { v: 'yes' });
    grid.set('B4', { v: 'yes' });
    expect(evaluate('=MINIFS(A1:A4,B1:B4,"yes")', grid)).toBe('5');
    expect(evaluate('=MINIFS(A1:A4,B1:B4,"no")', grid)).toBe('20');
  });

  it('should correctly evaluate MAXIFS function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('A2', { v: '20' });
    grid.set('A3', { v: '30' });
    grid.set('A4', { v: '5' });
    grid.set('B1', { v: 'yes' });
    grid.set('B2', { v: 'no' });
    grid.set('B3', { v: 'yes' });
    grid.set('B4', { v: 'yes' });
    expect(evaluate('=MAXIFS(A1:A4,B1:B4,"yes")', grid)).toBe('30');
    expect(evaluate('=MAXIFS(A1:A4,B1:B4,"no")', grid)).toBe('20');
  });

  it('should correctly evaluate RANK function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('A2', { v: '30' });
    grid.set('A3', { v: '20' });
    grid.set('A4', { v: '40' });
    // Descending (default)
    expect(evaluate('=RANK(40,A1:A4)', grid)).toBe('1');
    expect(evaluate('=RANK(10,A1:A4)', grid)).toBe('4');
    expect(evaluate('=RANK(20,A1:A4,0)', grid)).toBe('3');
    // Ascending
    expect(evaluate('=RANK(10,A1:A4,1)', grid)).toBe('1');
    expect(evaluate('=RANK(40,A1:A4,1)', grid)).toBe('4');
    // Not found
    expect(evaluate('=RANK(99,A1:A4)', grid)).toBe('#N/A');
  });

  it('should correctly evaluate PERCENTILE function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('A2', { v: '20' });
    grid.set('A3', { v: '30' });
    grid.set('A4', { v: '40' });
    grid.set('A5', { v: '50' });
    expect(evaluate('=PERCENTILE(A1:A5,0)', grid)).toBe('10');
    expect(evaluate('=PERCENTILE(A1:A5,1)', grid)).toBe('50');
    expect(evaluate('=PERCENTILE(A1:A5,0.5)', grid)).toBe('30');
    expect(evaluate('=PERCENTILE(A1:A5,0.25)', grid)).toBe('20');
    // Invalid k
    expect(evaluate('=PERCENTILE(A1:A5,1.5)', grid)).toBe('#NUM!');
    expect(evaluate('=PERCENTILE({1,2,3},-0.1)')).toBe('#NUM!');
  });

  it('should correctly evaluate CLEAN function', () => {
    expect(evaluate('=CLEAN("hello")')).toBe('hello');
    expect(evaluate('=CLEAN("abc")')).toBe('abc');
  });

  it('should correctly evaluate STDEV function', () => {
    // population stdev = 2, sample stdev = sqrt(32/7) ≈ 2.138
    const result = Number(evaluate('=STDEV(2,4,4,4,5,5,7,9)'));
    expect(result).toBeCloseTo(2.138, 2);
    // Single value should error (need at least 2 for sample)
    expect(evaluate('=STDEV(5)')).toBe('#VALUE!');
  });

  it('should correctly evaluate STDEVP function', () => {
    expect(evaluate('=STDEVP(2,4,4,4,5,5,7,9)')).toBe('2');
    expect(evaluate('=STDEVP(1,1,1)')).toBe('0');
  });

  it('should correctly evaluate VAR function', () => {
    // sample variance = 32/7 ≈ 4.571
    const result = Number(evaluate('=VAR(2,4,4,4,5,5,7,9)'));
    expect(result).toBeCloseTo(4.571, 2);
    expect(evaluate('=VAR(5)')).toBe('#VALUE!');
  });

  it('should correctly evaluate VARP function', () => {
    expect(evaluate('=VARP(2,4,4,4,5,5,7,9)')).toBe('4');
    expect(evaluate('=VARP(1,1,1)')).toBe('0');
  });

  it('should correctly evaluate MODE function', () => {
    expect(evaluate('=MODE(1,2,2,3,3,3)')).toBe('3');
    expect(evaluate('=MODE(1,2,3)')).toBe('#N/A');
  });

  it('should correctly evaluate SUMSQ function', () => {
    expect(evaluate('=SUMSQ(1,2,3)')).toBe('14');
    expect(evaluate('=SUMSQ(4,5)')).toBe('41');
  });

  it('should correctly evaluate NA function', () => {
    expect(evaluate('=NA()')).toBe('#N/A');
    expect(evaluate('=IFERROR(NA(),"caught")')).toBe('caught');
  });

  it('should correctly evaluate QUARTILE function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' });
    grid.set('A2', { v: '2' });
    grid.set('A3', { v: '3' });
    grid.set('A4', { v: '4' });
    expect(evaluate('=QUARTILE(A1:A4,0)', grid)).toBe('1');
    expect(evaluate('=QUARTILE(A1:A4,2)', grid)).toBe('2.5');
    expect(evaluate('=QUARTILE(A1:A4,4)', grid)).toBe('4');
    expect(evaluate('=QUARTILE({1,2,3},5)')).toBe('#NUM!');
    expect(evaluate('=QUARTILE({1,2,3},-1)')).toBe('#NUM!');
  });

  it('should correctly evaluate COUNTUNIQUE function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: 'a' });
    grid.set('A2', { v: 'b' });
    grid.set('A3', { v: 'a' });
    grid.set('A4', { v: 'c' });
    expect(evaluate('=COUNTUNIQUE(A1:A4)', grid)).toBe('3');
    expect(evaluate('=COUNTUNIQUE(1,1,2,3)')).toBe('3');
  });

  it('should correctly evaluate FIXED function', () => {
    expect(evaluate('=FIXED(1234.567,2)')).toBe('1,234.57');
    expect(evaluate('=FIXED(1234.567,2,TRUE)')).toBe('1234.57');
    expect(evaluate('=FIXED(1234.567,0)')).toBe('1,235');
    expect(evaluate('=FIXED(44.332)')).toBe('44.33');
  });

  it('should correctly evaluate DOLLAR function', () => {
    expect(evaluate('=DOLLAR(1234.567,2)')).toBe('$1,234.57');
    expect(evaluate('=DOLLAR(1234.567,0)')).toBe('$1,235');
    expect(evaluate('=DOLLAR(-1234.567,2)')).toBe('($1,234.57)');
  });

  it('should correctly evaluate NUMBERVALUE function', () => {
    expect(evaluate('=NUMBERVALUE("123")')).toBe('123');
    expect(evaluate('=NUMBERVALUE("1,234.56")')).toBe('1234.56');
    expect(evaluate('=NUMBERVALUE("1.234,56",",",".")')).toBe('1234.56');
    expect(evaluate('=NUMBERVALUE("50%")')).toBe('0.5');
    expect(evaluate('=NUMBERVALUE("abc")')).toBe('#VALUE!');
  });

  it('should correctly evaluate WEEKNUM function', () => {
    // DATE(2024,1,1) is Monday, serial 45292
    expect(evaluate('=WEEKNUM(DATE(2024,1,1))')).toBe('1');
    expect(evaluate('=WEEKNUM(DATE(2024,1,7))')).toBe('2');
  });

  it('should correctly evaluate ISOWEEKNUM function', () => {
    // 2024-01-01 is Monday, ISO week 1
    expect(evaluate('=ISOWEEKNUM(DATE(2024,1,1))')).toBe('1');
  });

  it('should correctly evaluate WORKDAY function', () => {
    // DATE(2024,1,1) is Monday, 5 working days → 2024-01-08 (next Monday)
    expect(evaluate('=WORKDAY("2024-01-01",5)')).toBe('2024-01-08');
    // 1 working day from Friday → Monday
    expect(evaluate('=WORKDAY("2024-01-05",1)')).toBe('2024-01-08');
  });

  it('should correctly evaluate YEARFRAC function', () => {
    // 366 days (2024 is leap) / 365 ≈ 1.0027
    const result = Number(evaluate('=YEARFRAC("2024-01-01","2025-01-01",3)'));
    expect(result).toBeCloseTo(1.003, 2);
    // 2023 is not a leap year: 365/365 = 1
    expect(evaluate('=YEARFRAC("2023-01-01","2024-01-01",3)')).toBe('1');

    // Basis 0 (US 30/360): 2020-04-06 to 2026-03-28 → 2152/360 ≈ 5.978
    const us30 = Number(evaluate('=YEARFRAC("2020-04-06","2026-03-28",0)'));
    expect(us30).toBeCloseTo(5.978, 2);
    expect(us30).toBeLessThan(6);

    // Basis 4 (European 30/360)
    const eu30 = Number(evaluate('=YEARFRAC("2020-04-06","2026-03-28",4)'));
    expect(eu30).toBeCloseTo(5.978, 2);
    expect(eu30).toBeLessThan(6);

    // Basis 0 vs 4 diverge on end-of-February / 31st adjustments
    expect(Number(evaluate('=YEARFRAC("2024-02-29","2024-03-31",0)'))).toBeCloseTo(30 / 360, 10);
    expect(Number(evaluate('=YEARFRAC("2024-02-29","2024-03-31",4)'))).toBeCloseTo(31 / 360, 10);
    expect(Number(evaluate('=YEARFRAC("2024-01-31","2024-02-29",0)'))).toBeCloseTo(29 / 360, 10);

    // Default basis is 0
    const def = Number(evaluate('=YEARFRAC("2020-04-06","2026-03-28")'));
    expect(def).toBeCloseTo(us30, 10);
  });

  it('should correctly evaluate LOOKUP function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('A2', { v: '20' });
    grid.set('A3', { v: '30' });
    grid.set('B1', { v: 'ten' });
    grid.set('B2', { v: 'twenty' });
    grid.set('B3', { v: 'thirty' });
    expect(evaluate('=LOOKUP(20,A1:A3,B1:B3)', grid)).toBe('twenty');
    expect(evaluate('=LOOKUP(25,A1:A3,B1:B3)', grid)).toBe('twenty');
    expect(evaluate('=LOOKUP(30,A1:A3,B1:B3)', grid)).toBe('thirty');
  });

  it('should correctly evaluate INDIRECT function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '42' });
    expect(evaluate('=INDIRECT("A1")', grid)).toBe('42');
  });

  it('should correctly evaluate ERROR.TYPE function', () => {
    expect(evaluate('=ERROR.TYPE(NA())')).toBe('7'); // #N/A
    expect(evaluate('=ERROR.TYPE(1/0)')).toBe('2'); // #DIV/0!
    // Non-error returns #N/A
    expect(evaluate('=ERROR.TYPE(1)')).toBe('#N/A');
    expect(evaluate('=ERROR.TYPE("hello")')).toBe('#N/A');
  });

  it('should return 1-8 for ERROR.TYPE over a referenced error cell', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '#NULL!' });
    grid.set('A2', { v: '#DIV/0!' });
    grid.set('A3', { v: '#VALUE!' });
    grid.set('A4', { v: '#REF!' });
    grid.set('A5', { v: '#NAME?' });
    grid.set('A6', { v: '#NUM!' });
    grid.set('A7', { v: '#N/A' });
    grid.set('A8', { v: '#ERROR!' });
    expect(evaluate('=ERROR.TYPE(A1)', grid)).toBe('1');
    expect(evaluate('=ERROR.TYPE(A2)', grid)).toBe('2');
    expect(evaluate('=ERROR.TYPE(A3)', grid)).toBe('3');
    expect(evaluate('=ERROR.TYPE(A4)', grid)).toBe('4');
    expect(evaluate('=ERROR.TYPE(A5)', grid)).toBe('5');
    expect(evaluate('=ERROR.TYPE(A6)', grid)).toBe('6');
    expect(evaluate('=ERROR.TYPE(A7)', grid)).toBe('7');
    expect(evaluate('=ERROR.TYPE(A8)', grid)).toBe('8');
  });

  it('should return #N/A for ERROR.TYPE over a non-error or empty cell', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('B1', { v: '42' });
    grid.set('B2', { v: 'hello' });
    grid.set('B3', { v: 'TRUE' });
    expect(evaluate('=ERROR.TYPE(B1)', grid)).toBe('#N/A');
    expect(evaluate('=ERROR.TYPE(B2)', grid)).toBe('#N/A');
    expect(evaluate('=ERROR.TYPE(B3)', grid)).toBe('#N/A');
    // Empty / unset cell.
    expect(evaluate('=ERROR.TYPE(Z99)', grid)).toBe('#N/A');
    // Range input is not supported.
    expect(evaluate('=ERROR.TYPE(A1:A2)', grid)).toBe('#N/A');
  });

  it('should correctly evaluate ISDATE function', () => {
    expect(evaluate('=ISDATE("2024-01-01")')).toBe('TRUE');
    expect(evaluate('=ISDATE("not a date")')).toBe('FALSE');
    expect(evaluate('=ISDATE(123)')).toBe('FALSE');
  });

  it('should correctly evaluate SPLIT function', () => {
    expect(evaluate('=SPLIT("a,b,c",",")')).toBe('a');
  });

  it('should correctly evaluate JOIN function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: 'a' });
    grid.set('A2', { v: 'b' });
    grid.set('A3', { v: 'c' });
    expect(evaluate('=JOIN(",",A1:A3)', grid)).toBe('a,b,c');
    expect(evaluate('=JOIN("-","x","y","z")')).toBe('x-y-z');
  });

  it('should correctly evaluate REGEXMATCH function', () => {
    expect(evaluate('=REGEXMATCH("hello world","hello")')).toBe('TRUE');
    expect(evaluate('=REGEXMATCH("hello","^h.*o$")')).toBe('TRUE');
    expect(evaluate('=REGEXMATCH("hello","xyz")')).toBe('FALSE');
  });

  it('should correctly evaluate FORECAST function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' });
    grid.set('A2', { v: '2' });
    grid.set('A3', { v: '3' });
    grid.set('B1', { v: '2' });
    grid.set('B2', { v: '4' });
    grid.set('B3', { v: '6' });
    // y = 2x, so FORECAST(4) = 8
    expect(evaluate('=FORECAST(4,B1:B3,A1:A3)', grid)).toBe('8');
  });

  it('should correctly evaluate SLOPE function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' });
    grid.set('A2', { v: '2' });
    grid.set('A3', { v: '3' });
    grid.set('B1', { v: '2' });
    grid.set('B2', { v: '4' });
    grid.set('B3', { v: '6' });
    expect(evaluate('=SLOPE(B1:B3,A1:A3)', grid)).toBe('2');
  });

  it('should correctly evaluate INTERCEPT function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' });
    grid.set('A2', { v: '2' });
    grid.set('A3', { v: '3' });
    grid.set('B1', { v: '2' });
    grid.set('B2', { v: '4' });
    grid.set('B3', { v: '6' });
    // y = 2x + 0, intercept = 0
    expect(evaluate('=INTERCEPT(B1:B3,A1:A3)', grid)).toBe('0');
  });

  it('should correctly evaluate CORREL function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' });
    grid.set('A2', { v: '2' });
    grid.set('A3', { v: '3' });
    grid.set('B1', { v: '2' });
    grid.set('B2', { v: '4' });
    grid.set('B3', { v: '6' });
    // Perfect positive correlation
    expect(evaluate('=CORREL(B1:B3,A1:A3)', grid)).toBe('1');
  });

  it('should correctly evaluate XLOOKUP function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('A2', { v: '20' });
    grid.set('A3', { v: '30' });
    grid.set('B1', { v: 'ten' });
    grid.set('B2', { v: 'twenty' });
    grid.set('B3', { v: 'thirty' });
    // Exact match
    expect(evaluate('=XLOOKUP(20,A1:A3,B1:B3)', grid)).toBe('twenty');
    // Not found with fallback
    expect(evaluate('=XLOOKUP(99,A1:A3,B1:B3,"missing")', grid)).toBe('missing');
    // Not found without fallback
    expect(evaluate('=XLOOKUP(99,A1:A3,B1:B3)', grid)).toBe('#N/A');
  });

  it('should correctly evaluate OFFSET function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('B1', { v: '20' });
    grid.set('A2', { v: '30' });
    grid.set('B2', { v: '40' });
    // OFFSET(A1, 1, 1) = B2 = 40
    expect(evaluate('=OFFSET(A1,1,1)', grid)).toBe('40');
    // OFFSET(A1, 0, 1) = B1 = 20
    expect(evaluate('=OFFSET(A1,0,1)', grid)).toBe('20');
    expect(evaluate('=SUM(OFFSET(A1,0,0,2,1))', grid)).toBe('40');
    expect(evaluate('=SUM(OFFSET(A1,0,0,2,2))', grid)).toBe('100');
    expect(evaluate('=OFFSET(A1,-1,0)', grid)).toBe('#REF!');
    expect(evaluate('=OFFSET(A1,0,0,0,1)', grid)).toBe('#REF!');
  });

  it('should correctly evaluate ISEVEN and ISODD functions', () => {
    expect(evaluate('=ISEVEN(4)')).toBe('TRUE');
    expect(evaluate('=ISEVEN(3)')).toBe('FALSE');
    expect(evaluate('=ISODD(3)')).toBe('TRUE');
    expect(evaluate('=ISODD(4)')).toBe('FALSE');
  });

  it('should correctly evaluate FACTDOUBLE function', () => {
    expect(evaluate('=FACTDOUBLE(5)')).toBe('15'); // 5*3*1
    expect(evaluate('=FACTDOUBLE(6)')).toBe('48'); // 6*4*2
    expect(evaluate('=FACTDOUBLE(0)')).toBe('1');
    expect(evaluate('=FACTDOUBLE(-2)')).toBe('#NUM!');
  });

  it('should correctly evaluate BASE and DECIMAL functions', () => {
    expect(evaluate('=BASE(255,16)')).toBe('FF');
    expect(evaluate('=BASE(10,2)')).toBe('1010');
    expect(evaluate('=BASE(10,2,8)')).toBe('00001010');
    expect(evaluate('=DECIMAL("FF",16)')).toBe('255');
    expect(evaluate('=DECIMAL("1010",2)')).toBe('10');
    expect(evaluate('=BASE(10,37)')).toBe('#NUM!');
    expect(evaluate('=BASE(10,1)')).toBe('#NUM!');
    expect(evaluate('=DECIMAL("FF",37)')).toBe('#NUM!');
    expect(evaluate('=DECIMAL("FF",1)')).toBe('#NUM!');
    // Reject invalid digits instead of silently truncating (parseInt quirk).
    expect(evaluate('=DECIMAL("12Z",10)')).toBe('#NUM!');
    expect(evaluate('=DECIMAL("G",16)')).toBe('#NUM!');
    expect(evaluate('=DECIMAL("",10)')).toBe('#VALUE!');
  });

  it('should correctly evaluate SQRTPI function', () => {
    const result = Number(evaluate('=SQRTPI(1)'));
    expect(result).toBeCloseTo(Math.sqrt(Math.PI), 10);
    expect(evaluate('=SQRTPI(0)')).toBe('0');
  });

  it('should correctly evaluate hyperbolic functions', () => {
    expect(evaluate('=SINH(0)')).toBe('0');
    expect(evaluate('=COSH(0)')).toBe('1');
    expect(evaluate('=TANH(0)')).toBe('0');
    expect(evaluate('=ASINH(0)')).toBe('0');
    expect(evaluate('=ACOSH(1)')).toBe('0');
    expect(evaluate('=ACOSH(0.5)')).toBe('#NUM!');
    expect(evaluate('=ATANH(0)')).toBe('0');
    expect(evaluate('=ATANH(1)')).toBe('#NUM!');
    expect(evaluate('=ATANH(-1)')).toBe('#NUM!');
  });

  it('should correctly evaluate COT, CSC, SEC functions', () => {
    const cotResult = Number(evaluate('=COT(1)'));
    expect(cotResult).toBeCloseTo(1 / Math.tan(1), 10);
    const cscResult = Number(evaluate('=CSC(1)'));
    expect(cscResult).toBeCloseTo(1 / Math.sin(1), 10);
    const secResult = Number(evaluate('=SEC(0)'));
    expect(secResult).toBeCloseTo(1, 10);
  });

  it('should correctly evaluate REGEXEXTRACT function', () => {
    expect(evaluate('=REGEXEXTRACT("abc123","[0-9]+")')).toBe('123');
    expect(evaluate('=REGEXEXTRACT("hello","(h.*o)")')).toBe('hello');
    expect(evaluate('=REGEXEXTRACT("abc","xyz")')).toBe('#N/A');
  });

  it('should correctly evaluate REGEXREPLACE function', () => {
    expect(evaluate('=REGEXREPLACE("abc123","[0-9]+","NUM")')).toBe('abcNUM');
    expect(evaluate('=REGEXREPLACE("hello world","world","earth")')).toBe('hello earth');
  });

  it('should correctly evaluate UNICODE and UNICHAR functions', () => {
    expect(evaluate('=UNICODE("A")')).toBe('65');
    expect(evaluate('=UNICHAR(65)')).toBe('A');
    expect(evaluate('=UNICHAR(UNICODE("Z"))')).toBe('Z');
  });

  it('should correctly evaluate GEOMEAN function', () => {
    expect(evaluate('=GEOMEAN(4,9)')).toBe('6');
    expect(evaluate('=GEOMEAN(1,2,4)')).toBe('2');
  });

  it('should correctly evaluate HARMEAN function', () => {
    // HARMEAN(1,2,4) = 3 / (1 + 0.5 + 0.25) = 3/1.75 ≈ 1.714
    const result = Number(evaluate('=HARMEAN(1,2,4)'));
    expect(result).toBeCloseTo(12 / 7, 10);
  });

  it('should correctly evaluate AVEDEV function', () => {
    // AVEDEV(2,4,6) mean=4, deviations: 2,0,2 → avg=4/3
    const result = Number(evaluate('=AVEDEV(2,4,6)'));
    expect(result).toBeCloseTo(4 / 3, 10);
  });

  it('should correctly evaluate DEVSQ function', () => {
    // DEVSQ(2,4,6) mean=4, sq devs: 4,0,4 → sum=8
    expect(evaluate('=DEVSQ(2,4,6)')).toBe('8');
  });

  it('should correctly evaluate TRIMMEAN function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' });
    grid.set('A2', { v: '2' });
    grid.set('A3', { v: '3' });
    grid.set('A4', { v: '4' });
    // 0% trim = regular mean = 2.5
    expect(evaluate('=TRIMMEAN(A1:A4,0)', grid)).toBe('2.5');
  });

  it('should correctly evaluate PERMUT function', () => {
    expect(evaluate('=PERMUT(5,2)')).toBe('20'); // 5*4 = 20
    expect(evaluate('=PERMUT(4,4)')).toBe('24'); // 4! = 24
    // Domain errors: negative args or k > n emit #NUM!, matching COMBIN.
    expect(evaluate('=PERMUT(-1,2)')).toBe('#NUM!');
    expect(evaluate('=PERMUT(3,-1)')).toBe('#NUM!');
    expect(evaluate('=PERMUT(3,5)')).toBe('#NUM!');
  });

  // --- Batch 16: Financial functions ---
  it('should correctly evaluate PMT function', () => {
    // PMT(0.05/12, 360, 200000) — monthly payment on $200k mortgage at 5%
    const result = evaluate('=PMT(0.05/12,360,200000)');
    expect(Number(result)).toBeCloseTo(-1073.64, 1);
  });

  it('should correctly evaluate FV function', () => {
    // FV(0.06/12, 120, 0-200, 0) — $200/month at 6% for 10 years
    const result = evaluate('=FV(0.06/12,120,-200,0)');
    expect(Number(result)).toBeCloseTo(32775.87, 0);
  });

  it('should correctly evaluate PV function', () => {
    // PV(0.08/12, 240, 0-500) — present value of $500/month at 8% for 20 years
    const result = evaluate('=PV(0.08/12,240,-500)');
    expect(Number(result)).toBeCloseTo(59777.15, 0);
  });

  it('should correctly evaluate NPV function', () => {
    // NPV(0.1, 100, 200, 300) — cash flows at 10% discount
    const result = evaluate('=NPV(0.1,100,200,300)');
    expect(Number(result)).toBeCloseTo(481.59, 1);
  });

  it('should correctly evaluate NPER function', () => {
    // NPER(0.06/12, 0-200, 10000) — how many months to pay off $10k at 6%
    const result = evaluate('=NPER(0.06/12,-200,10000)');
    expect(Number(result)).toBeCloseTo(57.68, 1);
  });

  it('should correctly evaluate IPMT function', () => {
    // IPMT(0.1/12, 1, 36, 8000) — interest in period 1 on $8000 loan at 10%.
    // pv > 0 represents cash received now, so the interest portion of the
    // payment is a cash outflow and is negative.
    expect(Number(evaluate('=IPMT(0.1/12,1,36,8000)'))).toBeCloseTo(-66.67, 1);

    // pv < 0 (you lent $300k) → period 1 interest is +1500 (cash received).
    expect(Number(evaluate('=IPMT(0.06/12,1,360,-300000)'))).toBeCloseTo(1500, 1);
  });

  it('should correctly evaluate PPMT function', () => {
    // PPMT(0.1/12, 1, 36, 8000) — principal in period 1 on $8000 loan at 10%.
    expect(Number(evaluate('=PPMT(0.1/12,1,36,8000)'))).toBeCloseTo(-191.47, 1);

    // pv < 0 ($300k lent at 6% over 30y): PMT ≈ 1798.65 and IPMT = 1500,
    // so PPMT period 1 = 1798.65 - 1500 ≈ 298.65.
    expect(Number(evaluate('=PPMT(0.06/12,1,360,-300000)'))).toBeCloseTo(298.65, 1);
  });

  it('should preserve PMT = IPMT + PPMT identity', () => {
    // The IPMT/PPMT split must always reconstruct PMT exactly. Test for both
    // signs of pv so a future regression on either side surfaces here.
    for (const pv of [8000, -300000]) {
      const rate = pv > 0 ? 0.1 / 12 : 0.06 / 12;
      const nper = pv > 0 ? 36 : 360;
      const pmt = Number(evaluate(`=PMT(${rate},${nper},${pv})`));
      const ipmt = Number(evaluate(`=IPMT(${rate},1,${nper},${pv})`));
      const ppmt = Number(evaluate(`=PPMT(${rate},1,${nper},${pv})`));
      expect(ipmt + ppmt).toBeCloseTo(pmt, 6);
    }
  });

  it('should correctly evaluate SLN function', () => {
    expect(evaluate('=SLN(10000,1000,5)')).toBe('1800'); // (10000-1000)/5
  });

  it('should correctly evaluate EFFECT function', () => {
    // EFFECT(0.1, 4) — 10% nominal compounded quarterly
    const result = evaluate('=EFFECT(0.1,4)');
    expect(Number(result)).toBeCloseTo(0.10381, 4);
    expect(evaluate('=EFFECT(-0.05,1)')).toBe('#NUM!');
    expect(evaluate('=EFFECT(0.05,0)')).toBe('#NUM!');
  });

  // --- Batch 17: More Financial functions ---
  it('should correctly evaluate RATE function', () => {
    // RATE(360, 0-1073.64, 200000) — rate for $200k loan, ~$1073.64/mo, 360 months
    const result = evaluate('=RATE(360,-1073.64,200000)');
    expect(Number(result)).toBeCloseTo(0.05 / 12, 4);
  });

  it('should correctly evaluate IRR function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '-10000' } as Cell);
    grid.set('A2', { v: '3000' } as Cell);
    grid.set('A3', { v: '4200' } as Cell);
    grid.set('A4', { v: '6800' } as Cell);
    const result = evaluate('=IRR(A1:A4)', grid);
    expect(Number(result)).toBeCloseTo(0.1634, 2);
  });

  it('should evaluate IRR with array literal cash flows', () => {
    const result = evaluate('=IRR({-50000,15000,20000,25000,30000})');
    expect(Number(result)).toBeCloseTo(0.2489, 4);
  });

  it('should correctly evaluate DB function', () => {
    // DB(1000000, 100000, 6, 1, 7)
    const result = evaluate('=DB(1000000,100000,6,1,7)');
    expect(Number(result)).toBeCloseTo(186083.33, 0);
  });

  it('should correctly evaluate DDB function', () => {
    // DDB(10000, 1000, 5, 1) — double declining on $10k, $1k salvage, 5yr, period 1
    expect(evaluate('=DDB(10000,1000,5,1)')).toBe('4000'); // 10000 * 2/5
  });

  it('should correctly evaluate NOMINAL function', () => {
    // NOMINAL(0.10381, 4) — effective 10.381% quarterly → ~10% nominal
    const result = evaluate('=NOMINAL(0.10381,4)');
    expect(Number(result)).toBeCloseTo(0.1, 3);
    expect(evaluate('=NOMINAL(0.05,0)')).toBe('#NUM!');
    expect(evaluate('=NOMINAL(-0.05,1)')).toBe('#NUM!');
  });

  it('should correctly evaluate CUMIPMT function', () => {
    // CUMIPMT(0.1/12, 30, 100000, 1, 12, 0) — interest paid in year 1 on $100k loan
    const result = evaluate('=CUMIPMT(0.1/12,30,100000,1,12,0)');
    expect(Number(result)).toBeGreaterThan(0);
  });

  it('should correctly evaluate CUMPRINC function', () => {
    // CUMPRINC(0.1/12, 30, 100000, 1, 12, 0) — principal paid in year 1
    const result = evaluate('=CUMPRINC(0.1/12,30,100000,1,12,0)');
    expect(Number(result)).toBeLessThan(0);
  });

  // --- Batch 18: Extended Statistical functions ---
  it('should correctly evaluate AVERAGEA function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' } as Cell);
    grid.set('A2', { v: 'hello' } as Cell);
    grid.set('A3', { v: '20' } as Cell);
    // Text "hello" counts as 0, so (10+0+20)/3 = 10
    expect(evaluate('=AVERAGEA(A1:A3)', grid)).toBe('10');
  });

  it('should correctly evaluate MINA function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' } as Cell);
    grid.set('A2', { v: 'hello' } as Cell);
    grid.set('A3', { v: '20' } as Cell);
    // Text "hello" counts as 0, so min is 0
    expect(evaluate('=MINA(A1:A3)', grid)).toBe('0');
  });

  it('should correctly evaluate MAXA function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' } as Cell);
    grid.set('A2', { v: 'hello' } as Cell);
    grid.set('A3', { v: '20' } as Cell);
    expect(evaluate('=MAXA(A1:A3)', grid)).toBe('20');
  });

  it('should correctly evaluate FISHER function', () => {
    const result = evaluate('=FISHER(0.5)');
    expect(Number(result)).toBeCloseTo(0.5493, 3);
  });

  it('should correctly evaluate FISHERINV function', () => {
    const result = evaluate('=FISHERINV(0.5493)');
    expect(Number(result)).toBeCloseTo(0.5, 2);
  });

  it('should correctly evaluate GAMMA function', () => {
    // GAMMA(5) = 4! = 24
    expect(Number(evaluate('=GAMMA(5)'))).toBeCloseTo(24, 5);
    // GAMMA(0.5) = sqrt(pi)
    expect(Number(evaluate('=GAMMA(0.5)'))).toBeCloseTo(Math.sqrt(Math.PI), 4);
  });

  it('should correctly evaluate GAMMALN function', () => {
    // GAMMALN(5) = ln(24)
    expect(Number(evaluate('=GAMMALN(5)'))).toBeCloseTo(Math.log(24), 4);
  });

  it('should correctly evaluate NORMDIST function', () => {
    // NORMDIST(0, 0, 1, 1) — CDF at 0 for standard normal = 0.5
    const result = evaluate('=NORMDIST(0,0,1,1)');
    expect(Number(result)).toBeCloseTo(0.5, 4);
  });

  it('should correctly evaluate NORMINV function', () => {
    // NORMINV(0.5, 0, 1) = 0 (median of standard normal)
    const result = evaluate('=NORMINV(0.5,0,1)');
    expect(Number(result)).toBeCloseTo(0, 2);
  });

  it('should correctly evaluate LOGNORMAL.DIST function', () => {
    const result = evaluate('=LOGNORMAL.DIST(1,0,1,1)');
    expect(Number(result)).toBeCloseTo(0.5, 2);
  });

  it('should correctly evaluate LOGNORMAL.INV function', () => {
    const result = evaluate('=LOGNORMAL.INV(0.5,0,1)');
    expect(Number(result)).toBeCloseTo(1, 2);
  });

  it('should correctly evaluate STANDARDIZE function', () => {
    expect(evaluate('=STANDARDIZE(10,5,2)')).toBe('2.5');
  });

  it('should correctly evaluate WEIBULL.DIST function', () => {
    // WEIBULL.DIST(1, 1, 1, 1) — CDF = 1 - e^(-1) ≈ 0.6321
    const result = evaluate('=WEIBULL.DIST(1,1,1,1)');
    expect(Number(result)).toBeCloseTo(0.6321, 3);
  });

  it('should correctly evaluate POISSON.DIST function', () => {
    // POISSON.DIST(2, 5, 0) — PMF: P(X=2) for λ=5
    const result = evaluate('=POISSON.DIST(2,5,0)');
    expect(Number(result)).toBeCloseTo(0.0842, 3);
  });

  it('should correctly evaluate BINOM.DIST function', () => {
    // BINOM.DIST(3, 10, 0.5, 0) — PMF: P(X=3) for n=10, p=0.5
    const result = evaluate('=BINOM.DIST(3,10,0.5,0)');
    expect(Number(result)).toBeCloseTo(0.1172, 3);
  });

  // --- Batch 19: More distribution functions ---
  it('should correctly evaluate EXPON.DIST function', () => {
    // EXPON.DIST(1, 1, 1) — CDF of exponential with λ=1 at x=1 = 1-e^(-1)
    const result = evaluate('=EXPON.DIST(1,1,1)');
    expect(Number(result)).toBeCloseTo(0.6321, 3);
  });

  it('should correctly evaluate CONFIDENCE.NORM function', () => {
    // CONFIDENCE.NORM(0.05, 2.5, 50) — 95% CI half-width
    const result = evaluate('=CONFIDENCE.NORM(0.05,2.5,50)');
    expect(Number(result)).toBeCloseTo(0.6929, 2);
  });

  it('should correctly evaluate CHISQ.DIST function', () => {
    // CHISQ.DIST(3.84, 1, 1) — CDF at 3.84 with 1 df ≈ 0.95
    const result = evaluate('=CHISQ.DIST(3.84,1,1)');
    expect(Number(result)).toBeCloseTo(0.95, 1);
  });

  it('should correctly evaluate CHISQ.INV function', () => {
    // CHISQ.INV(0.95, 1) ≈ 3.84
    const result = evaluate('=CHISQ.INV(0.95,1)');
    expect(Number(result)).toBeCloseTo(3.84, 1);
  });

  it('should correctly evaluate T.DIST function', () => {
    // T.DIST(0, 10, 1) — CDF at 0 for t-distribution = 0.5
    const result = evaluate('=T.DIST(0,10,1)');
    expect(Number(result)).toBeCloseTo(0.5, 4);
  });

  it('should correctly evaluate T.INV function', () => {
    // T.INV(0.5, 10) = 0 (median of t-distribution)
    const result = evaluate('=T.INV(0.5,10)');
    expect(Number(result)).toBeCloseTo(0, 2);
  });

  it('should correctly evaluate HYPGEOM.DIST function', () => {
    // HYPGEOM.DIST(1, 4, 8, 20, 0) — PMF: 1 success in 4 draws from population with 8 successes out of 20
    const result = evaluate('=HYPGEOM.DIST(1,4,8,20,0)');
    expect(Number(result)).toBeCloseTo(0.3633, 3);
  });

  it('should correctly evaluate NEGBINOM.DIST function', () => {
    // NEGBINOM.DIST(1, 1, 0.5, 0) — PMF: 1 failure before 1 success with p=0.5
    const result = evaluate('=NEGBINOM.DIST(1,1,0.5,0)');
    expect(Number(result)).toBeCloseTo(0.25, 4);
  });

  it('should correctly evaluate CONFIDENCE.T function', () => {
    // CONFIDENCE.T(0.05, 1, 50)
    const result = evaluate('=CONFIDENCE.T(0.05,1,50)');
    expect(Number(result)).toBeGreaterThan(0);
    expect(Number(result)).toBeLessThan(1);
  });

  // --- Batch 20: Math/Engineering functions ---
  it('should correctly evaluate ARABIC function', () => {
    expect(evaluate('=ARABIC("XIV")')).toBe('14');
    expect(evaluate('=ARABIC("MCMXCIX")')).toBe('1999');
    expect(evaluate('=ARABIC("IV")')).toBe('4');
    // lowercase input
    expect(evaluate('=ARABIC("xiv")')).toBe('14');
    // empty string → 0
    expect(evaluate('=ARABIC("")')).toBe('0');
    // negative prefix
    expect(evaluate('=ARABIC("-XIV")')).toBe('-14');
    expect(evaluate('=ARABIC("-MCMXCIX")')).toBe('-1999');
    expect(evaluate('=ARABIC("-I")')).toBe('-1');
    // minus sign only → 0
    expect(evaluate('=ARABIC("-")')).toBe('0');
    // invalid character → #VALUE!
    expect(evaluate('=ARABIC("XIVZ")')).toBe('#VALUE!');
    // non-canonical forms → #VALUE! (round-trip check: must match ROMAN(n, rule) for some rule 0–4)
    expect(evaluate('=ARABIC("VV")')).toBe('#VALUE!');
    expect(evaluate('=ARABIC("VVV")')).toBe('#VALUE!');
    expect(evaluate('=ARABIC("LL")')).toBe('#VALUE!');
    expect(evaluate('=ARABIC("LLL")')).toBe('#VALUE!');
    expect(evaluate('=ARABIC("DD")')).toBe('#VALUE!');
    expect(evaluate('=ARABIC("DDD")')).toBe('#VALUE!');
    expect(evaluate('=ARABIC("IIII")')).toBe('#VALUE!');
    expect(evaluate('=ARABIC("XXXX")')).toBe('#VALUE!');
    // M can repeat but result must be ≤ 3999
    expect(evaluate('=ARABIC("MMMCMXCIX")')).toBe('3999');
    expect(evaluate('=ARABIC("MMMM")')).toBe('#VALUE!');
    // subtractive pair must be exactly one prefix char before one target char
    expect(evaluate('=ARABIC("IIV")')).toBe('#VALUE!');
    expect(evaluate('=ARABIC("IIIV")')).toBe('#VALUE!');
    expect(evaluate('=ARABIC("IIX")')).toBe('#VALUE!');
    expect(evaluate('=ARABIC("XXL")')).toBe('#VALUE!');
    expect(evaluate('=ARABIC("ILL")')).toBe('#VALUE!');
    expect(evaluate('=ARABIC("XDD")')).toBe('#VALUE!');
    // rule-4 relaxed subtractive pairs
    expect(evaluate('=ARABIC("ID")')).toBe('499');
    expect(evaluate('=ARABIC("IM")')).toBe('999');
    expect(evaluate('=ARABIC("VD")')).toBe('495');
    expect(evaluate('=ARABIC("VM")')).toBe('995');
    expect(evaluate('=ARABIC("XD")')).toBe('490');
    expect(evaluate('=ARABIC("IL")')).toBe('49');
  });

  it('should correctly evaluate ROMAN function', () => {
    // rule 0 (default)
    expect(evaluate('=ROMAN(14)')).toBe('XIV');
    expect(evaluate('=ROMAN(1999)')).toBe('MCMXCIX');
    expect(evaluate('=ROMAN(4)')).toBe('IV');
    expect(evaluate('=ROMAN(499,0)')).toBe('CDXCIX');
    // rule 1
    expect(evaluate('=ROMAN(499,1)')).toBe('LDVLIV');
    // rule 2
    expect(evaluate('=ROMAN(499,2)')).toBe('XDIX');
    // rule 3
    expect(evaluate('=ROMAN(499,3)')).toBe('VDIV');
    // rule 4
    expect(evaluate('=ROMAN(499,4)')).toBe('ID');
    expect(evaluate('=ROMAN(999,4)')).toBe('IM');
    // edge cases
    expect(evaluate('=ROMAN(0)')).toBe('');
    expect(evaluate('=ROMAN(3999)')).toBe('MMMCMXCIX');
  });

  it('should correctly evaluate MULTINOMIAL function', () => {
    // MULTINOMIAL(2, 3, 4) = 9! / (2!*3!*4!) = 1260
    expect(evaluate('=MULTINOMIAL(2,3,4)')).toBe('1260');
    expect(evaluate('=MULTINOMIAL(-1,2,3)')).toBe('#NUM!');
  });

  it('should correctly evaluate SERIESSUM function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' } as Cell);
    grid.set('A2', { v: '1' } as Cell);
    grid.set('A3', { v: '1' } as Cell);
    // SERIESSUM(2, 0, 1, {1,1,1}) = 1*2^0 + 1*2^1 + 1*2^2 = 1+2+4 = 7
    expect(evaluate('=SERIESSUM(2,0,1,A1:A3)', grid)).toBe('7');
  });

  it('should correctly evaluate DELTA function', () => {
    expect(evaluate('=DELTA(5,5)')).toBe('1');
    expect(evaluate('=DELTA(5,4)')).toBe('0');
    expect(evaluate('=DELTA(0)')).toBe('1');
  });

  it('should correctly evaluate GESTEP function', () => {
    expect(evaluate('=GESTEP(5,4)')).toBe('1');
    expect(evaluate('=GESTEP(3,4)')).toBe('0');
    expect(evaluate('=GESTEP(0)')).toBe('1');
  });

  it('should correctly evaluate ERF function', () => {
    expect(Number(evaluate('=ERF(0)'))).toBeCloseTo(0, 8);
    expect(Number(evaluate('=ERF(1)'))).toBeCloseTo(0.8427, 3);
  });

  it('should correctly evaluate ERFC function', () => {
    expect(Number(evaluate('=ERFC(0)'))).toBeCloseTo(1, 8);
    expect(Number(evaluate('=ERFC(1)'))).toBeCloseTo(0.1573, 3);
  });

  // --- Batch 21: More Financial functions ---
  it('should correctly evaluate XNPV function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '-10000' } as Cell);
    grid.set('A2', { v: '3000' } as Cell);
    grid.set('A3', { v: '4200' } as Cell);
    grid.set('A4', { v: '6800' } as Cell);
    grid.set('B1', { v: '2024-01-01' } as Cell);
    grid.set('B2', { v: '2024-07-01' } as Cell);
    grid.set('B3', { v: '2025-01-01' } as Cell);
    grid.set('B4', { v: '2025-07-01' } as Cell);
    const result = evaluate('=XNPV(0.1,A1:A4,B1:B4)', grid);
    expect(Number(result)).toBeGreaterThan(0);
  });

  it('should correctly evaluate SYD function', () => {
    // SYD(10000, 1000, 5, 1) = (10000-1000) * 5 / 15 = 3000
    expect(evaluate('=SYD(10000,1000,5,1)')).toBe('3000');
    // SYD(10000, 1000, 5, 5) = (10000-1000) * 1 / 15 = 600
    expect(evaluate('=SYD(10000,1000,5,5)')).toBe('600');
  });

  it('should correctly evaluate MIRR function', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '-10000' } as Cell);
    grid.set('A2', { v: '5000' } as Cell);
    grid.set('A3', { v: '6000' } as Cell);
    grid.set('A4', { v: '7000' } as Cell);
    const result = evaluate('=MIRR(A1:A4,0.1,0.12)', grid);
    expect(Number(result)).toBeGreaterThan(0);
  });

  it('should evaluate MIRR with array literal cash flows', () => {
    const result = evaluate('=MIRR({-50000,15000,20000,25000,30000},0.1,0.12)');
    expect(Number(result)).toBeCloseTo(0.2014, 4);
  });

  it('should correctly evaluate DOLLARDE function', () => {
    // DOLLARDE(1.02, 16) — price of 1 and 2/16 = 1.125
    const result = evaluate('=DOLLARDE(1.02,16)');
    expect(Number(result)).toBeCloseTo(1.125, 3);
  });

  it('should correctly evaluate DOLLARFR function', () => {
    // DOLLARFR(1.125, 16) — back to fractional = 1.02
    const result = evaluate('=DOLLARFR(1.125,16)');
    expect(Number(result)).toBeCloseTo(1.02, 3);
  });

  it('should correctly evaluate ENCODEURL function', () => {
    expect(evaluate('=ENCODEURL("hello world")')).toBe('hello%20world');
    expect(evaluate('=ENCODEURL("a&b=c")')).toBe('a%26b%3Dc');
    expect(evaluate('=ENCODEURL("https://example.com")')).toBe(
      'https%3A%2F%2Fexample.com',
    );
  });

  it('should correctly evaluate ISURL function', () => {
    expect(evaluate('=ISURL("https://example.com")')).toBe('TRUE');
    expect(evaluate('=ISURL("http://test.org/path")')).toBe('TRUE');
    expect(evaluate('=ISURL("ftp://files.com")')).toBe('TRUE');
    expect(evaluate('=ISURL("not a url")')).toBe('FALSE');
    expect(evaluate('=ISURL("example.com")')).toBe('FALSE');
  });

  it('should correctly evaluate ISFORMULA function', () => {
    const grid = new Map([
      ['A1', { v: '10', f: '=5+5' } as Cell],
      ['A2', { v: 'hello' } as Cell],
    ]);
    expect(evaluate('=ISFORMULA(A1)', grid)).toBe('TRUE');
    expect(evaluate('=ISFORMULA(A2)', grid)).toBe('FALSE');
    expect(evaluate('=ISFORMULA(A3)', grid)).toBe('FALSE');
  });

  it('should correctly evaluate FORMULATEXT function', () => {
    const grid = new Map([
      ['A1', { v: '10', f: '=5+5' } as Cell],
      ['A2', { v: 'hello' } as Cell],
    ]);
    expect(evaluate('=FORMULATEXT(A1)', grid)).toBe('=5+5');
    expect(evaluate('=FORMULATEXT(A2)', grid)).toBe('#N/A');
  });

  it('should correctly evaluate CEILING.MATH function', () => {
    expect(evaluate('=CEILING.MATH(4.3)')).toBe('5');
    expect(evaluate('=CEILING.MATH(6.7,2)')).toBe('8');
    expect(evaluate('=CEILING.MATH(-4.3,2,0)')).toBe('-4');
    expect(evaluate('=CEILING.MATH(-4.3,2,1)')).toBe('-6');
  });

  it('should correctly evaluate FLOOR.MATH function', () => {
    expect(evaluate('=FLOOR.MATH(4.7)')).toBe('4');
    expect(evaluate('=FLOOR.MATH(6.7,2)')).toBe('6');
    expect(evaluate('=FLOOR.MATH(-4.3,2,0)')).toBe('-6');
    expect(evaluate('=FLOOR.MATH(-4.3,2,1)')).toBe('-4');
  });

  it('should correctly evaluate CEILING.PRECISE function', () => {
    expect(evaluate('=CEILING.PRECISE(4.3)')).toBe('5');
    expect(evaluate('=CEILING.PRECISE(-4.3,2)')).toBe('-4');
    expect(evaluate('=CEILING.PRECISE(4.3,2)')).toBe('6');
  });

  it('should correctly evaluate FLOOR.PRECISE function', () => {
    expect(evaluate('=FLOOR.PRECISE(4.7)')).toBe('4');
    expect(evaluate('=FLOOR.PRECISE(-4.3,2)')).toBe('-6');
    expect(evaluate('=FLOOR.PRECISE(4.7,2)')).toBe('4');
  });

  it('should correctly evaluate COVAR function', () => {
    const grid = new Map([
      ['A1', { v: '3' } as Cell],
      ['A2', { v: '2' } as Cell],
      ['A3', { v: '4' } as Cell],
      ['A4', { v: '5' } as Cell],
      ['A5', { v: '6' } as Cell],
      ['B1', { v: '9' } as Cell],
      ['B2', { v: '7' } as Cell],
      ['B3', { v: '12' } as Cell],
      ['B4', { v: '15' } as Cell],
      ['B5', { v: '17' } as Cell],
    ]);
    const result = evaluate('=COVAR(A1:A5,B1:B5)', grid);
    expect(Number(result)).toBeCloseTo(5.2, 1);
  });

  it('should correctly evaluate COVARIANCE.S function', () => {
    const grid = new Map([
      ['A1', { v: '3' } as Cell],
      ['A2', { v: '2' } as Cell],
      ['A3', { v: '4' } as Cell],
      ['A4', { v: '5' } as Cell],
      ['A5', { v: '6' } as Cell],
      ['B1', { v: '9' } as Cell],
      ['B2', { v: '7' } as Cell],
      ['B3', { v: '12' } as Cell],
      ['B4', { v: '15' } as Cell],
      ['B5', { v: '17' } as Cell],
    ]);
    const result = evaluate('=COVARIANCE.S(A1:A5,B1:B5)', grid);
    expect(Number(result)).toBeCloseTo(6.5, 1);
  });

  it('should correctly evaluate RSQ function', () => {
    const grid = new Map([
      ['A1', { v: '2' } as Cell],
      ['A2', { v: '3' } as Cell],
      ['A3', { v: '9' } as Cell],
      ['A4', { v: '1' } as Cell],
      ['A5', { v: '8' } as Cell],
      ['B1', { v: '6' } as Cell],
      ['B2', { v: '5' } as Cell],
      ['B3', { v: '11' } as Cell],
      ['B4', { v: '7' } as Cell],
      ['B5', { v: '5' } as Cell],
    ]);
    const result = evaluate('=RSQ(A1:A5,B1:B5)', grid);
    expect(Number(result)).toBeCloseTo(0.2089, 2);
  });

  it('should correctly evaluate SUMX2MY2 function', () => {
    const grid = new Map([
      ['A1', { v: '2' } as Cell],
      ['A2', { v: '3' } as Cell],
      ['A3', { v: '4' } as Cell],
      ['B1', { v: '5' } as Cell],
      ['B2', { v: '6' } as Cell],
      ['B3', { v: '7' } as Cell],
    ]);
    // (2²-5²)+(3²-6²)+(4²-7²) = -21-27-33 = -81
    const result = evaluate('=SUMX2MY2(A1:A3,B1:B3)', grid);
    expect(Number(result)).toBe(-81);
  });

  it('should correctly evaluate SUMX2PY2 function', () => {
    const grid = new Map([
      ['A1', { v: '2' } as Cell],
      ['A2', { v: '3' } as Cell],
      ['A3', { v: '4' } as Cell],
      ['B1', { v: '5' } as Cell],
      ['B2', { v: '6' } as Cell],
      ['B3', { v: '7' } as Cell],
    ]);
    // (4+9+16) + (25+36+49) = 29 + 110 = 139
    const result = evaluate('=SUMX2PY2(A1:A3,B1:B3)', grid);
    expect(Number(result)).toBe(139);
  });

  it('should correctly evaluate SUMXMY2 function', () => {
    const grid = new Map([
      ['A1', { v: '2' } as Cell],
      ['A2', { v: '3' } as Cell],
      ['A3', { v: '4' } as Cell],
      ['B1', { v: '5' } as Cell],
      ['B2', { v: '6' } as Cell],
      ['B3', { v: '7' } as Cell],
    ]);
    // (2-5)² + (3-6)² + (4-7)² = 9 + 9 + 9 = 27
    const result = evaluate('=SUMXMY2(A1:A3,B1:B3)', grid);
    expect(Number(result)).toBe(27);
  });

  it('should correctly evaluate PERCENTILE.EXC function', () => {
    const grid = new Map([
      ['A1', { v: '1' } as Cell],
      ['A2', { v: '2' } as Cell],
      ['A3', { v: '3' } as Cell],
      ['A4', { v: '4' } as Cell],
    ]);
    const result = evaluate('=PERCENTILE.EXC(A1:A4,0.4)', grid);
    expect(Number(result)).toBe(2);
    // k must be strictly in (0, 1); interpolation rank out of range also → #NUM!.
    expect(evaluate('=PERCENTILE.EXC(A1:A4,0)', grid)).toBe('#NUM!');
    expect(evaluate('=PERCENTILE.EXC(A1:A4,1)', grid)).toBe('#NUM!');
    expect(evaluate('=PERCENTILE.EXC(A1:A4,0.1)', grid)).toBe('#NUM!');
  });

  it('should correctly evaluate QUARTILE.EXC function', () => {
    const grid = new Map([
      ['A1', { v: '1' } as Cell],
      ['A2', { v: '2' } as Cell],
      ['A3', { v: '3' } as Cell],
      ['A4', { v: '4' } as Cell],
      ['A5', { v: '5' } as Cell],
      ['A6', { v: '6' } as Cell],
    ]);
    const result = evaluate('=QUARTILE.EXC(A1:A6,1)', grid);
    expect(Number(result)).toBeCloseTo(1.75, 2);
    // quart outside [1,3] is a domain error → #NUM!.
    expect(evaluate('=QUARTILE.EXC(A1:A6,0)', grid)).toBe('#NUM!');
    expect(evaluate('=QUARTILE.EXC(A1:A6,4)', grid)).toBe('#NUM!');
  });

  it('should correctly evaluate RANK.AVG function', () => {
    const grid = new Map([
      ['A1', { v: '3' } as Cell],
      ['A2', { v: '5' } as Cell],
      ['A3', { v: '3' } as Cell],
      ['A4', { v: '7' } as Cell],
    ]);
    // Descending: 7=1st, 5=2nd, 3 tied 3rd&4th → avg 3.5
    const result = evaluate('=RANK.AVG(3,A1:A4)', grid);
    expect(Number(result)).toBe(3.5);
  });

  it('should correctly evaluate PERCENTRANK function', () => {
    const grid = new Map([
      ['A1', { v: '1' } as Cell],
      ['A2', { v: '2' } as Cell],
      ['A3', { v: '3' } as Cell],
      ['A4', { v: '4' } as Cell],
      ['A5', { v: '5' } as Cell],
    ]);
    const result = evaluate('=PERCENTRANK(A1:A5,3)', grid);
    expect(Number(result)).toBe(0.5);
    // value outside range → #N/A
    expect(evaluate('=PERCENTRANK(A1:A5,6)', grid)).toBe('#N/A');
    // sig=0 → raw rank returned without rounding
    const grid2 = new Map([
      ['B1', { v: '1' } as Cell],
      ['B2', { v: '2' } as Cell],
      ['B3', { v: '3' } as Cell],
    ]);
    expect(evaluate('=PERCENTRANK(B1:B3,2,0)', grid2)).toBe('0.5');
  });

  it('should correctly evaluate PERCENTRANK.EXC function', () => {
    const grid = new Map([
      ['A1', { v: '1' } as Cell],
      ['A2', { v: '2' } as Cell],
      ['A3', { v: '3' } as Cell],
      ['A4', { v: '4' } as Cell],
      ['A5', { v: '5' } as Cell],
    ]);
    const result = evaluate('=PERCENTRANK.EXC(A1:A5,3)', grid);
    expect(Number(result)).toBe(0.5);
    // significance < 1 is a domain error → #NUM!.
    expect(evaluate('=PERCENTRANK.EXC(A1:A5,3,0)', grid)).toBe('#NUM!');
  });

  it('should correctly evaluate BETA.DIST function', () => {
    // BETA.DIST(0.5, 2, 5, TRUE) — CDF
    const result = evaluate('=BETA.DIST(0.5,2,5,TRUE)', undefined);
    expect(Number(result)).toBeCloseTo(0.8906, 3);
  });

  it('should correctly evaluate BETA.INV function', () => {
    // BETA.INV(0.8906, 2, 5)
    const result = evaluate('=BETA.INV(0.8906,2,5)', undefined);
    expect(Number(result)).toBeCloseTo(0.5, 1);
  });

  it('should correctly evaluate F.DIST function', () => {
    // F.DIST(2, 5, 10, TRUE)
    const result = evaluate('=F.DIST(2,5,10,TRUE)', undefined);
    expect(Number(result)).toBeCloseTo(0.8358, 2);
  });

  it('should correctly evaluate F.INV function', () => {
    // F.INV(0.85, 5, 10)
    const result = evaluate('=F.INV(0.85,5,10)', undefined);
    expect(Number(result)).toBeCloseTo(2.0922, 2);
  });

  it('should correctly evaluate STEYX function', () => {
    const grid = new Map([
      ['A1', { v: '2' } as Cell],
      ['A2', { v: '3' } as Cell],
      ['A3', { v: '9' } as Cell],
      ['A4', { v: '1' } as Cell],
      ['A5', { v: '8' } as Cell],
      ['B1', { v: '6' } as Cell],
      ['B2', { v: '5' } as Cell],
      ['B3', { v: '11' } as Cell],
      ['B4', { v: '7' } as Cell],
      ['B5', { v: '5' } as Cell],
    ]);
    const result = evaluate('=STEYX(A1:A5,B1:B5)', grid);
    expect(Number(result)).toBeCloseTo(3.7456, 2);
  });

  it('should correctly evaluate GAMMA.DIST function', () => {
    // CDF: GAMMA.DIST(2, 3, 2, TRUE) = P(3, 1) ≈ 0.0803
    const result = evaluate('=GAMMA.DIST(2,3,2,TRUE)', undefined);
    expect(Number(result)).toBeCloseTo(0.0803, 2);
    // PDF
    const result2 = evaluate('=GAMMA.DIST(2,3,2,FALSE)', undefined);
    expect(Number(result2)).toBeCloseTo(0.0902, 2);
  });

  it('should correctly evaluate GAMMA.INV function', () => {
    const result = evaluate('=GAMMA.INV(0.0803,3,2)', undefined);
    expect(Number(result)).toBeCloseTo(2, 0);
  });

  it('should correctly evaluate CHISQ.DIST.RT function', () => {
    // Right-tail: P(X > 9.488) with df=4 should be about 0.05
    const result = evaluate('=CHISQ.DIST.RT(9.488,4)', undefined);
    expect(Number(result)).toBeCloseTo(0.05, 2);
  });

  it('should correctly evaluate CHISQ.INV.RT function', () => {
    const result = evaluate('=CHISQ.INV.RT(0.05,4)', undefined);
    expect(Number(result)).toBeCloseTo(9.488, 1);
  });

  it('should correctly evaluate T.DIST.RT function', () => {
    // Right tail of t(10) at x=2 ≈ 0.0368
    const result = evaluate('=T.DIST.RT(2,10)', undefined);
    expect(Number(result)).toBeCloseTo(0.0368, 2);
  });

  it('should correctly evaluate T.DIST.2T function', () => {
    // Two-tailed at x=2, df=10 ≈ 0.0734
    const result = evaluate('=T.DIST.2T(2,10)', undefined);
    expect(Number(result)).toBeCloseTo(0.0734, 2);
  });

  it('should correctly evaluate T.INV.2T function', () => {
    const result = evaluate('=T.INV.2T(0.05,10)', undefined);
    expect(Number(result)).toBeCloseTo(2.228, 2);
  });

  it('should correctly evaluate F.DIST.RT function', () => {
    const result = evaluate('=F.DIST.RT(2,5,10)', undefined);
    expect(Number(result)).toBeCloseTo(0.1642, 2);
  });

  it('should correctly evaluate F.INV.RT function', () => {
    const result = evaluate('=F.INV.RT(0.05,5,10)', undefined);
    expect(Number(result)).toBeCloseTo(3.3258, 2);
  });

  it('should correctly evaluate BINOM.INV function', () => {
    // BINOM.INV(10, 0.5, 0.75) — smallest k where CDF >= 0.75
    const result = evaluate('=BINOM.INV(10,0.5,0.75)', undefined);
    expect(Number(result)).toBe(6);
  });

  it('should correctly evaluate TEXTBEFORE function', () => {
    expect(evaluate('=TEXTBEFORE("hello-world","-")')).toBe('hello');
    expect(evaluate('=TEXTBEFORE("a/b/c","/",2)')).toBe('a/b');
    expect(evaluate('=TEXTBEFORE("a/b/c","/",-1)')).toBe('a/b');
  });

  it('should correctly evaluate TEXTAFTER function', () => {
    expect(evaluate('=TEXTAFTER("hello-world","-")')).toBe('world');
    expect(evaluate('=TEXTAFTER("a/b/c","/",2)')).toBe('c');
    expect(evaluate('=TEXTAFTER("a/b/c","/",-1)')).toBe('c');
  });

  it('should correctly evaluate VALUETOTEXT function', () => {
    expect(evaluate('=VALUETOTEXT(123)')).toBe('123');
    expect(evaluate('=VALUETOTEXT("hello",0)')).toBe('hello');
    expect(evaluate('=VALUETOTEXT("hello",1)')).toBe('"hello"');
  });

  it('should correctly evaluate SEQUENCE function', () => {
    // Single cell: returns start value
    expect(evaluate('=SEQUENCE(5)')).toBe('1');
    expect(evaluate('=SEQUENCE(5,1,10,2)')).toBe('10');
  });

  it('should correctly evaluate RANDARRAY function', () => {
    const result = Number(evaluate('=RANDARRAY(1,1,1,10,TRUE)'));
    expect(result).toBeGreaterThanOrEqual(1);
    expect(result).toBeLessThanOrEqual(10);
    expect(result).toBe(Math.floor(result));
  });

  it('should correctly evaluate SORT function', () => {
    const grid = new Map([
      ['A1', { v: '5' } as Cell],
      ['A2', { v: '2' } as Cell],
      ['A3', { v: '8' } as Cell],
      ['A4', { v: '1' } as Cell],
    ]);
    // Single cell: returns first sorted value (ascending)
    expect(evaluate('=SORT(A1:A4)', grid)).toBe('1');
    expect(evaluateWithSpill('=SORT(A1:A4)', grid)).toEqual({
      values: [['1'], ['2'], ['5'], ['8']],
      rows: 4,
      cols: 1,
    });
  });

  it('returns a full SORT array for INDEX and spill evaluation', () => {
    expect(evaluate('=INDEX(SORT({3;1;2}),1)')).toBe('1');
    expect(evaluate('=INDEX(SORT({3;1;2}),3)')).toBe('3');
    expect(evaluateWithSpill('=SORT({2,"b";1,"a"},1,-1)')).toEqual({
      values: [
        ['2', 'b'],
        ['1', 'a'],
      ],
      rows: 2,
      cols: 2,
    });
  });

  it('sorts complete rows by the selected column', () => {
    expect(evaluateWithSpill('=SORT({"b",2;"a",1;"c",1},2,1)')).toEqual({
      values: [
        ['a', '1'],
        ['c', '1'],
        ['b', '2'],
      ],
      rows: 3,
      cols: 2,
    });
    expect(evaluate('=SORT({1,2},3,1)')).toBe('#VALUE!');
  });

  it('accepts computed arrays in SORT', () => {
    expect(
      evaluateWithSpill('=SORT(HSTACK({2;1},{"b";"a"}),1,1)'),
    ).toEqual({
      values: [
        ['1', 'a'],
        ['2', 'b'],
      ],
      rows: 2,
      cols: 2,
    });
  });

  it('propagates errors from SORT keys', () => {
    const grid = new Map<string, Cell>([
      ['A1', { v: '2' } as Cell],
      ['A2', { v: '#DIV/0!' } as Cell],
      ['A3', { v: '1' } as Cell],
    ]);
    expect(evaluate('=SORT(A1:A3)', grid)).toBe('#DIV/0!');
  });

  it('rejects unsupported SORT orders', () => {
    expect(evaluate('=SORT({2;1},1,0)')).toBe('#VALUE!');
    expect(evaluate('=SORT({2;1},1,2)')).toBe('#VALUE!');
  });

  it('should correctly evaluate UNIQUE function', () => {
    const grid = new Map([
      ['A1', { v: '5' } as Cell],
      ['A2', { v: '5' } as Cell],
      ['A3', { v: '3' } as Cell],
    ]);
    // Single cell: returns first value
    expect(evaluate('=UNIQUE(A1:A3)', grid)).toBe('5');
  });

  it('should correctly evaluate FLATTEN function', () => {
    const grid = new Map([
      ['A1', { v: '10' } as Cell],
      ['A2', { v: '20' } as Cell],
    ]);
    expect(evaluate('=FLATTEN(A1:A2)', grid)).toBe('10');
  });

  it('should correctly evaluate TRANSPOSE function', () => {
    const grid = new Map([
      ['A1', { v: '42' } as Cell],
    ]);
    expect(evaluate('=TRANSPOSE(A1)', grid)).toBe('42');
  });

  it('should correctly evaluate NORM.S.DIST function', () => {
    // CDF at z=0 should be 0.5
    expect(Number(evaluate('=NORM.S.DIST(0,TRUE)'))).toBeCloseTo(0.5, 4);
    // CDF at z=1.96 ≈ 0.975
    expect(Number(evaluate('=NORM.S.DIST(1.96,TRUE)'))).toBeCloseTo(0.975, 2);
    // PDF at z=0 ≈ 0.3989
    expect(Number(evaluate('=NORM.S.DIST(0,FALSE)'))).toBeCloseTo(0.3989, 3);
  });

  it('should correctly evaluate NORM.S.INV function', () => {
    expect(Number(evaluate('=NORM.S.INV(0.5)'))).toBeCloseTo(0, 4);
    expect(Number(evaluate('=NORM.S.INV(0.975)'))).toBeCloseTo(1.96, 2);
  });

  it('should correctly evaluate SUBTOTAL function', () => {
    const grid = new Map([
      ['A1', { v: '10' } as Cell],
      ['A2', { v: '20' } as Cell],
      ['A3', { v: '30' } as Cell],
    ]);
    // 9=SUM
    expect(evaluate('=SUBTOTAL(9,A1:A3)', grid)).toBe('60');
    // 1=AVERAGE
    expect(evaluate('=SUBTOTAL(1,A1:A3)', grid)).toBe('20');
    // 2=COUNT
    expect(evaluate('=SUBTOTAL(2,A1:A3)', grid)).toBe('3');
    // 4=MAX
    expect(evaluate('=SUBTOTAL(4,A1:A3)', grid)).toBe('30');
    // 5=MIN
    expect(evaluate('=SUBTOTAL(5,A1:A3)', grid)).toBe('10');
    // 109=SUM (ignore hidden, same behavior)
    expect(evaluate('=SUBTOTAL(109,A1:A3)', grid)).toBe('60');
  });

  it('should correctly evaluate SKEW function', () => {
    const grid = new Map([
      ['A1', { v: '3' } as Cell],
      ['A2', { v: '4' } as Cell],
      ['A3', { v: '5' } as Cell],
      ['A4', { v: '2' } as Cell],
      ['A5', { v: '3' } as Cell],
      ['A6', { v: '4' } as Cell],
      ['A7', { v: '5' } as Cell],
      ['A8', { v: '6' } as Cell],
      ['A9', { v: '4' } as Cell],
      ['A10', { v: '7' } as Cell],
    ]);
    const result = evaluate('=SKEW(A1:A10)', grid);
    expect(Number(result)).toBeCloseTo(0.359, 2);
  });

  it('should correctly evaluate KURT function', () => {
    const grid = new Map([
      ['A1', { v: '3' } as Cell],
      ['A2', { v: '4' } as Cell],
      ['A3', { v: '5' } as Cell],
      ['A4', { v: '2' } as Cell],
      ['A5', { v: '3' } as Cell],
      ['A6', { v: '4' } as Cell],
      ['A7', { v: '5' } as Cell],
      ['A8', { v: '6' } as Cell],
      ['A9', { v: '4' } as Cell],
      ['A10', { v: '7' } as Cell],
    ]);
    const result = evaluate('=KURT(A1:A10)', grid);
    // Excess kurtosis for near-normal data is close to 0
    expect(Number(result)).toBeCloseTo(-0.152, 1);
  });

  it('should correctly evaluate VARA function', () => {
    // VARA(1, 2, 3) = same as VAR for numbers = 1
    expect(Number(evaluate('=VARA(1,2,3)'))).toBe(1);
  });

  it('should correctly evaluate VARPA function', () => {
    // VARPA(1, 2, 3) = population variance = 2/3
    expect(Number(evaluate('=VARPA(1,2,3)'))).toBeCloseTo(0.6667, 3);
  });

  it('should correctly evaluate ISREF function', () => {
    const grid = new Map([['A1', { v: '10' } as Cell]]);
    expect(evaluate('=ISREF(A1)', grid)).toBe('TRUE');
    expect(evaluate('=ISREF(5)')).toBe('FALSE');
    expect(evaluate('=ISREF("text")')).toBe('FALSE');
  });

  it('should correctly evaluate SHEET and SHEETS functions', () => {
    expect(evaluate('=SHEET()')).toBe('1');
    expect(evaluate('=SHEETS()')).toBe('1');
  });

  it('should correctly evaluate MDETERM function', () => {
    const grid = new Map([
      ['A1', { v: '1' } as Cell],
      ['B1', { v: '2' } as Cell],
      ['A2', { v: '3' } as Cell],
      ['B2', { v: '4' } as Cell],
    ]);
    // det([[1,2],[3,4]]) = 1*4 - 2*3 = -2
    expect(Number(evaluate('=MDETERM(A1:B2)', grid))).toBe(-2);
  });

  it('should correctly evaluate PROB function', () => {
    const grid = new Map([
      ['A1', { v: '0' } as Cell],
      ['A2', { v: '1' } as Cell],
      ['A3', { v: '2' } as Cell],
      ['A4', { v: '3' } as Cell],
      ['B1', { v: '0.2' } as Cell],
      ['B2', { v: '0.3' } as Cell],
      ['B3', { v: '0.1' } as Cell],
      ['B4', { v: '0.4' } as Cell],
    ]);
    // P(1 <= X <= 3) = 0.3 + 0.1 + 0.4 = 0.8
    const result = evaluate('=PROB(A1:A4,B1:B4,1,3)', grid);
    expect(Number(result)).toBeCloseTo(0.8, 4);
  });

  it('should correctly evaluate CONVERT function', () => {
    // Length: 1 mile = 1.60934 km
    expect(Number(evaluate('=CONVERT(1,"mi","km")'))).toBeCloseTo(1.60934, 3);
    // Temperature: 32°F = 0°C
    expect(Number(evaluate('=CONVERT(32,"F","C")'))).toBeCloseTo(0, 4);
    // Temperature: 100°C = 212°F
    expect(Number(evaluate('=CONVERT(100,"C","F")'))).toBeCloseTo(212, 4);
    // Mass: 1 kg = 2.205 lbm
    expect(Number(evaluate('=CONVERT(1,"kg","lbm")'))).toBeCloseTo(2.2046, 2);
    // Time: 1 hr = 3600 sec
    expect(Number(evaluate('=CONVERT(1,"hr","sec")'))).toBe(3600);
  });

  it('should correctly evaluate BITAND, BITOR, BITXOR functions', () => {
    expect(evaluate('=BITAND(5,3)')).toBe('1');
    expect(evaluate('=BITOR(5,3)')).toBe('7');
    expect(evaluate('=BITXOR(5,3)')).toBe('6');
    expect(evaluate('=BITAND(15,7)')).toBe('7');
    expect(evaluate('=BITOR(12,10)')).toBe('14');
    expect(evaluate('=BITXOR(12,10)')).toBe('6');
  });

  it('should correctly evaluate BITLSHIFT and BITRSHIFT functions', () => {
    expect(evaluate('=BITLSHIFT(4,2)')).toBe('16');
    expect(evaluate('=BITRSHIFT(16,2)')).toBe('4');
    expect(evaluate('=BITLSHIFT(1,10)')).toBe('1024');
    expect(evaluate('=BITRSHIFT(1024,10)')).toBe('1');
  });

  it('should correctly evaluate HEX2DEC and DEC2HEX functions', () => {
    expect(evaluate('=HEX2DEC("FF")')).toBe('255');
    expect(evaluate('=HEX2DEC("A")')).toBe('10');
    expect(evaluate('=HEX2DEC("1F")')).toBe('31');
    expect(evaluate('=DEC2HEX(255)')).toBe('FF');
    expect(evaluate('=DEC2HEX(10)')).toBe('A');
    expect(evaluate('=DEC2HEX(31,4)')).toBe('001F');
  });

  it('should correctly evaluate BIN2DEC and DEC2BIN functions', () => {
    expect(evaluate('=BIN2DEC("1010")')).toBe('10');
    expect(evaluate('=BIN2DEC("11111111")')).toBe('255');
    expect(evaluate('=DEC2BIN(10)')).toBe('1010');
    expect(evaluate('=DEC2BIN(255)')).toBe('11111111');
    expect(evaluate('=DEC2BIN(5,8)')).toBe('00000101');
  });

  it('should correctly evaluate OCT2DEC and DEC2OCT functions', () => {
    expect(evaluate('=OCT2DEC("77")')).toBe('63');
    expect(evaluate('=OCT2DEC("12")')).toBe('10');
    expect(evaluate('=DEC2OCT(63)')).toBe('77');
    expect(evaluate('=DEC2OCT(8)')).toBe('10');
    expect(evaluate('=DEC2OCT(10,4)')).toBe('0012');
  });

  it('should correctly evaluate COMPLEX function', () => {
    expect(evaluate('=COMPLEX(3,4)')).toBe('3+4i');
    expect(evaluate('=COMPLEX(3,0)')).toBe('3');
    expect(evaluate('=COMPLEX(0,4)')).toBe('4i');
    expect(evaluate('=COMPLEX(0,1)')).toBe('i');
    expect(evaluate('=COMPLEX(0,-1)')).toBe('-i');
    expect(evaluate('=COMPLEX(1,-1)')).toBe('1-i');
    expect(evaluate('=COMPLEX(3,4,"j")')).toBe('3+4j');
  });

  it('should correctly evaluate IMREAL, IMAGINARY, IMABS functions', () => {
    expect(evaluate('=IMREAL("3+4i")')).toBe('3');
    expect(evaluate('=IMAGINARY("3+4i")')).toBe('4');
    expect(evaluate('=IMABS("3+4i")')).toBe('5');
    expect(evaluate('=IMREAL("5")')).toBe('5');
    expect(evaluate('=IMAGINARY("5")')).toBe('0');
    expect(evaluate('=IMREAL("2i")')).toBe('0');
    expect(evaluate('=IMAGINARY("2i")')).toBe('2');
  });

  it('should correctly evaluate IMSUM and IMSUB functions', () => {
    expect(evaluate('=IMSUM("3+4i","1+2i")')).toBe('4+6i');
    expect(evaluate('=IMSUM("1+i","2+3i","3+4i")')).toBe('6+8i');
    expect(evaluate('=IMSUB("5+3i","2+i")')).toBe('3+2i');
    expect(evaluate('=IMSUB("1+i","1+i")')).toBe('0');
  });

  it('should correctly evaluate IMPRODUCT and IMDIV functions', () => {
    // (1+2i)*(3+4i) = 3+4i+6i+8i² = 3+10i-8 = -5+10i
    expect(evaluate('=IMPRODUCT("1+2i","3+4i")')).toBe('-5+10i');
    // (10+5i)/(3+4i) = (10+5i)(3-4i)/(9+16) = (30-40i+15i-20i²)/25 = (50-25i)/25 = 2-i
    expect(evaluate('=IMDIV("10+5i","3+4i")')).toBe('2-i');
  });

  it('should correctly evaluate IMCONJUGATE function', () => {
    expect(evaluate('=IMCONJUGATE("3+4i")')).toBe('3-4i');
    expect(evaluate('=IMCONJUGATE("3-4i")')).toBe('3+4i');
    expect(evaluate('=IMCONJUGATE("5")')).toBe('5');
  });

  it('should correctly evaluate IMARGUMENT function', () => {
    // arg(1+i) = PI/4
    expect(Number(evaluate('=IMARGUMENT("1+i")'))).toBeCloseTo(Math.PI / 4, 10);
    // arg(1) = 0
    expect(Number(evaluate('=IMARGUMENT("1")'))).toBe(0);
  });

  it('should correctly evaluate IMPOWER function', () => {
    // (1+i)^2 = 2i — use IMREAL/IMAGINARY to check numerically
    expect(Number(evaluate('=IMREAL(IMPOWER("1+i",2))'))).toBeCloseTo(0, 10);
    expect(Number(evaluate('=IMAGINARY(IMPOWER("1+i",2))'))).toBeCloseTo(2, 10);
    // (2)^3 = 8
    expect(evaluate('=IMPOWER("2",3)')).toBe('8');
  });

  it('should correctly evaluate IMSQRT function', () => {
    // sqrt(4) = 2
    expect(evaluate('=IMSQRT("4")')).toBe('2');
    // sqrt(-1) = i
    const sqrtNeg1 = evaluate('=IMSQRT("-1")');
    expect(sqrtNeg1).toBe('i');
  });

  it('should correctly evaluate IMEXP function', () => {
    // e^0 = 1
    expect(evaluate('=IMEXP("0")')).toBe('1');
    // e^1 = e
    expect(Number(evaluate('=IMEXP("1")'))).toBeCloseTo(Math.E, 10);
  });

  it('should correctly evaluate IMLN function', () => {
    // ln(1) = 0
    expect(evaluate('=IMLN("1")')).toBe('0');
    // ln(e) = 1
    const lnE = evaluate('=IMLN("' + Math.E + '")');
    expect(Number(lnE)).toBeCloseTo(1, 10);
  });

  it('should correctly evaluate IMLOG2 and IMLOG10 functions', () => {
    // log2(8) = 3
    expect(Number(evaluate('=IMLOG2("8")'))).toBeCloseTo(3, 10);
    // log10(100) = 2
    expect(Number(evaluate('=IMLOG10("100")'))).toBeCloseTo(2, 10);
  });

  it('should correctly evaluate IMSIN and IMCOS functions', () => {
    // sin(0) = 0, cos(0) = 1
    expect(evaluate('=IMSIN("0")')).toBe('0');
    expect(evaluate('=IMCOS("0")')).toBe('1');
    // sin(PI/2) ≈ 1
    const sinPiHalf = evaluate('=IMSIN("' + (Math.PI / 2) + '")');
    expect(Number(sinPiHalf)).toBeCloseTo(1, 10);
  });

  it('should correctly evaluate IMTAN function', () => {
    // tan(0) = 0
    expect(evaluate('=IMTAN("0")')).toBe('0');
  });

  it('should correctly evaluate IMSINH and IMCOSH functions', () => {
    // sinh(0) = 0, cosh(0) = 1
    expect(evaluate('=IMSINH("0")')).toBe('0');
    expect(evaluate('=IMCOSH("0")')).toBe('1');
    // sinh(1) ≈ 1.1752
    expect(Number(evaluate('=IMSINH("1")'))).toBeCloseTo(Math.sinh(1), 10);
    // cosh(1) ≈ 1.5431
    expect(Number(evaluate('=IMCOSH("1")'))).toBeCloseTo(Math.cosh(1), 10);
  });

  it('should correctly evaluate IMSEC, IMCSC, IMCOT functions', () => {
    // sec(0) = 1/cos(0) = 1
    expect(evaluate('=IMSEC("0")')).toBe('1');
    // csc(PI/2) = 1/sin(PI/2) = 1
    expect(Number(evaluate('=IMCSC("' + (Math.PI / 2) + '")'))).toBeCloseTo(1, 10);
  });

  it('should correctly evaluate HEX2BIN, HEX2OCT functions', () => {
    expect(evaluate('=HEX2BIN("F")')).toBe('1111');
    expect(evaluate('=HEX2BIN("A",8)')).toBe('00001010');
    expect(evaluate('=HEX2OCT("FF")')).toBe('377');
  });

  it('should correctly evaluate BIN2HEX, BIN2OCT functions', () => {
    expect(evaluate('=BIN2HEX("1111")')).toBe('F');
    expect(evaluate('=BIN2HEX("1010",4)')).toBe('000A');
    expect(evaluate('=BIN2OCT("1111")')).toBe('17');
  });

  it('should correctly evaluate OCT2HEX, OCT2BIN functions', () => {
    expect(evaluate('=OCT2HEX("77")')).toBe('3F');
    expect(evaluate('=OCT2HEX("12",4)')).toBe('000A');
    expect(evaluate('=OCT2BIN("17")')).toBe('1111');
    expect(evaluate('=OCT2BIN("7",8)')).toBe('00000111');
  });

  it('should correctly evaluate BESSELJ function', () => {
    // J0(0) = 1
    expect(Number(evaluate('=BESSELJ(0,0)'))).toBeCloseTo(1, 10);
    // J0(1) ≈ 0.7652
    expect(Number(evaluate('=BESSELJ(1,0)'))).toBeCloseTo(0.7652, 3);
    // J1(1) ≈ 0.4401
    expect(Number(evaluate('=BESSELJ(1,1)'))).toBeCloseTo(0.4401, 3);
  });

  it('should correctly evaluate BESSELY function', () => {
    // Y0(1) ≈ 0.0883
    expect(Number(evaluate('=BESSELY(1,0)'))).toBeCloseTo(0.0883, 3);
    // Y1(1) ≈ -0.7812
    expect(Number(evaluate('=BESSELY(1,1)'))).toBeCloseTo(-0.7812, 3);
  });

  it('should correctly evaluate BESSELI function', () => {
    // I0(0) = 1
    expect(Number(evaluate('=BESSELI(0,0)'))).toBeCloseTo(1, 10);
    // I0(1) ≈ 1.2661
    expect(Number(evaluate('=BESSELI(1,0)'))).toBeCloseTo(1.2661, 3);
    // I1(1) ≈ 0.5652
    expect(Number(evaluate('=BESSELI(1,1)'))).toBeCloseTo(0.5652, 3);
  });

  it('should correctly evaluate BESSELK function', () => {
    // K0(1) ≈ 0.4211
    expect(Number(evaluate('=BESSELK(1,0)'))).toBeCloseTo(0.4211, 3);
    // K1(1) ≈ 0.6019
    expect(Number(evaluate('=BESSELK(1,1)'))).toBeCloseTo(0.6019, 3);
  });

  it('should correctly evaluate ACCRINT function', () => {
    // ACCRINT(issue, first, settlement, rate, par, freq)
    // 1000 par, 10% rate, semiannual, ~0.5 year = 50
    expect(Number(evaluate('=ACCRINT("2024-01-01","2024-07-01","2024-07-01",0.1,1000,2)'))).toBeCloseTo(50, 0);
  });

  it('should correctly evaluate ACCRINTM function', () => {
    // 1000 par, 10% rate, ~0.5 year = 50
    expect(Number(evaluate('=ACCRINTM("2024-01-01","2024-07-01",0.1,1000)'))).toBeCloseTo(50, 0);
  });

  it('should correctly evaluate COUPNUM function', () => {
    // 2 years, semiannual = 4 coupons
    expect(evaluate('=COUPNUM("2024-01-15","2026-01-15",2)')).toBe('4');
  });

  it('should correctly evaluate DISC and PRICEDISC functions', () => {
    // DISC: (100-98)/100 / yearfrac ≈ some rate
    const disc = Number(evaluate('=DISC("2024-01-01","2025-01-01",98,100)'));
    expect(disc).toBeCloseTo(0.02, 2);
    // PRICEDISC: redemption * (1 - discount * yearfrac)
    // 100 * (1 - 0.02 * 1) = 98
    const price = Number(evaluate('=PRICEDISC("2024-01-01","2025-01-01",0.02,100)'));
    expect(price).toBeCloseTo(98, 0);
  });

  it('should correctly evaluate YIELDDISC function', () => {
    // (100-98)/98 / yearfrac
    const yld = Number(evaluate('=YIELDDISC("2024-01-01","2025-01-01",98,100)'));
    expect(yld).toBeCloseTo(0.0204, 2);
  });

  it('should correctly evaluate DURATION function', () => {
    // Simple bond: settlement, maturity, coupon, yield, frequency
    const dur = Number(evaluate('=DURATION("2024-01-01","2027-01-01",0.08,0.09,2)'));
    expect(dur).toBeGreaterThan(2);
    expect(dur).toBeLessThan(3);
  });

  it('should correctly evaluate MDURATION function', () => {
    const mdur = Number(evaluate('=MDURATION("2024-01-01","2027-01-01",0.08,0.09,2)'));
    expect(mdur).toBeGreaterThan(2);
    expect(mdur).toBeLessThan(3);
  });

  it('should correctly evaluate RECEIVED function', () => {
    // investment / (1 - discount * yearfrac)
    // 1000 / (1 - 0.05 * 1) = 1000 / 0.95 ≈ 1052.63
    expect(Number(evaluate('=RECEIVED("2024-01-01","2025-01-01",1000,0.05)'))).toBeCloseTo(1052.63, 0);
  });

  it('should correctly evaluate INTRATE function', () => {
    // (redemption - investment) / investment / yearfrac
    // (1050 - 1000) / 1000 / 1 = 0.05
    expect(Number(evaluate('=INTRATE("2024-01-01","2025-01-01",1000,1050)'))).toBeCloseTo(0.05, 4);
  });

  it('should correctly evaluate PRICE and YIELD functions', () => {
    // A bond priced near par
    const price = Number(evaluate('=PRICE("2024-01-01","2027-01-01",0.05,0.05,100,2)'));
    expect(price).toBeCloseTo(100, 0);
    // YIELD should recover the yield from a price
    const yld = Number(evaluate('=YIELD("2024-01-01","2027-01-01",0.05,' + price.toFixed(6) + ',100,2)'));
    expect(yld).toBeCloseTo(0.05, 2);
  });

  it('should correctly evaluate PRICEMAT and YIELDMAT functions', () => {
    const price = Number(evaluate('=PRICEMAT("2024-06-01","2025-06-01","2024-01-01",0.05,0.06)'));
    expect(price).toBeGreaterThan(90);
    expect(price).toBeLessThan(110);
  });

  it('should correctly evaluate ISPMT function', () => {
    // ISPMT(rate, period, nper, pv) = pv * rate * (period/nper - 1)
    expect(Number(evaluate('=ISPMT(0.1,1,3,8000000)'))).toBeCloseTo(-533333.33, 0);
  });

  it('should correctly evaluate PDURATION function', () => {
    // PDURATION(0.025, 2000, 2200) = ln(2200/2000) / ln(1.025)
    expect(Number(evaluate('=PDURATION(0.025,2000,2200)'))).toBeCloseTo(3.86, 1);
  });

  it('should correctly evaluate RRI function', () => {
    // RRI(nper, pv, fv) = (fv/pv)^(1/nper) - 1
    expect(Number(evaluate('=RRI(96,10000,11000)'))).toBeCloseTo(0.000989, 4);
  });

  it('should correctly evaluate FVSCHEDULE function', () => {
    const grid = new Map([
      ['A1', { v: '0.09' } as Cell],
      ['A2', { v: '0.11' } as Cell],
      ['A3', { v: '0.1' } as Cell],
    ]);
    // 1 * (1.09) * (1.11) * (1.1) = 1.33089
    expect(Number(evaluate('=FVSCHEDULE(1,A1:A3)', grid))).toBeCloseTo(1.33089, 4);
  });

  it('should correctly evaluate DSUM, DCOUNT, DAVERAGE, DMAX, DMIN functions', () => {
    // Database: A1=Name, B1=Score, C1=Grade
    // A2=Alice, B2=90, C2=A
    // A3=Bob, B3=80, C3=B
    // A4=Alice, B4=85, C4=B
    // Criteria: E1=Name, E2=Alice
    const grid = new Map([
      ['A1', { v: 'Name' } as Cell],
      ['B1', { v: 'Score' } as Cell],
      ['C1', { v: 'Grade' } as Cell],
      ['A2', { v: 'Alice' } as Cell],
      ['B2', { v: '90' } as Cell],
      ['C2', { v: 'A' } as Cell],
      ['A3', { v: 'Bob' } as Cell],
      ['B3', { v: '80' } as Cell],
      ['C3', { v: 'B' } as Cell],
      ['A4', { v: 'Alice' } as Cell],
      ['B4', { v: '85' } as Cell],
      ['C4', { v: 'B' } as Cell],
      ['E1', { v: 'Name' } as Cell],
      ['E2', { v: 'Alice' } as Cell],
    ]);
    // DSUM: sum Score for Alice = 90+85 = 175
    expect(evaluate('=DSUM(A1:C4,"Score",E1:E2)', grid)).toBe('175');
    // DCOUNT: count numeric values for Alice = 2
    expect(evaluate('=DCOUNT(A1:C4,"Score",E1:E2)', grid)).toBe('2');
    // DAVERAGE: avg = 87.5
    expect(evaluate('=DAVERAGE(A1:C4,"Score",E1:E2)', grid)).toBe('87.5');
    // DMAX: max = 90
    expect(evaluate('=DMAX(A1:C4,"Score",E1:E2)', grid)).toBe('90');
    // DMIN: min = 85
    expect(evaluate('=DMIN(A1:C4,"Score",E1:E2)', grid)).toBe('85');
  });

  it('should correctly evaluate DGET and DPRODUCT functions', () => {
    const grid = new Map([
      ['A1', { v: 'Name' } as Cell],
      ['B1', { v: 'Score' } as Cell],
      ['A2', { v: 'Alice' } as Cell],
      ['B2', { v: '90' } as Cell],
      ['A3', { v: 'Bob' } as Cell],
      ['B3', { v: '80' } as Cell],
      ['E1', { v: 'Name' } as Cell],
      ['E2', { v: 'Bob' } as Cell],
    ]);
    // DGET: exactly one match
    expect(evaluate('=DGET(A1:B3,"Score",E1:E2)', grid)).toBe('80');
    // DPRODUCT: product for Bob = 80
    expect(evaluate('=DPRODUCT(A1:B3,"Score",E1:E2)', grid)).toBe('80');
  });

  it('should correctly evaluate TREND and LINEST functions', () => {
    const grid = new Map([
      ['A1', { v: '1' } as Cell],
      ['A2', { v: '2' } as Cell],
      ['A3', { v: '3' } as Cell],
      ['B1', { v: '2' } as Cell],
      ['B2', { v: '4' } as Cell],
      ['B3', { v: '6' } as Cell],
    ]);
    // y = 2x, slope = 2
    expect(Number(evaluate('=LINEST(B1:B3,A1:A3)', grid))).toBeCloseTo(2, 10);
    // TREND at x=4 = 8
    expect(Number(evaluate('=TREND(B1:B3,A1:A3,4)', grid))).toBeCloseTo(8, 10);
  });

  it('should correctly evaluate GROWTH and LOGEST functions', () => {
    const grid = new Map([
      ['A1', { v: '1' } as Cell],
      ['A2', { v: '2' } as Cell],
      ['A3', { v: '3' } as Cell],
      ['B1', { v: '2' } as Cell],
      ['B2', { v: '4' } as Cell],
      ['B3', { v: '8' } as Cell],
    ]);
    // y ≈ 1 * 2^x, growth rate ≈ 2
    expect(Number(evaluate('=LOGEST(B1:B3,A1:A3)', grid))).toBeCloseTo(2, 1);
  });

  it('should return #NUM! for GROWTH/LOGEST with non-positive known_y', () => {
    const zero = new Map([
      ['A1', { v: '1' } as Cell],
      ['A2', { v: '2' } as Cell],
      ['A3', { v: '3' } as Cell],
      ['B1', { v: '2' } as Cell],
      ['B2', { v: '0' } as Cell],
      ['B3', { v: '8' } as Cell],
    ]);
    expect(evaluate('=GROWTH(B1:B3,A1:A3)', zero)).toBe('#NUM!');
    expect(evaluate('=LOGEST(B1:B3,A1:A3)', zero)).toBe('#NUM!');

    const negative = new Map([
      ['A1', { v: '1' } as Cell],
      ['A2', { v: '2' } as Cell],
      ['A3', { v: '3' } as Cell],
      ['B1', { v: '2' } as Cell],
      ['B2', { v: '-4' } as Cell],
      ['B3', { v: '8' } as Cell],
    ]);
    expect(evaluate('=GROWTH(B1:B3,A1:A3)', negative)).toBe('#NUM!');
    expect(evaluate('=LOGEST(B1:B3,A1:A3)', negative)).toBe('#NUM!');
  });

  it('should correctly evaluate FREQUENCY function', () => {
    const grid = new Map([
      ['A1', { v: '1' } as Cell],
      ['A2', { v: '3' } as Cell],
      ['A3', { v: '5' } as Cell],
      ['A4', { v: '7' } as Cell],
      ['A5', { v: '9' } as Cell],
      ['B1', { v: '4' } as Cell],
      ['B2', { v: '8' } as Cell],
    ]);
    // values <= 4: 1,3 → count 2
    expect(evaluate('=FREQUENCY(A1:A5,B1:B2)', grid)).toBe('2');
  });

  it('should correctly evaluate MODE.MULT function', () => {
    const grid = new Map([
      ['A1', { v: '1' } as Cell],
      ['A2', { v: '2' } as Cell],
      ['A3', { v: '2' } as Cell],
      ['A4', { v: '3' } as Cell],
      ['A5', { v: '3' } as Cell],
    ]);
    // Both 2 and 3 appear twice; smallest mode = 2
    expect(evaluate('=MODE.MULT(A1:A5)', grid)).toBe('2');
  });

  it('should correctly evaluate AGGREGATE function', () => {
    const grid = new Map([
      ['A1', { v: '10' } as Cell],
      ['A2', { v: '20' } as Cell],
      ['A3', { v: '30' } as Cell],
    ]);
    // function_num 9 = SUM, options=6 (ignore errors)
    expect(evaluate('=AGGREGATE(9,6,A1:A3)', grid)).toBe('60');
    // function_num 1 = AVERAGE
    expect(evaluate('=AGGREGATE(1,6,A1:A3)', grid)).toBe('20');
  });

  it('should correctly evaluate COMBINA function', () => {
    // COMBINA(4,2) = C(5,2) = 10
    expect(evaluate('=COMBINA(4,2)')).toBe('10');
    // COMBINA(10,3) = C(12,3) = 220
    expect(evaluate('=COMBINA(10,3)')).toBe('220');
    expect(evaluate('=COMBINA(-1,2)')).toBe('#NUM!');
  });

  it('should correctly evaluate PERMUTATIONA function', () => {
    // PERMUTATIONA(3,2) = 3^2 = 9
    expect(evaluate('=PERMUTATIONA(3,2)')).toBe('9');
    expect(evaluate('=PERMUTATIONA(2,4)')).toBe('16');
    // Negative args are a domain error → #NUM!.
    expect(evaluate('=PERMUTATIONA(-1,2)')).toBe('#NUM!');
    expect(evaluate('=PERMUTATIONA(3,-1)')).toBe('#NUM!');
  });

  it('should correctly evaluate T.TEST function', () => {
    const grid = new Map([
      ['A1', { v: '3' } as Cell],
      ['A2', { v: '4' } as Cell],
      ['A3', { v: '5' } as Cell],
      ['B1', { v: '6' } as Cell],
      ['B2', { v: '7' } as Cell],
      ['B3', { v: '8' } as Cell],
    ]);
    // T.TEST with equal means shifted by 3 should give a small p-value
    const pval = Number(evaluate('=T.TEST(A1:A3,B1:B3,2,2)', grid));
    expect(pval).toBeGreaterThan(0);
    expect(pval).toBeLessThan(0.1);
  });

  it('should correctly evaluate Z.TEST function', () => {
    const grid = new Map([
      ['A1', { v: '3' } as Cell],
      ['A2', { v: '4' } as Cell],
      ['A3', { v: '5' } as Cell],
      ['A4', { v: '6' } as Cell],
      ['A5', { v: '7' } as Cell],
    ]);
    // Z.TEST(data, 4) — test against mu=4
    const pval = Number(evaluate('=Z.TEST(A1:A5,4)', grid));
    expect(pval).toBeGreaterThan(0);
    expect(pval).toBeLessThan(1);
  });

  it('should correctly evaluate AREAS function', () => {
    expect(evaluate('=AREAS(A1:B2)')).toBe('1');
  });

  it('should correctly evaluate CELL function', () => {
    const grid = new Map<string, Cell>();
    expect(evaluate('=CELL("row",B3)', grid)).toBe('3');
    expect(evaluate('=CELL("col",B3)', grid)).toBe('2');
    expect(evaluate('=CELL("address",B3)', grid)).toBe('$B$3');
  });

  it('MUNIT returns full identity matrix as ArrNode', () => {
    // 2×2 identity: [[1,0],[0,1]]
    expect(evaluate('=INDEX(MUNIT(2),1,1)')).toBe('1');
    expect(evaluate('=INDEX(MUNIT(2),1,2)')).toBe('0');
    expect(evaluate('=INDEX(MUNIT(2),2,1)')).toBe('0');
    expect(evaluate('=INDEX(MUNIT(2),2,2)')).toBe('1');
    // 3×3 diagonal
    expect(evaluate('=INDEX(MUNIT(3),1,1)')).toBe('1');
    expect(evaluate('=INDEX(MUNIT(3),2,2)')).toBe('1');
    expect(evaluate('=INDEX(MUNIT(3),3,3)')).toBe('1');
    expect(evaluate('=INDEX(MUNIT(3),1,2)')).toBe('0');
    expect(evaluate('=INDEX(MUNIT(3),2,1)')).toBe('0');
    // 1×1 identity
    expect(evaluate('=INDEX(MUNIT(1),1,1)')).toBe('1');
    // non-integer is floored
    expect(evaluate('=INDEX(MUNIT(2.9),1,1)')).toBe('1');
    expect(evaluate('=INDEX(MUNIT(2.9),1,2)')).toBe('0');
    // error cases
    expect(evaluate('=MUNIT(0)')).toBe('#VALUE!');
    expect(evaluate('=MUNIT(-1)')).toBe('#VALUE!');
  });

  it('MMULT(A, MUNIT(n)) equals A (identity property)', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '3' } as Cell); grid.set('B1', { v: '7' } as Cell);
    grid.set('A2', { v: '1' } as Cell); grid.set('B2', { v: '5' } as Cell);
    // A · I₂ = A
    expect(evaluate('=INDEX(MMULT(A1:B2,MUNIT(2)),1,1)', grid)).toBe('3');
    expect(evaluate('=INDEX(MMULT(A1:B2,MUNIT(2)),1,2)', grid)).toBe('7');
    expect(evaluate('=INDEX(MMULT(A1:B2,MUNIT(2)),2,1)', grid)).toBe('1');
    expect(evaluate('=INDEX(MMULT(A1:B2,MUNIT(2)),2,2)', grid)).toBe('5');
  });

  it('TRANSPOSE returns full transposed matrix as ArrNode', () => {
    const grid = new Map<string, Cell>();
    // [[1,2,3],[4,5,6]] → transposed → [[1,4],[2,5],[3,6]]
    grid.set('A1', { v: '1' } as Cell); grid.set('B1', { v: '2' } as Cell); grid.set('C1', { v: '3' } as Cell);
    grid.set('A2', { v: '4' } as Cell); grid.set('B2', { v: '5' } as Cell); grid.set('C2', { v: '6' } as Cell);
    expect(evaluate('=INDEX(TRANSPOSE(A1:C2),1,1)', grid)).toBe('1');
    expect(evaluate('=INDEX(TRANSPOSE(A1:C2),1,2)', grid)).toBe('4');
    expect(evaluate('=INDEX(TRANSPOSE(A1:C2),2,1)', grid)).toBe('2');
    expect(evaluate('=INDEX(TRANSPOSE(A1:C2),2,2)', grid)).toBe('5');
    expect(evaluate('=INDEX(TRANSPOSE(A1:C2),3,1)', grid)).toBe('3');
    expect(evaluate('=INDEX(TRANSPOSE(A1:C2),3,2)', grid)).toBe('6');
    // array literal: TRANSPOSE({1,2;3,4}) → [[1,3],[2,4]]
    expect(evaluate('=INDEX(TRANSPOSE({1,2;3,4}),1,1)')).toBe('1');
    expect(evaluate('=INDEX(TRANSPOSE({1,2;3,4}),1,2)')).toBe('3');
    expect(evaluate('=INDEX(TRANSPOSE({1,2;3,4}),2,1)')).toBe('2');
    expect(evaluate('=INDEX(TRANSPOSE({1,2;3,4}),2,2)')).toBe('4');
  });

  it('TRANSPOSE handles single-row and single-column ranges', () => {
    const grid = new Map<string, Cell>();
    // Single row [1,2,3] → transposed to single column [[1],[2],[3]]
    grid.set('A1', { v: '1' } as Cell); grid.set('B1', { v: '2' } as Cell); grid.set('C1', { v: '3' } as Cell);
    expect(evaluate('=INDEX(TRANSPOSE(A1:C1),1,1)', grid)).toBe('1');
    expect(evaluate('=INDEX(TRANSPOSE(A1:C1),2,1)', grid)).toBe('2');
    expect(evaluate('=INDEX(TRANSPOSE(A1:C1),3,1)', grid)).toBe('3');
    // Single column [[10],[20]] → transposed to single row [10,20]
    grid.set('A2', { v: '10' } as Cell); grid.set('A3', { v: '20' } as Cell);
    expect(evaluate('=INDEX(TRANSPOSE(A2:A3),1,1)', grid)).toBe('10');
    expect(evaluate('=INDEX(TRANSPOSE(A2:A3),1,2)', grid)).toBe('20');
  });

  it('TRANSPOSE preserves text values', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: 'hello' } as Cell); grid.set('B1', { v: 'world' } as Cell);
    grid.set('A2', { v: '42' } as Cell); grid.set('B2', { v: 'end' } as Cell);
    // [[hello,world],[42,end]] → transposed → [[hello,42],[world,end]]
    expect(evaluate('=INDEX(TRANSPOSE(A1:B2),1,1)', grid)).toBe('hello');
    expect(evaluate('=INDEX(TRANSPOSE(A1:B2),1,2)', grid)).toBe('42');
    expect(evaluate('=INDEX(TRANSPOSE(A1:B2),2,1)', grid)).toBe('world');
    expect(evaluate('=INDEX(TRANSPOSE(A1:B2),2,2)', grid)).toBe('end');
  });

  it('TRANSPOSE(TRANSPOSE(A)) round-trips to the original', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' } as Cell); grid.set('B1', { v: '2' } as Cell);
    grid.set('A2', { v: '3' } as Cell); grid.set('B2', { v: '4' } as Cell);
    expect(evaluate('=INDEX(TRANSPOSE(TRANSPOSE(A1:B2)),1,1)', grid)).toBe('1');
    expect(evaluate('=INDEX(TRANSPOSE(TRANSPOSE(A1:B2)),1,2)', grid)).toBe('2');
    expect(evaluate('=INDEX(TRANSPOSE(TRANSPOSE(A1:B2)),2,1)', grid)).toBe('3');
    expect(evaluate('=INDEX(TRANSPOSE(TRANSPOSE(A1:B2)),2,2)', grid)).toBe('4');
  });

  it('should correctly evaluate MMULT function', () => {
    const grid = new Map<string, Cell>();
    // 2x2 matrix A: [[1,2],[3,4]]
    grid.set('A1', { v: '1' } as Cell);
    grid.set('B1', { v: '2' } as Cell);
    grid.set('A2', { v: '3' } as Cell);
    grid.set('B2', { v: '4' } as Cell);
    // 2x2 matrix B: [[5,6],[7,8]]
    grid.set('C1', { v: '5' } as Cell);
    grid.set('D1', { v: '6' } as Cell);
    grid.set('C2', { v: '7' } as Cell);
    grid.set('D2', { v: '8' } as Cell);
    // Result top-left: 1*5 + 2*7 = 19
    expect(evaluate('=MMULT(A1:B2,C1:D2)', grid)).toBe('19');
  });

  it('INDEX(MMULT(...)) accesses correct result element', () => {
    const grid = new Map<string, Cell>();
    // 3x3 matrix A (A2:C4)
    grid.set('A2', { v: '1' } as Cell); grid.set('B2', { v: '2' } as Cell); grid.set('C2', { v: '3' } as Cell);
    grid.set('A3', { v: '4' } as Cell); grid.set('B3', { v: '5' } as Cell); grid.set('C3', { v: '6' } as Cell);
    grid.set('A4', { v: '7' } as Cell); grid.set('B4', { v: '8' } as Cell); grid.set('C4', { v: '9' } as Cell);
    // 3x3 matrix B (A7:C9)
    grid.set('A7', { v: '9' } as Cell); grid.set('B7', { v: '8' } as Cell); grid.set('C7', { v: '7' } as Cell);
    grid.set('A8', { v: '6' } as Cell); grid.set('B8', { v: '5' } as Cell); grid.set('C8', { v: '4' } as Cell);
    grid.set('A9', { v: '3' } as Cell); grid.set('B9', { v: '2' } as Cell); grid.set('C9', { v: '1' } as Cell);
    // A·B [1,1] = 1*9+2*6+3*3 = 9+12+9 = 30
    expect(evaluate('=INDEX(MMULT(A2:C4,A7:C9),1,1)', grid)).toBe('30');
    // A·B [1,2] = 1*8+2*5+3*2 = 8+10+6 = 24
    expect(evaluate('=INDEX(MMULT(A2:C4,A7:C9),1,2)', grid)).toBe('24');
    // A·B [2,1] = 4*9+5*6+6*3 = 36+30+18 = 84
    expect(evaluate('=INDEX(MMULT(A2:C4,A7:C9),2,1)', grid)).toBe('84');
  });

  it('INDEX(MINVERSE(...)) accesses all elements of the inverse', () => {
    const grid = new Map<string, Cell>();
    // [[2,1],[1,1]] — det=1, inverse = [[1,-1],[-1,2]]
    grid.set('A1', { v: '2' } as Cell); grid.set('B1', { v: '1' } as Cell);
    grid.set('A2', { v: '1' } as Cell); grid.set('B2', { v: '1' } as Cell);
    expect(evaluate('=INDEX(MINVERSE(A1:B2),1,1)', grid)).toBe('1');
    expect(evaluate('=INDEX(MINVERSE(A1:B2),1,2)', grid)).toBe('-1');
    expect(evaluate('=INDEX(MINVERSE(A1:B2),2,1)', grid)).toBe('-1');
    expect(evaluate('=INDEX(MINVERSE(A1:B2),2,2)', grid)).toBe('2');
  });

  it('should correctly evaluate MINVERSE function', () => {
    const grid = new Map<string, Cell>();
    // 2x2 identity matrix
    grid.set('A1', { v: '1' } as Cell);
    grid.set('B1', { v: '0' } as Cell);
    grid.set('A2', { v: '0' } as Cell);
    grid.set('B2', { v: '1' } as Cell);
    // Inverse of identity is identity, top-left = 1
    expect(evaluate('=MINVERSE(A1:B2)', grid)).toBe('1');
  });

  it('MMULT(MMULT(...)) composes nested matrix products', () => {
    const grid = new Map<string, Cell>();
    // A = [[1,2],[3,4]]
    grid.set('A1', { v: '1' } as Cell); grid.set('B1', { v: '2' } as Cell);
    grid.set('A2', { v: '3' } as Cell); grid.set('B2', { v: '4' } as Cell);
    // B = [[5,6],[7,8]]
    grid.set('C1', { v: '5' } as Cell); grid.set('D1', { v: '6' } as Cell);
    grid.set('C2', { v: '7' } as Cell); grid.set('D2', { v: '8' } as Cell);
    // A×B = [[19,22],[43,50]]; (A×B)×A [1,1] = 19*1+22*3 = 85, [2,2] = 43*2+50*4 = 286
    expect(evaluate('=INDEX(MMULT(MMULT(A1:B2,C1:D2),A1:B2),1,1)', grid)).toBe('85');
    expect(evaluate('=INDEX(MMULT(MMULT(A1:B2,C1:D2),A1:B2),2,2)', grid)).toBe('286');
  });

  it('MINVERSE(MMULT(...)) inverts a computed matrix product', () => {
    const grid = new Map<string, Cell>();
    // I = [[1,0],[0,1]]
    grid.set('A1', { v: '1' } as Cell); grid.set('B1', { v: '0' } as Cell);
    grid.set('A2', { v: '0' } as Cell); grid.set('B2', { v: '1' } as Cell);
    // D = [[2,0],[0,2]]
    grid.set('C1', { v: '2' } as Cell); grid.set('D1', { v: '0' } as Cell);
    grid.set('C2', { v: '0' } as Cell); grid.set('D2', { v: '2' } as Cell);
    // MMULT(I, D) = D; MINVERSE(D) = [[0.5,0],[0,0.5]]
    expect(evaluate('=INDEX(MINVERSE(MMULT(A1:B2,C1:D2)),1,1)', grid)).toBe('0.5');
    expect(evaluate('=INDEX(MINVERSE(MMULT(A1:B2,C1:D2)),1,2)', grid)).toBe('0');
    expect(evaluate('=INDEX(MINVERSE(MMULT(A1:B2,C1:D2)),2,1)', grid)).toBe('0');
    expect(evaluate('=INDEX(MINVERSE(MMULT(A1:B2,C1:D2)),2,2)', grid)).toBe('0.5');
  });

  it('MMULT returns #VALUE! when a matrix element is non-numeric', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' } as Cell); grid.set('B1', { v: 'text' } as Cell);
    grid.set('A2', { v: '3' } as Cell); grid.set('B2', { v: '4' } as Cell);
    grid.set('C1', { v: '5' } as Cell); grid.set('D1', { v: '6' } as Cell);
    grid.set('C2', { v: '7' } as Cell); grid.set('D2', { v: '8' } as Cell);
    expect(evaluate('=MMULT(A1:B2,C1:D2)', grid)).toBe('#VALUE!');
  });

  it('MINVERSE returns #VALUE! when a matrix element is non-numeric', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' } as Cell); grid.set('B1', { v: 'text' } as Cell);
    grid.set('A2', { v: '0' } as Cell); grid.set('B2', { v: '1' } as Cell);
    expect(evaluate('=MINVERSE(A1:B2)', grid)).toBe('#VALUE!');
  });

  it('MMULT(MMULT with non-numeric)) propagates #VALUE! to outer call', () => {
    const grid = new Map<string, Cell>();
    // inner MMULT will get a non-numeric element → ArrNode with err element
    // outer INDEX should surface #VALUE!
    grid.set('A1', { v: '1' } as Cell); grid.set('B1', { v: 'bad' } as Cell);
    grid.set('A2', { v: '3' } as Cell); grid.set('B2', { v: '4' } as Cell);
    grid.set('C1', { v: '5' } as Cell); grid.set('D1', { v: '6' } as Cell);
    grid.set('C2', { v: '7' } as Cell); grid.set('D2', { v: '8' } as Cell);
    expect(evaluate('=INDEX(MMULT(MMULT(A1:B2,C1:D2),A1:B2),1,1)', grid)).toBe('#VALUE!');
  });

  it('MMULT returns #VALUE! when an array literal element is non-numeric text', () => {
    // getMatrixVal arrmat path: string node with non-numeric value → #VALUE!
    expect(evaluate('=MMULT({"text",2;3,4},{1,0;0,1})')).toBe('#VALUE!');
    expect(evaluate('=MMULT({1,0;0,1},{"bad",0;0,1})')).toBe('#VALUE!');
  });

  it('MMULT coerces numeric strings in array literals', () => {
    // getMatrixVal arrmat path: string node with numeric value → coerced to number
    // {{"2","3"},{"4","5"}} · [[1,0],[0,1]] = same matrix → top-left is "2"
    expect(evaluate('=MMULT({"2","0";"0","1"},{1,0;0,1})')).toBe('2');
  });

  it('MINVERSE returns #VALUE! when an array literal element is non-numeric text', () => {
    // getMatrixVal arrmat path for MINVERSE
    expect(evaluate('=MINVERSE({"text",0;0,1})')).toBe('#VALUE!');
  });

  it('should correctly evaluate XMATCH function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: 'apple' } as Cell);
    grid.set('A2', { v: 'banana' } as Cell);
    grid.set('A3', { v: 'cherry' } as Cell);
    expect(evaluate('=XMATCH("banana",A1:A3)', grid)).toBe('2');
    expect(evaluate('=XMATCH("cherry",A1:A3)', grid)).toBe('3');
  });

  it('should correctly evaluate TOCOL function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' } as Cell);
    grid.set('B1', { v: '2' } as Cell);
    grid.set('A2', { v: '3' } as Cell);
    grid.set('B2', { v: '4' } as Cell);
    // Returns first value of flattened range
    expect(evaluate('=TOCOL(A1:B2)', grid)).toBe('1');
  });

  it('should correctly evaluate TOROW function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' } as Cell);
    grid.set('A2', { v: '20' } as Cell);
    expect(evaluate('=TOROW(A1:A2)', grid)).toBe('10');
  });

  it('should correctly evaluate TEXTSPLIT function', () => {
    expect(evaluate('=TEXTSPLIT("a,b,c",",")')).toBe('a');
    expect(evaluate('=TEXTSPLIT("hello world"," ")')).toBe('hello');
  });

  it('should correctly evaluate CHOOSEROWS function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' } as Cell);
    grid.set('A2', { v: '20' } as Cell);
    grid.set('A3', { v: '30' } as Cell);
    expect(evaluate('=CHOOSEROWS(A1:A3,2)', grid)).toBe('20');
    expect(evaluate('=CHOOSEROWS(A1:A3,3)', grid)).toBe('30');
  });

  it('should correctly evaluate CHOOSECOLS function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' } as Cell);
    grid.set('B1', { v: '2' } as Cell);
    grid.set('C1', { v: '3' } as Cell);
    expect(evaluate('=CHOOSECOLS(A1:C1,2)', grid)).toBe('2');
    expect(evaluate('=CHOOSECOLS(A1:C1,3)', grid)).toBe('3');
  });

  it('returns a full CHOOSECOLS array for INDEX and spill evaluation', () => {
    expect(evaluate('=INDEX(CHOOSECOLS({1,2;3,4},2),1)')).toBe('2');
    expect(evaluate('=INDEX(CHOOSECOLS({1,2;3,4},2),2)')).toBe('4');
    expect(
      evaluateWithSpill('=CHOOSECOLS({1,2,3;4,5,6},3,1)'),
    ).toEqual({
      values: [
        ['3', '1'],
        ['6', '4'],
      ],
      rows: 2,
      cols: 2,
    });
  });

  it('supports repeated and negative CHOOSECOLS indexes', () => {
    expect(evaluate('=CHOOSECOLS({1,2,3;4,5,6},-1)')).toBe('3');
    expect(
      evaluateWithSpill('=CHOOSECOLS({1,2,3;4,5,6},2,2)'),
    ).toEqual({
      values: [
        ['2', '2'],
        ['5', '5'],
      ],
      rows: 2,
      cols: 2,
    });
    expect(
      evaluateWithSpill('=CHOOSECOLS({1,2,3;4,5,6},-1,2,2)'),
    ).toEqual({
      values: [
        ['3', '2', '2'],
        ['6', '5', '5'],
      ],
      rows: 2,
      cols: 3,
    });
    expect(evaluate('=CHOOSECOLS({1,2},0)')).toBe('#VALUE!');
    expect(evaluate('=CHOOSECOLS({1,2},3)')).toBe('#VALUE!');
  });

  it('accepts computed arrays in CHOOSECOLS', () => {
    expect(
      evaluateWithSpill('=CHOOSECOLS(HSTACK({1;2},{3;4}),2)'),
    ).toEqual({
      values: [['3'], ['4']],
      rows: 2,
      cols: 1,
    });
  });

  it('should correctly evaluate TAKE function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' } as Cell);
    grid.set('A2', { v: '2' } as Cell);
    grid.set('A3', { v: '3' } as Cell);
    // Take first 2 rows, returns top-left value
    expect(evaluate('=TAKE(A1:A3,2)', grid)).toBe('1');
  });

  it('should correctly evaluate DROP function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' } as Cell);
    grid.set('A2', { v: '20' } as Cell);
    grid.set('A3', { v: '30' } as Cell);
    // Drop first 1 row, returns first remaining value
    expect(evaluate('=DROP(A1:A3,1)', grid)).toBe('20');
  });

  it('should correctly evaluate HSTACK function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '5' } as Cell);
    grid.set('A2', { v: '6' } as Cell);
    expect(evaluate('=HSTACK(A1:A2)', grid)).toBe('5');
  });

  it('returns a full HSTACK array for INDEX and spill evaluation', () => {
    expect(evaluate('=INDEX(HSTACK({1;2},{3;4}),1,2)')).toBe('3');
    expect(evaluate('=INDEX(HSTACK({1;2},{3;4}),2,2)')).toBe('4');
    expect(evaluateWithSpill('=HSTACK({1;2},{3;4})')).toEqual({
      values: [
        ['1', '3'],
        ['2', '4'],
      ],
      rows: 2,
      cols: 2,
    });
  });

  it('pads shorter HSTACK inputs with #N/A', () => {
    expect(evaluateWithSpill('=HSTACK({1;2},{3})')).toEqual({
      values: [
        ['1', '3'],
        ['2', '#N/A'],
      ],
      rows: 2,
      cols: 2,
    });
  });

  it('accepts more than two HSTACK inputs', () => {
    expect(evaluateWithSpill('=HSTACK({1},{2},{3})')).toEqual({
      values: [['1', '2', '3']],
      rows: 1,
      cols: 3,
    });
  });

  it('accepts scalar HSTACK inputs', () => {
    expect(evaluateWithSpill('=HSTACK(1,"text",TRUE)')).toEqual({
      values: [['1', 'text', 'TRUE']],
      rows: 1,
      cols: 3,
    });
  });

  it('preserves range value types and errors in HSTACK', () => {
    const grid = new Map<string, Cell>([
      ['A1', { v: 'TRUE' } as Cell],
      ['A2', { v: 'hello' } as Cell],
      ['A3', { v: '#DIV/0!' } as Cell],
    ]);
    expect(evaluateWithSpill('=HSTACK(A1:A4,{1;2;3;4})', grid)).toEqual({
      values: [
        ['TRUE', '1'],
        ['hello', '2'],
        ['#DIV/0!', '3'],
        ['0', '4'],
      ],
      rows: 4,
      cols: 2,
    });
  });

  it('should correctly evaluate VSTACK function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '7' } as Cell);
    expect(evaluate('=VSTACK(A1)', grid)).toBe('7');
  });

  it('keeps VSTACK scalar until its array implementation is in scope', () => {
    const grid = new Map<string, Cell>([
      ['A1', { v: '7' } as Cell],
      ['A2', { v: '8' } as Cell],
    ]);
    expect(evaluateWithSpill('=VSTACK(A1:A2)', grid)).toBe('7');
  });

  it('should correctly evaluate SORTBY function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: 'banana' } as Cell);
    grid.set('A2', { v: 'apple' } as Cell);
    grid.set('A3', { v: 'cherry' } as Cell);
    grid.set('B1', { v: '2' } as Cell);
    grid.set('B2', { v: '1' } as Cell);
    grid.set('B3', { v: '3' } as Cell);
    // Sorted by B1:B3 ascending → apple (key 1) comes first
    expect(evaluate('=SORTBY(A1:A3,B1:B3)', grid)).toBe('apple');
  });

  it('should correctly evaluate WRAPCOLS function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' } as Cell);
    grid.set('A2', { v: '2' } as Cell);
    grid.set('A3', { v: '3' } as Cell);
    grid.set('A4', { v: '4' } as Cell);
    expect(evaluate('=WRAPCOLS(A1:A4,2)', grid)).toBe('1');
  });

  it('should correctly evaluate WRAPROWS function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' } as Cell);
    grid.set('A2', { v: '20' } as Cell);
    expect(evaluate('=WRAPROWS(A1:A2,1)', grid)).toBe('10');
  });

  it('should correctly evaluate GAUSS function', () => {
    expect(Number(evaluate('=GAUSS(0)'))).toBeCloseTo(0, 5);
    expect(Number(evaluate('=GAUSS(1)'))).toBeCloseTo(0.3413, 3);
    expect(Number(evaluate('=GAUSS(2)'))).toBeCloseTo(0.4772, 3);
  });

  it('should correctly evaluate PHI function', () => {
    expect(Number(evaluate('=PHI(0)'))).toBeCloseTo(0.3989, 3);
    expect(Number(evaluate('=PHI(1)'))).toBeCloseTo(0.2420, 3);
  });

  it('should correctly evaluate STDEVA function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '2' } as Cell);
    grid.set('A2', { v: '4' } as Cell);
    grid.set('A3', { v: '6' } as Cell);
    expect(Number(evaluate('=STDEVA(A1:A3)', grid))).toBeCloseTo(2, 5);
  });

  it('should correctly evaluate STDEVPA function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '2' } as Cell);
    grid.set('A2', { v: '4' } as Cell);
    grid.set('A3', { v: '6' } as Cell);
    expect(Number(evaluate('=STDEVPA(A1:A3)', grid))).toBeCloseTo(1.6330, 3);
  });

  it('should correctly evaluate SKEW.P function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' } as Cell);
    grid.set('A2', { v: '2' } as Cell);
    grid.set('A3', { v: '3' } as Cell);
    grid.set('A4', { v: '4' } as Cell);
    expect(Number(evaluate('=SKEW.P(A1:A4)', grid))).toBeCloseTo(0, 10);
  });

  it('should correctly evaluate CHISQ.TEST function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' } as Cell);
    grid.set('A2', { v: '20' } as Cell);
    grid.set('A3', { v: '30' } as Cell);
    grid.set('B1', { v: '15' } as Cell);
    grid.set('B2', { v: '15' } as Cell);
    grid.set('B3', { v: '30' } as Cell);
    const p = Number(evaluate('=CHISQ.TEST(A1:A3,B1:B3)', grid));
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThan(1);
  });

  it('should correctly evaluate F.TEST function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '1' } as Cell);
    grid.set('A2', { v: '2' } as Cell);
    grid.set('A3', { v: '3' } as Cell);
    grid.set('B1', { v: '10' } as Cell);
    grid.set('B2', { v: '20' } as Cell);
    grid.set('B3', { v: '30' } as Cell);
    const p = Number(evaluate('=F.TEST(A1:A3,B1:B3)', grid));
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThan(1);
  });

  it('should correctly evaluate ISO.CEILING function', () => {
    expect(evaluate('=ISO.CEILING(4.3)')).toBe('5');
    expect(evaluate('=ISO.CEILING(4.3,2)')).toBe('6');
    expect(Number(evaluate('=ISO.CEILING(-4.3,2)'))).toBe(-4);
  });

  it('should correctly evaluate FILTER function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: 'apple' } as Cell);
    grid.set('A2', { v: 'banana' } as Cell);
    grid.set('A3', { v: 'cherry' } as Cell);
    grid.set('B1', { v: 'TRUE' } as Cell);
    grid.set('B2', { v: 'FALSE' } as Cell);
    grid.set('B3', { v: 'TRUE' } as Cell);
    expect(evaluate('=FILTER(A1:A3,B1:B3)', grid)).toBe('apple');
  });

  it('should correctly evaluate SECH function', () => {
    expect(Number(evaluate('=SECH(0)'))).toBeCloseTo(1, 10);
    expect(Number(evaluate('=SECH(1)'))).toBeCloseTo(0.6481, 3);
  });

  it('should correctly evaluate CSCH function', () => {
    expect(Number(evaluate('=CSCH(1)'))).toBeCloseTo(0.8509, 3);
    expect(evaluate('=CSCH(0)')).toBe('#DIV/0!');
  });

  it('should correctly evaluate COTH function', () => {
    expect(Number(evaluate('=COTH(1)'))).toBeCloseTo(1.3130, 3);
    expect(evaluate('=COTH(0)')).toBe('#DIV/0!');
  });

  it('should correctly evaluate ACOT function', () => {
    expect(Number(evaluate('=ACOT(1)'))).toBeCloseTo(0.7854, 3);
  });

  it('should correctly evaluate ACOTH function', () => {
    expect(Number(evaluate('=ACOTH(2)'))).toBeCloseTo(0.5493, 3);
    expect(evaluate('=ACOTH(0.5)')).toBe('#NUM!');
  });

  it('should correctly evaluate DAYS360 function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '2024-01-01' } as Cell);
    grid.set('A2', { v: '2024-07-01' } as Cell);
    expect(evaluate('=DAYS360(A1,A2)', grid)).toBe('180');
  });

  it('should correctly evaluate NETWORKDAYS.INTL function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '2024-01-01' } as Cell);
    grid.set('A2', { v: '2024-01-07' } as Cell);
    // Mon-Sun with default weekends (Sat/Sun off)
    expect(evaluate('=NETWORKDAYS.INTL(A1,A2)', grid)).toBe('5');
  });

  it('should correctly evaluate EXPAND function', () => {
    const grid = new Map<string, Cell>();
    grid.set('A1', { v: '42' } as Cell);
    expect(evaluate('=EXPAND(A1,3,3)', grid)).toBe('42');
  });

  it('should correctly evaluate MUNIT function', () => {
    expect(evaluate('=MUNIT(3)')).toBe('1');
    expect(evaluate('=MUNIT(1)')).toBe('1');
  });

  it('should correctly evaluate BINOM.DIST.RANGE function', () => {
    // 10 trials, p=0.5, P(X=5) ≈ 0.2461
    expect(Number(evaluate('=BINOM.DIST.RANGE(10,0.5,5)'))).toBeCloseTo(0.2461, 3);
    // 10 trials, p=0.5, P(4 ≤ X ≤ 6) ≈ 0.6563
    expect(Number(evaluate('=BINOM.DIST.RANGE(10,0.5,4,6)'))).toBeCloseTo(0.6563, 3);
  });

  it('should correctly extract references', () => {
    expect(extractReferences('=A1+B1')).toEqual(new Set(['A1', 'B1']));
    expect(extractReferences('=SUM(A1, A2:A3) + A4')).toEqual(
      new Set(['A1', 'A2:A3', 'A4']),
    );
  });

  it('should extract multi-letter column references', () => {
    expect(extractReferences('=AA1+AB2')).toEqual(new Set(['AA1', 'AB2']));
    expect(extractReferences('=SUM(AA1:AB2)')).toEqual(new Set(['AA1:AB2']));
  });

  it('should convert lowercase references to uppercase', () => {
    expect(extractReferences('=a1+b1')).toEqual(new Set(['A1', 'B1']));
    expect(extractReferences('=aa1+ab1')).toEqual(new Set(['AA1', 'AB1']));
  });

  it('should evaluate formulas with multi-letter column references', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('AA1', { v: '10' });
    grid.set('AB1', { v: '20' });

    expect(evaluate('=AA1+AB1', grid)).toBe('30');
    expect(evaluate('=SUM(AA1:AB1)', grid)).toBe('30');
  });
});

describe('Formula.isReferenceInsertPosition', () => {
  it('should return true after =', () => {
    expect(isReferenceInsertPosition('=', 1)).toBe(true);
  });

  it('should return true after (', () => {
    expect(isReferenceInsertPosition('=SUM(', 5)).toBe(true);
  });

  it('should return true after ,', () => {
    expect(isReferenceInsertPosition('=SUM(A1,', 9)).toBe(true);
  });

  it('should return true after operators', () => {
    expect(isReferenceInsertPosition('=A1+', 4)).toBe(true);
    expect(isReferenceInsertPosition('=A1-', 4)).toBe(true);
    expect(isReferenceInsertPosition('=A1*', 4)).toBe(true);
    expect(isReferenceInsertPosition('=A1/', 4)).toBe(true);
  });

  it('should return true after comparison operators', () => {
    expect(isReferenceInsertPosition('=A1>', 4)).toBe(true);
    expect(isReferenceInsertPosition('=A1<', 4)).toBe(true);
  });

  it('should return true on existing reference', () => {
    // Cursor at position 3 is within "A1" (positions 1-3 in full string)
    expect(isReferenceInsertPosition('=A1+B2', 2)).toBe(true);
    expect(isReferenceInsertPosition('=A1+B2', 3)).toBe(true);
  });

  it('should return false after )', () => {
    expect(isReferenceInsertPosition('=SUM(A1)', 9)).toBe(false);
  });

  it('should return false for non-formula strings', () => {
    expect(isReferenceInsertPosition('hello', 3)).toBe(false);
  });

  it('should return false at position 0', () => {
    expect(isReferenceInsertPosition('=A1', 0)).toBe(false);
  });

  it('should return true after = with spaces', () => {
    expect(isReferenceInsertPosition('= ', 2)).toBe(true);
  });

  it('should return true after : for range building', () => {
    expect(isReferenceInsertPosition('=A1:', 4)).toBe(true);
  });
});

describe('Formula.findReferenceTokenAtCursor', () => {
  it('should find reference at cursor', () => {
    const result = findReferenceTokenAtCursor('=A1+B2', 2);
    expect(result).toBeDefined();
    expect(result!.text).toBe('A1');
    expect(result!.start).toBe(1);
    expect(result!.end).toBe(3);
  });

  it('should find reference at cursor end', () => {
    const result = findReferenceTokenAtCursor('=A1+B2', 3);
    expect(result).toBeDefined();
    expect(result!.text).toBe('A1');
  });

  it('should find second reference', () => {
    const result = findReferenceTokenAtCursor('=A1+B2', 5);
    expect(result).toBeDefined();
    expect(result!.text).toBe('B2');
    expect(result!.start).toBe(4);
    expect(result!.end).toBe(6);
  });

  it('should return undefined when not on a reference', () => {
    // Position 4 in =1+2 is after the +, but there's no reference there
    expect(findReferenceTokenAtCursor('=1+2', 2)).toBeUndefined();
  });

  it('should return undefined for non-formula', () => {
    expect(findReferenceTokenAtCursor('hello', 2)).toBeUndefined();
  });

  it('should find range reference', () => {
    const result = findReferenceTokenAtCursor('=SUM(A1:B5)', 7);
    expect(result).toBeDefined();
    expect(result!.text).toBe('A1:B5');
  });

  it('should find multi-letter reference', () => {
    const result = findReferenceTokenAtCursor('=AA1+AB2', 2);
    expect(result).toBeDefined();
    expect(result!.text).toBe('AA1');
    expect(result!.start).toBe(1);
    expect(result!.end).toBe(4);
  });
});

describe('Formula.extractFormulaRanges', () => {
  // Grid bounds used to resolve unbounded refs: rows 1..1000, cols A..Z.
  const bounds: Range = [
    { r: 1, c: 1 },
    { r: 1000, c: 26 },
  ];

  it('extracts a single-cell reference as a collapsed range', () => {
    expect(extractFormulaRanges('=A1')).toEqual([
      { text: 'A1', range: [{ r: 1, c: 1 }, { r: 1, c: 1 }] },
    ]);
  });

  it('extracts a bounded range without needing bounds', () => {
    expect(extractFormulaRanges('=SUM(A1:B2)')).toEqual([
      { text: 'A1:B2', range: [{ r: 1, c: 1 }, { r: 2, c: 2 }] },
    ]);
  });

  it('skips whole-column/row refs when no bounds are given', () => {
    expect(extractFormulaRanges('=SUM(A:A)')).toEqual([]);
    expect(extractFormulaRanges('=SUM(1:1)')).toEqual([]);
    expect(extractFormulaRanges('=AVERAGE(B2:B)')).toEqual([]);
  });

  it('resolves a whole-column ref against the grid bounds', () => {
    expect(extractFormulaRanges('=SUM(A:A)', bounds)).toEqual([
      { text: 'A:A', range: [{ r: 1, c: 1 }, { r: 1000, c: 1 }] },
    ]);
  });

  it('resolves a whole-row ref against the grid bounds', () => {
    expect(extractFormulaRanges('=SUM(1:1)', bounds)).toEqual([
      { text: '1:1', range: [{ r: 1, c: 1 }, { r: 1, c: 26 }] },
    ]);
  });

  it('resolves an open-ended ref against the grid bounds', () => {
    expect(extractFormulaRanges('=AVERAGE(B2:B)', bounds)).toEqual([
      { text: 'B2:B', range: [{ r: 2, c: 2 }, { r: 1000, c: 2 }] },
    ]);
  });

  it('resolves a multi-column whole ref against the grid bounds', () => {
    expect(extractFormulaRanges('=SUM(A:C)', bounds)).toEqual([
      { text: 'A:C', range: [{ r: 1, c: 1 }, { r: 1000, c: 3 }] },
    ]);
  });
});

describe('Formula.extractTokens', () => {
  it('should correctly extract tokens from formulas', () => {
    expect(extractTokens('=1+2')).toEqual([
      { type: 'NUM', start: 0, stop: 0, text: '1' },
      { type: 'ADD', start: 1, stop: 1, text: '+' },
      { type: 'NUM', start: 2, stop: 2, text: '2' },
    ]);

    expect(extractTokens('=SUM(A1, B2)')).toEqual([
      { type: 'FUNCNAME', start: 0, stop: 2, text: 'SUM' },
      { type: 'STRING', start: 3, stop: 3, text: '(' },
      { type: 'REFERENCE', start: 4, stop: 5, text: 'A1' },
      { type: 'STRING', start: 6, stop: 6, text: ',' },
      { type: 'STRING', start: 7, stop: 7, text: ' ' },
      { type: 'REFERENCE', start: 8, stop: 9, text: 'B2' },
      { type: 'STRING', start: 10, stop: 10, text: ')' },
    ]);

    expect(extractTokens('=A1+B1*C1')).toEqual([
      { type: 'REFERENCE', start: 0, stop: 1, text: 'A1' },
      { type: 'ADD', start: 2, stop: 2, text: '+' },
      { type: 'REFERENCE', start: 3, stop: 4, text: 'B1' },
      { type: 'MUL', start: 5, stop: 5, text: '*' },
      { type: 'REFERENCE', start: 6, stop: 7, text: 'C1' },
    ]);

    expect(extractTokens('=10/2')).toEqual([
      { type: 'NUM', start: 0, stop: 1, text: '10' },
      { type: 'DIV', start: 2, stop: 2, text: '/' },
      { type: 'NUM', start: 3, stop: 3, text: '2' },
    ]);

    expect(extractTokens('=TRUE')).toEqual([
      { type: 'BOOL', start: 0, stop: 3, text: 'TRUE' },
    ]);

    expect(extractTokens('=A1:')).toEqual([
      { type: 'REFERENCE', start: 0, stop: 1, text: 'A1' },
      { type: 'STRING', start: 2, stop: 2, text: ':' },
    ]);

    expect(extractTokens('=AA1+AB2')).toEqual([
      { type: 'REFERENCE', start: 0, stop: 2, text: 'AA1' },
      { type: 'ADD', start: 3, stop: 3, text: '+' },
      { type: 'REFERENCE', start: 4, stop: 6, text: 'AB2' },
    ]);

    expect(extractTokens('=MY_FUNC(1)')).toEqual([
      { type: 'FUNCNAME', start: 0, stop: 6, text: 'MY_FUNC' },
      { type: 'STRING', start: 7, stop: 7, text: '(' },
      { type: 'NUM', start: 8, stop: 8, text: '1' },
      { type: 'STRING', start: 9, stop: 9, text: ')' },
    ]);

    expect(extractTokens('=MY.FUNC(1)')).toEqual([
      { type: 'FUNCNAME', start: 0, stop: 6, text: 'MY.FUNC' },
      { type: 'STRING', start: 7, stop: 7, text: '(' },
      { type: 'NUM', start: 8, stop: 8, text: '1' },
      { type: 'STRING', start: 9, stop: 9, text: ')' },
    ]);

    // Emoji characters (supplementary code points) must produce correct
    // token text AND UTF-16 start/stop positions.
    // Formula: =IF(A1>0,"🔴 Bad","🟢 OK")
    //  body:    I F ( A 1 > 0 , " 🔴    B  a  d  "  ,  "  🟢     O  K  "  )
    //  UTF-16:  0 1 2 3 4 5 6 7 8 9,10 11 12 13 14 15 16 17 18,19 20 21 22 23 24
    //  (🔴 = U+1F534, 2 UTF-16 code units at positions 9-10)
    //  (🟢 = U+1F7E2, 2 UTF-16 code units at positions 18-19)
    expect(extractTokens('=IF(A1>0,"🔴 Bad","🟢 OK")')).toEqual([
      { type: 'FUNCNAME', start: 0, stop: 1, text: 'IF' },
      { type: 'STRING', start: 2, stop: 2, text: '(' },
      { type: 'REFERENCE', start: 3, stop: 4, text: 'A1' },
      { type: 'GT', start: 5, stop: 5, text: '>' },
      { type: 'NUM', start: 6, stop: 6, text: '0' },
      { type: 'STRING', start: 7, stop: 7, text: ',' },
      // "🔴 Bad" — 🔴 is 2 UTF-16 units, so the string token spans 8..15
      { type: 'STRING', start: 8, stop: 15, text: '"🔴 Bad"' },
      { type: 'STRING', start: 16, stop: 16, text: ',' },
      // "🟢 OK" — 🟢 is 2 UTF-16 units, so the string token spans 17..23
      { type: 'STRING', start: 17, stop: 23, text: '"🟢 OK"' },
      { type: 'STRING', start: 24, stop: 24, text: ')' },
    ]);

    // Multi-emoji formula reconstructs losslessly
    const emojiFormula =
      '=IF(A1>0,"🔴 Over Budget",IF(A1>0,"🟢 OK"))';
    const emojiTokens = extractTokens(emojiFormula);
    const reconstructed = '=' + emojiTokens.map((t) => t.text).join('');
    expect(reconstructed).toBe(emojiFormula);

    // Token after multiple emoji has correct UTF-16 offset
    // "=1+"🔴🟡"+2" — two emoji in a string, then NUM token after
    expect(extractTokens('=1+"🔴🟡"+2')).toEqual([
      { type: 'NUM', start: 0, stop: 0, text: '1' },
      { type: 'ADD', start: 1, stop: 1, text: '+' },
      // "🔴🟡" — each emoji is 2 UTF-16 units → string is 6 UTF-16 units
      { type: 'STRING', start: 2, stop: 7, text: '"🔴🟡"' },
      { type: 'ADD', start: 8, stop: 8, text: '+' },
      { type: 'NUM', start: 9, stop: 9, text: '2' },
    ]);
  });

  it('should correctly evaluate DCOUNTA, DSTDEV, DSTDEVP, DVAR, DVARP functions', () => {
    const grid = new Map([
      ['A1', { v: 'Name' } as Cell],
      ['B1', { v: 'Score' } as Cell],
      ['C1', { v: 'Grade' } as Cell],
      ['A2', { v: 'Alice' } as Cell],
      ['B2', { v: '90' } as Cell],
      ['C2', { v: 'A' } as Cell],
      ['A3', { v: 'Bob' } as Cell],
      ['B3', { v: '80' } as Cell],
      ['C3', { v: 'B' } as Cell],
      ['A4', { v: 'Alice' } as Cell],
      ['B4', { v: '85' } as Cell],
      ['C4', { v: 'B' } as Cell],
      ['E1', { v: 'Name' } as Cell],
      ['E2', { v: 'Alice' } as Cell],
    ]);
    // DCOUNTA: count non-blank for Alice in Score column = 2
    expect(evaluate('=DCOUNTA(A1:C4,"Score",E1:E2)', grid)).toBe('2');
    // DVAR: sample variance of {90,85} = 12.5
    expect(evaluate('=DVAR(A1:C4,"Score",E1:E2)', grid)).toBe('12.5');
    // DVARP: population variance of {90,85} = 6.25
    expect(evaluate('=DVARP(A1:C4,"Score",E1:E2)', grid)).toBe('6.25');
    // DSTDEV: sample stdev of {90,85}
    expect(Number(evaluate('=DSTDEV(A1:C4,"Score",E1:E2)', grid))).toBeCloseTo(3.5355, 3);
    // DSTDEVP: population stdev of {90,85}
    expect(evaluate('=DSTDEVP(A1:C4,"Score",E1:E2)', grid)).toBe('2.5');
  });

  it('should correctly evaluate TBILLEQ, TBILLPRICE, TBILLYIELD functions', () => {
    // settlement=2024-01-15, maturity=2024-07-15, 182 days
    // TBILLEQ(settlement, maturity, discount=0.05)
    // = 365 * 0.05 / (360 - 0.05 * 182) = 18.25 / 350.9 ≈ 0.05200
    expect(Number(evaluate('=TBILLEQ("2024-01-15","2024-07-15",0.05)'))).toBeCloseTo(0.052, 2);
    // TBILLPRICE: 100 * (1 - 0.05 * 182 / 360) ≈ 97.4722
    expect(Number(evaluate('=TBILLPRICE("2024-01-15","2024-07-15",0.05)'))).toBeCloseTo(97.472, 2);
    // TBILLYIELD: (100-97.472)/97.472 * 360/182 ≈ 0.05133
    expect(Number(evaluate('=TBILLYIELD("2024-01-15","2024-07-15",97.472)'))).toBeCloseTo(0.0513, 2);
  });

  it('should correctly evaluate COUPDAYBS, COUPDAYS, COUPDAYSNC functions', () => {
    // Bond: settlement=2024-03-15, maturity=2025-01-15, semi-annual (freq=2)
    // Previous coupon: 2024-01-15, next coupon: 2024-07-15
    // COUPDAYBS = days from 2024-01-15 to 2024-03-15 = 60
    expect(evaluate('=COUPDAYBS("2024-03-15","2025-01-15",2)')).toBe('60');
    // COUPDAYS = days from 2024-01-15 to 2024-07-15 = 182
    expect(evaluate('=COUPDAYS("2024-03-15","2025-01-15",2)')).toBe('182');
    // COUPDAYSNC = days from 2024-03-15 to 2024-07-15 = 122
    expect(evaluate('=COUPDAYSNC("2024-03-15","2025-01-15",2)')).toBe('122');
  });

  it('should correctly evaluate COUPNCD, COUPPCD functions', () => {
    // COUPNCD: next coupon date after 2024-03-15 with semi-annual = 2024-07-15
    const ncd = evaluate('=COUPNCD("2024-03-15","2025-01-15",2)');
    expect(ncd).toContain('2024');
    // COUPPCD: previous coupon date before 2024-03-15 = 2024-01-15
    const pcd = evaluate('=COUPPCD("2024-03-15","2025-01-15",2)');
    expect(pcd).toContain('2024');
  });

  it('should correctly evaluate AMORLINC function', () => {
    // AMORLINC(cost=2400, purchase=2024-01-01, first_period=2024-12-31, salvage=300, period=0, rate=0.15)
    // period 0: cost * rate * yearFrac(purchase, first_period) = 2400 * 0.15 * 1.0 = 360
    expect(evaluate('=AMORLINC(2400,"2024-01-01","2024-12-31",300,0,0.15)')).toBe('360');
    // period 1: full year = cost * rate = 2400 * 0.15 = 360
    expect(evaluate('=AMORLINC(2400,"2024-01-01","2024-12-31",300,1,0.15)')).toBe('360');
  });

  it('should correctly evaluate WORKDAY.INTL function', () => {
    // 2024-01-01 (Mon) + 5 workdays (default weekend=Sat,Sun)
    // Jan 1(Mon)→2, 2(Tue)→3, 3(Wed)→4, 4(Thu)→5, 5(Fri) = Jan 8 (Mon)
    const result = evaluate('=WORKDAY.INTL("2024-01-01",5)');
    expect(result).toContain('2024');
  });

  it('should correctly evaluate statistical alias functions', () => {
    const grid = new Map([
      ['A1', { v: '10' } as Cell],
      ['A2', { v: '20' } as Cell],
      ['A3', { v: '30' } as Cell],
    ]);
    // Aliases should return same result as their base functions
    expect(evaluate('=STDEV.S(A1:A3)', grid)).toBe(evaluate('=STDEV(A1:A3)', grid));
    expect(evaluate('=STDEV.P(A1:A3)', grid)).toBe(evaluate('=STDEVP(A1:A3)', grid));
    expect(evaluate('=VAR.S(A1:A3)', grid)).toBe(evaluate('=VAR(A1:A3)', grid));
    expect(evaluate('=VAR.P(A1:A3)', grid)).toBe(evaluate('=VARP(A1:A3)', grid));
    expect(evaluate('=MODE.SNGL(A1:A3)', grid)).toBe(evaluate('=MODE(A1:A3)', grid));
    expect(evaluate('=QUARTILE.INC(A1:A3,1)', grid)).toBe(evaluate('=QUARTILE(A1:A3,1)', grid));
    expect(evaluate('=PERCENTILE.INC(A1:A3,0.5)', grid)).toBe(evaluate('=PERCENTILE(A1:A3,0.5)', grid));
    expect(evaluate('=RANK.EQ(20,A1:A3)', grid)).toBe(evaluate('=RANK(20,A1:A3)', grid));
    expect(evaluate('=PERCENTRANK.INC(A1:A3,20)', grid)).toBe(evaluate('=PERCENTRANK(A1:A3,20)', grid));
    expect(evaluate('=NORM.DIST(0,0,1,TRUE)', grid)).toBe(evaluate('=NORMDIST(0,0,1,TRUE)', grid));
    expect(evaluate('=NORM.INV(0.5,0,1)', grid)).toBe(evaluate('=NORMINV(0.5,0,1)', grid));
    expect(evaluate('=COVARIANCE.P(A1:A3,A1:A3)', grid)).toBe(evaluate('=COVAR(A1:A3,A1:A3)', grid));
    expect(evaluate('=FORECAST.LINEAR(25,A1:A3,A1:A3)', grid)).toBe(evaluate('=FORECAST(25,A1:A3,A1:A3)', grid));
  });

  it('should return #DIV/0! from functions that divide by zero', () => {
    // COT(0) = cos(0)/sin(0) = 1/0
    expect(evaluate('=COT(0)')).toBe('#DIV/0!');
    // ISERROR should detect #DIV/0!
    expect(evaluate('=ISERROR(1/0)')).toBe('TRUE');
    expect(evaluate('=ISERROR(COT(0))')).toBe('TRUE');
    // ERROR.TYPE: #DIV/0! = 2
    expect(evaluate('=ERROR.TYPE(1/0)')).toBe('2');
  });

  it('should correctly evaluate XIRR function', () => {
    const grid = new Map([
      ['A1', { v: '-10000' } as Cell],
      ['A2', { v: '2750' } as Cell],
      ['A3', { v: '4250' } as Cell],
      ['A4', { v: '3250' } as Cell],
      ['A5', { v: '2750' } as Cell],
      ['B1', { v: '2008-01-01' } as Cell],
      ['B2', { v: '2008-03-01' } as Cell],
      ['B3', { v: '2008-10-30' } as Cell],
      ['B4', { v: '2009-02-15' } as Cell],
      ['B5', { v: '2009-04-01' } as Cell],
    ]);
    const result = Number(evaluate('=XIRR(A1:A5,B1:B5)', grid));
    expect(result).toBeCloseTo(0.3734, 2);
  });

  // ─── Operator functions ────────────────────────────────────────────────────

  describe('Operator arithmetic', () => {
    it('ADD returns sum of two numbers', () => {
      expect(evaluate('=ADD(3,4)')).toBe('7');
      expect(evaluate('=ADD(-1,1)')).toBe('0');
      expect(evaluate('=ADD(1.5,2.5)')).toBe('4');
    });

    it('MINUS returns difference', () => {
      expect(evaluate('=MINUS(10,3)')).toBe('7');
      expect(evaluate('=MINUS(0,5)')).toBe('-5');
    });

    it('MULTIPLY returns product', () => {
      expect(evaluate('=MULTIPLY(3,4)')).toBe('12');
      expect(evaluate('=MULTIPLY(-2,5)')).toBe('-10');
      expect(evaluate('=MULTIPLY(0,999)')).toBe('0');
    });

    it('DIVIDE returns quotient', () => {
      expect(evaluate('=DIVIDE(10,4)')).toBe('2.5');
      expect(evaluate('=DIVIDE(9,3)')).toBe('3');
    });

    it('DIVIDE returns #DIV/0! when divisor is zero', () => {
      expect(evaluate('=DIVIDE(5,0)')).toBe('#DIV/0!');
    });

    it('POW raises base to exponent', () => {
      expect(evaluate('=POW(2,10)')).toBe('1024');
      expect(evaluate('=POW(4,0.5)')).toBe('2');
      expect(evaluate('=POW(5,0)')).toBe('1');
    });
  });

  describe('Operator unary', () => {
    it('UMINUS negates a number', () => {
      expect(evaluate('=UMINUS(5)')).toBe('-5');
      expect(evaluate('=UMINUS(-3)')).toBe('3');
      expect(evaluate('=UMINUS(0)')).toBe('0');
    });

    it('UPLUS returns the same number', () => {
      expect(evaluate('=UPLUS(7)')).toBe('7');
      expect(evaluate('=UPLUS(-4)')).toBe('-4');
    });

    it('UNARY_PERCENT divides by 100', () => {
      expect(evaluate('=UNARY_PERCENT(50)')).toBe('0.5');
      expect(evaluate('=UNARY_PERCENT(100)')).toBe('1');
      expect(evaluate('=UNARY_PERCENT(1)')).toBe('0.01');
    });
  });

  describe('Operator comparison', () => {
    it('EQ returns TRUE when values are equal', () => {
      expect(evaluate('=EQ(1,1)')).toBe('TRUE');
      expect(evaluate('=EQ("a","a")')).toBe('TRUE');
      expect(evaluate('=EQ(0,0)')).toBe('TRUE');
    });

    it('EQ returns FALSE when values differ', () => {
      expect(evaluate('=EQ(1,2)')).toBe('FALSE');
      expect(evaluate('=EQ("a","b")')).toBe('FALSE');
    });

    it('NE returns TRUE when values differ', () => {
      expect(evaluate('=NE(1,2)')).toBe('TRUE');
      expect(evaluate('=NE("a","b")')).toBe('TRUE');
    });

    it('NE returns FALSE when values are equal', () => {
      expect(evaluate('=NE(5,5)')).toBe('FALSE');
    });

    it('LT / LTE compare numbers correctly', () => {
      expect(evaluate('=LT(1,2)')).toBe('TRUE');
      expect(evaluate('=LT(2,1)')).toBe('FALSE');
      expect(evaluate('=LT(2,2)')).toBe('FALSE');
      expect(evaluate('=LTE(2,2)')).toBe('TRUE');
      expect(evaluate('=LTE(3,2)')).toBe('FALSE');
    });

    it('GT / GTE compare numbers correctly', () => {
      expect(evaluate('=GT(3,2)')).toBe('TRUE');
      expect(evaluate('=GT(1,2)')).toBe('FALSE');
      expect(evaluate('=GT(2,2)')).toBe('FALSE');
      expect(evaluate('=GTE(2,2)')).toBe('TRUE');
      expect(evaluate('=GTE(1,2)')).toBe('FALSE');
    });

    it('comparison functions work with cell references', () => {
      const grid = new Map([
        ['A1', { v: '10' } as Cell],
        ['B1', { v: '20' } as Cell],
      ]);
      expect(evaluate('=LT(A1,B1)', grid)).toBe('TRUE');
      expect(evaluate('=GT(A1,B1)', grid)).toBe('FALSE');
      expect(evaluate('=EQ(A1,A1)', grid)).toBe('TRUE');
    });
  });

  describe('ISBETWEEN', () => {
    it('returns TRUE when value is within inclusive bounds (default)', () => {
      expect(evaluate('=ISBETWEEN(5,1,10)')).toBe('TRUE');
      expect(evaluate('=ISBETWEEN(1,1,10)')).toBe('TRUE');
      expect(evaluate('=ISBETWEEN(10,1,10)')).toBe('TRUE');
    });

    it('returns FALSE when value is outside bounds', () => {
      expect(evaluate('=ISBETWEEN(0,1,10)')).toBe('FALSE');
      expect(evaluate('=ISBETWEEN(11,1,10)')).toBe('FALSE');
    });

    it('respects exclusive lower bound', () => {
      expect(evaluate('=ISBETWEEN(1,1,10,FALSE)')).toBe('FALSE');
      expect(evaluate('=ISBETWEEN(2,1,10,FALSE)')).toBe('TRUE');
    });

    it('respects exclusive upper bound', () => {
      expect(evaluate('=ISBETWEEN(10,1,10,TRUE,FALSE)')).toBe('FALSE');
      expect(evaluate('=ISBETWEEN(9,1,10,TRUE,FALSE)')).toBe('TRUE');
    });

    it('both bounds exclusive', () => {
      expect(evaluate('=ISBETWEEN(1,1,10,FALSE,FALSE)')).toBe('FALSE');
      expect(evaluate('=ISBETWEEN(10,1,10,FALSE,FALSE)')).toBe('FALSE');
      expect(evaluate('=ISBETWEEN(5,1,10,FALSE,FALSE)')).toBe('TRUE');
    });
  });
});

describe('Unbounded ranges', () => {
  const bounds: Range = [
    { r: 1, c: 1 },
    { r: 3, c: 2 },
  ]; // maxR=3, maxC=2

  it('lexes whole-column / whole-row / open-ended references', () => {
    expect(extractReferences('=SUM(A:A)')).toEqual(new Set(['A:A']));
    expect(extractReferences('=SUM(1:1)')).toEqual(new Set(['1:1']));
    expect(extractReferences('=AVERAGE(B2:B)')).toEqual(new Set(['B2:B']));
    expect(extractReferences('=COUNT(A:B)')).toEqual(new Set(['A:B']));
    expect(extractReferences('=SUM(1:3)')).toEqual(new Set(['1:3']));
  });

  it('rewrites unbounded refs to concrete ranges clamped to bounds', () => {
    expect(expandUnboundedRanges('=SUM(A:A)', bounds)).toBe('=SUM(A1:A3)');
    expect(expandUnboundedRanges('=SUM(1:1)', bounds)).toBe('=SUM(A1:B1)');
    expect(expandUnboundedRanges('=AVERAGE(B2:B)', bounds)).toBe(
      '=AVERAGE(B2:B3)',
    );
    expect(expandUnboundedRanges('=COUNT(A:B)', bounds)).toBe('=COUNT(A1:B3)');
    expect(expandUnboundedRanges('=SUM(1:3)', bounds)).toBe('=SUM(A1:B3)');
  });

  it('leaves bounded formulas untouched', () => {
    expect(expandUnboundedRanges('=SUM(A1:B2)', bounds)).toBe('=SUM(A1:B2)');
    expect(expandUnboundedRanges('=A1+B2', bounds)).toBe('=A1+B2');
    expect(expandUnboundedRanges('hello', bounds)).toBe('hello');
  });

  it('rewrites only the unbounded refs in a mixed formula', () => {
    expect(expandUnboundedRanges('=SUM(A:A)+B1*2', bounds)).toBe(
      '=SUM(A1:A3)+B1*2',
    );
    expect(expandUnboundedRanges('=SUM(A:A)+SUM(C1:C2)', bounds)).toBe(
      '=SUM(A1:A3)+SUM(C1:C2)',
    );
    expect(expandUnboundedRanges('=COUNT(1:1)&" rows"', bounds)).toBe(
      '=COUNT(A1:B1)&" rows"',
    );
  });

  it('collapses unbounded refs to A1 on an empty sheet', () => {
    expect(expandUnboundedRanges('=SUM(A:A)', undefined)).toBe('=SUM(A1:A1)');
  });

  it('does not touch cross-sheet unbounded refs', () => {
    expect(expandUnboundedRanges('=SUM(Sheet2!A:A)', bounds)).toBe(
      '=SUM(Sheet2!A:A)',
    );
  });

  it('evaluates against a supplied grid after expansion', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '10' });
    grid.set('A2', { v: '20' });
    grid.set('A3', { v: '30' });
    expect(evaluate(expandUnboundedRanges('=SUM(A:A)', bounds), grid)).toBe(
      '60',
    );
  });
});

describe('Aggregations over ranges with no numeric cells', () => {
  // With blank cells skipped inside ranges (essential for whole-column refs
  // like =MAX(A:A) that span many empty cells), MIN/MAX must not leak their
  // ±Infinity accumulator when the range yields no numbers — Google Sheets
  // returns 0 for MIN/MAX over an empty or all-text range.
  it('returns 0 for MIN/MAX over an all-blank range', () => {
    const grid: Grid = new Map<string, Cell>();
    expect(evaluate('=MAX(A1:A3)', grid)).toBe('0');
    expect(evaluate('=MIN(A1:A3)', grid)).toBe('0');
  });

  it('returns 0 for MIN/MAX over a range with only text cells', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: 'foo' });
    grid.set('A2', { v: 'bar' });
    expect(evaluate('=MAX(A1:A2)', grid)).toBe('0');
    expect(evaluate('=MIN(A1:A2)', grid)).toBe('0');
  });

  it('still ignores blanks but honors numeric cells for MIN/MAX', () => {
    const grid: Grid = new Map<string, Cell>();
    grid.set('A1', { v: '5' });
    grid.set('A3', { v: '10' });
    expect(evaluate('=MAX(A1:A3)', grid)).toBe('10');
    expect(evaluate('=MIN(A1:A3)', grid)).toBe('5');
  });
});
