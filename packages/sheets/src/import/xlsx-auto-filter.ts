import {
  excelFilterAgrees,
  readFilterCells,
  type FilterCell,
} from '../export/xlsx-auto-filter';
import type JSZip from 'jszip';
import type { FilterCondition } from '../model/core/types';
import { matchesFilterCondition } from '../model/worksheet/filter';
import type { Worksheet } from '../model/workbook/worksheet-document';
import { readXml, relatedParts } from './xlsx-parts';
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

const DateParts = ['year', 'month', 'day', 'hour', 'minute', 'second'];

/** How a stored date in the period of a date item starts: `2024-01` for a month. */
function periodOf(item: Element): string | undefined {
  const last = DateParts.indexOf(item.getAttribute('dateTimeGrouping') ?? '');
  if (last < 0) return undefined;
  let period = '';
  for (const [i, name] of DateParts.slice(0, last + 1).entries()) {
    const value = item.getAttribute(name) ?? '';
    if (!/^\d{1,4}$/.test(value)) return undefined;
    period += ['', '-', '-', ' ', ':', ':'][i] + value.padStart(i ? 2 : 4, '0');
  }
  return period;
}

/** Lengths of `2024`, `2024-01`, … in a stored date and time. */
const PeriodLengths = [4, 7, 10, 13, 16, 19];

/** The stored values behind the texts and dates a `<filters>` lists. */
function toValueList(el: Element, column: Column): FilterCondition | undefined {
  const blank = ['1', 'true'].includes(el.getAttribute('blank') ?? '');
  const texts = directChildren(el, 'filter').map(
    (item) => item.getAttribute('val')?.trim() ?? '',
  );
  const dates = directChildren(el, 'dateGroupItem').map(periodOf);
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
      // A date without a time is at midnight.
      const full = text.length > 10 ? text : `${text} 00:00:00`;
      for (const length of PeriodLengths) add(`date ${full.slice(0, length)}`, text);
    }
    // Excel lists what a cell shows. The stored text stands in when that is not
    // known here, and for writers that list it instead.
    add(`${shown ? 'raw' : 'text'} ${text.toLowerCase()}`, text);
    if (shown) add(`text ${shown.toLowerCase()}`, text);
  }
  const values = new Set<string>(blank ? [''] : []);
  let unknown = false;
  const listed = new Map(texts.map((text) => [text.toLowerCase(), text]));
  for (const [key, text] of listed) {
    const found = stored.get(`text ${key}`) ?? stored.get(`raw ${key}`);
    if (!found && text) unknown = true;
    for (const value of found ?? [text]) values.add(value);
  }
  for (const date of new Set(dates)) {
    if (!date) return undefined;
    // Sheets list dates one by one, so a period becomes the dates in it.
    const isDate = date.length === 10 || date.length === 19;
    for (const value of stored.get(`date ${date}`) ?? (isDate ? [date] : [])) {
      values.add(value);
    }
  }
  if (values.size === 0) return undefined;
  // One stored value can be shown in two ways, of which only one is listed. The
  // list here holds stored values, so it cannot tell the two apart.
  for (const [row, { text, shown, kind }] of column.cells) {
    if (kind === 'date' || !shown || column.isShown(row)) continue;
    if (values.has(text) && !listed.has(shown.toLowerCase())) return undefined;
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

/** Tables of one sheet that are looked at for a filter. */
const MaxTables = 1000;

/**
 * Reads the filter of a sheet into it, whose cells and hidden rows are there
 * already. A table has a filter of its own, but a sheet here has room for one:
 * its own, else that of the first table with a criterion, else of the first
 * table. Returns how many criteria were left out, or 1 for a filter of the sheet
 * without a usable range.
 */
export async function importAutoFilter(params: {
  zip: JSZip;
  worksheetPath: string;
  worksheetDoc: Document;
  worksheet: Worksheet;
}): Promise<number> {
  const { zip, worksheetPath, worksheetDoc, worksheet } = params;
  const own = firstDirectChild(worksheetDoc.documentElement, 'autoFilter');
  const tables: Element[] = [];
  const [paths] = await relatedParts(zip, worksheetPath, ['/table']);
  for (const path of paths.slice(0, MaxTables)) {
    const root = (await readXml(zip, path))?.documentElement;
    const filter = root && firstDirectChild(root, 'autoFilter');
    if (filter) tables.push(filter);
  }
  const chosen =
    own ?? tables.find((el) => countCriteria(el) > 0) ?? tables[0];
  if (!chosen) return 0;
  const others = tables.filter((el) => el !== chosen);
  return others.reduce(
    (sum, el) => sum + countCriteria(el),
    readFilter(chosen, worksheet),
  );
}

const countCriteria = (el: Element): number =>
  directChildren(el, 'filterColumn').filter((c) => c.firstElementChild).length;

function readFilter(el: Element, worksheet: Worksheet): number {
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
