import type { ParseTree } from 'antlr4ts/tree/ParseTree';
import {
  AddSubContext,
  ArrayLiteralContext,
  BooleanContext,
  CallContext,
  ComparisonContext,
  ConcatContext,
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
import {
  EMPTY_SENTINEL,
  extractTokens,
  parseFormula,
} from '../formula/formula';
import { findFunction, isValidArity } from '../formula/function-catalog';
import {
  stripXlsxFunctionPrefixes,
  toXlsxFunctionName,
  toXlsxParameterName,
} from '../formula/xlsx-function-names';
import { parseColumnLabel } from '../model/core/coordinates';

export const XlsxMaxRow = 1048576;
export const XlsxMaxColumn = 16384;

export type XlsxFormula = {
  /** Text of the `<f>` element: no leading `=`. */
  text: string;
  /**
   * Whether it has to be stored as an array formula. A plain formula applies
   * Excel's implicit intersection, so `SUM(A1:A3*2)` would read one row.
   */
  array: boolean;
};

/** Functions of the catalog that Excel lacks, or defines differently. */
const NotInExcel = new Set(
  `ADD MINUS MULTIPLY DIVIDE POW UMINUS UPLUS UNARY_PERCENT EQ NE LT LTE GT GTE
  ISBETWEEN COUNTUNIQUE FLATTEN SPLIT JOIN REGEXMATCH REGEXEXTRACT REGEXREPLACE
  ISDATE ISURL LOGNORMAL.DIST LOGNORMAL.INV`.split(/\s+/),
);

/** Functions that return an array. */
const ArrayFunctions = new Set(
  `BYCOL BYROW CHOOSECOLS CHOOSEROWS DROP EXPAND FILTER FREQUENCY GROWTH HSTACK
  LINEST LOGEST MAKEARRAY MAP MINVERSE MMULT MODE.MULT MUNIT RANDARRAY SCAN
  SEQUENCE SORT SORTBY TAKE TEXTSPLIT TOCOL TOROW TRANSPOSE TREND UNIQUE VSTACK
  WRAPCOLS WRAPROWS`.split(/\s+/),
);

/** Second arguments that are optional here and required by Excel. */
const RequiredSecondArgument: Record<string, string> = {
  ROUND: '0',
  ROUNDUP: '0',
  ROUNDDOWN: '0',
  CEILING: '1',
  FLOOR: '1',
};

/** Functions whose arguments come in pairs, with how many precede the pairs. */
const PairedArguments: Record<string, number> = {
  COUNTIFS: 0,
  IFS: 0,
  SUMIFS: 1,
  AVERAGEIFS: 1,
  MINIFS: 1,
  MAXIFS: 1,
};

const isFirst = (i: number) => i === 0;
const isFirstOrThird = (i: number) => i === 0 || i === 2;
const isSecond = (i: number) => i === 1;

/** Arguments Excel only parses as a reference, never as a computed array. */
const ReferenceArguments: Record<string, (index: number) => boolean> = {
  AREAS: isFirst,
  AVERAGEIF: isFirstOrThird,
  AVERAGEIFS: (i) => i === 0 || i % 2 === 1,
  CELL: isSecond,
  COLUMN: isFirst,
  COUNTBLANK: isFirst,
  COUNTIF: isFirst,
  COUNTIFS: (i) => i % 2 === 0,
  FORMULATEXT: isFirst,
  ISFORMULA: isFirst,
  MAXIFS: (i) => i === 0 || i % 2 === 1,
  MINIFS: (i) => i === 0 || i % 2 === 1,
  OFFSET: isFirst,
  RANK: isSecond,
  'RANK.AVG': isSecond,
  'RANK.EQ': isSecond,
  ROW: isFirst,
  SUBTOTAL: (i) => i > 0,
  SUMIF: isFirstOrThird,
  SUMIFS: (i) => i === 0 || i % 2 === 1,
};
for (const name of `DAVERAGE DCOUNT DCOUNTA DGET DMAX DMIN DPRODUCT DSTDEV
  DSTDEVP DSUM DVAR DVARP`.split(/\s+/)) {
  ReferenceArguments[name] = isFirstOrThird;
}
const ReturnsReference = new Set(
  'CHOOSE IF IFS INDEX INDIRECT LET OFFSET SWITCH XLOOKUP'.split(' '),
);

// Excel refuses to open a file with a formula past these.
const MaxFormulaLength = 8192;
const MaxStringLength = 255;
const MaxArguments = 255;
const MaxNesting = 64;
const MaxTreeLevels = 3000;

/** Thrown inside this file only; `toXlsxFormula` turns it into undefined. */
class NotExpressible extends Error {}

const Operators = [
  AddSubContext,
  ComparisonContext,
  ConcatContext,
  MulDivContext,
  PercentContext,
  PowContext,
  UnarySignContext,
];

function isOperator(node: ParseTree): boolean {
  return Operators.some((operator) => node instanceof operator);
}

function unwrap(node: ParseTree): ParseTree {
  while (node instanceof ParenthesesContext) node = node.expr();
  return node;
}

function functionName(node: ParseTree): string | undefined {
  return node instanceof FunctionContext
    ? node.FUNCNAME().text.toUpperCase()
    : undefined;
}

function isConstant(node: ParseTree): boolean {
  return (
    node instanceof NumberContext ||
    node instanceof StrContext ||
    node instanceof BooleanContext ||
    (node instanceof UnarySignContext && node.expr() instanceof NumberContext)
  );
}

/**
 * Walks the tree for what Excel's parser would refuse. Excel reports a file
 * holding one such formula as damaged, so these must not be written.
 */
class FormulaCheck {
  array = false;
  /** For each name in the formula, in order: whether it is a parameter there. */
  readonly names: boolean[] = [];
  private scope: ReadonlySet<string> = new Set();

  /**
   * Checks `node` and answers whether it evaluates to an array. `nesting`
   * counts functions, which Excel limits; `level` counts tree levels, which
   * bounds the recursion on a long chain of operators.
   */
  visit(
    node: ParseTree,
    nesting = 0,
    level = 0,
    inArrayArgument = false,
  ): boolean {
    if (nesting > MaxNesting || level > MaxTreeLevels) {
      throw new NotExpressible();
    }
    if (node instanceof ReferenceContext) return node.text.includes(':');
    if (node instanceof ArrayLiteralContext) {
      this.arrayLiteral(node);
      return true;
    }
    if (node instanceof FunctionContext) return this.call(node, nesting, level);
    if (node instanceof IdentifierContext) {
      if (!this.scope.has(node.text.toUpperCase())) throw new NotExpressible();
      this.names.push(true);
      return false;
    }
    if (node instanceof CallContext) this.expressionCall(node);

    const operator = isOperator(node);
    const passesOn = operator || node instanceof ParenthesesContext;
    let yieldsArray = false;
    for (let i = 0; i < node.childCount; i++) {
      const child = this.visit(
        node.getChild(i),
        nesting,
        level + 1,
        inArrayArgument && passesOn,
      );
      yieldsArray ||= child;
    }
    if (operator && yieldsArray && !inArrayArgument) this.array = true;
    return passesOn && yieldsArray;
  }

  private arrayLiteral(node: ArrayLiteralContext): void {
    const rows = node.arrayRow().map((row) => row.expr());
    if (
      rows.some((row) => row.length !== rows[0].length) ||
      !rows.every((row) => row.every(isConstant))
    ) {
      throw new NotExpressible();
    }
  }

  private expressionCall(node: CallContext): void {
    const callee = unwrap(node.expr());
    const callable =
      callee instanceof BooleanContext ||
      callee instanceof FunctionContext ||
      callee instanceof CallContext ||
      // The lexer reads `LOG10` as the cell in column LOG.
      callee.text.toUpperCase() === 'LOG10';
    if (!callable) throw new NotExpressible();
  }

  private call(
    node: FunctionContext,
    nesting: number,
    level: number,
  ): boolean {
    const name = functionName(node)!;
    if (name === EMPTY_SENTINEL.toUpperCase()) return false;
    const args = node.args()?.expr() ?? [];
    const info = findFunction(name);
    // The evaluator calls the built-in whatever a parameter is named.
    this.names.push(!info && this.scope.has(name));
    const lead = PairedArguments[name];
    if (
      NotInExcel.has(name) ||
      args.length > MaxArguments ||
      (info && !isValidArity(info, args.length)) ||
      (lead !== undefined && (args.length - lead) % 2 !== 0)
    ) {
      throw new NotExpressible();
    }
    if (ArrayFunctions.has(name)) this.array = true;

    const isParameter =
      name === 'LET'
        ? (i: number) => i % 2 === 0 && i < args.length - 1
        : name === 'LAMBDA'
          ? (i: number) => i < args.length - 1
          : () => false;
    const outer = this.scope;
    let declared: string | undefined;
    args.forEach((arg, i) => {
      if (isParameter(i)) {
        declared = this.declare(arg);
        if (name === 'LAMBDA') this.scope = new Set([...this.scope, declared]);
        return;
      }
      if (ReferenceArguments[name]?.(i) && !this.isReference(arg)) {
        throw new NotExpressible();
      }
      this.visit(arg, nesting + 1, level + 1, name === 'SUMPRODUCT');
      // A `LET` name holds from the argument after its value on.
      if (name === 'LET' && declared) {
        this.scope = new Set([...this.scope, declared]);
      }
    });
    this.scope = outer;
    return ArrayFunctions.has(name);
  }

  private declare(node: ParseTree): string {
    // `R` and `C` are whole-row and whole-column references to Excel.
    if (!(node instanceof IdentifierContext) || /^[RC]$/i.test(node.text)) {
      throw new NotExpressible();
    }
    this.names.push(true);
    return node.text.toUpperCase();
  }

  private isReference(expr: ParseTree): boolean {
    const node = unwrap(expr);
    return (
      node instanceof ReferenceContext ||
      node instanceof IdentifierContext ||
      ReturnsReference.has(functionName(node) ?? '')
    );
  }
}

type SheetNames = ReadonlyMap<string, string>;

export function quoteSheetName(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

/**
 * Excel has whole columns and whole rows but no half-open range, so `B2:B` is
 * closed at the last row. A sheet that is not in the file has no reference.
 */
function rewriteReference(text: string, sheetNames: SheetNames): string {
  const bang = text.lastIndexOf('!');
  let prefix = '';
  if (bang >= 0) {
    const name = sheetNames.get(
      text.slice(0, bang).replace(/^'|'$/g, '').toUpperCase(),
    );
    if (name === undefined) throw new NotExpressible();
    prefix = `${quoteSheetName(name)}!`;
  }
  const ends = text
    .slice(bang + 1)
    .toUpperCase()
    .split(':')
    .map((end) => {
      const [, col = '', row = ''] = /^(\$?[A-Z]+)?(\$?\d+)?$/.exec(end) ?? [];
      if (
        parseColumnLabel(col.replace('$', '')) > XlsxMaxColumn ||
        Number(row.replace('$', '')) > XlsxMaxRow
      ) {
        throw new NotExpressible();
      }
      return { col, row };
    });
  if (ends.length === 2) {
    const [from, to] = ends;
    const wholeColumns = !from.row && !to.row;
    const wholeRows = !from.col && !to.col;
    if (!wholeColumns && !wholeRows) {
      from.col ||= 'A';
      from.row ||= '1';
      to.col ||= 'XFD';
      to.row ||= String(XlsxMaxRow);
    }
  }
  return prefix + ends.map(({ col, row }) => col + row).join(':');
}

function rewriteTokens(
  formula: string,
  names: readonly boolean[],
  sheetNames: SheetNames,
): string {
  const tokens = extractTokens(formula);
  const calls: Array<{ name?: string; commas: number }> = [];
  let out = '';
  let callee: string | undefined;
  let seen = 0;
  for (let i = 0; i < tokens.length; i++) {
    const { type, text } = tokens[i];
    if (type === 'FUNCNAME') {
      let after = i + 1;
      while (tokens[after] && !tokens[after].text.trim()) after++;
      const isCall = tokens[after]?.text === '(';
      const name = text.toUpperCase();
      if (names[seen++]) out += toXlsxParameterName(text);
      else if (isCall) out += toXlsxFunctionName(name);
      else throw new NotExpressible();
      if (isCall) {
        callee = name;
        i = after - 1;
      }
      continue;
    }
    if (type === 'REFERENCE') {
      out +=
        text.toUpperCase() === 'LOG10' && tokens[i + 1]?.text === '('
          ? 'LOG10'
          : rewriteReference(text, sheetNames);
      continue;
    }
    if (text.startsWith('"') && text.length - 2 > MaxStringLength) {
      throw new NotExpressible();
    }
    if (text === '(' || text === '{') {
      calls.push({ name: callee, commas: 0 });
      callee = undefined;
    } else if (text === ',') {
      const call = calls[calls.length - 1];
      if (call) call.commas += 1;
    } else if (text === ')' || text === '}') {
      const call = calls.pop();
      const second = RequiredSecondArgument[call?.name ?? ''];
      if (second && call?.commas === 0) out += `,${second}`;
    }
    out += text;
  }
  return out;
}

/**
 * A formula in the form an `.xlsx` file stores, or undefined when Excel cannot
 * hold it: a function it lacks, a sheet that is not exported, a reference past
 * its grid, or a shape its parser refuses.
 *
 * `sheetNames` maps upper-cased tab names to the names in the file.
 */
export function toXlsxFormula(
  source: string,
  sheetNames: SheetNames,
): XlsxFormula | undefined {
  const formula = stripXlsxFunctionPrefixes(source);
  // Rewriting only ever makes a formula longer.
  if (formula.length - 1 > MaxFormulaLength) return undefined;
  const tree = formula.startsWith('=') ? parseFormula(formula) : undefined;
  if (!tree) return undefined;
  try {
    const check = new FormulaCheck();
    check.visit(tree);
    const text = rewriteTokens(formula, check.names, sheetNames).trim();
    if (text.length > MaxFormulaLength) return undefined;
    return { text, array: check.array };
  } catch (error) {
    if (error instanceof NotExpressible) return undefined;
    throw error;
  }
}
