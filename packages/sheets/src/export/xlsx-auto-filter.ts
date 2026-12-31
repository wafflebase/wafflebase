import { parseRef, toColumnLabel, toRange } from '../model/core/coordinates';
import type {
  Cell,
  CellStyle,
  FilterCondition,
  MergeSpan,
  Range,
} from '../model/core/types';
import {
  matchesFilterCondition,
  normalizeFilterCondition,
  normalizeFilterText,
} from '../model/worksheet/filter';
import { formatValue } from '../model/worksheet/format';
import { buildMergeCoverMap } from '../model/worksheet/merging';
import type { Worksheet } from '../model/workbook/worksheet-document';
import { getWorksheetEntries } from '../model/workbook/worksheet-grid';
import { safeWorksheetRecordEntries } from '../model/workbook/worksheet-record';
import { RowStyleResolver } from './row-styles';
import { XlsxMaxColumn, XlsxMaxRow } from './xlsx-formula';
import type { SheetPartContext } from './xlsx-package';
import { escapeXml } from './xlsx-text';
import { toXlsxSerial, toXlsxValue } from './xlsx-value';

/** Excel refuses a longer text in a condition. */
const MaxText = 255;
/** The most values Excel lists for one column. */
const MaxValues = 10_000;
/** Excel shows a longer number rounded, by the width of the column. */
const MaxPlainNumber = 11;
/** Currencies that both programs write with the same symbol. */
const Currencies = new Set(['USD', 'EUR', 'GBP', 'JPY', 'KRW']);
const DateText = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?$/;

/** A cell of a filtered column, as each program compares it. */
export type FilterCell = {
  /** The stored text, which is what the sheet compares. */
  text: string;
  /** What Excel compares. Undefined when it cannot be told here. */
  shown?: string;
  /** Excel searches in text only. */
  kind: 'text' | 'number' | 'date' | 'other';
};

function filterCell(raw: string, style: CellStyle, computed: boolean): FilterCell {
  const text = raw.trim();
  const value = toXlsxValue(raw, style, computed);
  if (value.type === 'text') return { text, shown: text, kind: 'text' };
  if (value.type !== 'number') {
    return { text, shown: text.toUpperCase(), kind: 'other' };
  }
  if (value.kind !== 'number') {
    const known = DateText.test(text) && style.nf !== 'time';
    return { text, shown: known ? text : undefined, kind: 'date' };
  }

  const format = () =>
    formatValue(value.text, style.nf, style.dp, {
      locale: 'en-US',
      currency: style.cu,
    });
  let shown: string | undefined;
  switch (style.nf) {
    case undefined:
    case 'plain':
      if (value.text.length <= MaxPlainNumber) shown = value.text;
      break;
    case 'number':
    case 'scientific':
      shown = format();
      break;
    case 'percent':
      // Excel's format for it has no thousands separator.
      shown = format().replace(/,/g, '');
      break;
    case 'currency':
      if (Currencies.has(style.cu ?? '')) shown = format();
      break;
  }
  return { text, shown, kind: 'number' };
}

/**
 * The cells below the header of `range` in the given columns, by column and
 * row. Empty ones are absent.
 */
export function readFilterCells(
  ws: Worksheet,
  range: Range,
  columns: ReadonlySet<number>,
): Map<number, Map<number, FilterCell>> {
  const result = new Map<number, Map<number, FilterCell>>();
  for (const c of columns) result.set(c, new Map());
  if (columns.size === 0) return result;

  const { coverToAnchor } = buildMergeCoverMap(
    safeWorksheetRecordEntries<MergeSpan>(ws.merges),
  );
  const anchors = new Map([...coverToAnchor.values()].map((sref) => [sref, '']));
  const cells: Array<{ r: number; c: number; v: string; cell: Cell }> = [];
  for (const [sref, cell] of getWorksheetEntries(ws)) {
    const v = normalizeFilterText(cell.v);
    if (!v) continue;
    if (anchors.has(sref)) anchors.set(sref, v);
    const { r, c } = parseRef(sref);
    if (r <= range[0].r || r > range[1].r || !columns.has(c)) continue;
    if (!coverToAnchor.has(sref)) cells.push({ r, c, v, cell });
  }
  const styles = new RowStyleResolver(ws);
  for (const { r, c, v, cell } of cells.sort((a, b) => a.r - b.r)) {
    styles.enter(r);
    result.get(c)!.set(r, filterCell(v, styles.at(r, c, cell.s), !!cell.f));
  }
  // The sheet gives a covered cell the value of its merge. In Excel it is empty.
  for (const [sref, anchor] of coverToAnchor) {
    const text = anchors.get(anchor)?.trim();
    if (!text) continue;
    const { r, c } = parseRef(sref);
    if (r <= range[0].r || r > range[1].r) continue;
    result.get(c)?.set(r, { text, shown: '', kind: 'text' });
  }
  return result;
}

