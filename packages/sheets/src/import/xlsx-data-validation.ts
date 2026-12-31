import { parseRef, toSref } from '../model/core/coordinates';
import type {
  DataValidationOperator,
  DataValidationRule,
  Range,
} from '../model/core/types';
import {
  CHECKBOX_FALSE,
  CHECKBOX_TRUE,
  normalizeDataValidationRule,
} from '../model/worksheet/data-validation';
import type { Worksheet } from '../model/workbook/worksheet-document';
import { getWorksheetEntries } from '../model/workbook/worksheet-grid';
import { generateObjectId } from './xlsx-drawings';
import { excelSerialToDateString } from './xlsx-serial-date';
import { parseSqref } from './xlsx-sqref';
import {
  childrenByLocalName,
  directChildren,
  firstDirectChild,
  readText,
} from './xlsx-xml';

/** Ranges of the rules of one sheet. Every painted cell is tested against each. */
const MaxRanges = 2000;
/** Characters of the lists of one sheet. Excel allows 255 in each. */
const MaxListText = 200_000;
/** Far above the 255 characters Excel allows in a formula of a rule. */
const MaxFormula = 1000;

const NumberLiteral = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?$/i;
const TextLiteral = /^"((?:[^"]|"")*)"$/;
/** Before this, Excel's serials are a day off: it has a February 29, 1900. */
const FirstDate = '1900-03-01';
/** How much of a day has passed when a limit means the whole of it. */
const EndOfDay = 0.9999;

type Criterion = Pick<
  DataValidationRule,
  'kind' | 'operator' | 'values' | 'list' | 'showArrow'
>;

const isOn = (el: Element, name: string) =>
  ['1', 'true'].includes(el.getAttribute(name) ?? '');

/** Finds the cells that hold a day and an hour of it. */
class TimedCells {
  /** Rows by column, in order. */
  private readonly rows = new Map<number, number[]>();

  constructor(worksheet: Worksheet) {
    for (const [sref, { v }] of getWorksheetEntries(worksheet)) {
      if (!v || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v)) continue;
      const { r, c } = parseRef(sref);
      const rows = this.rows.get(c);
      if (rows) rows.push(r);
      else this.rows.set(c, [r]);
    }
    for (const rows of this.rows.values()) rows.sort((a, b) => a - b);
  }

  isIn(ranges: Range[]): boolean {
    for (const [from, to] of ranges) {
      for (const [column, rows] of this.rows) {
        if (column < from.c || column > to.c) continue;
        let low = 0;
        let high = rows.length;
        while (low < high) {
          const middle = (low + high) >> 1;
          if (rows[middle] < from.r) low = middle + 1;
          else high = middle;
        }
        if (rows[low] <= to.r) return true;
      }
    }
    return false;
  }
}

/** The items of a list written in the rule itself. */
function toList(formula: string, el: Element): Criterion | undefined {
  // A list taken from cells follows them. A copy of what they hold now would
  // refuse the values added later, so it is left out.
  const text = TextLiteral.exec(formula)?.[1].replace(/""/g, '"');
  if (text === undefined) return undefined;
  if (text === `${CHECKBOX_TRUE},${CHECKBOX_FALSE}`) return { kind: 'checkbox' };
  return {
    kind: 'list',
    list: text.split(','),
    showArrow: !isOn(el, 'showDropDown'),
  };
}

const NumberOperators: Record<string, DataValidationOperator> = {
  equal: 'numberEquals',
  notEqual: 'numberNotEquals',
  greaterThan: 'numberGreater',
  greaterThanOrEqual: 'numberGreaterEq',
  lessThan: 'numberLess',
  lessThanOrEqual: 'numberLessEq',
  between: 'numberBetween',
  notBetween: 'numberNotBetween',
};

/** The one or two numbers an operator compares with. */
function toOperands(operator: string, formulas: string[]): number[] | undefined {
  const count = operator === 'between' || operator === 'notBetween' ? 2 : 1;
  const used = formulas.slice(0, count);
  if (used.length < count || !used.every((f) => NumberLiteral.test(f))) {
    return undefined;
  }
  const operands = used.map(Number);
  // Reversed limits match nothing in Excel, and are swapped in sheets.
  return operands.every(Number.isFinite) && !(operands[0] > operands[1])
    ? operands
    : undefined;
}

