import { isIntersect, toRange, toSref } from '../model/core/coordinates';
import type { DataValidationRule, Range } from '../model/core/types';
import {
  CHECKBOX_FALSE,
  CHECKBOX_TRUE,
  normalizeDataValidationRule,
  validationOperandCount,
} from '../model/worksheet/data-validation';
import { subtractRange } from '../model/worksheet/range-styles';
import { XlsxMaxColumn, XlsxMaxRow } from './xlsx-formula';
import type { SheetPartContext } from './xlsx-package';
import { escapeXml } from './xlsx-text';
import { toXlsxSerial } from './xlsx-value';

/** Excel calls a file with a longer formula or list in a rule damaged. */
const MaxFormula = 255;
/** 1900-03-01. Excel counts the days before it differently. */
const FirstSerial = 61;
/** The last moment of a day, past the 23:59:59 a cell can hold. */
const EndOfDay = 0.999995;
/** Ranges compared with each other to find which rule a cell follows. */
const MaxRanges = 5000;
/** Pieces of ranges cut out of each other, for all rules of a sheet. */
const MaxCuts = 200_000;

type Criterion = {
  attributes: string;
  /** Formulas, given the first cell the rule applies to. */
  formulas(cell: string): string[];
  /** Whether they mention that cell. */
  relative?: boolean;
};

const compare = (type: string, operator: string, ...operands: number[]) => ({
  attributes: `type="${type}"${operator === 'between' ? '' : ` operator="${operator}"`}`,
  formulas: () => operands.map(String),
});

const custom = (formula: (cell: string) => string): Criterion => ({
  attributes: 'type="custom"',
  formulas: (cell) => [formula(cell)],
  relative: true,
});

const quote = (text: string) => `"${text.replace(/"/g, '""')}"`;

/** Items go in one text with commas between, so none can hold a comma. */
function listCriterion(items: string[], hideArrow: boolean): Criterion | undefined {
  if (items.some((item) => /[,\r\n\t]/.test(item))) return undefined;
  return {
    // The name says the opposite of what Excel does.
    attributes: `type="list"${hideArrow ? ' showDropDown="1"' : ''}`,
    formulas: () => [quote(items.join(','))],
  };
}

function checkboxCriterion(rule: DataValidationRule): Criterion | undefined {
  const values = [
    rule.checkedValue ?? CHECKBOX_TRUE,
    rule.uncheckedValue ?? CHECKBOX_FALSE,
  ];
  // Excel trims the items, and a blank is always allowed.
  if (!values[0] || values.some((value) => value !== value.trim())) {
    return undefined;
  }
  return listCriterion([...new Set(values.filter(Boolean))], false);
}

function dateCriterion(rule: DataValidationRule): Criterion | undefined {
  const serials = (rule.values ?? []).map((value) => toXlsxSerial(value) ?? 0);
  if (serials.some((serial) => serial < FirstSerial)) return undefined;
  const low = Math.min(...serials);
  const high = Math.max(...serials);
  // A rule names days, and a cell can hold an hour of one.
  switch (rule.operator) {
    case 'dateValid':
      return compare('date', 'greaterThanOrEqual', 1);
    case 'dateBefore':
      return compare('date', 'lessThan', low);
    case 'dateOnOrBefore':
      return compare('date', 'lessThanOrEqual', low + EndOfDay);
    case 'dateAfter':
      return compare('date', 'greaterThan', low + EndOfDay);
    case 'dateOnOrAfter':
      return compare('date', 'greaterThanOrEqual', low);
    case 'dateEquals':
    case 'dateBetween':
      return compare('date', 'between', low, high + EndOfDay);
    case 'dateNotBetween':
      return compare('date', 'notBetween', low, high + EndOfDay);
    default:
      return undefined;
  }
}

