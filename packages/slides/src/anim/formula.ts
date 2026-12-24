/**
 * The formulas animations carry (`<p:tav fmla>`, `<p:strVal>`): the operators,
 * functions and constants of ECMA-376 19.5.1 over an object's place and size.
 * They come from the file, so they are parsed here, never evaluated as code.
 */

/** Centre and size of an object, in fractions of the slide. */
export interface Place {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Node = (at: Place, value: number) => number;

/** PowerPoint's own are under 100 characters. */
const MAX_LENGTH = 1000;
const MAX_DEPTH = 32;
const MAX_CACHED = 500;

const TOKEN = /\s*(?:(\d+\.?\d*(?:e[-+]?\d+)?|\.\d+(?:e[-+]?\d+)?)|(#?[a-z][a-z_0-9]*)|([-+*/^%(),$]))/iy;

const FUNCTIONS = new Map<string, { arity: number; of: (a: number, b: number) => number }>([
  ['abs', { arity: 1, of: Math.abs }],
  ['acos', { arity: 1, of: Math.acos }],
  ['asin', { arity: 1, of: Math.asin }],
  ['atan', { arity: 1, of: Math.atan }],
  ['ceil', { arity: 1, of: Math.ceil }],
  ['cos', { arity: 1, of: Math.cos }],
  ['cosh', { arity: 1, of: Math.cosh }],
  ['deg', { arity: 1, of: (a) => (a * 180) / Math.PI }],
  ['exp', { arity: 1, of: Math.exp }],
  ['floor', { arity: 1, of: Math.floor }],
  ['ln', { arity: 1, of: Math.log }],
  ['max', { arity: 2, of: Math.max }],
  ['min', { arity: 2, of: Math.min }],
  ['rad', { arity: 1, of: (a) => (a * Math.PI) / 180 }],
  ['sin', { arity: 1, of: Math.sin }],
  ['sinh', { arity: 1, of: Math.sinh }],
  ['sqrt', { arity: 1, of: Math.sqrt }],
  ['tan', { arity: 1, of: Math.tan }],
  ['tanh', { arity: 1, of: Math.tanh }],
]);

const NAMES = new Map<string, Node>([
  ['pi', () => Math.PI],
  ['e', () => Math.E],
  ['ppt_x', (at) => at.x],
  ['ppt_y', (at) => at.y],
  ['ppt_w', (at) => at.w],
  ['ppt_h', (at) => at.h],
]);

const BINARY = new Map<string, { level: number; of: (a: number, b: number) => number }>([
  ['+', { level: 1, of: (a, b) => a + b }],
  ['-', { level: 1, of: (a, b) => a - b }],
  ['*', { level: 2, of: (a, b) => a * b }],
  ['/', { level: 2, of: (a, b) => a / b }],
  ['%', { level: 2, of: (a, b) => a % b }],
  ['^', { level: 3, of: (a, b) => a ** b }],
]);

function tokenize(source: string): string[] | undefined {
  const out: string[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < source.length) {
    if (!source.slice(TOKEN.lastIndex).trim()) break;
    const m = TOKEN.exec(source);
    if (!m) return undefined;
    out.push((m[1] ?? m[2] ?? m[3]).toLowerCase());
  }
  return out;
}

/** A number in [0, 1) that is the same for the same formula on every frame. */
function noise(source: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < source.length; i++) h = Math.imul(h ^ source.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}

function parse(source: string): Node | undefined {
  if (source.length > MAX_LENGTH) return undefined;
  const tokens = tokenize(source);
  if (!tokens?.length) return undefined;
  let i = 0;
  const fail = Symbol('syntax');
  const take = (token: string): void => {
    if (tokens[i++] !== token) throw fail;
  };

  const primary = (depth: number): Node => {
    if (depth > MAX_DEPTH) throw fail;
    const token = tokens[i++];
    if (token === undefined) throw fail;
    if (token === '-') {
      // `-a^b` is `-(a^b)`.
      const of = binary(3, depth + 1);
      return (at, v) => -of(at, v);
    }
    if (token === '+') return binary(3, depth + 1);
    if (token === '$') return (_, v) => v;
    if (token === '(') {
      const inner = binary(1, depth + 1);
      take(')');
      return inner;
    }
    const number = Number(token);
    if (Number.isFinite(number)) return () => number;
    if (tokens[i] !== '(') {
      const name = NAMES.get(token.replace(/^#/, ''));
      if (!name) throw fail;
      return name;
    }
    take('(');
    const a = binary(1, depth + 1);
    if (token === 'rand') {
      take(')');
      const share = noise(source, i);
      return (at, v) => a(at, v) * share;
    }
    const fn = FUNCTIONS.get(token);
    if (!fn) throw fail;
    let b = a;
    if (fn.arity === 2) {
      take(',');
      b = binary(1, depth + 1);
    }
    take(')');
    return fn.arity === 1 ? (at, v) => fn.of(a(at, v), 0) : (at, v) => fn.of(a(at, v), b(at, v));
  };

  const binary = (level: number, depth: number): Node => {
    let left = primary(depth);
    for (;;) {
      const op = BINARY.get(tokens[i] ?? '');
      if (!op || op.level < level) return left;
      i++;
      const [a, b] = [left, binary(op.level + 1, depth + 1)];
      left = (at, v) => op.of(a(at, v), b(at, v));
    }
  };

  try {
    const root = binary(1, 0);
    return i === tokens.length ? root : undefined;
  } catch (error) {
    if (error === fail) return undefined;
    throw error;
  }
}

const cache = new Map<string, Node | undefined>();

function compiled(source: string): Node | undefined {
  if (cache.has(source)) return cache.get(source);
  if (cache.size >= MAX_CACHED) cache.clear();
  const node = parse(source);
  cache.set(source, node);
  return node;
}

/** Whether `source` is a formula we can work out. */
export function isFormula(source: string): boolean {
  return compiled(source) !== undefined;
}

/**
 * `source` for an object at `at`; `value` stands for `$`. `undefined` for what
 * is no formula or has no finite result.
 */
export function evaluateFormula(source: string, at: Place, value = 0): number | undefined {
  const result = compiled(source)?.(at, value);
  return result !== undefined && Number.isFinite(result) ? result : undefined;
}