/** Whether Excel's own form of a condition picks the same of these cells. */
export function excelFilterAgrees(
  condition: FilterCondition,
  cells: Iterable<FilterCell>,
): boolean {
  const value = (condition.value ?? '').trim().toLowerCase();
  const number = value ? Number(value) : NaN;
  for (const cell of cells) {
    const shown = cell.shown?.toLowerCase();
    let found: boolean;
    switch (condition.op) {
      case 'isEmpty':
      case 'isNotEmpty':
        found = shown === '';
        break;
      case 'contains':
      case 'notContains':
        found = cell.kind === 'text' && !!shown?.includes(value);
        break;
      case 'equals':
      case 'notEquals': {
        found = shown === value;
        if (cell.kind === 'text') break;
        // Excel compares the number or the text it shows, by its format.
        const stored =
          cell.kind === 'date' ? toXlsxSerial(cell.text) : Number(cell.text);
        const same = cell.kind === 'other' ? found : stored === number;
        if (shown === undefined || same !== found) return false;
        break;
      }
      default:
        return false;
    }
    const negative =
      condition.op === 'isNotEmpty' ||
      condition.op === 'notContains' ||
      condition.op === 'notEquals';
    if (matchesFilterCondition(cell.text, condition) !== (found !== negative)) {
      return false;
    }
  }
  return true;
}

/** An attribute value. A parser would turn a line break in one into a space. */
function attribute(text: string): string {
  return escapeXml(text).replace(
    /[\t\n\r]/g,
    (char) => `&#${char.charCodeAt(0)};`,
  );
}

/** The `<filters>` of a list of values, or undefined when it would differ. */
function valueList(
  values: string[],
  cells: ReadonlyMap<number, FilterCell>,
): string | undefined {
  const selected = new Set(values);
  if (selected.size === 0 || selected.size > MaxValues) return undefined;
  const missing = new Set(selected);
  missing.delete('');
  const picked: FilterCell[] = [];
  const others: FilterCell[] = [];
  for (const cell of cells.values()) {
    missing.delete(cell.text);
    (selected.has(cell.text) ? picked : others).push(cell);
  }
  for (const text of missing) picked.push(filterCell(text, {}, false));

  const texts = new Set<string>();
  const items = new Map<string, string>();
  const dates = new Map<string, string>();
  for (const { shown, kind } of picked) {
    // An empty one is a covered cell, which Excel would hide.
    if (!shown || shown.length > MaxText) return undefined;
    if (kind !== 'date') {
      texts.add(shown.toLowerCase());
      items.set(shown, `<filter val="${attribute(shown)}"/>`);
      continue;
    }
    const parts = DateText.exec(shown)!.slice(1).filter(Boolean).map(Number);
    const names = ['year', 'month', 'day', 'hour', 'minute', 'second'];
    const attributes = parts.map((part, i) => `${names[i]}="${part}"`).join(' ');
    dates.set(
      shown,
      `<dateGroupItem ${attributes} dateTimeGrouping="${names[parts.length - 1]}"/>`,
    );
  }
  // Excel compares in any case and by the shown text, and a day covers its
  // hours, so it can pick a cell the sheet hides.
  const collides = others.some(({ shown, kind }) => {
    // What Excel shows for it is not known, so it might be picked.
    if (shown === undefined) return true;
    if (shown === '') return selected.has('');
    return kind === 'date'
      ? dates.has(shown) || dates.has(shown.slice(0, 10))
      : texts.has(shown.toLowerCase());
  });
  if (collides) return undefined;
  return `<filters${selected.has('') ? ' blank="1"' : ''}>${[...items.values(), ...dates.values()].join('')}</filters>`;
}

