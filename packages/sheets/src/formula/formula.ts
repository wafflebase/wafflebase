import { CharStreams, CommonTokenStream } from 'antlr4ts';
import { ANTLRErrorListener } from 'antlr4ts/ANTLRErrorListener';
import { Token as AntlrToken } from 'antlr4ts/Token';
import { ParseTree } from 'antlr4ts/tree/ParseTree';
import { FormulaLexer } from '../../antlr/FormulaLexer';
import { FormulaVisitor } from '../../antlr/FormulaVisitor';
import {
  AddSubContext,
  ArgsContext,
  ArrayLiteralContext,
  BooleanContext,
  CallContext,
  ComparisonContext,
  ConcatContext,
  FormulaParser,
  FunctionContext,
  IdentifierContext,
  MulDivContext,
  NumberContext,
  ParenthesesContext,
  PercentContext,
  PowContext,
  ReferenceContext,
  StrContext,
  UnarySignContext,
} from '../../antlr/FormulaParser';
import { FunctionMap } from './functions';
import { findFunction, isValidArity } from './function-catalog';
import { Grid, Range, Reference } from '../model/core/types';
import { NumberArgs, StringArgs } from './arguments';
import {
  isSrng,
  parseRef,
  parseRange,
  isCrossSheetRef,
  isUnboundedRange,
  resolveRange,
  parseCrossSheetRef,
  stripAbsoluteMarkers,
  toCanonicalReference,
  toSrefs,
  toSrng,
} from '../model/core/coordinates';

/**
 * `Token` represents a token in the formula.
 */
export type Token = {
  type: string;
  start: number;
  stop: number;
  text: string;
};

type FormulaSyntaxError = {
  message: string;
  line: number;
  charPositionInLine: number;
};

type ParsedExpression = {
  tree: ParseTree;
  syntaxErrors: FormulaSyntaxError[];
  parser: FormulaParser;
};

function createSyntaxErrorListener<TSymbol>(
  syntaxErrors: FormulaSyntaxError[],
): ANTLRErrorListener<TSymbol> {
  return {
    syntaxError: (
      _recognizer,
      _offendingSymbol,
      line,
      charPositionInLine,
      msg,
    ) => {
      syntaxErrors.push({ message: msg, line, charPositionInLine });
    },
  };
}

export const EMPTY_SENTINEL = 'zEmptyArg__';

/**
 * `preprocessEmptyArgs` replaces empty argument positions (e.g. `,,` or `(,`
 * or `,)`) with a sentinel function call so the parser can handle them.
 */
function preprocessEmptyArgs(body: string): string {
  let result = '';
  let inString = false;
  let inSheetName = false;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];

    // A quoted sheet name may hold any of the characters handled below.
    if (ch === "'" && !inString) inSheetName = !inSheetName;
    if (inSheetName) {
      result += ch;
      continue;
    }

    if (ch === '"') {
      if (inString && i + 1 < body.length && body[i + 1] === '"') {
        result += '""';
        i++;
        continue;
      }
      inString = !inString;
      result += ch;
      continue;
    }

    if (inString) {
      result += ch;
      continue;
    }

    if (ch === '(') {
      result += ch;
      // Empty first arg: ( followed by , (but NOT by ) which is empty call)
      let j = i + 1;
      while (j < body.length && body[j] === ' ') j++;
      if (j < body.length && body[j] === ',') {
        result += EMPTY_SENTINEL + '()';
      }
    } else if (ch === ',') {
      result += ch;
      // Empty middle/last arg: , followed by , or )
      let j = i + 1;
      while (j < body.length && body[j] === ' ') j++;
      if (j < body.length && (body[j] === ',' || body[j] === ')')) {
        result += EMPTY_SENTINEL + '()';
      }
    } else {
      result += ch;
    }
  }

  return result;
}

function parseExpression(formula: string): ParsedExpression | undefined {
  const stream = CharStreams.fromString(preprocessEmptyArgs(formula.slice(1)));
  const lexer = new FormulaLexer(stream);
  const tokens = new CommonTokenStream(lexer);
  const parser = new FormulaParser(tokens);
  const syntaxErrors: FormulaSyntaxError[] = [];

  lexer.removeErrorListeners();
  parser.removeErrorListeners();
  lexer.addErrorListener(createSyntaxErrorListener<number>(syntaxErrors));
  parser.addErrorListener(createSyntaxErrorListener<AntlrToken>(syntaxErrors));

  try {
    const tree = parser.expr();
    if (parser.inputStream.LA(1) !== FormulaParser.EOF) {
      syntaxErrors.push({
        message: 'unexpected trailing tokens',
        line: 0,
        charPositionInLine: 0,
      });
    }
    return { tree, syntaxErrors, parser };
  } catch {
    return undefined;
  }
}

function hasSyntaxErrors(parsed: ParsedExpression): boolean {
  return parsed.syntaxErrors.length > 0 || parsed.parser.numberOfSyntaxErrors > 0;
}

function isOnlyMissingClosingParenAtEof(
  syntaxErrors: FormulaSyntaxError[],
): boolean {
  return (
    syntaxErrors.length > 0 &&
    syntaxErrors.every((error) =>
      error.message.includes("missing ')' at '<EOF>'"),
    )
  );
}

