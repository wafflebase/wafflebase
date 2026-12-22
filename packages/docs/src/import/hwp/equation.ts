/**
 * Hancom equation script (`eqed` / `hp:equation`) → linear Unicode text.
 *
 * The Docs model has no math type, so an equation becomes the text a person
 * would type: `{2} over {3}` → `2/3`, `sqrt {x+1}` → `√(x+1)`, `a _{n}` → a
 * subscript `n`, Greek names → Greek letters, `LEQ` → `≤`. Scripts come back
 * as runs so the mapper can style top-level super/subscripts; nested ones
 * use Unicode script letters (`²`, `ₙ`) or `^(…)` / `_(…)`.
 *
 * The token rules (glued-keyword splitting, unbraced script operands) and
 * the symbol tables are ported from rhwp (MIT),
 * `src/renderer/equation/{tokenizer,symbols,dispatch}.rs`. Layout and
 * rendering are not ported. The parser is a small recursive descent with a
 * depth cap; scripts over `MAX_EQUATION_SCRIPT_LENGTH` or anything that trips
 * a guard fall back to `equationPlaceholder`. Never throws.
 */

export interface EquationRun {
  text: string;
  script?: 'sup' | 'sub';
}

/** Longer scripts are not parsed (hostile-input bound). */
export const MAX_EQUATION_SCRIPT_LENGTH = 4096;
const MAX_DEPTH = 48;

/** Compact fallback when a script cannot be converted. */
export function equationPlaceholder(script: string): string {
  const compact = script.replace(/\s+/g, ' ').trim();
  return compact ? `[수식: ${compact}]` : '[수식]';
}

/** Linear runs for an equation script; top-level scripts are separate runs. */
export function equationToRuns(script: string): EquationRun[] {
  return convert(script, false);
}

/** One plain string (scripts as Unicode or `^(…)` / `_(…)`). */
export function equationToText(script: string): string {
  return convert(script, true)
    .map((r) => r.text)
    .join('');
}

class TooDeep extends Error {}

function convert(script: string, linear: boolean): EquationRun[] {
  if (script.length > MAX_EQUATION_SCRIPT_LENGTH) return [{ text: equationPlaceholder(script) }];
  try {
    const parser = new Parser(tokenize(script));
    const node = parser.parseTop();
    const runs = finish(render(node, linear, 0).segs);
    return runs.length > 0 ? runs : [];
  } catch {
    return [{ text: equationPlaceholder(script) }];
  }
}

// ---------------------------------------------------------------------------
// Symbol tables — ported from rhwp (MIT), src/renderer/equation/symbols.rs.
// ---------------------------------------------------------------------------

const GREEK_LOWER: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ϵ',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', omicron: 'ο', pi: 'π', varpi: 'ϖ',
  rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ',
  phi: 'φ', varphi: 'ϕ', chi: 'χ', psi: 'ψ', omega: 'ω',
};

const GREEK_UPPER: Record<string, string> = {
  Alpha: 'Α', Beta: 'Β', Gamma: 'Γ', Delta: 'Δ', Epsilon: 'Ε', Zeta: 'Ζ',
  Eta: 'Η', Theta: 'Θ', Iota: 'Ι', Kappa: 'Κ', Lambda: 'Λ', Mu: 'Μ', Nu: 'Ν',
  Xi: 'Ξ', Omicron: 'Ο', Pi: 'Π', Rho: 'Ρ', Sigma: 'Σ', Tau: 'Τ',
  Upsilon: 'Υ', varupsilon: 'ϒ', Phi: 'Φ', Chi: 'Χ', Psi: 'Ψ', Omega: 'Ω',
};

// Spacing commands map to a plain space: the output is linear text.
const SPECIAL_SYMBOLS: Record<string, string> = {
  INF: '∞', ALEPH: 'ℵ', HBAR: 'ℏ', IMATH: 'ı', JMATH: 'ȷ', ELL: 'ℓ',
  LITER: 'ℓ', WP: '℘', IMAG: 'ℑ', image: 'ℑ', REIMAGE: 'ℜ', ANGSTROM: 'Å',
  MHO: '℧', OHM: 'Ω', CDOTS: '⋯', LDOTS: '…', VDOTS: '⋮', DDOTS: '⋱',
  DOTS: '…', QUAD: ' ', QQUAD: ' ', THINSPACE: ' ', MEDSPACE: ' ',
  THICKSPACE: ' ', NEGSPACE: '', ENSPACE: ' ', TRIANGLE: '△', TRIANGLED: '▽',
  ANGLE: '∠', MSANGLE: '∡', SANGLE: '∢', RTANGLE: '⊾', BOT: '⊥', TOP: '⊤',
  LAPLACE: 'ℒ', CENTIGRADE: '℃', FAHRENHEIT: '℉', DEG: '°', prime: '′',
  PRIME: '′', LSLANT: '/', RSLANT: '\\', ATT: '@', HUND: '‰', THOU: '‱',
  WELL: '♯', BASE: '△', BENZENE: '⌬',
};

const OPERATORS: Record<string, string> = {
  TIMES: '×', DIV: '÷', DIVDE: '÷', DIVIDE: '÷', PLUSMINUS: '±', MINUSPLUS: '∓',
  CDOT: '·', CIRC: '∘', BULLET: '∙', AST: '∗', STAR: '★', DSUM: '⊞',
  NEQ: '≠', LE: '≤', LEQ: '≤', GE: '≥', GEQ: '≥', LLL: '⋘', GGG: '⋙',
  APPROX: '≈', SIM: '∼', SIMEQ: '≃', CONG: '≅', EQUIV: '≡', ASYMP: '≍',
  DOTEQ: '≐', PROPTO: '∝', UNION: '∪', SMALLUNION: '∪', CUP: '∪', INTER: '∩',
  SMALLINTER: '∩', CAP: '∩', SUBSET: '⊂', SUPERSET: '⊃', SUBSETEQ: '⊆',
  SUPSETEQ: '⊇', SQSUBSET: '⊏', SQSUPSET: '⊐', SQSUBSETEQ: '⊑',
  SQSUPSETEQ: '⊒', IN: '∈', NOTIN: '∉', OWNS: '∋', NI: '∋', PREC: '≺',
  SUCC: '≻', FORALL: '∀', EXIST: '∃', LNOT: '¬', WEDGE: '∧', LAND: '∧',
  VEE: '∨', LOR: '∨', XOR: '⊻', PARTIAL: '∂', EMPTYSET: '∅', THEREFORE: '∴',
  BECAUSE: '∵', IDENTICAL: '∷', VDASH: '⊢', HLEFT: '⊣', MODELS: '⊨',
  DAGGER: '†', DDAGGER: '‡', BIGCIRC: '○', DIAMOND: '◇', ISO: '⋄',
  ne: '≠', neq: '≠', le: '≤', leq: '≤', ge: '≥', geq: '≥', ll: '≪', gg: '≫',
  approx: '≈', sim: '∼', simeq: '≃', cong: '≅', equiv: '≡', propto: '∝',
  subset: '⊂', supset: '⊃', subseteq: '⊆', supseteq: '⊇', in: '∈',
  notin: '∉', ni: '∋', forall: '∀', exists: '∃', nexists: '∄', lnot: '¬',
  neg: '¬', wedge: '∧', land: '∧', vee: '∨', lor: '∨', nabla: '∇',
  partial: '∂', emptyset: '∅', infty: '∞', aleph: 'ℵ', therefore: '∴',
  because: '∵', cdot: '·', times: '×', div: '÷', cup: '∪', cap: '∩',
  vdash: '⊢', models: '⊨', oplus: '⊕', otimes: '⊗', dagger: '†',
  ddagger: '‡', star: '★', circ: '∘', perp: '⊥',
  // Not in rhwp's table (Hancom spells it PLUSMINUS or +-), but common.
  pm: '±', mp: '∓',
};