function toNumber(operator: string, formulas: string[]): Criterion | undefined {
  const operands = toOperands(operator, formulas);
  if (!operands || !Object.hasOwn(NumberOperators, operator)) return undefined;
  return {
    kind: 'number',
    operator: NumberOperators[operator],
    values: operands.map(String),
  };
}

function toWhole(operator: string, formulas: string[]): Criterion | undefined {
  // Sheets have no rule for whole numbers, but one number is just that.
  const [low, high = low] = toOperands(operator, formulas) ?? [];
  return (operator === 'equal' || operator === 'between') &&
    low === high &&
    Number.isInteger(low)
    ? { kind: 'number', operator: 'numberEquals', values: [String(low)] }
    : undefined;
}

function toDate(
  operator: string,
  formulas: string[],
  isTimed: () => boolean,
  date1904: boolean,
): Criterion | undefined {
  const operands = toOperands(operator, formulas);
  if (!operands) return undefined;
  // The first day is 1, or 0 in the 1904 system.
  const first = date1904 ? 0 : 1;
  if (operator === 'greaterThanOrEqual' && operands[0] >= 0 && operands[0] <= first) {
    return { kind: 'date', operator: 'dateValid' };
  }
  const days: string[] = [];
  for (const serial of operands) {
    const day = excelSerialToDateString(Math.floor(serial), date1904);
    if (day?.length !== FirstDate.length || day < FirstDate) return undefined;
    days.push(day);
  }
  const fractions = operands.map((serial) => serial - Math.floor(serial));
  const starts = (i: number) => fractions[i] === 0;
  // A limit at midnight means the whole day here, and in Excel only its first
  // moment. That is the same as long as the cells hold no hours.
  const ends = (i: number) =>
    fractions[i] >= EndOfDay || (starts(i) && !isTimed());
  const rule = (
    op: DataValidationOperator,
    applies: boolean,
    values = days,
  ): Criterion | undefined =>
    applies ? { kind: 'date', operator: op, values } : undefined;
  switch (operator) {
    case 'lessThan':
      return rule('dateBefore', starts(0));
    case 'lessThanOrEqual':
      return rule('dateOnOrBefore', ends(0));
    case 'greaterThan':
      return rule('dateAfter', ends(0));
    case 'greaterThanOrEqual':
      return rule('dateOnOrAfter', starts(0));
    case 'equal':
      return rule('dateEquals', starts(0) && ends(0));
    case 'notEqual':
      return rule('dateNotBetween', starts(0) && ends(0), [days[0], days[0]]);
    case 'between':
      return days[0] === days[1]
        ? rule('dateEquals', starts(0) && ends(1), [days[0]])
        : rule('dateBetween', starts(0) && ends(1));
    case 'notBetween':
      return rule('dateNotBetween', starts(0) && ends(1));
    default:
      return undefined;
  }
}

const EmailFormula =
  'AND(ISERROR(FIND(" ",TRIM(@))),ISERROR(FIND(CHAR(9),@)),ISERROR(FIND(CHAR(10),@)),ISERROR(FIND(CHAR(13),@)),LEN(@)-LEN(SUBSTITUTE(@,"@",""))=1,ISNUMBER(SEARCH("?@?*.?",TRIM(@))))';