function countUnclosedLeftParens(formula: string): number {
  const stream = CharStreams.fromString(formula.slice(1));
  const lexer = new FormulaLexer(stream);
  const tokens = new CommonTokenStream(lexer);
  lexer.removeErrorListeners();
  tokens.fill();

  let openParens = 0;
  for (const token of tokens.getTokens()) {
    if (token.type === FormulaLexer.T__0) {
      openParens += 1;
      continue;
    }
    if (token.type === FormulaLexer.T__1 && openParens > 0) {
      openParens -= 1;
    }
  }

  return openParens;
}

/**
 * `parseFormula` returns the parse tree of a formula, or undefined when it has
 * a syntax error. An empty argument appears as a call of `EMPTY_SENTINEL`.
 */
export function parseFormula(formula: string): ParseTree | undefined {
  const parsed = parseExpression(formula);
  return parsed && !hasSyntaxErrors(parsed) ? parsed.tree : undefined;
}

/**
 * `normalizeFormulaOnCommit` auto-fixes safe, incomplete formulas on commit.
 * Currently it appends missing trailing `)` when syntax errors are only
 * `missing ')' at '<EOF>'`.
 */
export function normalizeFormulaOnCommit(formula: string): string {
  if (!formula.startsWith('=')) {
    return formula;
  }

  const parsed = parseExpression(formula);
  if (!parsed) {
    return formula;
  }
  if (!hasSyntaxErrors(parsed)) {
    return formula;
  }
  if (!isOnlyMissingClosingParenAtEof(parsed.syntaxErrors)) {
    return formula;
  }

  const missingClosingParens = countUnclosedLeftParens(formula);
  if (missingClosingParens <= 0) {
    return formula;
  }

  const candidate = formula + ')'.repeat(missingClosingParens);
  const reparsed = parseExpression(candidate);
  if (!reparsed || hasSyntaxErrors(reparsed)) {
    return formula;
  }

  return candidate;
}

/**
 * `extractReferences` returns references in the expression.
 */
export function extractReferences(formula: string): Set<Reference> {
  const stream = CharStreams.fromString(formula.slice(1));
  const lexer = new FormulaLexer(stream);
  const tokens = new CommonTokenStream(lexer);
  lexer.removeErrorListeners();
  tokens.fill();

  const references = new Set<Reference>();
  for (const token of tokens.getTokens()) {
    if (token.type === FormulaParser.REFERENCE) {
      references.add(toCanonicalReference(token.text!));
    }
  }

  return references;
}

/**
 * `codePointToUtf16Offsets` builds a mapping from code-point index to UTF-16
 * index.  `offsets[i]` is the UTF-16 position of the i-th code point.
 * `offsets[codePointCount]` equals `str.length` (a sentinel past the end).
 *
 * ANTLR4-ts `CharStreams.fromString` uses Unicode code points for token
 * indices, while JavaScript string methods use UTF-16 code units.  Characters
 * outside the BMP (e.g. emoji) are 1 code point but 2 UTF-16 code units,
 * causing the two index systems to diverge.
 */
function codePointToUtf16Offsets(str: string): number[] {
  const offsets: number[] = [];
  let u16 = 0;
  for (const ch of str) {
    offsets.push(u16);
    u16 += ch.length; // 1 for BMP, 2 for supplementary
  }
  offsets.push(u16); // sentinel
  return offsets;
}

/**
 * `extractTokens` returns tokens in the expression.
 */
export function extractTokens(formula: string): Array<Token> {
  const body = formula.slice(1); // skip '='
  const stream = CharStreams.fromString(body);
  const lexer = new FormulaLexer(stream);
  const tokenStream = new CommonTokenStream(lexer);
  lexer.removeErrorListeners();
  tokenStream.fill();

  // ANTLR token indices are code-point based; JS slice is UTF-16 based.
  // Build a mapping so gap-filling and returned start/stop use UTF-16.
  const cpOff = codePointToUtf16Offsets(body);

  const tokens: Array<Token> = [];
  for (const token of tokenStream.getTokens()) {
    if (token.type == FormulaLexer.EOF) {
      continue;
    }

    tokens.push({
      type: lexer.vocabulary.getSymbolicName(token.type) || 'STRING',
      start: cpOff[token.startIndex],
      stop: cpOff[token.stopIndex + 1] - 1,
      text: token.text!,
    });
  }

  const filledTokens: Array<Token> = [];
  let currToken: Token | undefined;
  for (const token of tokens) {
    if (!currToken && token.start > 0) {
      // Leading gap: space(s) between '=' and the first token
      filledTokens.push({
        type: 'STRING',
        start: 0,
        stop: token.start - 1,
        text: body.slice(0, token.start),
      });
    } else if (currToken && currToken.stop + 1 !== token.start) {
      filledTokens.push({
        type: 'STRING',
        start: currToken.stop + 1,
        stop: token.start - 1,
        text: body.slice(currToken.stop + 1, token.start),
      });
    }
    filledTokens.push(token);

    currToken = token;
  }

  if (currToken && currToken.stop + 1 < body.length) {
    filledTokens.push({
      type: 'STRING',
      start: currToken.stop + 1,
      stop: body.length - 1,
      text: body.slice(currToken.stop + 1),
    });
  }

  return filledTokens;
}

/**
 * `expandUnboundedRanges` rewrites whole-column (`A:A`), whole-row (`1:1`), and
 * open-ended (`A1:B`) range references into concrete bounded ranges clamped to
 * the given data `bounds` (the sheet's used extent). This lets the rest of the
 * pipeline — reference extraction, grid fetching, and evaluation — treat them
 * as ordinary ranges. Formulas without any unbounded reference are returned
 * unchanged.
 *
 * `bounds` is `undefined` for an empty sheet, in which case unbounded ranges
 * collapse to the top-left cell (`A1`) so they still evaluate (e.g. to `0`).
 *
 * Cross-sheet unbounded refs (`Sheet2!A:A`) are left untouched — the caller
 * only knows the local sheet's bounds.
 */