function numberCriterion(rule: DataValidationRule): Criterion | undefined {
  const operands = (rule.values ?? []).map(Number).sort((a, b) => a - b);
  switch (rule.operator) {
    case 'numberValid':
      return custom((cell) => `ISNUMBER(${cell})`);
    case 'numberEquals':
      return compare('decimal', 'equal', ...operands);
    case 'numberNotEquals':
      return compare('decimal', 'notEqual', ...operands);
    case 'numberGreater':
      return compare('decimal', 'greaterThan', ...operands);
    case 'numberGreaterEq':
      return compare('decimal', 'greaterThanOrEqual', ...operands);
    case 'numberLess':
      return compare('decimal', 'lessThan', ...operands);
    case 'numberLessEq':
      return compare('decimal', 'lessThanOrEqual', ...operands);
    case 'numberBetween':
      return compare('decimal', 'between', ...operands);
    case 'numberNotBetween':
      return compare('decimal', 'notBetween', ...operands);
    default:
      return undefined;
  }
}

/** The importer knows each of these formulas. */
function textCriterion(rule: DataValidationRule): Criterion | undefined {
  if (rule.operator === 'textIsEmail') {
    return custom(
      (cell) =>
        // The sheet leaves spaces around a value out of account, as `TRIM` does.
        `AND(ISERROR(FIND(" ",TRIM(${cell}))),ISERROR(FIND(CHAR(9),${cell})),ISERROR(FIND(CHAR(10),${cell})),ISERROR(FIND(CHAR(13),${cell})),LEN(${cell})-LEN(SUBSTITUTE(${cell},"@",""))=1,ISNUMBER(SEARCH("?@?*.?",TRIM(${cell}))))`,
    );
  }
  const text = rule.values?.[0];
  // Without its text a rule allows everything.
  if (!text) return undefined;
  // `*`, `?` and `~` search for themselves only after a `~`.
  const search = quote(text.replace(/[*?~]/g, '~$&'));
  switch (rule.operator) {
    case 'textContains':
      return custom((cell) => `ISNUMBER(SEARCH(${search},${cell}))`);
    case 'textNotContains':
      return custom((cell) => `ISERROR(SEARCH(${search},${cell}))`);
    case 'textEquals':
      // `TRIM` also makes one space of several inside, hence the second half.
      return custom((cell) => {
        const formula = `AND(EXACT(TRIM(${cell}),TRIM(${quote(text)})),ISNUMBER(FIND(${quote(text)},${cell})))`;
        // A long text fits only once. Spaces around a value then count.
        return formula.length > MaxFormula
          ? `EXACT(${cell},${quote(text)})`
          : formula;
      });
    default:
      // Excel cannot tell a web address.
      return undefined;
  }
}

function criterion(rule: DataValidationRule): Criterion | undefined {
  if (rule.kind === 'checkbox') return checkboxCriterion(rule);
  if (rule.kind === 'list') {
    const list = rule.list ?? [];
    const found = listCriterion(list, rule.showArrow === false);
    // The importer takes `TRUE,FALSE` for a checkbox. Excel drops the space.
    return found && list.join() === `${CHECKBOX_TRUE},${CHECKBOX_FALSE}`
      ? { ...found, formulas: () => [`"${CHECKBOX_TRUE}, ${CHECKBOX_FALSE}"`] }
      : found;
  }
  // The sheet checks only the kind until every operand is there.
  const count = validationOperandCount(rule.operator!);
  const complete =
    count === 0 || (rule.values?.length === count && rule.values.every(Boolean));
  if (rule.kind === 'date') {
    return dateCriterion(
      complete ? rule : { ...rule, operator: 'dateValid', values: undefined },
    );
  }
  if (rule.kind === 'number') {
    return numberCriterion(
      complete ? rule : { ...rule, operator: 'numberValid', values: undefined },
    );
  }
  return textCriterion(rule);
}

function clip(ranges: Range[]): Range[] {
  return ranges
    .map(([a, b]) => toRange(a, b))
    .filter(([from]) => from.r <= XlsxMaxRow && from.c <= XlsxMaxColumn)
    .map(([from, to]) => [
      from,
      { r: Math.min(to.r, XlsxMaxRow), c: Math.min(to.c, XlsxMaxColumn) },
    ]);
}

