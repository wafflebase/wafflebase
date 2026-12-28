import { isIntersectRanges, parseRef, toSref } from '../model/core/coordinates';
import type {
  ConditionalFormatRule,
  ConditionalFormatStyle,
  Range,
} from '../model/core/types';
import type { Worksheet } from '../model/workbook/worksheet-document';
import { getWorksheetEntries } from '../model/workbook/worksheet-grid';
import { generateObjectId } from './xlsx-drawings';
import { excelSerialToDateString } from './xlsx-serial-date';
import { parseSqref } from './xlsx-sqref';
import { normalizeColor } from './xlsx-styles';
import {
  childrenByLocalName,
  directChildren,
  firstChildByLocalName,
  firstDirectChild,
  readText,
  tryParseXml,
} from './xlsx-xml';

/**
 * Ranges of the rules of one sheet. Every painted cell is tested against each,
 * and years of copy and paste can leave a file with tens of thousands.
 */
const MaxRanges = 2000;

const NumberLiteral = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?$/i;
/** How the exporter writes a date rule. Excel has none for a chosen date. */
const DateRule = /^AND\(ISNUMBER\(([A-Z]+\d+)\),INT\(\1\)([<>])(\d+)\)$/;
/** Before this, Excel's serials are a day off: it has a February 29, 1900. */
const FirstDate = '1900-03-01';

type Condition = Pick<ConditionalFormatRule, 'op' | 'value' | 'value2'>;

type SourceRule = {
  el: Element;
  ranges: Range[] | undefined;
  /** A rule of the extension list, which only newer Excel reads. */
  extension: boolean;
  priority: number;
  stops: boolean;
};

/**
 * A color, or `'unknown'` for one that cannot be told here, such as a tinted
 * theme color.
 */
function dxfColor(el: Element | null): string | undefined {
  if (!el || el.getAttribute('auto') || el.getAttribute('indexed') === '64') {
    return undefined;
  }
  const rgb = normalizeColor(el.getAttribute('rgb'));
  if (rgb) return rgb;
  if (Number(el.getAttribute('tint') ?? 0) === 0) {
    if (el.getAttribute('theme') === '0') return '#FFFFFF';
    if (el.getAttribute('theme') === '1') return '#000000';
  }
  return 'unknown';
}

/**
 * The formats rules point at with `dxfId`. Undefined for one with nothing the
 * sheet can apply, or with a color that cannot be resolved: half of a color
 * pair could leave white text on white.
 */
function parseDxfs(
  stylesXml: string | undefined,
): Array<ConditionalFormatStyle | undefined> {
  const root = stylesXml ? tryParseXml(stylesXml) : undefined;
  const dxfs = root && firstChildByLocalName(root, 'dxfs');
  if (!dxfs) return [];
  return directChildren(dxfs, 'dxf').map((dxf) => {
    const style: ConditionalFormatStyle = {};
    const font = firstDirectChild(dxf, 'font');
    if (font) {
      for (const key of ['b', 'i', 'u'] as const) {
        const toggle = firstDirectChild(font, key);
        // Switched off is a format too: it turns off what the cell has.
        if (toggle) {
          style[key] = !['0', 'false', 'none'].includes(
            toggle.getAttribute('val') ?? '',
          );
        }
      }
      const tc = dxfColor(firstDirectChild(font, 'color'));
      if (tc) style.tc = tc;
    }
    const fill = firstDirectChild(dxf, 'fill');
    const pattern = fill && firstDirectChild(fill, 'patternFill');
    if (pattern && (pattern.getAttribute('patternType') ?? 'solid') === 'solid') {
      // Unlike in a cell format, the background is the color of a solid fill.
      const bg =
        dxfColor(firstDirectChild(pattern, 'bgColor')) ??
        dxfColor(firstDirectChild(pattern, 'fgColor'));
      if (bg) style.bg = bg;
    }
    return Object.keys(style).length > 0 &&
      style.tc !== 'unknown' &&
      style.bg !== 'unknown'
      ? style
      : undefined;
  });
}