export function expandUnboundedRanges(
  formula: string,
  bounds: Range | undefined,
): string {
  // Fast path: an unbounded range always contains ':', so a colon-free formula
  // (the common case) never needs rewriting and skips tokenization entirely.
  if (!formula.startsWith('=') || !formula.includes(':')) {
    return formula;
  }

  const tokens = extractTokens(formula);
  const shouldExpand = (token: Token): boolean =>
    token.type === 'REFERENCE' &&
    !isCrossSheetRef(token.text) &&
    isUnboundedRange(token.text);

  if (!tokens.some(shouldExpand)) {
    return formula;
  }

  const resolved: Range = bounds ?? [
    { r: 1, c: 1 },
    { r: 1, c: 1 },
  ];

  let body = '';
  for (const token of tokens) {
    if (shouldExpand(token)) {
      try {
        body += toSrng(resolveRange(token.text.toUpperCase(), resolved));
        continue;
      } catch {
        // Fall through to the original text on any parse failure.
      }
    }
    body += token.text;
  }

  return '=' + body;
}

/**
 * `extractFormulaRanges` returns ranges referenced in the formula expression.
 * Each REFERENCE token is parsed into a Range (single refs become collapsed ranges).
 */
export function extractFormulaRanges(
  formula: string,
  bounds?: Range,
): Array<{ text: string; range: Range }> {
  const tokens = extractTokens(formula);
  const results: Array<{ text: string; range: Range }> = [];

  for (const token of tokens) {
    if (token.type !== 'REFERENCE') continue;

    try {
      const text = token.text.toUpperCase();
      // Skip cross-sheet refs — highlighting them locally doesn't make sense
      if (isCrossSheetRef(text)) continue;

      if (text.includes(':')) {
        // A:A / 1:1 / A1:B can't be parsed by the strict parseRange; resolve
        // them against the grid `bounds`, or skip when no bounds are given.
        if (isUnboundedRange(text)) {
          if (bounds) {
            results.push({ text, range: resolveRange(text, bounds) });
          }
        } else {
          results.push({ text, range: parseRange(text) });
        }
      } else {
        const ref = parseRef(text);
        results.push({ text, range: [ref, ref] });
      }
    } catch {
      // Skip invalid references
    }
  }

  return results;
}

/**
 * `isReferenceInsertPosition` returns true when the cursor is at a position
 * in a formula where a cell reference can be inserted (e.g., after `=`, `(`,
 * `,`, or an operator). Also returns true if the cursor is within an existing
 * REFERENCE token (for replacement).
 *
 * @param formula - The full formula string including the leading `=`
 * @param cursorPos - The cursor position in the full formula string
 */
export function isReferenceInsertPosition(
  formula: string,
  cursorPos: number,
): boolean {
  if (!formula.startsWith('=')) return false;
  if (cursorPos <= 0) return false;

  // Cursor right after `=`
  if (cursorPos === 1) return true;

  const tokens = extractTokens(formula);

  // Check if cursor is within an existing REFERENCE token (for replacement)
  for (const token of tokens) {
    // Token positions are relative to post-`=` string, so add 1 for full string
    const tokenStart = token.start + 1;
    const tokenEnd = token.stop + 2; // stop is inclusive, +1 for post-`=` offset
    if (
      token.type === 'REFERENCE' &&
      cursorPos >= tokenStart &&
      cursorPos <= tokenEnd
    ) {
      return true;
    }
  }

  // Find the character before the cursor, skipping whitespace
  const beforeCursor = formula.slice(0, cursorPos);
  const trimmed = beforeCursor.trimEnd();
  if (trimmed.length === 0) return false;

  const lastChar = trimmed[trimmed.length - 1];
  const insertChars = new Set([
    '=',
    '(',
    ',',
    '+',
    '-',
    '*',
    '/',
    '<',
    '>',
    ':',
    '&',
  ]);
  return insertChars.has(lastChar);
}

/**
 * `findReferenceTokenAtCursor` returns the REFERENCE token at the given cursor
 * position, with start/end positions in the full formula string, or undefined
 * if the cursor is not on a reference.
 *
 * @param formula - The full formula string including the leading `=`
 * @param cursorPos - The cursor position in the full formula string
 */
export function findReferenceTokenAtCursor(
  formula: string,
  cursorPos: number,
): { start: number; end: number; text: string } | undefined {
  if (!formula.startsWith('=')) return undefined;

  const tokens = extractTokens(formula);
  for (const token of tokens) {
    if (token.type !== 'REFERENCE') continue;

    // Token positions are relative to post-`=` string, so add 1 for full string
    const tokenStart = token.start + 1;
    const tokenEnd = token.stop + 2; // stop is inclusive, +1 for offset
    if (cursorPos >= tokenStart && cursorPos <= tokenEnd) {
      return { start: tokenStart, end: tokenEnd, text: token.text };
    }
  }

  return undefined;
}

/**
 * `insertReference` puts `reference` into `formula` where a tapped or clicked
 * cell belongs: over `span` (what this gesture inserted before), else over
 * the reference the caret touches, else over the selection, else at the
 * caret. Returns the new text and the span the reference now occupies; the
 * caret goes to its `end`.
 */
