import {
  excelFilterAgrees,
  readFilterCells,
  type FilterCell,
} from '../export/xlsx-auto-filter';
import type { FilterCondition } from '../model/core/types';
import { matchesFilterCondition } from '../model/worksheet/filter';
import type { Worksheet } from '../model/workbook/worksheet-document';
import { parseSqref } from './xlsx-sqref';
import { directChildren, firstDirectChild } from './xlsx-xml';

/** Values listed by the filter of one sheet. Excel lists 10,000 per column. */
const MaxValues = 50_000;
/** Far above the 255 characters Excel allows in a condition. */
const MaxText = 1000;

type Column = {
  cells: ReadonlyMap<number, FilterCell>;
  isShown(row: number): boolean;
};

/** Text without wildcards, or undefined with one that is not escaped. */
function literal(pattern: string): string | undefined {
  if (/[*?]/.test(pattern.replace(/~[*?~]/g, ''))) return undefined;
  return pattern.replace(/~([*?~])/g, '$1');
}

/** The day or the second a date item names. Sheets list no longer periods. */
function dateOf(item: Element): string | undefined {
  const part = (name: string, length = 2) => {
    const value = item.getAttribute(name) ?? '';
    return /^\d{1,4}$/.test(value) ? value.padStart(length, '0') : '?';
  };
  const day = `${part('year', 4)}-${part('month')}-${part('day')}`;
  const grouping = item.getAttribute('dateTimeGrouping');
  const date =
    grouping === 'day'
      ? day
      : grouping === 'second'
        ? `${day} ${part('hour')}:${part('minute')}:${part('second')}`
        : '?';
  return date.includes('?') ? undefined : date;
}

/** The stored values behind the texts and dates a `<filters>` lists. */
function toValueList(el: Element, column: Column): FilterCondition | undefined {
  const blank = ['1', 'true'].includes(el.getAttribute('blank') ?? '');
  const texts = directChildren(el, 'filter').map(
    (item) => item.getAttribute('val')?.trim() ?? '',
  );
  const dates = directChildren(el, 'dateGroupItem').map(dateOf);
  if (texts.length + dates.length === 0) {
    return blank ? { op: 'isEmpty' } : undefined;
  }
  if (texts.length + dates.length > MaxValues) return undefined;

  const stored = new Map<string, Set<string>>();
  const add = (key: string, text: string) => {
    const found = stored.get(key);
    if (found) found.add(text);
    else stored.set(key, new Set([text]));
  };
  for (const { text, shown, kind } of column.cells.values()) {
    if (kind === 'date') {
      add(`date ${text}`, text);
      if (text.length > 10) add(`date ${text.slice(0, 10)}`, text);
    }
    add(`text ${text.toLowerCase()}`, text);
    if (shown) add(`text ${shown.toLowerCase()}`, text);
  }
  const values = new Set<string>(blank ? [''] : []);
  let unknown = false;
  for (const text of texts) {
    const found = stored.get(`text ${text.toLowerCase()}`);
    if (!found && text) unknown = true;
    for (const value of found ?? [text]) values.add(value);
  }
  for (const date of dates) {
    if (!date) return undefined;
    for (const value of stored.get(`date ${date}`) ?? [date]) values.add(value);
  }
  // A text no cell has can be a leftover, or be in a format unknown here. In
  // the latter case the next edit would hide rows that Excel shows.
  if (unknown) {
    for (const [row, { text }] of column.cells) {
      if (!values.has(text) && column.isShown(row)) return undefined;
    }
  }
  return { op: 'in', values: [...values] };
}