const BIG_OPERATORS: Record<string, string> = {
  INT: '∫', INTEGRAL: '∫', SMALLINT: '∫', DINT: '∬', TINT: '∭', OINT: '∮',
  SMALLOINT: '∮', ODINT: '∯', OTINT: '∰', SUM: '∑', SMALLSUM: 'Σ', PROD: '∏',
  SMALLPROD: '∏', COPROD: '∐', SMCOPROD: '∐', AMALG: '∐', BIGCUP: '⋃',
  BIGCAP: '⋂', SQCUP: '⊔', BIGSQCUP: '⊔', SQCAP: '⊓', BIGSQCAP: '⊓',
  UPLUS: '⊎', BIGUPLUS: '⊎', BIGWEDGE: '⋀', BIGVEE: '⋁', OPLUS: '⊕',
  BIGOPLUS: '⊕', OTIMES: '⊗', BIGOTIMES: '⊗', ODOT: '⊙', BIGODOT: '⊙',
  OMINUS: '⊖', BIGOMINUS: '⊖', ODIV: '⊘', BIGODIV: '⊘', OSLASH: '⊘',
  sum: '∑', prod: '∏', coprod: '∐', bigcup: '⋃', bigcap: '⋂', bigwedge: '⋀',
  bigvee: '⋁', bigoplus: '⊕', bigotimes: '⊗', int: '∫', iint: '∬',
  iiint: '∭', oint: '∮',
};

const ARROWS: Record<string, string> = {
  larrow: '←', rarrow: '→', uparrow: '↑', downarrow: '↓', lrarrow: '↔',
  udarrow: '↕', LARROW: '⇐', RARROW: '⇒', UPARROW: '⇑', DOWNARROW: '⇓',
  LRARROW: '⇔', UDARROW: '⇕', nwarrow: '↖', nearrow: '↗', swarrow: '↙',
  searrow: '↘', NWARROW: '↖', NEARROW: '↗', SWARROW: '↙', SEARROW: '↘',
  mapsto: '↦', hookleft: '↩', hookright: '↪', longrightarrow: '⟶',
  longleftarrow: '⟵', Longrightarrow: '⟹', Longleftarrow: '⟸',
  longmapsto: '⟼', leftarrow: '←', rightarrow: '→', to: '→', gets: '←',
  Leftarrow: '⇐', Rightarrow: '⇒', implies: '⇒', iff: '⇔',
  leftrightarrow: '↔', Leftrightarrow: '⇔', vert: '|', VERT: '‖', Vert: '‖',
};

const BRACKETS: Record<string, string> = {
  LBRACE: '{', RBRACE: '}', LCEIL: '⌈', RCEIL: '⌉', LFLOOR: '⌊', RFLOOR: '⌋',
  langle: '⟨', rangle: '⟩', LANGLE: '⟨', RANGLE: '⟩', lbrace: '{',
  rbrace: '}', lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋', lvert: '|',
  rvert: '|', lVert: '‖', rVert: '‖',
};

const FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'coth', 'log', 'ln', 'lg', 'exp', 'det', 'dim',
  'ker', 'hom', 'arg', 'deg', 'gcd', 'lcm', 'max', 'min', 'mod', 'sup', 'inf',
  'lim', 'limsup', 'liminf', 'Pr',
]);

type DecoKind =
  | 'box' | 'hat' | 'check' | 'tilde' | 'acute' | 'grave' | 'dot' | 'ddot'
  | 'bar' | 'vec' | 'dyad' | 'under' | 'arch' | 'underline' | 'overline' | 'not';

const DECORATIONS: Record<string, DecoKind> = {
  box: 'box', hat: 'hat', check: 'check', tilde: 'tilde', acute: 'acute',
  grave: 'grave', dot: 'dot', ddot: 'ddot', bar: 'bar', vec: 'vec',
  dyad: 'dyad', under: 'under', arch: 'arch', UNDERLINE: 'underline',
  OVERLINE: 'overline', NOT: 'not', underline: 'underline',
  overline: 'overline', not: 'not', widehat: 'hat', widetilde: 'tilde',
  overrightarrow: 'vec', overleftarrow: 'vec', overbrace: 'arch',
  underbrace: 'under',
};

const FONT_STYLES = new Set([
  'rm', 'it', 'bold', 'mathrm', 'mathit', 'mathbf', 'mathbb', 'mathcal',
  'mathfrak', 'mathsf', 'mathtt', 'textbf', 'textrm', 'textit',
]);

const STRUCTURE_COMMANDS = new Set([
  'OVER', 'ATOP', 'SQRT', 'ROOT', 'FRAC', 'DFRAC', 'TFRAC', 'TEXT', 'BEGIN',
  'END', 'LEFT', 'RIGHT', 'BIGG', 'OPERATORNAME', 'PHANTOM', 'VPHANTOM',
  'HPHANTOM', 'OVERSET', 'UNDERSET', 'STACKREL', 'QUAD', 'QQUAD', 'THINSPACE',
  'MEDSPACE', 'THICKSPACE', 'NEGSPACE', 'ENSPACE', 'MATRIX', 'PMATRIX',
  'BMATRIX', 'DMATRIX', 'VMATRIX', 'SMALLMATRIX', 'CASES', 'PILE', 'LPILE',
  'RPILE', 'CHOOSE', 'BINOM', 'LIM', 'REL', 'BUILDREL', 'LADDER', 'SLADDER',
  'LONGDIV', 'COLOR', 'SUP', 'SUB', 'LSUB', 'LSUP',
]);