export function insertReference(
  formula: string,
  selection: { start: number; end: number },
  reference: string,
  span?: { start: number; end: number } | null,
): { text: string; start: number; end: number } {
  const { start, end } =
    span ?? findReferenceTokenAtCursor(formula, selection.end) ?? selection;
  return {
    text: formula.slice(0, start) + reference + formula.slice(end),
    start,
    end: start + reference.length,
  };
}

/**
 * SpillResult carries a full 2-D string matrix for array-returning formulas
 * (e.g. MMULT, MINVERSE). The calculator writes each element to adjacent cells.
 */
export type SpillResult = {
  values: string[][];
  rows: number;
  cols: number;
};

function evalNodeToStr(node: EvalNode, grid?: Grid): string {
  if (node.t === 'ref') {
    if (isSrng(node.v)) return ErrValue.VALUE;
    if (grid) return grid.get(node.v)?.v || '';
  }
  if (node.t === 'empty') return '0';
  if (node.t === 'arr' || node.t === 'lambda') return ErrValue.VALUE;
  if (node.t === 'err') return node.v;
  if (node.t === 'bool') return node.v ? 'TRUE' : 'FALSE';
  return node.v.toString();
}

/**
 * `evaluateWithSpill` is like `evaluate` but returns a `SpillResult` instead
 * of a string when the formula produces a 2-D array (e.g. MMULT, MINVERSE).
 * The calculator is responsible for distributing spill cells.
 */
export function evaluateWithSpill(formula: string, grid?: Grid): string | SpillResult {
  try {
    const parsed = parseExpression(formula);
    if (!parsed || hasSyntaxErrors(parsed)) return ErrValue.ERROR;

    const evaluator = new Evaluator(grid);
    const node = evaluator.visit(parsed.tree);

    if (node.t === 'arr' && node.spill !== false) {
      return {
        values: node.v.map((row) => row.map((cell) => evalNodeToStr(cell, grid))),
        rows: node.rows,
        cols: node.cols,
      };
    }

    if (node.t === 'arr' && node.scalarSafe) {
      const topLeft = node.v[0]?.[0];
      if (!topLeft || topLeft.t === 'empty') return '0';
      return evalNodeToStr(topLeft, grid);
    }

    return evalNodeToStr(node, grid);
  } catch {
    return ErrValue.ERROR;
  }
}

/**
 * `evaluate` returns the result of the expression.
 */
export function evaluate(formula: string, grid?: Grid): string {
  try {
    const parsed = parseExpression(formula);
    if (!parsed || hasSyntaxErrors(parsed)) {
      return ErrValue.ERROR;
    }

    const evaluator = new Evaluator(grid);
    const node = evaluator.visit(parsed.tree);
    if (node.t === 'ref' && grid) {
      if (isSrng(node.v)) {
        return ErrValue.VALUE;
      }
      return grid.get(node.v)?.v || '';
    }

    if (node.t === 'empty') {
      return '0';
    }

    if (node.t === 'arr') {
      const topLeft = node.v[0]?.[0];
      if (!topLeft || topLeft.t === 'empty') return '0';
      if (topLeft.t === 'arr' || topLeft.t === 'lambda') return ErrValue.VALUE;
      if (topLeft.t === 'bool') return topLeft.v ? 'TRUE' : 'FALSE';
      return topLeft.v.toString();
    }

    if (node.t === 'lambda') {
      return ErrValue.ERROR;
    }

    if (node.t === 'bool') {
      return node.v ? 'TRUE' : 'FALSE';
    }

    return node.v.toString();
  } catch (e) {
    return ErrValue.ERROR;
  }
}

export type NumNode = { t: 'num'; v: number };
export type StrNode = { t: 'str'; v: string };
export type BoolNode = { t: 'bool'; v: boolean };
/**
 * Ordered error values. Array position is canonical: `ErrValues[i]` corresponds
 * to `ERROR.TYPE` code `i + 1` (1 = #NULL!, …, 8 = #ERROR!).
 */
export const ErrValues = [
  '#NULL!',
  '#DIV/0!',
  '#VALUE!',
  '#REF!',
  '#NAME?',
  '#NUM!',
  '#N/A',
  '#ERROR!',
] as const;

export type ErrValue = (typeof ErrValues)[number];

/**
 * Named accessors for `ErrValues`. Use these at call sites instead of raw
 * `'#…'` literals so renames surface through the type system.
 */
export const ErrValue = {
  NULL: ErrValues[0],
  DIV0: ErrValues[1],
  VALUE: ErrValues[2],
  REF: ErrValues[3],
  NAME: ErrValues[4],
  NUM: ErrValues[5],
  NA: ErrValues[6],
  ERROR: ErrValues[7],
} as const satisfies Record<string, ErrValue>;

/**
 * Returns the 1-based `ERROR.TYPE` code for an error value, or 0 if unknown.
 */
export function errValueCode(v: ErrValue): number {
  return ErrValues.indexOf(v) + 1;
}

export type ErrNode = {
  t: 'err';
  v: ErrValue;
};