type NumericKind = 'number' | 'day' | 'time';

/** Finds the numbers and dates of a sheet, which are both numbers to Excel. */
class NumericCells {
  /** Rows by kind and column, in order. */
  private readonly rows: Record<NumericKind, Map<number, number[]>> = {
    number: new Map(),
    day: new Map(),
    time: new Map(),
  };

  constructor(worksheet: Worksheet) {
    for (const [sref, { v }] of getWorksheetEntries(worksheet)) {
      const kind = !v
        ? undefined
        : /^\d{4}-\d{2}-\d{2}$/.test(v)
          ? 'day'
          : /^(?:\d{4}-\d{2}-\d{2} )?\d{2}:\d{2}:\d{2}$/.test(v)
            ? 'time'
            : NumberLiteral.test(v)
              ? 'number'
              : undefined;
      if (!kind) continue;
      const { r, c } = parseRef(sref);
      const rows = this.rows[kind].get(c);
      if (rows) rows.push(r);
      else this.rows[kind].set(c, [r]);
    }
    for (const columns of Object.values(this.rows)) {
      for (const rows of columns.values()) rows.sort((a, b) => a - b);
    }
  }

  has(kind: NumericKind, ranges: Range[]): boolean {
    for (const [from, to] of ranges) {
      for (const [column, rows] of this.rows[kind]) {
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

function serialToDate(serial: number, date1904: boolean): string | undefined {
  if (!Number.isInteger(serial)) return undefined;
  const date = excelSerialToDateString(serial, date1904);
  return date?.length === FirstDate.length && date >= FirstDate
    ? date
    : undefined;
}

/** The keyword of a search, unless it has a wildcard, which sheets lack. */
function searchText(text: string | null): string | undefined {
  if (!text || text !== text.trim()) return undefined;
  if (/[*?]/.test(text.replace(/~[*?~]/g, ''))) return undefined;
  return text.replace(/~([*?~])/g, '$1');
}

/** The first cell of a rule's ranges, which its formula is written for. */
function firstCell(ranges: Range[]): string {
  return toSref({
    r: Math.min(...ranges.map(([from]) => from.r)),
    c: Math.min(...ranges.map(([from]) => from.c)),
  });
}

/** The condition with the same meaning here, or undefined without one. */
function toCondition(
  el: Element,
  ranges: Range[],
  cells: () => NumericCells,
  date1904: boolean,
): Condition | undefined {
  const formulas = directChildren(el, 'formula').map((f) => readText(f).trim());
  switch (el.getAttribute('type')) {
    case 'containsBlanks':
      return { op: 'isEmpty' };
    case 'notContainsBlanks':
      return { op: 'isNotEmpty' };
    case 'containsText': {
      const value = searchText(el.getAttribute('text'));
      return value ? { op: 'textContains', value } : undefined;
    }
    case 'expression': {
      const [, ref, sign, serial] = DateRule.exec(formulas[0] ?? '') ?? [];
      if (!ref || ref !== firstCell(ranges)) return undefined;
      const value = serialToDate(Number(serial), date1904);
      return value
        ? { op: sign === '<' ? 'dateBefore' : 'dateAfter', value }
        : undefined;
    }
    case 'cellIs':
      break;
    default:
      return undefined;
  }

  if (!formulas.length || !formulas.every((f) => NumberLiteral.test(f))) {
    return undefined;
  }
  const operands = formulas.map(Number);
  const has = (kind: NumericKind) => cells().has(kind, ranges);
  const operator = el.getAttribute('operator');
  if (operator === 'between') {
    const [low, high] = operands;
    return high !== undefined && low <= high && !has('day') && !has('time')
      ? { op: 'between', value: String(low), value2: String(high) }
      : undefined;
  }
  if (operator !== 'greaterThan' && operator !== 'lessThan') return undefined;
  // Excel has one comparison for numbers and dates. Here they are different
  // rules, so the cells decide, and a mix of both has none.
  if (has('time')) return undefined;
  if (has('day')) {
    const value = serialToDate(operands[0], date1904);
    return value && !has('number')
      ? { op: operator === 'lessThan' ? 'dateBefore' : 'dateAfter', value }
      : undefined;
  }
  return operator === 'greaterThan'
    ? { op: 'greaterThan', value: String(operands[0]) }
    : undefined;
}

/** Every rule of the sheet, the one that wins first. */
function readRules(doc: Document): SourceRule[] {
  const rules: SourceRule[] = [];
  const linked = new Set<string>();
  const add = (el: Element, sqref: string, extension: boolean) => {
    const priority = Number(el.getAttribute('priority') ?? NaN);
    rules.push({
      el,
      ranges: parseSqref(sqref),
      extension,
      priority: Number.isFinite(priority) ? priority : Infinity,
      stops: ['1', 'true'].includes(el.getAttribute('stopIfTrue') ?? ''),
    });
  };
  const blocks = childrenByLocalName(doc, 'conditionalFormatting');
  const inSheet = (block: Element) =>
    block.parentElement === doc.documentElement;
  for (const block of blocks.filter(inSheet)) {
    for (const el of directChildren(block, 'cfRule')) {
      add(el, block.getAttribute('sqref') ?? '', false);
      const id = firstChildByLocalName(el, 'id');
      if (id) linked.add(readText(id));
    }
  }
  for (const block of blocks.filter((each) => !inSheet(each))) {
    for (const el of directChildren(block, 'cfRule')) {
      // The other half of a rule above, such as the look of a data bar.
      if (linked.has(el.getAttribute('id') ?? '')) continue;
      add(el, readText(firstDirectChild(block, 'sqref')), true);
    }
  }
  return rules.sort((a, b) =>
    a.priority === b.priority ? 0 : a.priority - b.priority,
  );
}

/**
 * Reads the conditional formatting of a sheet into `worksheet`, whose cells
 * are there already. Returns how many rules were left out: a rule is kept only
 * when one here means the same.
 */
export async function importConditionalFormats(params: {
  worksheetDoc: Document;
  worksheet: Worksheet;
  loadStylesXml(): Promise<string | undefined>;
  date1904: boolean;
}): Promise<number> {
  const { worksheetDoc, worksheet, loadStylesXml, date1904 } = params;
  const source = readRules(worksheetDoc);
  if (source.length === 0) return 0;

  const dxfs = parseDxfs(await loadStylesXml());
  let index: NumericCells | undefined;
  const cells = () => (index ??= new NumericCells(worksheet));

  const kept: ConditionalFormatRule[] = [];
  const stops: Array<{ ranges: Range[]; style?: ConditionalFormatStyle }> = [];
  let budget = MaxRanges;
  for (const { el, ranges, extension, stops: isStop } of source) {
    if (!ranges) {
      // Where it stops the rules below it is unknown, so none can be kept.
      if (isStop) break;
      continue;
    }
    const dxfId = el.getAttribute('dxfId');
    const style = dxfId === null ? undefined : dxfs[Number(dxfId)];
    // A color scale, say: it is left out whatever its size, and stops nothing.
    if ((!style || extension) && !isStop) continue;
    budget -= ranges.length;
    // The rest are of a lower priority, so none of them hides one that stays.
    if (budget < 0) break;

    // The sheet applies every rule that matches. A rule under one that stops
    // is the same there only if it sets nothing the stopping one does not.
    const stopped = stops.some(
      (stop) =>
        !Object.keys(style ?? {}).every((key) => key in (stop.style ?? {})) &&
        isIntersectRanges(stop.ranges, ranges),
    );
    const condition =
      style && !extension && !stopped
        ? toCondition(el, ranges, cells, date1904)
        : undefined;
    if (style && condition) {
      kept.push({
        id: generateObjectId('cf'),
        ranges,
        ...condition,
        style: { ...style },
      });
    }
    if (isStop) stops.push({ ranges, style: condition && style });
  }
  // Later rules win in the sheet, and earlier ones in Excel.
  if (kept.length > 0) worksheet.conditionalFormats = kept.reverse();
  return source.length - kept.length;
}
