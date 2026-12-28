import { toSref } from '../model/core/coordinates';
import type {
  ConditionalFormatRule,
  ConditionalFormatStyle,
  Range,
} from '../model/core/types';
import {
  normalizeConditionalFormatRule,
  normalizeDateValue,
  normalizeNumericValue,
} from '../model/worksheet/conditional-format';
import { XlsxMaxColumn, XlsxMaxRow } from './xlsx-formula';
import { argb, type XlsxStyleSheet } from './xlsx-style-sheet';
import { escapeXml } from './xlsx-text';
import { toXlsxSerial } from './xlsx-value';

/** Excel refuses a longer text inside a formula. */
const MaxFormulaText = 255;
/** 1900-03-01. Excel counts the days before it differently. */
const FirstSerial = 61;

/** The format of a rule, or undefined with none that Excel can hold. */
function dxf(style: ConditionalFormatStyle): string | undefined {
  const toggle = (name: string, on: boolean | undefined, off: string) =>
    on === undefined ? '' : on ? `<${name}/>` : `<${name} val="${off}"/>`;
  const ink = argb(style.tc);
  const font =
    toggle('b', style.b, '0') +
    toggle('i', style.i, '0') +
    toggle('u', style.u, 'none') +
    (ink ? `<color rgb="${ink}"/>` : '');
  const paint = argb(style.bg);
  if (!font && !paint) return undefined;
  return (
    '<dxf>' +
    (font ? `<font>${font}</font>` : '') +
    (paint
      ? `<fill><patternFill><bgColor rgb="${paint}"/></patternFill></fill>`
      : '') +
    '</dxf>'
  );
}

/** Serial of the day a date rule compares with. */
function serialOf(value: string | undefined): number | undefined {
  const time = normalizeDateValue(value);
  if (time === undefined) return undefined;
  const date = new Date(time);
  const pad = (n: number, length: number) => String(n).padStart(length, '0');
  const serial = toXlsxSerial(
    `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`,
  );
  return serial !== undefined && serial >= FirstSerial ? serial : undefined;
}

type Condition = {
  attributes: string;
  /** Formulas, given the first cell the rule applies to. */
  formulas(cell: string): string[];
};

function condition(rule: ConditionalFormatRule): Condition | undefined {
  switch (rule.op) {
    case 'isEmpty':
      return {
        attributes: 'type="containsBlanks"',
        formulas: (cell) => [`LEN(TRIM(${cell}))=0`],
      };
    case 'isNotEmpty':
      return {
        attributes: 'type="notContainsBlanks"',
        formulas: (cell) => [`LEN(TRIM(${cell}))>0`],
      };
    case 'textContains': {
      // `*`, `?` and `~` search for themselves only after a `~`.
      const text = (rule.value ?? '').replace(/[*?~]/g, '~$&');
      if (text.length > MaxFormulaText) return undefined;
      const quoted = text.replace(/"/g, '""');
      return {
        attributes: `type="containsText" operator="containsText" text="${escapeXml(text).replace(/\s/g, (char) => (char === ' ' ? char : `&#${char.charCodeAt(0)};`))}"`,
        formulas: (cell) => [`NOT(ISERROR(SEARCH("${quoted}",${cell})))`],
      };
    }
    case 'greaterThan': {
      const value = normalizeNumericValue(rule.value);
      if (value === undefined) return undefined;
      return {
        attributes: 'type="cellIs" operator="greaterThan"',
        formulas: () => [String(value)],
      };
    }
    case 'between': {
      const a = normalizeNumericValue(rule.value);
      const b = normalizeNumericValue(rule.value2);
      if (a === undefined || b === undefined) return undefined;
      return {
        attributes: 'type="cellIs" operator="between"',
        formulas: () => [String(Math.min(a, b)), String(Math.max(a, b))],
      };
    }
    case 'dateBefore':
    case 'dateAfter': {
      const serial = serialOf(rule.value);
      if (serial === undefined) return undefined;
      const sign = rule.op === 'dateBefore' ? '<' : '>';
      // A plain comparison would also match an empty cell, which is 0, and
      // the later hours of the day itself. The importer knows this formula.
      return {
        attributes: 'type="expression"',
        formulas: (cell) => [`AND(ISNUMBER(${cell}),INT(${cell})${sign}${serial})`],
      };
    }
  }
}

function clip(ranges: Range[]): Range[] {
  return ranges
    .filter(([from]) => from.r <= XlsxMaxRow && from.c <= XlsxMaxColumn)
    .map(([from, to]) => [
      from,
      { r: Math.min(to.r, XlsxMaxRow), c: Math.min(to.c, XlsxMaxColumn) },
    ]);
}

/**
 * Ranges that can share one formula. It is written for the first cell, and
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

/**
 * The `<conditionalFormatting>` elements of a sheet, and how many rules they
 * leave out.
 */
export function conditionalFormatsXml(
  rules: ConditionalFormatRule[],
  styles: XlsxStyleSheet,
): { xml: string; leftOut: number } {
  let xml = '';
  let leftOut = 0;
  let priority = 0;
  // Later rules win in the sheet, and earlier ones in Excel. Neither stops at
  // the first match, so `stopIfTrue` stays off.
  for (const source of [...rules].reverse()) {
    const rule = normalizeConditionalFormatRule(source);
    const ranges = rule ? clip(rule.ranges) : [];
    const format = rule && dxf(rule.style);
    const test = rule && condition(rule);
    if (!format || !test || ranges.length === 0) {
      leftOut += 1;
      continue;
    }
    const dxfId = styles.dxfIdOf(format);
    for (const group of groups(ranges)) {
      priority += 1;
      const formulas = test
        .formulas(toSref(group[0][0]))
        .map((formula) => `<formula>${escapeXml(formula)}</formula>`)
        .join('');
      xml += `<conditionalFormatting sqref="${group.map(sref).join(' ')}"><cfRule ${test.attributes} dxfId="${dxfId}" priority="${priority}">${formulas}</cfRule></conditionalFormatting>`;
    }
  }
  return { xml, leftOut };
}