/**
 * Pre-built frozen singletons for every `ErrValue`. Return these from
 * evaluators instead of re-allocating `{ t: 'err', v: ... }` object
 * literals at every call site. Shared identity is safe because consumers
 * only inspect `.t` and `.v`, never compare by reference; `Object.freeze`
 * prevents accidental mutation of a shared instance.
 *
 * Picking the right code when a new function needs to emit an error:
 *   - NULL:  Reserved for Excel's space-intersection operator; Wafflebase
 *            never emits this. Do not use in new code.
 *   - DIV0:  Division (or a division-like operation, e.g. MOD) by zero.
 *   - VALUE: Wrong argument type — e.g. arithmetic on non-numeric text,
 *            a range passed where a scalar is required, or a string that
 *            cannot be coerced.
 *   - REF:   Invalid cell reference — deleted cell, circular dependency,
 *            or reference out of the sheet bounds.
 *   - NAME:  Unrecognized function name or unresolved identifier / named
 *            range. Emitted by the evaluator, not usually by function
 *            bodies.
 *   - NUM:   Numeric domain violation — SQRT of a negative, LOG base ≤ 0,
 *            factorial of a negative, k outside PERMUT/COMBIN domain,
 *            out-of-range financial result, etc.
 *   - NA:    Value not available — lookup target not found, wrong argument
 *            count, or a required argument is missing/empty. Also the
 *            default fallback for unexpected shapes inside a function.
 *   - ERROR: Google Sheets catch-all for parse failures and generic
 *            evaluation errors. Prefer a more specific code when one
 *            applies.
 */
export const ErrNode = {
  NULL: Object.freeze({ t: 'err', v: ErrValue.NULL }) as ErrNode,
  DIV0: Object.freeze({ t: 'err', v: ErrValue.DIV0 }) as ErrNode,
  VALUE: Object.freeze({ t: 'err', v: ErrValue.VALUE }) as ErrNode,
  REF: Object.freeze({ t: 'err', v: ErrValue.REF }) as ErrNode,
  NAME: Object.freeze({ t: 'err', v: ErrValue.NAME }) as ErrNode,
  NUM: Object.freeze({ t: 'err', v: ErrValue.NUM }) as ErrNode,
  NA: Object.freeze({ t: 'err', v: ErrValue.NA }) as ErrNode,
  ERROR: Object.freeze({ t: 'err', v: ErrValue.ERROR }) as ErrNode,
} as const;

export function numNode(v: number): NumNode | ErrNode {
  if (!isFinite(v)) return ErrNode.NUM;
  return { t: 'num', v };
}

export type RefNode = { t: 'ref'; v: Reference };
export type EmptyNode = { t: 'empty' };
export type ArrNode = {
  t: 'arr';
  v: EvalNode[][];
  rows: number;
  cols: number;
  spill?: boolean;
  scalarSafe?: boolean;
};
export type LambdaNode = {
  t: 'lambda';
  params: string[];
  body: ParseTree;
  closureScope: Map<string, EvalNode>;
};

/**
 * `Result` represents the result of the evaluation.
 */
export type EvalNode =
  | NumNode
  | StrNode
  | BoolNode
  | RefNode
  | ErrNode
  | EmptyNode
  | ArrNode
  | LambdaNode;

type MatrixArray = {
  values: EvalNode[][];
  rows: number;
  cols: number;
  scalarSafe: boolean;
};

/**
 * `Evaluator` class evaluates the formula. The grammar of the formula is defined in
 * `antlr/Formula.g4` file.
 */
class Evaluator implements FormulaVisitor<EvalNode> {
  private grid: Grid | undefined;
  private scope = new Map<string, EvalNode>();

  constructor(grid?: Grid) {
    this.visit = this.visit.bind(this);
    this.grid = grid;
  }

  visitChildren(): EvalNode {
    throw new Error('Method not implemented.');
  }
  visitTerminal(): EvalNode {
    throw new Error('Method not implemented.');
  }
  visitErrorNode(): EvalNode {
    throw new Error('Method not implemented.');
  }
  visitFormula(): EvalNode {
    throw new Error('Method not implemented.');
  }
  visitExpr(): EvalNode {
    throw new Error('Method not implemented.');
  }
  visitArgs(): EvalNode {
    throw new Error('Method not implemented.');
  }

  visit(tree: ParseTree): EvalNode {
    return tree.accept(this);
  }

  visitFunction(ctx: FunctionContext): EvalNode {
    const name = ctx.FUNCNAME().text.toUpperCase();

    if (name === 'LET') return this.evalLet(ctx);
    if (name === 'LAMBDA') return this.evalLambda(ctx);

    if (FunctionMap.has(name)) {
      const info = findFunction(name);
      if (info) {
        const argsCtx = ctx.args();
        const argCount = argsCtx ? argsCtx.expr().length : 0;
        if (!isValidArity(info, argCount)) return ErrNode.NA;
      }
      const func = FunctionMap.get(name)!;
      return func(ctx, this.visit, this.grid);
    }

    const scopeVal = this.scope.get(name);
    if (scopeVal?.t === 'lambda') {
      return this.invokeLambda(scopeVal, ctx.args());
    }

    return ErrNode.NAME;
  }

  visitReference(ctx: ReferenceContext): EvalNode {
    if (!this.grid) {
      return ErrNode.REF;
    }

    // The grid is keyed by canonical srefs (`toSrefs`), so `$A$1` must look
    // up `A1`; the `$` markers only matter when a formula is moved or filled.
    return { t: 'ref', v: stripAbsoluteMarkers(toCanonicalReference(ctx.text)) };
  }

  visitParentheses(ctx: ParenthesesContext): EvalNode {
    return this.visit(ctx.expr());
  }

  visitNumber(ctx: NumberContext): EvalNode {
    return numNode(Number(ctx.text));
  }

