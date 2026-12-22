import { describe, it, expect } from 'vitest';
import {
  MAX_EQUATION_SCRIPT_LENGTH,
  equationPlaceholder,
  equationToRuns,
  equationToText,
} from '../../../src/import/hwp/equation.js';

describe('equationToText', () => {
  const cases: [string, string][] = [
    // Fractions, roots, scripts
    ['{a} over {b}', 'a/b'],
    ['5 over 13', '5/13'],
    ['11 over20', '11/20'],
    ['LEFT ( {2} over {3} RIGHT ) ^{sqrt {3} +1}', '(2/3)^(√3+1)'],
    ['lim _{x -> 2} {f(x)-f(2)} over {x-2}', 'lim_(x→2) (f(x)−f(2))/(x−2)'],
    ['sin ( pi - theta ) = 5 over 13', 'sin(π−θ)=5/13'],
    ['{sqrt {3}} over {3}', '√3/3'],
    ['{2 sqrt {39}} over {13}', '2√39/13'],
    ['{x+1} over 2 x', '(x+1)/2 x'],
    ['sqrt {x+1}', '√(x+1)'],
    ['root {3} of {x}', '∛x'],
    ['root 4 of x', '∜x'],
    ['root {5} of {x}', '⁵√x'],
    ['2root7', '2√7'],
    ['a _{n}', 'aₙ'],
    ['a_1 r^3', 'a₁r³'],
    ['a _{n+1} = 2a _{n}', 'aₙ₊₁=2aₙ'],
    ['a_n = 6 cdot 4^n-1', 'aₙ=6·4ⁿ⁻¹'],
    ['x^{a_n}', 'x^(aₙ)'],
    ['e^{x over 2}', 'e^(x/2)'],
    ['A _{final}', 'A_(final)'],
    ['rm  C LSUB {3} _{1} TIMES  3', '₃C₁×3'],
    // Big operators and functions
    ['sum _{k=1} ^{n} a_k', '∑ₖ₌₁ⁿ aₖ'],
    ['int _{0} ^{1} x^2 dx', '∫₀¹ x²dx'],
    ['=int _{ ln`2} ^{2`ln`2 } { tf`\' LEFT ( t RIGHT ) }`dt', '=∫_(ln 2)^(2ln 2) tf′(t)dt'],
    ['log _{2} x', 'log₂ x'],
    ['tantheta = sintheta over costheta', 'tan θ=sin θ/cos θ'],
    ['lim _{n rarrow INF} {1} over {n}', 'lim_(n→∞) 1/n'],
    // Decorations, fonts, primes
    ['bar x', 'x̄'],
    ['rmbar{AP}=bar{PC}', 'A̅P̅=P̅C̅'],
    ['vec{AB}', 'AB⃗'],
    ['hat a + dot b', 'a\u0302+b\u0307'],
    ['rm A(3,~0)', 'A(3, 0)'],
    ['bold v it x', 'vx'],
    ["f`` prime (x)=6x  ^{2} -4x+3", 'f′(x)=6x²−4x+3'],
    ['y`prime', 'y′'],
    // Symbols
    ['alpha beta Gamma OMEGA PI', 'αβΓΩΠ'],
    ['x TIMES y div z pm 1', 'x×y÷z±1'],
    ['a LEQ b GEQ c != d NEQ e', 'a≤b≥c≠d≠e'],
    ['a <= b >= c', 'a≤b≥c'],
    ['inf INF infty', '∞∞∞'],
    ['x -> y rarrow z', 'x→y→z'],
    ['cdots ldots therefore angle triangle 30 deg CIRC', '⋯…∴∠△30°∘'],
    ['a cdot b', 'a·b'],
    ['f(0)= cdots ,~ -1 ,~0,~1,~cdots', 'f(0)=⋯, −1, 0, 1, ⋯'],
    // Structures
    ['cases{-2x+a&(x LEQ a)#x-5&(x>a)}', '{−2x+a (x≤a); x−5 (x>a)}'],
    ['matrix{1&2#3&4}', '[1, 2; 3, 4]'],
    ['pmatrix{a&b#c&d}', '(a, b; c, d)'],
    ['dmatrix{a&b#c&d}', '|a, b; c, d|'],
    [' = left[ pile{`#`} 1 over 4 x`^4 + 2 over 3 x`^3 - kx right]_0^2', '=[1/4 x⁴+2/3 x³−kx]₀²'],
    ['h(x)=x LEFT { -(x+2)-3 RIGHT }', 'h(x)=x{−(x+2)−3}'],
    ['LEFT | x RIGHT |', '|x|'],
    ['n CHOOSE r', 'C(n, r)'],
    ['R _{2} = {BOX{```` {sqrt {3}} over {3} ````}}', 'R₂=[√3/3]'],
    // Plain text runs
    ['평점 = 입찰가격평가 배점한도 TIMES LEFT ( {최저입찰가격} over {당해입찰가격} RIGHT )', '평점=입찰가격평가 배점한도×(최저입찰가격/당해입찰가격)'],
    ['a _{n} 이````홀수인````경우', 'aₙ 이 홀수인 경우'],
    ['"hello world" + 1', 'hello world+1'],
    ['dx', 'dx'],
    ['unknowncmd + 1', 'unknowncmd+1'],
    ['g_coll', 'g_(coll)'],
    ['', ''],
  ];

  it.each(cases)('%s → %s', (script, expected) => {
    expect(equationToText(script)).toBe(expected);
  });

  it('never throws on malformed scripts', () => {
    for (const script of ['{{{', '}}}', 'over over', 'LEFT ( a', 'RIGHT )', 'x ^', '_', 'sqrt', 'cases{', 'matrix', 'root of']) {
      expect(() => equationToText(script)).not.toThrow();
      expect(() => equationToRuns(script)).not.toThrow();
    }
  });

  it('falls back to the placeholder past the depth cap', () => {
    expect(equationToText('{'.repeat(500) + 'x' + '}'.repeat(500))).toMatch(/^\[수식: /);
  });

  it('falls back to the placeholder for oversized scripts', () => {
    const script = 'x+'.repeat(MAX_EQUATION_SCRIPT_LENGTH);
    expect(equationToText(script)).toBe(equationPlaceholder(script));
  });

  it('keeps long OVER chains bounded', () => {
    expect(() => equationToText(Array(2000).fill('1').join(' over '))).not.toThrow();
  });
});

describe('equationToRuns', () => {
  it('splits top-level scripts into styled runs', () => {
    expect(equationToRuns('sum _{k=1} ^{n} a_k')).toEqual([
      { text: '∑' },
      { text: 'k=1', script: 'sub' },
      { text: 'n', script: 'sup' },
      { text: ' a' },
      { text: 'k', script: 'sub' },
    ]);
  });

  it('linearizes nested scripts inside a script run', () => {
    expect(equationToRuns('x^{a_n}')).toEqual([{ text: 'x' }, { text: 'aₙ', script: 'sup' }]);
  });

  it('returns no runs for an empty script', () => {
    expect(equationToRuns('  ')).toEqual([]);
  });
});

describe('equationPlaceholder', () => {
  it('compacts whitespace', () => {
    expect(equationPlaceholder(' {a}\n over  {b} ')).toBe('[수식: {a} over {b}]');
    expect(equationPlaceholder('  ')).toBe('[수식]');
  });
});