const RELATION_OR_BINARY = new Set([
  '=', ':', '<', '>', '≤', '≥', '≠', '≈', '≡', '∼', '∝', '⊂', '⊃', '⊆', '⊇',
  '⊥', '⊤', '∥', '⫽', '+', '-', '−', '±', '∓', '×', '÷', '∙', '⋅', '∴', '∵',
]);

const SYMBOL_TABLES = [GREEK_LOWER, GREEK_UPPER, SPECIAL_SYMBOLS, OPERATORS, BIG_OPERATORS, ARROWS, BRACKETS];
const MAX_SYMBOL_NAME_LEN = Math.max(...SYMBOL_TABLES.flatMap((t) => Object.keys(t).map((k) => k.length)));

function own<T>(table: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}

function isUpperAscii(s: string): boolean {
  return /^[A-Z]+$/.test(s);
}

/** Command → symbol; case rules ported from rhwp `lookup_symbol`. */
function lookupSymbol(cmd: string): string | undefined {
  if (cmd !== 'MINUSPLUS' && cmd.toUpperCase() === 'MINUSPLUS') return undefined;
  for (const table of SYMBOL_TABLES) {
    const hit = own(table, cmd);
    if (hit !== undefined) return hit;
  }
  if (isUpperAscii(cmd)) {
    for (const [name, sym] of Object.entries(GREEK_UPPER)) {
      if (/^[A-Z]/.test(name) && name.toUpperCase() === cmd) return sym;
    }
  }
  const upper = cmd.toUpperCase();
  if (upper !== cmd) {
    for (const table of [SPECIAL_SYMBOLS, OPERATORS, BIG_OPERATORS, BRACKETS]) {
      const hit = own(table, upper);
      if (hit !== undefined) return hit;
    }
  }
  return undefined;
}

function lookupDecoration(cmd: string): DecoKind | undefined {
  return (
    (Object.prototype.hasOwnProperty.call(DECORATIONS, cmd) ? DECORATIONS[cmd] : undefined) ??
    (Object.prototype.hasOwnProperty.call(DECORATIONS, cmd.toLowerCase())
      ? DECORATIONS[cmd.toLowerCase()]
      : undefined)
  );
}

function isFontStyle(cmd: string): boolean {
  return FONT_STYLES.has(cmd) || FONT_STYLES.has(cmd.toLowerCase());
}

function isEqKeyword(s: string): boolean {
  const lower = s.toLowerCase();
  return (
    FUNCTIONS.has(s) ||
    FUNCTIONS.has(lower) ||
    lookupSymbol(s) !== undefined ||
    lookupDecoration(s) !== undefined ||
    isFontStyle(s) ||
    STRUCTURE_COMMANDS.has(s.toUpperCase())
  );
}

// Keywords safe to split off a glued identifier (`tanx`, `barAB`, `LEQb`).
const GLUE_SAFE = new Set([
  'sinh', 'cosh', 'tanh', 'coth', 'sech', 'csch', 'sin', 'cos', 'tan', 'sec',
  'csc', 'cot', 'min', 'overrightarrow', 'overleftarrow', 'widehat',
  'widetilde', 'overline', 'underline', 'bar', 'vec', 'dyad', 'hat', 'tilde',
  'dot', 'ddot', 'acute', 'grave', 'check', 'breve', 'leq', 'geq', 'neq',
  'triangle', 'angle', 'cap', 'cup', 'cdots', 'ldots', 'vdots', 'ddots',
]);
const GLUE_MAX = Math.max(MAX_SYMBOL_NAME_LEN, ...[...GLUE_SAFE].map((k) => k.length));

function isGreekCommand(cmd: string): boolean {
  const sym = lookupSymbol(cmd);
  return sym !== undefined && sym.length === 1 && sym >= '\u0370' && sym <= '\u03ff';
}

function isGlueSafe(s: string): boolean {
  return GLUE_SAFE.has(s.toLowerCase()) || isGreekCommand(s);
}