  visitBoolean(ctx: BooleanContext): EvalNode {
    return {
      t: 'bool',
      v: ctx.text === 'TRUE' || ctx.text === 'true',
    };
  }

  visitAddSub(ctx: AddSubContext): EvalNode {
    const leftRaw = this.visit(ctx.expr(0));
    const rightRaw = this.visit(ctx.expr(1));
    const matrixResult = this.numericArrayBinary(leftRaw, rightRaw, ctx._op.type);
    if (matrixResult) return matrixResult;

    const left = NumberArgs.map(leftRaw, this.grid);
    if (left.t === 'err') {
      return left;
    }

    const right = NumberArgs.map(rightRaw, this.grid);
    if (right.t === 'err') {
      return right;
    }

    if (ctx._op.type === FormulaParser.ADD) {
      return numNode(left.v + right.v);
    }

    return numNode(left.v - right.v);
  }

  visitMulDiv(ctx: MulDivContext): EvalNode {
    const leftRaw = this.visit(ctx.expr(0));
    const rightRaw = this.visit(ctx.expr(1));
    const matrixResult = this.numericArrayBinary(leftRaw, rightRaw, ctx._op.type);
    if (matrixResult) return matrixResult;

    const left = NumberArgs.map(leftRaw, this.grid);
    if (left.t === 'err') {
      return left;
    }

    const right = NumberArgs.map(rightRaw, this.grid);
    if (right.t === 'err') {
      return right;
    }

    if (ctx._op.type === FormulaParser.MUL) {
      return numNode(left.v * right.v);
    }

    if (right.v === 0) {
      return ErrNode.DIV0;
    }

    return numNode(left.v / right.v);
  }

  visitPercent(ctx: PercentContext): EvalNode {
    // 1. Get the number that comes before the % sign
    const val = NumberArgs.map(this.visit(ctx.expr()), this.grid);

    // 2. If it's an error (like #VALUE!), just return the error
    if (val.t === 'err') {
      return val;
    }
    // 3. Divide by 100 and return the new number!
    return { t: 'num', v: val.v / 100 };
  }

  visitPow(ctx: PowContext): EvalNode {
    const left = NumberArgs.map(this.visit(ctx.expr(0)), this.grid);
    if (left.t === 'err') {
      return left;
    }

    const right = NumberArgs.map(this.visit(ctx.expr(1)), this.grid);
    if (right.t === 'err') {
      return right;
    }

    const result = Math.pow(left.v, right.v);
    if (!isFinite(result)) {
      return ErrNode.NUM;
    }
    return { t: 'num', v: result };
  }

  visitConcat(ctx: ConcatContext): EvalNode {
    const left = StringArgs.map(this.visit(ctx.expr(0)), this.grid);
    if (left.t === 'err') {
      return left;
    }

    const right = StringArgs.map(this.visit(ctx.expr(1)), this.grid);
    if (right.t === 'err') {
      return right;
    }

    return { t: 'str', v: left.v + right.v };
  }

  visitComparison(ctx: ComparisonContext): EvalNode {
    const leftRaw = this.visit(ctx.expr(0));
    const rightRaw = this.visit(ctx.expr(1));
    const matrixResult = this.comparisonArrayBinary(leftRaw, rightRaw, ctx._op.type);
    if (matrixResult) return matrixResult;

    const left = this.resolveValue(leftRaw);
    if (left.t === 'err') {
      return left;
    }

    const right = this.resolveValue(rightRaw);
    if (right.t === 'err') {
      return right;
    }

    return this.compareValues(left, right, ctx._op.type);
  }

  private compareValues(left: EvalNode, right: EvalNode, op: number): EvalNode {
    // Different types: EQ→false, NEQ→true, order: num < str < bool
    if (left.t !== right.t) {
      if (op === FormulaParser.EQ) return { t: 'bool', v: false };
      if (op === FormulaParser.NEQ) return { t: 'bool', v: true };

      const typeOrder = { num: 0, str: 1, bool: 2 };
      const diff =
        (typeOrder[left.t as keyof typeof typeOrder] ?? 0) -
        (typeOrder[right.t as keyof typeof typeOrder] ?? 0);
      return this.compareBool(op, diff);
    }

    // Same type comparison
    if (left.t === 'str' && right.t === 'str') {
      const cmp = left.v.localeCompare(right.v, undefined, {
        sensitivity: 'accent',
      });
      return this.compareBool(op, cmp);
    }

    if (left.t === 'bool' && right.t === 'bool') {
      const lv = left.v ? 1 : 0;
      const rv = right.v ? 1 : 0;
      return this.compareBool(op, lv - rv);
    }

    // Numbers (default)
    const lv = (left as NumNode).v;
    const rv = (right as NumNode).v;
    return this.compareBool(op, lv < rv ? -1 : lv > rv ? 1 : 0);
  }