/** What `taken` leaves of a range, or undefined once the budget is spent. */
function uncovered(
  range: Range,
  taken: Range[],
  budget: { cuts: number },
): Range[] | undefined {
  let rest = [range];
  for (const hole of taken) {
    if (!isIntersect(range, hole)) continue;
    budget.cuts -= rest.length;
    if (budget.cuts < 0) return undefined;
    rest = rest.flatMap((piece) =>
      subtractRange({ range: piece, style: {} }, hole).map((each) => each.range),
    );
  }
  return rest.sort(([a], [b]) => a.r - b.r || a.c - b.c);
}

/**
 * Ranges that can share one formula: it is written for the first cell, and
 * readers disagree on which that is unless one range holds the top row and the
 * left column of all.
 */
function groups(ranges: Range[]): Range[][] {
  const top = Math.min(...ranges.map(([from]) => from.r));
  const left = Math.min(...ranges.map(([from]) => from.c));
  const [first] = ranges[0];
  return first.r === top && first.c === left
    ? [ranges]
    : ranges.map((range) => [range]);
}

const sref = ([from, to]: Range) =>
  from.r === to.r && from.c === to.c
    ? toSref(from)
    : `${toSref(from)}:${toSref(to)}`;

function ruleXml(rule: DataValidationRule, ranges: Range[]): string[] | undefined {
  const found = criterion(rule);
  if (!found) return undefined;
  // The sheet stores any value unless told to reject it, and marks a wrong one.
  // A checkbox does not even mark it.
  const alert =
    rule.kind === 'checkbox'
      ? ''
      : `${rule.onInvalid === 'reject' ? '' : ' errorStyle="warning"'} showErrorMessage="1"`;
  const items: string[] = [];
  for (const group of found.relative ? groups(ranges) : [ranges]) {
    const formulas = found.formulas(toSref(group[0][0]));
    if (formulas.some((formula) => formula.length > MaxFormula)) return undefined;
    items.push(
      `<dataValidation ${found.attributes} allowBlank="1"${alert} sqref="${group.map(sref).join(' ')}">${formulas
        .map((f, i) => `<formula${i + 1}>${escapeXml(f)}</formula${i + 1}>`)
        .join('')}</dataValidation>`,
    );
  }
  return items;
}

/** The `<dataValidations>` element of a sheet, or ''. */
export function dataValidationsXml({ ws, report }: SheetPartContext): string {
  const written: string[][] = [];
  const taken: Range[] = [];
  let full = false;
  const budget = { cuts: MaxCuts };
  // The last rule on a cell wins here, and Excel allows a cell only one. The
  // cells of a rule that is left out are taken too: no other applies to them.
  for (const source of [...(ws.dataValidations ?? [])].reverse()) {
    const rule = normalizeDataValidationRule(source);
    const own = rule ? clip(rule.ranges) : [];
    // No rule under one that did not fit may show through on its cells.
    full ||= taken.length + own.length > MaxRanges;
    if (!rule || own.length === 0 || full) {
      report.dataValidations += 1;
      continue;
    }
    const ranges: Range[] = [];
    for (const range of own) {
      const pieces = uncovered(range, taken, budget);
      if (!pieces) {
        full = true;
        break;
      }
      ranges.push(...pieces);
      taken.push(range);
    }
    if (full) {
      report.dataValidations += 1;
      continue;
    }
    // Later rules cover all of it, so it does nothing in the sheet either.
    if (ranges.length === 0) continue;
    const items = ruleXml(rule, ranges);
    if (items) written.push(items);
    else report.dataValidations += 1;
  }
  const items = written.reverse().flat();
  return items.length > 0
    ? `<dataValidations count="${items.length}">${items.join('')}</dataValidations>`
    : '';
}