function longestKeywordPrefix(value: string): number | undefined {
  if (value.length < 3 || isEqKeyword(value)) return undefined;
  for (let k = Math.min(value.length - 1, GLUE_MAX); k >= 2; k--) {
    if (isGlueSafe(value.slice(0, k))) return k;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Tokenizer — rules ported from rhwp (MIT), src/renderer/equation/tokenizer.rs
// (document-script mode).
// ---------------------------------------------------------------------------

type TokType =
  | 'cmd' | 'num' | 'sym' | 'text' | 'quoted' | 'lbrace' | 'rbrace' | 'lparen'
  | 'rparen' | 'lbracket' | 'rbracket' | 'sub' | 'sup' | 'ws';

interface Token {
  type: TokType;
  value: string;
  /** Plain whitespace preceded this token. */
  space: boolean;
}

const isAlnum = (c: string | undefined): boolean => c !== undefined && /^[A-Za-z0-9]$/.test(c);
const isDigit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';
const isAlpha = (c: string | undefined): boolean => c !== undefined && /^[A-Za-z]$/.test(c);

function tokenize(script: string): Token[] {
  const chars = [...script];
  const tokens: Token[] = [];
  let pos = 0;
  const at = (kw: string): boolean => chars.slice(pos, pos + kw.length).join('') === kw;
  const atCi = (kw: string): boolean =>
    chars.slice(pos, pos + kw.length).join('').toLowerCase() === kw.toLowerCase();

  const readCommand = (): string => {
    const start = pos;
    for (const name of ['OVERLINE', 'UNDERLINE', 'OVER', 'UNDER', 'ATOP']) {
      if (at(name) || at(name.toLowerCase())) {
        pos += name.length;
        return name === 'UNDER' ? 'UNDERLINE' : chars.slice(start, pos).join('');
      }
    }
    for (const kw of ['over', 'atop']) {
      if (atCi(kw)) {
        const after = chars[pos + kw.length];
        let split = isDigit(after);
        if (!split && isAlpha(after)) {
          let j = kw.length;
          while (isAlnum(chars[pos + j])) j++;
          split = j - kw.length <= 2;
        }
        if (split) {
          pos += kw.length;
          return chars.slice(start, pos).join('');
        }
      }
    }
    for (const kw of ['bold', 'it', 'rm', 'times', 'sim', 'TIMES', 'SIM', 'RM', 'IT', 'BOLD']) {
      const hit = at(kw) || ((kw === 'bold' || kw === 'it' || kw === 'rm') && atCi(kw));
      if (hit && isAlnum(chars[pos + kw.length])) {
        pos += kw.length;
        return chars.slice(start, pos).join('');
      }
    }
    for (const kw of ['root', 'sqrt', 'ROOT', 'SQRT', 'GEQ', 'LEQ', 'GE', 'LE']) {
      if (at(kw) && isDigit(chars[pos + kw.length])) {
        pos += kw.length;
        return kw;
      }
    }
    if (atCi('cdot') && isDigit(chars[pos + 4])) {
      pos += 4;
      return chars.slice(start, pos).join('');
    }
    for (const kw of ['prime', 'PRIME']) {
      if (at(kw) && isAlnum(chars[pos + kw.length])) {
        pos += kw.length;
        return kw;
      }
    }
    let value = '';
    while (isAlnum(chars[pos])) value += chars[pos++];
    if (!value.toUpperCase().startsWith('COLOR')) {
      for (const name of ['LCOL', 'RCOL', 'COL']) {
        if (value.length > name.length && value.slice(0, name.length).toUpperCase() === name) {
          pos = start + name.length;
          return value.slice(0, name.length);
        }
      }
    }
    if (value.length > 5 && value.slice(-5).toLowerCase() === 'right') {
      const prefix = value.slice(0, -5);
      let j = pos;
      while (chars[j] !== undefined && /\s/.test(chars[j])) j++;
      if (')]}|'.includes(chars[j] ?? 'x') && isGreekCommand(prefix)) {
        pos = start + prefix.length;
        return prefix;
      }
    }
    const k = longestKeywordPrefix(value);
    if (k !== undefined) {
      pos = start + k;
      return value.slice(0, k);
    }
    return value;
  };

  while (pos < chars.length) {
    const before = pos;
    while (pos < chars.length && /[ \t\r\n]/.test(chars[pos])) pos++;
    if (pos >= chars.length) break;
    const space = pos > before;
    const push = (type: TokType, value: string): void => {
      tokens.push({ type, value, space });
    };
    const ch = chars[pos];
    const next = chars[pos + 1] ?? '';
    const third = chars[pos + 2] ?? '';

    if ('~`#&'.includes(ch)) {
      pos++;
      push('ws', ch);
      continue;
    }
    const single: Record<string, TokType> = {
      '{': 'lbrace', '}': 'rbrace', '(': 'lparen', ')': 'rparen', '[': 'lbracket',
      ']': 'rbracket', _: 'sub', '^': 'sup',
    };
    if (single[ch]) {
      pos++;
      push(single[ch], ch);
      continue;
    }
    if (ch === '"') {
      pos++;
      let value = '';
      while (pos < chars.length && chars[pos] !== '"') value += chars[pos++];
      pos++;
      push('quoted', value);
      continue;
    }
    if (ch === '\\') {
      if (next === '\\') {
        pos += 2;
        push('ws', '#');
        continue;
      }
      if (',:;!'.includes(next) && next !== '') {
        pos += 2;
        push('ws', next === '!' ? '`' : '~');
        continue;
      }
      if (next === '{' || next === '}') {
        pos += 2;
        push('text', next);
        continue;
      }
      if (next === '|') {
        pos += 2;
        push('sym', '|');
        continue;
      }
      if (next === '#') {
        pos += 2;
        push('ws', '#');
        continue;
      }
      if (isAlpha(next)) {
        // `\name`: treat as the bare command (LaTeX `\frac`, legacy `\CDOT`).
        pos++;
        push('cmd', readCommand());
        continue;
      }
    }
    if ((ch === '+' && next === '-') || (ch === '-' && next === '+')) {
      pos += 2;
      push('sym', ch === '+' ? '±' : '∓');
      continue;
    }
    if ((ch === '<' || ch === '>') && next === ch && third === ch) {
      pos += 3;
      push('sym', ch + ch + ch);
      continue;
    }
    const two = ch + next;
    if (['->', '<-', '<=', '>=', '!=', '==', '<<', '>>'].includes(two)) {
      pos += 2;
      push('sym', two);
      continue;
    }
    if ("+-*/=<>!|:,.'".includes(ch)) {
      pos++;
      push('sym', ch);
      continue;
    }
    if (isDigit(ch)) {
      let value = '';
      while (isDigit(chars[pos])) value += chars[pos++];
      if (chars[pos] === '.' && isDigit(chars[pos + 1])) {
        value += chars[pos++];
        while (isDigit(chars[pos])) value += chars[pos++];
      }
      push('num', value);
      continue;
    }
    if (isAlpha(ch)) {
      push('cmd', readCommand());
      continue;
    }
    if (ch === '\uE04D') {
      pos++;
      push('sym', '|');
      continue;
    }
    if (ch.charCodeAt(0) > 0x7f && RELATION_OR_BINARY.has(ch)) {
      pos++;
      push('sym', ch);
      continue;
    }
    if (ch.charCodeAt(0) > 0x7f) {
      let value = '';
      while (
        pos < chars.length &&
        chars[pos].charCodeAt(0) > 0x7f &&
        !RELATION_OR_BINARY.has(chars[pos]) &&
        chars[pos] !== '\uE04D'
      ) {
        value += chars[pos++];
      }
      push('text', value);
      continue;
    }
    pos++;
    push('text', ch);
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

type TextKind = 'atom' | 'func' | 'bigop' | 'word' | 'space';
type TableStyle = 'matrix' | 'pmatrix' | 'dmatrix' | 'cases' | 'pile' | 'ladder';

type Node =
  | { t: 'text'; s: string; k: TextKind; sp?: boolean }
  | { t: 'row'; items: Node[] }
  | { t: 'group'; body: Node }
  | { t: 'paren'; l: string; r: string; body: Node }
  | { t: 'frac'; num: Node; den: Node }
  | { t: 'binom'; top: Node; bottom: Node }
  | { t: 'sqrt'; index?: Node; body: Node }
  | { t: 'scripts'; base: Node; sub?: Node; sup?: Node; lsub?: Node; lsup?: Node }
  | { t: 'deco'; kind: DecoKind; body: Node }
  | { t: 'table'; style: TableStyle; rows: Node[][] }
  | { t: 'newline' };

const EMPTY: Node = { t: 'text', s: '', k: 'atom' };

const SYMBOL_TEXT: Record<string, string> = {
  '-': '−', '->': '→', '<-': '←', '<=': '≤', '>=': '≥', '!=': '≠', '==': '≡',
  '<<': '≪', '>>': '≫', '<<<': '⋘', '>>>': '⋙', "'": '′',
};

const TABLE_COMMANDS: Record<string, TableStyle> = {
  MATRIX: 'matrix', BMATRIX: 'matrix', SMALLMATRIX: 'matrix', PMATRIX: 'pmatrix',
  DMATRIX: 'dmatrix', VMATRIX: 'dmatrix', CASES: 'cases', PILE: 'pile',
  LPILE: 'pile', RPILE: 'pile', EQALIGN: 'pile', COL: 'pile', LCOL: 'pile',
  RCOL: 'pile', LADDER: 'ladder', SLADDER: 'ladder',
};

const INTEGRALS = new Set(['INT', 'INTEGRAL', 'SMALLINT', 'DINT', 'TINT', 'OINT', 'SMALLOINT', 'ODINT', 'OTINT']);

class Parser {
  private pos = 0;
  private depth = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(offset = 0): Token | undefined {
    return this.tokens[this.pos + offset];
  }

  private isCmd(tok: Token | undefined, ...names: string[]): boolean {
    return tok?.type === 'cmd' && names.includes(tok.value.toUpperCase());
  }

  private isWs(tok: Token | undefined, value: string): boolean {
    return tok?.type === 'ws' && tok.value === value;
  }

  private enter(): void {
    if (++this.depth > MAX_DEPTH) throw new TooDeep();
  }

  parseTop(): Node {
    const items: Node[] = [];
    while (this.pos < this.tokens.length) {
      items.push(this.parseRow());
      // A stray `}` or `RIGHT` at the top level: skip it.
      if (this.pos < this.tokens.length) this.pos++;
    }
    return items.length === 1 ? items[0] : { t: 'row', items };
  }

  /** Elements up to `}`, `RIGHT`, the end, or `stop`; folds infix OVER/ATOP/CHOOSE. */
  private parseRow(stop?: (tok: Token) => boolean): Node {
    this.enter();
    const items: Node[] = [];
    for (;;) {
      const tok = this.peek();
      if (!tok || tok.type === 'rbrace' || this.isCmd(tok, 'RIGHT') || (stop && stop(tok))) break;
      if (this.isCmd(tok, 'OVER', 'ATOP', 'CHOOSE')) {
        this.pos++;
        const top = items.pop() ?? EMPTY;
        const bottom = this.atRowEnd(stop) ? EMPTY : this.parseElement();
        items.push(
          this.isCmd(tok, 'CHOOSE') ? { t: 'binom', top, bottom } : { t: 'frac', num: top, den: bottom },
        );
        continue;
      }
      const before = this.pos;
      items.push(this.parseElement());
      if (this.pos === before) this.pos++;
    }
    this.depth--;
    return { t: 'row', items };
  }

  private atRowEnd(stop?: (tok: Token) => boolean): boolean {
    const tok = this.peek();
    return !tok || tok.type === 'rbrace' || this.isCmd(tok, 'RIGHT') || (!!stop && stop(tok));
  }

  private parseElement(): Node {
    this.enter();
    const node = this.parseScripts(this.parseOperand());
    this.depth--;
    return node;
  }

  /** One unit without trailing scripts. Does not consume `}`, `RIGHT`, `_`, `^`. */
  private parseOperand(): Node {
    const tok = this.peek();
    if (!tok) return EMPTY;
    this.enter();
    try {
      switch (tok.type) {
        case 'lbrace': {
          this.pos++;
          const body = this.parseRow();
          if (this.peek()?.type === 'rbrace') this.pos++;
          return { t: 'group', body };
        }
        case 'lparen': {
          this.pos++;
          const body = this.parseRow((x) => x.type === 'rparen');
          let r = '';
          if (this.peek()?.type === 'rparen') {
            this.pos++;
            r = ')';
          }
          return { t: 'paren', l: '(', r, body };
        }
        case 'num':
          this.pos++;
          return { t: 'text', s: tok.value, k: 'atom', sp: tok.space };
        case 'text':
        case 'quoted': {
          // A backtick (quarter space) between words reads as a space too.
          const sp = tok.space || this.isWs(this.tokens[this.pos - 1], '`');
          this.pos++;
          return { t: 'text', s: tok.value, k: 'word', sp };
        }
        case 'sym':
          this.pos++;
          return { t: 'text', s: SYMBOL_TEXT[tok.value] ?? tok.value, k: 'atom' };
        case 'ws':
          this.pos++;
          if (tok.value === '~') return { t: 'text', s: ' ', k: 'space' };
          if (tok.value === '#') return { t: 'newline' };
          return EMPTY;
        case 'lbracket':
        case 'rbracket':
        case 'rparen':
          this.pos++;
          return { t: 'text', s: tok.value, k: 'atom' };
        case 'cmd':
          if (this.isCmd(tok, 'RIGHT') || this.isScriptCmd(tok)) return EMPTY;
          this.pos++;
          return this.parseCommand(tok);
        default:
          return EMPTY;
      }
    } finally {
      this.depth--;
    }
  }

  private isScriptCmd(tok: Token | undefined): boolean {
    return this.isCmd(tok, 'SUB', 'SUP', 'LSUB', 'LSUP');
  }

  private parseCommand(tok: Token): Node {
    const name = tok.value;
    const upper = name.toUpperCase();
    switch (upper) {
      case 'OVER':
      case 'ATOP':
      case 'CHOOSE':
        return EMPTY;
      case 'FRAC':
      case 'DFRAC':
      case 'TFRAC': {
        const num = this.parseOperand();
        return { t: 'frac', num, den: this.parseOperand() };
      }
      case 'BINOM': {
        const top = this.parseOperand();
        return { t: 'binom', top, bottom: this.parseOperand() };
      }
      case 'TEXT':
      case 'OPERATORNAME':
      case 'BIGG':
        return this.parseOperand();
      case 'PHANTOM':
      case 'VPHANTOM':
      case 'HPHANTOM':
        this.parseOperand();
        return { t: 'text', s: ' ', k: 'space' };
      case 'BEGIN':
      case 'END':
        this.parseOperand();
        return EMPTY;
      case 'OVERSET':
      case 'STACKREL':
      case 'UNDERSET': {
        const mark = this.parseOperand();
        const base = this.parseOperand();
        return upper === 'UNDERSET' ? { t: 'scripts', base, sub: mark } : { t: 'scripts', base, sup: mark };
      }
      case 'REL':
      case 'BUILDREL': {
        const base = this.parseOperand();
        const sup = this.parseOperand();
        const sub = this.peek()?.type === 'lbrace' ? this.parseOperand() : undefined;
        return { t: 'scripts', base, sup, sub };
      }
      case 'COLOR':
        this.parseOperand();
        return this.parseOperand();
      case 'SQRT':
      case 'ROOT':
        return this.parseRoot();
      case 'LEFT':
        return this.parseLeftRight();
    }
    if (name === 'lim' || name === 'Lim') return { t: 'text', s: name, k: 'bigop' };
    if (INTEGRALS.has(upper)) return { t: 'text', s: BIG_OPERATORS[upper], k: 'bigop' };
    const big = own(BIG_OPERATORS, upper) ?? own(BIG_OPERATORS, name);
    if (big !== undefined) return { t: 'text', s: big, k: 'bigop' };
    const table = own(TABLE_COMMANDS, upper);
    if (table !== undefined && this.peek()?.type === 'lbrace') return this.parseTable(table);
    const deco = lookupDecoration(name);
    if (deco !== undefined) return { t: 'deco', kind: deco, body: this.parseOperand() };
    if (isFontStyle(name)) return EMPTY;
    const sym = lookupSymbol(name);
    if (sym !== undefined) return { t: 'text', s: sym, k: sym === ' ' ? 'space' : 'atom' };
    if (FUNCTIONS.has(name)) {
      const s = name === 'limsup' ? 'lim sup' : name === 'liminf' ? 'lim inf' : name;
      return { t: 'text', s, k: 'func' };
    }
    return { t: 'text', s: name, k: 'atom', sp: tok.space };
  }

  /** `sqrt x`, `root {3} of {x}`, `root 3 of x`, `sqrt (n) of x`. */
  private parseRoot(): Node {
    const first = this.parseOperand();
    if (this.isCmd(this.peek(), 'OF')) {
      this.pos++;
      return { t: 'sqrt', index: first, body: this.parseOperand() };
    }
    return { t: 'sqrt', body: first };
  }

  private readBracket(): string {
    const tok = this.peek();
    if (!tok) return '';
    switch (tok.type) {
      case 'lparen':
      case 'rparen':
      case 'lbracket':
      case 'rbracket':
      case 'lbrace':
      case 'rbrace':
        this.pos++;
        return tok.value;
      case 'sym':
        if (tok.value === '|' || tok.value === '.') {
          this.pos++;
          return tok.value === '.' ? '' : '|';
        }
        return '';
      case 'cmd': {
        const sym = lookupSymbol(tok.value);
        if (sym === undefined) return '';
        this.pos++;
        return sym;
      }
      default:
        return '';
    }
  }

  private parseLeftRight(): Node {
    const l = this.readBracket();
    const body = this.parseRow();
    let r = '';
    if (this.isCmd(this.peek(), 'RIGHT')) {
      this.pos++;
      r = this.readBracket();
    }
    return { t: 'paren', l, r, body };
  }

  private parseTable(style: TableStyle): Node {
    this.pos++; // {
    const stop = (tok: Token): boolean => this.isWs(tok, '&') || this.isWs(tok, '#');
    const rows: Node[][] = [];
    let cells: Node[] = [];
    for (;;) {
      cells.push(this.parseRow(stop));
      const tok = this.peek();
      if (!tok) break;
      this.pos++;
      if (tok.type === 'rbrace') break;
      if (this.isWs(tok, '#')) {
        rows.push(cells);
        cells = [];
      }
      // `&` starts the next cell; a stray RIGHT is skipped.
    }
    rows.push(cells);
    return { t: 'table', style, rows };
  }

  private parseScripts(base: Node): Node {
    let sub: Node | undefined;
    let sup: Node | undefined;
    let lsub: Node | undefined;
    let lsup: Node | undefined;
    for (;;) {
      let tok = this.peek();
      if (this.isWs(tok, '`')) {
        const next = this.peek(1);
        if (next?.type === 'sub' || next?.type === 'sup' || this.isScriptCmd(next)) {
          this.pos++;
          tok = next;
        }
      }
      const kind =
        tok?.type === 'sub' || this.isCmd(tok, 'SUB')
          ? 'sub'
          : tok?.type === 'sup' || this.isCmd(tok, 'SUP')
            ? 'sup'
            : this.isCmd(tok, 'LSUB')
              ? 'lsub'
              : this.isCmd(tok, 'LSUP')
                ? 'lsup'
                : undefined;
      if (!kind) break;
      if ((kind === 'sub' && sub) || (kind === 'sup' && sup) || (kind === 'lsub' && lsub) || (kind === 'lsup' && lsup)) break;
      this.pos++;
      const operand = this.parseScriptOperand(kind === 'sub' || kind === 'lsub' ? 'sub' : 'sup');
      if (kind === 'sub') sub = operand;
      else if (kind === 'sup') sup = operand;
      else if (kind === 'lsub') lsub = operand;
      else lsup = operand;
    }
    if (!sub && !sup && !lsub && !lsup) return base;
    return { t: 'scripts', base, sub, sup, lsub, lsup };
  }

  /** Braced group, or an unbraced run up to whitespace / a closer (rhwp rules). */
  private parseScriptOperand(kind: 'sub' | 'sup'): Node {
    if (this.peek()?.type === 'lbrace') return this.parseOperand();
    this.enter();
    const items: Node[] = [];
    for (;;) {
      const tok = this.peek();
      if (
        !tok ||
        tok.type === 'rbrace' ||
        tok.type === 'rbracket' ||
        tok.type === 'rparen' ||
        tok.type === 'ws' ||
        (items.length > 0 && (tok.space || tok.type === 'lbrace')) ||
        this.isCmd(tok, 'RIGHT', 'OVER', 'ATOP', 'CHOOSE')
      ) {
        break;
      }
      if (tok.type === 'sub' || tok.type === 'sup' || this.isScriptCmd(tok)) {
        const same = tok.type === kind || this.isCmd(tok, kind.toUpperCase());
        if (!same || items.length === 0) break;
        items.push(this.parseScripts(items.pop()!));
        continue;
      }
      const before = this.pos;
      items.push(this.parseOperand());
      if (this.pos === before) break;
    }
    this.depth--;
    return { t: 'row', items };
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

interface Seg {
  text: string;
  script?: 'sup' | 'sub';
}

type RKind = TextKind | 'frac' | 'other';

interface Rendered {
  segs: Seg[];
  kind: RKind;
  sp?: boolean;
}

const SUP_MAP: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷',
  '8': '⁸', '9': '⁹', '+': '⁺', '−': '⁻', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
  a: 'ᵃ', b: 'ᵇ', c: 'ᶜ', d: 'ᵈ', e: 'ᵉ', f: 'ᶠ', g: 'ᵍ', h: 'ʰ', i: 'ⁱ',
  j: 'ʲ', k: 'ᵏ', l: 'ˡ', m: 'ᵐ', n: 'ⁿ', o: 'ᵒ', p: 'ᵖ', r: 'ʳ', s: 'ˢ',
  t: 'ᵗ', u: 'ᵘ', v: 'ᵛ', w: 'ʷ', x: 'ˣ', y: 'ʸ', z: 'ᶻ', A: 'ᴬ', B: 'ᴮ',
  D: 'ᴰ', E: 'ᴱ', G: 'ᴳ', H: 'ᴴ', I: 'ᴵ', J: 'ᴶ', K: 'ᴷ', L: 'ᴸ', M: 'ᴹ',
  N: 'ᴺ', O: 'ᴼ', P: 'ᴾ', R: 'ᴿ', T: 'ᵀ', U: 'ᵁ', V: 'ⱽ', W: 'ᵂ',
  β: 'ᵝ', γ: 'ᵞ', δ: 'ᵟ', θ: 'ᶿ', φ: 'ᵠ', χ: 'ᵡ', '′': '′',
};

const SUB_MAP: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇',
  '8': '₈', '9': '₉', '+': '₊', '−': '₋', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  a: 'ₐ', e: 'ₑ', h: 'ₕ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ',
  o: 'ₒ', p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ', β: 'ᵦ',
  γ: 'ᵧ', ρ: 'ᵨ', φ: 'ᵩ', χ: 'ᵪ',
};

/** Combining marks: [one target, each of several targets or last only]. */
const DECO_MARKS: Partial<Record<DecoKind, { one: string; many: string; each: boolean }>> = {
  bar: { one: '\u0304', many: '\u0305', each: true },
  overline: { one: '\u0305', many: '\u0305', each: true },
  underline: { one: '\u0332', many: '\u0332', each: true },
  under: { one: '\u0332', many: '\u0332', each: true },
  not: { one: '\u0338', many: '\u0338', each: true },
  vec: { one: '\u20D7', many: '\u20D7', each: false },
  dyad: { one: '\u20E1', many: '\u20E1', each: false },
  hat: { one: '\u0302', many: '\u0302', each: false },
  tilde: { one: '\u0303', many: '\u0303', each: false },
  dot: { one: '\u0307', many: '\u0307', each: false },
  ddot: { one: '\u0308', many: '\u0308', each: false },
  check: { one: '\u030C', many: '\u030C', each: false },
  acute: { one: '\u0301', many: '\u0301', each: false },
  grave: { one: '\u0300', many: '\u0300', each: false },
  arch: { one: '\u0311', many: '\u0311', each: false },
};

const plain = (segs: Seg[]): string => segs.map((s) => s.text).join('');
const baseText = (segs: Seg[]): string =>
  segs
    .filter((s) => !s.script)
    .map((s) => s.text)
    .join('');

/** Whole string is one bracketed group: `(…)` or `[…]`. */
function isBracketed(t: string): boolean {
  const open = t[0];
  const close = open === '(' ? ')' : open === '[' ? ']' : undefined;
  if (!close || t[t.length - 1] !== close) return false;
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === open) depth++;
    else if (t[i] === close && --depth === 0) return i === t.length - 1;
  }
  return false;
}

/** Can stand next to `/` or a script without parentheses. */
function isAtomic(t: string): boolean {
  const s = t.trim().replace(/^[⁰¹²³⁴⁵⁶⁷⁸⁹]*[√∛∜]/u, '');
  return s === '' || /^[\p{L}\p{N}\p{M}.′°∞√∛∜]+$/u.test(s) || isBracketed(s);
}

function wrap(r: Rendered): Seg[] {
  return isAtomic(baseText(r.segs)) ? r.segs : [{ text: '(' }, ...r.segs, { text: ')' }];
}

function scriptText(content: string, kind: 'sup' | 'sub'): string {
  const map = kind === 'sup' ? SUP_MAP : SUB_MAP;
  const chars = [...content];
  if (chars.every((c) => map[c] !== undefined)) return chars.map((c) => map[c]).join('');
  const mark = kind === 'sup' ? '^' : '_';
  if (chars.length === 1 || isBracketed(content)) return mark + content;
  return `${mark}(${content})`;
}

function decorate(text: string, kind: DecoKind): string {
  if (kind === 'box') return text ? `[${text}]` : '□';
  const mark = DECO_MARKS[kind];
  if (!mark) return text;
  const chars = [...text];
  const targets = chars.map((c, i) => (/[\p{L}\p{N}]/u.test(c) ? i : -1)).filter((i) => i >= 0);
  if (targets.length === 0) return text;
  if (targets.length === 1) {
    chars[targets[0]] += mark.one;
  } else if (mark.each) {
    for (const i of targets) chars[i] += mark.many;
  } else {
    chars[targets[targets.length - 1]] += mark.many;
  }
  return chars.join('');
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const OPERAND_START = /[\p{L}\p{N}(√∛∜[{|]/u;

function firstChar(segs: Seg[]): string {
  return plain(segs).charAt(0);
}

function lastChar(segs: Seg[]): string {
  const t = plain(segs);
  return t.charAt(t.length - 1);
}

/** Space between neighbors where a reader needs one (`sin x`, `lim_(…) f`). */
function needsSpace(prev: Rendered, next: Rendered): boolean {
  const f = firstChar(next.segs);
  const l = lastChar(prev.segs);
  if (!f || !l || f === ' ' || l === ' ') return false;
  if (prev.kind === 'func') return LETTER_OR_DIGIT.test(f);
  if (prev.kind === 'bigop') return OPERAND_START.test(f);
  if (prev.kind === 'frac' && OPERAND_START.test(f)) return true;
  if (next.kind === 'frac' && /[\p{L}\p{N})]/u.test(l)) return true;
  if (next.sp && (prev.kind === 'word' || next.kind === 'word')) {
    return LETTER_OR_DIGIT.test(f) && LETTER_OR_DIGIT.test(l);
  }
  return false;
}

function joinRendered(parts: Rendered[]): Seg[] {
  const out: Seg[] = [];
  let prev: Rendered | undefined;
  for (const part of parts) {
    if (plain(part.segs) === '') continue;
    if (prev && needsSpace(prev, part)) out.push({ text: ' ' });
    out.push(...part.segs);
    prev = part;
  }
  return out;
}

function render(node: Node, linear: boolean, depth: number): Rendered {
  if (depth > MAX_DEPTH * 2) throw new TooDeep();
  const sub = (n: Node): Rendered => render(n, linear, depth + 1);
  switch (node.t) {
    case 'text':
      return { segs: node.s ? [{ text: node.s }] : [], kind: node.k, sp: node.sp };
    case 'newline':
      return { segs: [], kind: 'other' };
    case 'row': {
      const lines: Node[][] = [[]];
      for (const item of node.items) {
        if (item.t === 'newline') lines.push([]);
        else lines[lines.length - 1].push(item);
      }
      const rendered = lines
        .map((items) => {
          const parts = items.map(sub);
          const segs = joinRendered(parts);
          return { segs, parts };
        })
        .filter((l) => plain(l.segs).trim() !== '');
      if (rendered.length === 1 && rendered[0].parts.filter((p) => plain(p.segs) !== '').length === 1) {
        // A single item keeps its kind (so `{sin} x` or `lim` spacing survives).
        const only = rendered[0].parts.find((p) => plain(p.segs) !== '')!;
        return only;
      }
      const segs: Seg[] = [];
      rendered.forEach((l, i) => {
        if (i > 0) segs.push({ text: '; ' });
        segs.push(...l.segs);
      });
      return { segs, kind: 'other' };
    }
    case 'group':
      return sub(node.body);
    case 'paren': {
      const body = sub(node.body);
      return { segs: [{ text: node.l }, ...body.segs, { text: node.r }], kind: 'other' };
    }
    case 'frac': {
      const num = sub(node.num);
      const den = sub(node.den);
      return { segs: [...wrap(num), { text: '/' }, ...wrap(den)], kind: 'frac' };
    }
    case 'binom': {
      const top = sub(node.top);
      const bottom = sub(node.bottom);
      return { segs: [{ text: 'C(' }, ...top.segs, { text: ', ' }, ...bottom.segs, { text: ')' }], kind: 'other' };
    }
    case 'sqrt': {
      const index = node.index ? plain(render(node.index, true, depth + 1).segs).trim() : '';
      let radical: string;
      if (index === '' || index === '2') radical = '√';
      else if (index === '3') radical = '∛';
      else if (index === '4') radical = '∜';
      else radical = scriptText(index, 'sup') + '√';
      const body = sub(node.body);
      return { segs: [{ text: radical }, ...wrap(body)], kind: 'other' };
    }
    case 'scripts': {
      const base = sub(node.base);
      const grouped = node.base.t === 'group' || node.base.t === 'frac' || node.base.t === 'row';
      const baseSegs = grouped && plain(base.segs) !== '' ? wrap(base) : base.segs;
      const script = (n: Node | undefined, kind: 'sup' | 'sub'): Seg[] => {
        if (!n) return [];
        const content = plain(render(n, true, depth + 1).segs).replace(/\s+/g, ' ').trim();
        if (!content) return [];
        return linear ? [{ text: scriptText(content, kind) }] : [{ text: content, script: kind }];
      };
      const segs = [
        ...script(node.lsup, 'sup'),
        ...script(node.lsub, 'sub'),
        ...baseSegs,
        ...script(node.sub, 'sub'),
        ...script(node.sup, 'sup'),
      ];
      const kind: RKind = base.kind === 'func' || base.kind === 'bigop' ? base.kind : 'other';
      return { segs, kind, sp: base.sp };
    }
    case 'deco': {
      const body = plain(render(node.body, true, depth + 1).segs).trim();
      return { segs: [{ text: decorate(body, node.kind) }], kind: 'atom' };
    }
    case 'table':
      return renderTable(node.style, node.rows, sub);
  }
}

function renderTable(style: TableStyle, rows: Node[][], sub: (n: Node) => Rendered): Rendered {
  const [open, close, cellSep] =
    style === 'matrix'
      ? ['[', ']', ', ']
      : style === 'pmatrix'
        ? ['(', ')', ', ']
        : style === 'dmatrix'
          ? ['|', '|', ', ']
          : style === 'cases'
            ? ['{', '}', ' ']
            : style === 'ladder'
              ? ['', '', ' ']
              : ['', '', ''];
  const keepEmptyCells = style === 'matrix' || style === 'pmatrix' || style === 'dmatrix';
  const lines: Seg[][] = [];
  for (const row of rows) {
    const cells = row.map((c) => trimSegs(sub(c).segs)).filter((c) => keepEmptyCells || plain(c) !== '');
    if (cells.every((c) => plain(c) === '')) continue;
    const line: Seg[] = [];
    cells.forEach((c, i) => {
      if (i > 0 && cellSep) line.push({ text: cellSep });
      line.push(...c);
    });
    lines.push(line);
  }
  const segs: Seg[] = [];
  if (open) segs.push({ text: open });
  lines.forEach((l, i) => {
    if (i > 0) segs.push({ text: '; ' });
    segs.push(...l);
  });
  if (close) segs.push({ text: close });
  return { segs, kind: 'other' };
}

function trimSegs(segs: Seg[]): Seg[] {
  const out = segs.map((s) => ({ ...s }));
  while (out.length > 0 && !out[0].script && out[0].text.trim() === '') out.shift();
  while (out.length > 0 && !out[out.length - 1].script && out[out.length - 1].text.trim() === '') out.pop();
  if (out.length > 0 && !out[0].script) out[0].text = out[0].text.trimStart();
  if (out.length > 0 && !out[out.length - 1].script) out[out.length - 1].text = out[out.length - 1].text.trimEnd();
  return out;
}

/** Merge same-kind runs, collapse whitespace, trim. */
function finish(segs: Seg[]): EquationRun[] {
  const out: EquationRun[] = [];
  for (const seg of segs) {
    if (!seg.text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.script === seg.script) prev.text += seg.text;
    else out.push(seg.script ? { text: seg.text, script: seg.script } : { text: seg.text });
  }
  for (let i = 0; i < out.length; i++) {
    const run = out[i];
    if (run.script) continue;
    run.text = run.text.replace(/\s+/g, ' ');
    if (i === 0) run.text = run.text.trimStart();
    if (i === out.length - 1) run.text = run.text.trimEnd();
  }
  return out.filter((r) => r.text !== '');
}