  private numericArrayBinary(leftRaw: EvalNode, rightRaw: EvalNode, op: number): EvalNode | null {
    // Scalar-vs-matrix operations broadcast the scalar; matrix-vs-matrix requires exact shape.
    const leftMatrix = this.toMatrixArray(leftRaw);
    if (leftMatrix && 't' in leftMatrix) return leftMatrix;
    const rightMatrix = this.toMatrixArray(rightRaw);
    if (rightMatrix && 't' in rightMatrix) return rightMatrix;
    if (!leftMatrix && !rightMatrix) return null;

    const rows = leftMatrix?.rows ?? rightMatrix!.rows;
    const cols = leftMatrix?.cols ?? rightMatrix!.cols;
    if (leftMatrix && rightMatrix && (leftMatrix.rows !== rightMatrix.rows || leftMatrix.cols !== rightMatrix.cols)) {
      return ErrNode.VALUE;
    }

    const leftScalar = leftMatrix ? null : NumberArgs.map(leftRaw, this.grid);
    if (leftScalar?.t === 'err') return leftScalar;
    const rightScalar = rightMatrix ? null : NumberArgs.map(rightRaw, this.grid);
    if (rightScalar?.t === 'err') return rightScalar;

    const result: EvalNode[][] = [];
    for (let row = 0; row < rows; row++) {
      const resultRow: EvalNode[] = [];
      for (let col = 0; col < cols; col++) {
        const leftNode = leftMatrix ? NumberArgs.map(leftMatrix.values[row]?.[col] ?? { t: 'empty' }, this.grid) : leftScalar!;
        if (leftNode.t === 'err') return leftNode;
        const rightNode = rightMatrix ? NumberArgs.map(rightMatrix.values[row]?.[col] ?? { t: 'empty' }, this.grid) : rightScalar!;
        if (rightNode.t === 'err') return rightNode;

        if (op === FormulaParser.ADD) {
          resultRow.push({ t: 'num', v: leftNode.v + rightNode.v });
        } else if (op === FormulaParser.SUB) {
          resultRow.push({ t: 'num', v: leftNode.v - rightNode.v });
        } else if (op === FormulaParser.MUL) {
          resultRow.push({ t: 'num', v: leftNode.v * rightNode.v });
        } else {
          if (rightNode.v === 0) return ErrNode.DIV0;
          resultRow.push({ t: 'num', v: leftNode.v / rightNode.v });
        }
      }
      result.push(resultRow);
    }

    const scalarSafe =
      (!leftMatrix || leftMatrix.scalarSafe) &&
      (!rightMatrix || rightMatrix.scalarSafe);

    return { t: 'arr', v: result, rows, cols, spill: false, scalarSafe };
  }

  private comparisonArrayBinary(leftRaw: EvalNode, rightRaw: EvalNode, op: number): EvalNode | null {
    // Array literals can carry ref nodes, so matrix cells are resolved before scalar comparison.
    const leftMatrix = this.toMatrixArray(leftRaw);
    if (leftMatrix && 't' in leftMatrix) return leftMatrix;
    const rightMatrix = this.toMatrixArray(rightRaw);
    if (rightMatrix && 't' in rightMatrix) return rightMatrix;
    if (!leftMatrix && !rightMatrix) return null;

    const rows = leftMatrix?.rows ?? rightMatrix!.rows;
    const cols = leftMatrix?.cols ?? rightMatrix!.cols;
    if (leftMatrix && rightMatrix && (leftMatrix.rows !== rightMatrix.rows || leftMatrix.cols !== rightMatrix.cols)) {
      return ErrNode.VALUE;
    }

    const leftScalar = leftMatrix ? null : this.resolveValue(leftRaw);
    if (leftScalar?.t === 'err') return leftScalar;
    const rightScalar = rightMatrix ? null : this.resolveValue(rightRaw);
    if (rightScalar?.t === 'err') return rightScalar;

    const result: EvalNode[][] = [];
    for (let row = 0; row < rows; row++) {
      const resultRow: EvalNode[] = [];
      for (let col = 0; col < cols; col++) {
        const rawLeft = leftMatrix
          ? leftMatrix.values[row]?.[col] ?? { t: 'empty' }
          : leftScalar!;
        const leftNode = rawLeft.t === 'ref' ? this.resolveValue(rawLeft) : rawLeft;
        if (leftNode.t === 'err') return leftNode;

        const rawRight = rightMatrix
          ? rightMatrix.values[row]?.[col] ?? { t: 'empty' }
          : rightScalar!;
        const rightNode = rawRight.t === 'ref' ? this.resolveValue(rawRight) : rawRight;
        if (rightNode.t === 'err') return rightNode;

        const compared = this.compareValues(leftNode, rightNode, op);
        if (compared.t === 'err') return compared;
        resultRow.push(compared);
      }
      result.push(resultRow);
    }

    const scalarSafe =
      (!leftMatrix || leftMatrix.scalarSafe) &&
      (!rightMatrix || rightMatrix.scalarSafe);

    return { t: 'arr', v: result, rows, cols, spill: false, scalarSafe };
  }

  private toMatrixArray(node: EvalNode): MatrixArray | ErrNode | null {
    // Ranges are materialized to cell values; array literals keep their existing shape.
    if (node.t === 'arr') {
      return {
        values: node.v,
        rows: node.rows,
        cols: node.cols,
        scalarSafe: node.scalarSafe === true,
      };
    }

    if (node.t !== 'ref' || !this.grid || !isSrng(node.v)) {
      return null;
    }

    try {
      const [start, end] = parseRange(
        isCrossSheetRef(node.v)
          ? parseCrossSheetRef(node.v).localRef
          : node.v,
      );
      const rows = Math.abs(end.r - start.r) + 1;
      const cols = Math.abs(end.c - start.c) + 1;
      const refs = Array.from(toSrefs([node.v]));
      const values: EvalNode[][] = [];

      for (let row = 0; row < rows; row++) {
        const resultRow: EvalNode[] = [];
        for (let col = 0; col < cols; col++) {
          const ref = refs[row * cols + col];
          if (!ref) return ErrNode.VALUE;
          const value = this.resolveValue({ t: 'ref', v: ref });
          if (value.t === 'err') return value;
          resultRow.push(value);
        }
        values.push(resultRow);
      }

      return { values, rows, cols, scalarSafe: false };
    } catch {
      return ErrNode.VALUE;
    }
  }