function criterionXml(
  source: FilterCondition,
  cells: ReadonlyMap<number, FilterCell>,
): string | undefined {
  const condition = source && normalizeFilterCondition(source);
  if (!condition) return undefined;
  if (condition.op === 'in') return valueList(condition.values ?? [], cells);

  const value = condition.value ?? '';
  const isDate = toXlsxSerial(value) !== undefined;
  // Excel has no text to compare a date with, only the day in a list.
  if (isDate && condition.op === 'equals') return valueList([value], cells);
  if (isDate && condition.op === 'notEquals') return undefined;
  if (!excelFilterAgrees(condition, cells.values())) return undefined;

  // `*`, `?` and `~` stand for themselves only after a `~`.
  const text = value.replace(/[*?~]/g, '~$&');
  if (text.length > MaxText - 2) return undefined;
  const custom = (val: string, operator = '') =>
    `<customFilters><customFilter${operator} val="${attribute(val)}"/></customFilters>`;
  const not = ' operator="notEqual"';
  switch (condition.op) {
    case 'isEmpty':
      return '<filters blank="1"/>';
    case 'isNotEmpty':
      return custom(' ', not);
    case 'contains':
      return custom(`*${text}*`);
    case 'notContains':
      return custom(`*${text}*`, not);
    case 'equals':
      return custom(text);
    case 'notEquals':
      return custom(text, not);
    default:
      return undefined;
  }
}

/** The part of the filter's range that Excel's grid holds. */
function filterRange(filter: NonNullable<Worksheet['filter']>): Range | undefined {
  const { startRow, endRow, startCol, endCol } = filter;
  if (
    ![startRow, endRow, startCol, endCol].every((n) => Number.isInteger(n) && n > 0)
  ) {
    return undefined;
  }
  const [from, to] = toRange(
    { r: startRow, c: startCol },
    { r: endRow, c: endCol },
  );
  if (from.r > XlsxMaxRow || from.c > XlsxMaxColumn) return undefined;
  return [
    from,
    { r: Math.min(to.r, XlsxMaxRow), c: Math.min(to.c, XlsxMaxColumn) },
  ];
}

/**
 * The `<autoFilter>` element of a sheet, or ''. A condition is written only
 * when Excel picks the same rows by it; the others are counted, and the rows
 * they hide stay hidden.
 */
export function autoFilterXml({
  ws,
  report,
  index,
  name,
  definedNames,
}: SheetPartContext): string {
  const { filter } = ws;
  if (!filter) return '';
  const range = filterRange(filter);
  if (!range) {
    report.filters += 1;
    return '';
  }

  const [from, to] = range;
  const lastColumn = Math.max(filter.startCol, filter.endCol);
  const conditions = safeWorksheetRecordEntries<FilterCondition>(filter.columns)
    .map(([key, condition]) => ({ c: Number(key), condition }))
    // The sheet ignores a condition outside the range too.
    .filter(({ c }) => Number.isInteger(c) && c >= from.c && c <= lastColumn)
    .sort((a, b) => a.c - b.c);
  const cells = readFilterCells(
    ws,
    range,
    new Set(conditions.map(({ c }) => c).filter((c) => c <= to.c)),
  );
  let columns = '';
  for (const { c, condition } of conditions) {
    const column = cells.get(c);
    const xml = column && criterionXml(condition, column);
    if (!xml) {
      report.filters += 1;
      continue;
    }
    columns += `<filterColumn colId="${c - from.c}">${xml}</filterColumn>`;
  }

  const corner = (r: number, c: number) => `$${toColumnLabel(c)}$${r}`;
  const ref = `${corner(from.r, from.c)}:${corner(to.r, to.c)}`;
  // Excel keeps the range in this hidden name as well, and expects both.
  definedNames.push(
    `<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">${escapeXml(`'${name.replace(/'/g, "''")}'!${ref}`)}</definedName>`,
  );
  return `<autoFilter ref="${ref.replace(/\$/g, '')}">${columns}</autoFilter>`;
}