/** The formulas the exporter writes for rules Excel has no type for. */
function toFormulaRule(formula: string, cell: string): Criterion | undefined {
  if (formula === `ISNUMBER(${cell})`) {
    return { kind: 'number', operator: 'numberValid' };
  }
  if (formula === EmailFormula.replace(/(?<=[(,])@(?=[),])/g, cell)) {
    return { kind: 'text', operator: 'textIsEmail' };
  }
  const text = (
    operator: DataValidationOperator,
    value: string,
  ): Criterion | undefined =>
    value && value === value.trim()
      ? { kind: 'text', operator, values: [value] }
      : undefined;
  const between = (start: string, end: string) =>
    formula.startsWith(start) && formula.endsWith(end)
      ? TextLiteral.exec(formula.slice(start.length, -end.length))?.[1].replace(/""/g, '"')
      : undefined;

  const trimmed = /^AND\(EXACT\(TRIM\([A-Z]+\d+\),TRIM\(("(?:[^"]|"")*")\)\),/.exec(formula)?.[1];
  if (
    trimmed &&
    formula ===
      `AND(EXACT(TRIM(${cell}),TRIM(${trimmed})),ISNUMBER(FIND(${trimmed},${cell})))`
  ) {
    return text('textEquals', trimmed.slice(1, -1).replace(/""/g, '"'));
  }
  const exact = between(`EXACT(${cell},`, ')');
  if (exact !== undefined) return text('textEquals', exact);
  const found = between('ISNUMBER(SEARCH(', `,${cell}))`);
  const pattern = found ?? between('ISERROR(SEARCH(', `,${cell}))`);
  // A wildcard, which sheets lack.
  if (!pattern || /[*?]/.test(pattern.replace(/~[*?~]/g, ''))) return undefined;
  return text(
    found === undefined ? 'textNotContains' : 'textContains',
    pattern.replace(/~([*?~])/g, '$1'),
  );
}

/** The first cell of a rule's ranges, which its formula is written for. */
function firstCell(ranges: Range[]): string {
  let { r, c } = ranges[0][0];
  for (const [from] of ranges) {
    r = Math.min(r, from.r);
    c = Math.min(c, from.c);
  }
  return toSref({ r, c });
}

/**
 * Reads `<dataValidations>` into the sheet, whose cells are there already.
 * Returns how many were left out: a rule is kept only when one here means the
 * same. The texts of its prompt and its error have no place in sheets.
 */
export function importDataValidations(params: {
  worksheetDoc: Document;
  worksheet: Worksheet;
  date1904: boolean;
}): number {
  const { worksheetDoc, worksheet, date1904 } = params;
  const root = worksheetDoc.documentElement;
  const block = firstDirectChild(root, 'dataValidations');
  // Without a type it is only a prompt. Rules of the extension list count as
  // left out: they are there because they refer to another sheet.
  const all = childrenByLocalName(root, 'dataValidation').filter(
    (el) => (el.getAttribute('type') ?? 'none') !== 'none',
  );
  let timed: TimedCells | undefined;
  let budget = MaxRanges;
  let listText = MaxListText;

  const read = (el: Element): DataValidationRule | undefined => {
    const ranges = parseSqref(el.getAttribute('sqref') ?? '');
    if (!ranges || ranges.length > budget) return undefined;
    const formulas = ['formula1', 'formula2']
      .map((name) => readText(firstDirectChild(el, name)).trim())
      .filter(Boolean);
    const type = el.getAttribute('type');
    if (type !== 'list' && formulas.some((f) => f.length > MaxFormula)) {
      return undefined;
    }
    const operator = el.getAttribute('operator') ?? 'between';
    const isTimed = () => (timed ??= new TimedCells(worksheet)).isIn(ranges);
    let found: Criterion | undefined;
    switch (type) {
      case 'list':
        listText -= formulas[0]?.length ?? 0;
        if (listText >= 0) found = toList(formulas[0] ?? '', el);
        break;
      case 'decimal':
        found = toNumber(operator, formulas);
        break;
      case 'whole':
        found = toWhole(operator, formulas);
        break;
      case 'date':
        found = toDate(operator, formulas, isTimed, date1904);
        break;
      case 'custom':
        found = toFormulaRule(formulas[0] ?? '', firstCell(ranges));
        break;
    }
    if (!found) return undefined;
    const style = el.getAttribute('errorStyle') ?? 'stop';
    const rejects = isOn(el, 'showErrorMessage') && style === 'stop';
    const rule = normalizeDataValidationRule({
      id: generateObjectId('dv'),
      ranges,
      ...found,
      ...(found.kind !== 'checkbox' && {
        onInvalid: rejects ? 'reject' : 'warning',
      }),
    });
    if (rule) budget -= ranges.length;
    return rule ?? undefined;
  };

  const kept: DataValidationRule[] = [];
  for (const el of block ? directChildren(block, 'dataValidation') : []) {
    if ((el.getAttribute('type') ?? 'none') === 'none') continue;
    const rule = read(el);
    if (!rule) continue;
    // A document cannot hold undefined.
    kept.push(JSON.parse(JSON.stringify(rule)) as DataValidationRule);
  }
  if (kept.length > 0) worksheet.dataValidations = kept;
  return all.length - kept.length;
}