  private resolveValue(node: EvalNode): EvalNode {
    if (node.t !== 'ref' || !this.grid) return node;
    if (isSrng(node.v)) return ErrNode.VALUE;
    const val = this.grid.get(node.v)?.v || '';
    if (val === '') return { t: 'num', v: 0 };
    if (val === 'TRUE' || val === 'true') return { t: 'bool', v: true };
    if (val === 'FALSE' || val === 'false') return { t: 'bool', v: false };
    const num = Number(val);
    if (!isNaN(num)) return numNode(num);
    return { t: 'str', v: val };
  }

  private compareBool(op: number, cmp: number): EvalNode {
    switch (op) {
      case FormulaParser.EQ:
        return { t: 'bool', v: cmp === 0 };
      case FormulaParser.NEQ:
        return { t: 'bool', v: cmp !== 0 };
      case FormulaParser.LT:
        return { t: 'bool', v: cmp < 0 };
      case FormulaParser.GT:
        return { t: 'bool', v: cmp > 0 };
      case FormulaParser.LTE:
        return { t: 'bool', v: cmp <= 0 };
      case FormulaParser.GTE:
        return { t: 'bool', v: cmp >= 0 };
      default:
        return ErrNode.ERROR;
    }
  }

  visitUnarySign(ctx: UnarySignContext): EvalNode {
    const operand = NumberArgs.map(this.visit(ctx.expr()), this.grid);
    if (operand.t === 'err') {
      return operand;
    }

    if (ctx._op.type === FormulaParser.SUB) {
      return numNode(-operand.v);
    }

    return operand;
  }

  visitArrayLiteral(ctx: ArrayLiteralContext): EvalNode {
    const rows: EvalNode[][] = [];
    for (const row of ctx.arrayRow()) {
      const cells: EvalNode[] = [];
      for (const expr of row.expr()) {
        cells.push(this.visit(expr));
      }
      rows.push(cells);
    }
    const cols = rows.reduce((max, r) => Math.max(max, r.length), 0);
    return { t: 'arr', v: rows, rows: rows.length, cols, scalarSafe: true };
  }

  visitIdentifier(ctx: IdentifierContext): EvalNode {
    const name = ctx.FUNCNAME().text.toUpperCase();
    const val = this.scope.get(name);
    if (val !== undefined) return val;
    return ErrNode.NAME;
  }

  visitCall(ctx: CallContext): EvalNode {
    const calleeExpr = ctx.expr();
    const callee = this.visit(calleeExpr);

    if (
      callee.t === 'bool' &&
      !ctx.args() &&
      calleeExpr instanceof BooleanContext
    ) {
      return callee;
    }

    if (callee.t !== 'lambda') {
      return ErrNode.ERROR;
    }
    return this.invokeLambda(callee, ctx.args());
  }

  private evalLet(ctx: FunctionContext): EvalNode {
    const args = ctx.args();
    if (!args) return ErrNode.ERROR;

    const exprs = args.expr();
    if (exprs.length < 3 || exprs.length % 2 === 0) {
      return ErrNode.ERROR;
    }

    const savedScope = new Map(this.scope);
    for (let i = 0; i < exprs.length - 1; i += 2) {
      const nameExpr = exprs[i];
      if (!(nameExpr instanceof IdentifierContext)) {
        this.scope = savedScope;
        return ErrNode.ERROR;
      }
      const name = nameExpr.FUNCNAME().text.toUpperCase();
      this.scope.set(name, this.visit(exprs[i + 1]));
    }

    const result = this.visit(exprs[exprs.length - 1]);
    this.scope = savedScope;
    return result;
  }

  private evalLambda(ctx: FunctionContext): EvalNode {
    const args = ctx.args();
    if (!args) return ErrNode.ERROR;

    const exprs = args.expr();
    if (exprs.length < 2) return ErrNode.ERROR;

    const params: string[] = [];
    for (let i = 0; i < exprs.length - 1; i++) {
      if (!(exprs[i] instanceof IdentifierContext)) {
        return ErrNode.ERROR;
      }
      params.push(
        (exprs[i] as IdentifierContext).FUNCNAME().text.toUpperCase(),
      );
    }

    return {
      t: 'lambda',
      params,
      body: exprs[exprs.length - 1],
      closureScope: new Map(this.scope),
    };
  }

  private invokeLambda(
    lambda: LambdaNode,
    argsCtx: ArgsContext | undefined,
  ): EvalNode {
    const argExprs = argsCtx?.expr() || [];
    if (argExprs.length !== lambda.params.length) {
      return ErrNode.ERROR;
    }

    const argValues = argExprs.map((e) => this.visit(e));
    const savedScope = new Map(this.scope);
    this.scope = new Map(lambda.closureScope);
    for (let i = 0; i < lambda.params.length; i++) {
      this.scope.set(lambda.params[i], argValues[i]);
    }

    const result = this.visit(lambda.body);
    this.scope = savedScope;
    return result;
  }

  visitStr(ctx: StrContext): EvalNode {
    const text = ctx.text;
    return { t: 'str', v: text.slice(1, -1).replace(/""/g, '"') };
  }
}