function toCustomCondition(
  el: Element,
  { cells }: Column,
): FilterCondition | undefined {
  const [filter, second] = directChildren(el, 'customFilter');
  if (!filter || second) return undefined;
  const operator = filter.getAttribute('operator') ?? 'equal';
  if (operator !== 'equal' && operator !== 'notEqual') return undefined;
  const equal = operator === 'equal';
  const val = filter.getAttribute('val') ?? '';
  if (val.length > MaxText) return undefined;
  if (!val.trim()) return { op: equal ? 'isEmpty' : 'isNotEmpty' };

  // A `~*` at the end is an asterisk, but the `*` of `~~*` is a wildcard.
  const inner = /^\*((?:~[^]|[^~])*)\*$/.exec(val)?.[1];
  const value = literal(inner ?? val);
  if (!value || value !== value.trim()) return undefined;
  const condition: FilterCondition =
    inner === undefined
      ? { op: equal ? 'equals' : 'notEquals', value }
      : { op: equal ? 'contains' : 'notContains', value };
  return excelFilterAgrees(condition, cells.values()) ? condition : undefined;
}

function toCondition(el: Element, column: Column): FilterCondition | undefined {
  switch (el.localName) {
    case 'filters':
      return toValueList(el, column);
    case 'customFilters':
      return toCustomCondition(el, column);
    default:
      return undefined;
  }
}

/** Whether a text passes. A list can be long, so it is indexed once. */
function matcher(condition: FilterCondition): (text: string) => boolean {
  if (condition.op !== 'in') {
    return (text) => matchesFilterCondition(text, condition);
  }
  const values = new Set(condition.values);
  return (text) => values.has(text);
}

/**
 * Reads `<autoFilter>` into the sheet, whose cells and hidden rows are there
 * already. Returns how many of its column criteria were left out, or 1 for a
 * filter without a usable range.
 */
export function importAutoFilter(params: {
  worksheetDoc: Document;
  worksheet: Worksheet;
}): number {
  const { worksheetDoc, worksheet } = params;
  const el = firstDirectChild(worksheetDoc.documentElement, 'autoFilter');
  if (!el) return 0;
  // A column without a criterion only hides its button.
  const criteria = directChildren(el, 'filterColumn').flatMap((column) => {
    const criterion = column.firstElementChild;
    const id = column.getAttribute('colId') ?? '';
    return criterion ? [{ id: /^\d+$/.test(id) ? Number(id) : NaN, criterion }] : [];
  });
  const ranges = parseSqref(el.getAttribute('ref') ?? '');
  // Sheets need a row below the header.
  if (ranges?.length !== 1 || ranges[0][0].r === ranges[0][1].r) {
    return Math.max(1, criteria.length);
  }

  const [from, to] = ranges[0];
  const byColumn = new Map<number, Element>();
  for (const { id, criterion } of criteria) {
    const c = from.c + id;
    if (c <= to.c && !byColumn.has(c)) byColumn.set(c, criterion);
  }
  const hidden = new Set(worksheet.hiddenRows);
  const isShown = (row: number) => !hidden.has(row);
  const cells = readFilterCells(worksheet, ranges[0], new Set(byColumn.keys()));
  const columns: Record<string, FilterCondition> = {};
  const tests: Array<(row: number) => boolean> = [];
  let budget = MaxValues;
  for (const [c, criterion] of byColumn) {
    const column = { cells: cells.get(c)!, isShown };
    const condition = toCondition(criterion, column);
    budget -= condition?.values?.length ?? 0;
    if (!condition || budget < 0) continue;
    columns[String(c)] = condition;
    const matches = matcher(condition);
    tests.push((row) => matches(column.cells.get(row)?.text ?? ''));
  }

  // Excel does not say why a row is hidden. One that fails a condition belongs
  // to the filter, so that clearing it shows the row again.
  const byFilter: number[] = [];
  const byHand: number[] = [];
  for (const row of hidden) {
    const filtered =
      row > from.r && row <= to.r && tests.some((passes) => !passes(row));
    (filtered ? byFilter : byHand).push(row);
  }
  if (byFilter.length > 0) {
    if (byHand.length > 0) worksheet.hiddenRows = byHand;
    else delete worksheet.hiddenRows;
  }
  worksheet.filter = {
    startRow: from.r,
    endRow: to.r,
    startCol: from.c,
    endCol: to.c,
    columns,
    hiddenRows: byFilter.sort((a, b) => a - b),
  };
  return criteria.length - Object.keys(columns).length;
}
