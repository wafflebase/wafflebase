import type { Document } from '../model/types.js';
import type { Field, FieldList, FieldSlot } from '../model/fields.js';
import { BlockIndex, fieldSlots, gapsOf, isBlank, lineText, readGaps, slotKey } from './line-reader.js';
import { readFieldStates } from './field-states.js';

/** The field list itself is malformed: our own file is wrong, not a value. */
export class FieldListError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FieldListError';
  }
}

const ID = /^[a-z][a-z0-9_]{0,63}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PATTERN = 200;

/**
 * A quantified group or a back-reference can make matching take exponential
 * time. `(...)?` is harmless, and no field needs the others.
 */
const SLOW_PATTERN = /\)[*+{]|\\[1-9k]/;

function fail(at: string, message: string): never {
  throw new FieldListError(`${at}: ${message}`);
}

function object(value: unknown, at: string, required: string[], optional: string[] = []): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(at, 'must be an object');
  const known = [...required, ...optional];
  for (const key of Object.keys(value)) if (!known.includes(key)) fail(at, `unknown key "${key}"`);
  const record = value as Record<string, unknown>;
  for (const key of required) if (record[key] === undefined) fail(at, `"${key}" is missing`);
  return record;
}

function list(value: unknown, at: string, min = 1): unknown[] {
  if (!Array.isArray(value)) fail(at, 'must be a list');
  if (value.length < min) fail(at, 'must not be empty');
  return value;
}

function text(value: unknown, at: string): string {
  if (typeof value !== 'string' || value.trim() === '') fail(at, 'must be text');
  return value;
}

function id(value: unknown, at: string): string {
  if (typeof value !== 'string' || !ID.test(value)) fail(at, 'must match [a-z][a-z0-9_]*');
  return value;
}

function unique(values: string[], at: string): void {
  const twice = values.find((value, i) => values.indexOf(value) !== i);
  if (twice !== undefined) fail(at, `"${twice}" is used twice`);
}

function flags(record: Record<string, unknown>, keys: string[], at: string): void {
  for (const key of keys) {
    if (record[key] !== undefined && typeof record[key] !== 'boolean') fail(`${at}.${key}`, 'must be true or false');
  }
}

function parseSource(value: unknown): void {
  const source = object(value, 'source', ['name', 'law', 'revised', 'url', 'checkedAt']);
  for (const key of ['name', 'law', 'url']) text(source[key], `source.${key}`);
  if (!/^https?:\/\/\S+$/.test(source.url as string)) fail('source.url', 'must be a web address');
  for (const key of ['revised', 'checkedAt']) {
    if (typeof source[key] !== 'string' || !DAY.test(source[key])) fail(`source.${key}`, 'must be YYYY-MM-DD');
  }
}

function parseLine(value: unknown, at: string): void {
  const line = object(value, at, ['block', 'parts', 'fontSize']);
  text(line.block, `${at}.block`);
  if (typeof line.fontSize !== 'number' || !(line.fontSize > 0 && line.fontSize <= 100)) {
    fail(`${at}.fontSize`, 'must be a point size');
  }
  let last: 'text' | 'gap' | undefined;
  list(line.parts, `${at}.parts`).forEach((part, i) => {
    const here = `${at}.parts[${i}]`;
    const kind = typeof part === 'string' ? 'text' : 'gap';
    if (part === '') fail(here, 'must not be empty');
    if (kind === 'gap' && typeof object(part, here, ['gap']).gap !== 'string') fail(`${here}.gap`, 'must be text');
    // Two gaps in a row have no border between them.
    if (kind === last) fail(here, `two ${kind} parts in a row`);
    last = kind;
  });
}

function parseSlot(value: unknown, at: string): void {
  const slot = object(value, at, ['line', 'gap']);
  text(slot.line, `${at}.line`);
  if (!Number.isInteger(slot.gap) || (slot.gap as number) < 0) fail(`${at}.gap`, 'must be a gap number');
}

function parseSlots(value: unknown, at: string, min = 1): FieldSlot[] {
  const slots = list(value, at, min);
  slots.forEach((slot, i) => parseSlot(slot, `${at}[${i}]`));
  return slots as FieldSlot[];
}

const BASE = ['id', 'label', 'type'];
const BASE_OPTIONAL = ['group', 'help', 'required', 'personOnly', 'corporateNumber'];

function parseField(value: unknown, at: string): void {
  const type = (value as { type?: unknown } | null)?.type;
  const shape = (required: string[], optional: string[] = []): Record<string, unknown> =>
    object(value, at, [...BASE, ...required], [...BASE_OPTIONAL, ...optional]);
  let field: Record<string, unknown>;
  // A signature may have no blank of its own; it is listed as a reminder.
  const min = (value as { personOnly?: unknown } | null)?.personOnly === true ? 0 : 1;

  switch (type) {
    case 'text':
      field = shape(['slots'], ['multiline', 'pattern']);
      flags(field, ['multiline'], at);
      parseSlots(field.slots, `${at}.slots`, min);
      if (field.pattern !== undefined) parsePattern(field.pattern, `${at}.pattern`);
      break;
    case 'date':
      field = shape(['slots']);
      list(field.slots, `${at}.slots`, min).forEach((copy, i) => {
        const here = `${at}.slots[${i}]`;
        const parts = object(copy, here, ['y', 'm', 'd']);
        for (const key of ['y', 'm', 'd']) parseSlot(parts[key], `${here}.${key}`);
      });
      break;
    case 'choice': {
      field = shape(['mark', 'options'], ['multiple', 'symbol']);
      flags(field, ['multiple'], at);
      if (field.mark !== 'check' && field.mark !== 'strike-others') fail(`${at}.mark`, 'must be check or strike-others');
      if (field.symbol !== undefined) {
        if (field.mark !== 'check') fail(`${at}.symbol`, 'is only for check');
        if ([...text(field.symbol, `${at}.symbol`)].length !== 1) fail(`${at}.symbol`, 'must be one character');
      }
      const copies = new Set<number>();
      const names = list(field.options, `${at}.options`).map((entry, i) => {
        const here = `${at}.options[${i}]`;
        const option = object(entry, here, ['value', 'slots']);
        copies.add(parseSlots(option.slots, `${here}.slots`).length);
        return text(option.value, `${here}.value`);
      });
      unique(names, `${at}.options`);
      if (copies.size > 1) fail(`${at}.options`, 'every option needs the same number of copies');
      break;
    }
    case 'digits': {
      field = shape(['slots', 'align'], ['exact']);
      flags(field, ['exact'], at);
      if (field.align !== 'left' && field.align !== 'right') fail(`${at}.align`, 'must be left or right');
      const lengths = list(field.slots, `${at}.slots`, min).map((copy, i) => parseSlots(copy, `${at}.slots[${i}]`).length);
      if (new Set(lengths).size > 1) fail(`${at}.slots`, 'every copy needs the same number of cells');
      break;
    }
    case 'rows': {
      field = shape(['columns', 'rows']);
      const columns = list(field.columns, `${at}.columns`).map((entry, i) => {
        const column = object(entry, `${at}.columns[${i}]`, ['id', 'label']);
        text(column.label, `${at}.columns[${i}].label`);
        return id(column.id, `${at}.columns[${i}].id`);
      });
      unique(columns, `${at}.columns`);
      list(field.rows, `${at}.rows`, min).forEach((entry, i) => {
        const row = object(entry, `${at}.rows[${i}]`, columns);
        for (const column of columns) parseSlots(row[column], `${at}.rows[${i}].${column}`);
      });
      break;
    }
    default:
      fail(`${at}.type`, 'must be text, date, choice, digits or rows');
  }
  id(field.id, `${at}.id`);
  text(field.label, `${at}.label`);
  for (const key of ['group', 'help']) if (field[key] !== undefined) text(field[key], `${at}.${key}`);
  flags(field, ['required', 'personOnly', 'corporateNumber'], at);
}

function parsePattern(value: unknown, at: string): void {
  const pattern = text(value, at);
  if (pattern.length > MAX_PATTERN) fail(at, 'is too long');
  if (SLOW_PATTERN.test(pattern)) fail(at, 'must not repeat a group or refer back to one');
  try {
    new RegExp(`^(?:${pattern})$`, 'u');
  } catch {
    fail(at, 'is not a regular expression');
  }
}

/** What is wrong between lines and slots; needs no document. */
function slotProblems({ lines, fields }: FieldList): string[] {
  const problems: string[] = [];
  const blocks = new Map<string, string>();
  for (const [name, line] of Object.entries(lines)) {
    const other = blocks.get(line.block);
    if (other !== undefined) problems.push(`lines "${other}" and "${name}" are the same paragraph`);
    blocks.set(line.block, name);
  }
  const ids = new Set<string>();
  const users = new Map<string, string>();
  for (const field of fields) {
    if (ids.has(field.id)) problems.push(`field id "${field.id}" is used twice`);
    ids.add(field.id);
    for (const slot of fieldSlots(field)) {
      const line = Object.prototype.hasOwnProperty.call(lines, slot.line) ? lines[slot.line] : undefined;
      const gap = line && gapsOf(line)[slot.gap];
      if (gap === undefined) {
        problems.push(`field "${field.id}": line "${slot.line}" has no gap ${slot.gap}`);
        continue;
      }
      if (field.type === 'choice' && field.mark === 'strike-others' && isBlank(gap)) {
        problems.push(`field "${field.id}": gap ${slot.gap} of line "${slot.line}" has no words to strike`);
      }
      const key = slotKey(slot);
      const user = users.get(key);
      if (user !== undefined) {
        problems.push(`gap ${slot.gap} of line "${slot.line}" is used twice, by "${user}" and "${field.id}"`);
      }
      users.set(key, field.id);
    }
  }
  return problems;
}

function parseAtLeastOne(value: unknown, fields: Field[]): void {
  const byId = new Map(fields.map((field) => [field.id, field]));
  list(value, 'atLeastOne').forEach((group, i) => {
    const at = `atLeastOne[${i}]`;
    const ids = list(group, at).map((entry, j) => id(entry, `${at}[${j}]`));
    if (ids.length < 2) fail(at, 'must name two or more fields');
    unique(ids, at);
    for (const name of ids) {
      const field = byId.get(name);
      if (!field) fail(at, `there is no field "${name}"`);
      if (field.required) fail(at, `"${name}" is required by itself`);
      if (field.personOnly) fail(at, `"${name}" is personOnly`);
    }
  });
}

/** Check the shape of a field list. Throws `FieldListError` at the first fault. */
export function parseFieldList(value: unknown): FieldList {
  const root = object(value, 'field list', ['version', 'source', 'pages', 'lines', 'fields'], ['atLeastOne']);
  if (root.version !== 1) fail('version', 'must be 1');
  parseSource(root.source);
  if (!Number.isInteger(root.pages) || (root.pages as number) < 1) fail('pages', 'must be a page count');
  if (typeof root.lines !== 'object' || root.lines === null || Array.isArray(root.lines)) fail('lines', 'must be an object');
  for (const [name, line] of Object.entries(root.lines)) parseLine(line, `lines.${name}`);
  list(root.fields, 'fields').forEach((field, i) => parseField(field, `fields[${i}]`));
  const parsed = value as FieldList;
  const [problem] = slotProblems(parsed);
  if (problem !== undefined) throw new FieldListError(problem);
  if (root.atLeastOne !== undefined) parseAtLeastOne(root.atLeastOne, parsed.fields);
  return parsed;
}

/**
 * Compare a field list with the BLANK document it describes. Empty when every
 * line is its paragraph, word for word, and every gap can be read back.
 */
export function checkFieldList(doc: Document, fieldList: FieldList): string[] {
  const problems = slotProblems(fieldList);
  const index = new BlockIndex(doc);
  const used = new Set(fieldList.fields.flatMap((field) => fieldSlots(field).map(slotKey)));

  for (const [name, line] of Object.entries(fieldList.lines)) {
    gapsOf(line).forEach((_, gap) => {
      if (!used.has(slotKey({ line: name, gap }))) problems.push(`gap ${gap} of line "${name}" belongs to no field`);
    });
    const place = index.get(line.block);
    if (!place) {
      problems.push(`line "${name}": no paragraph, or more than one, has the id ${line.block}`);
      continue;
    }
    if (place.text !== lineText(line)) {
      problems.push(`line "${name}" is not the text of its paragraph`);
      continue;
    }
    const read = readGaps(line, place.text);
    if (!read.ok || read.gaps.some((gap, i) => gap.text !== gapsOf(line)[i])) {
      problems.push(`line "${name}" can be read in more than one way`);
    }
    // Such a row cuts off what does not fit, so a layout cannot tell.
    if (place.exactHeight) problems.push(`line "${name}" is in a table row of fixed height`);
  }
  if (problems.length > 0) return problems;

  for (const { id: field, value, filled } of readFieldStates(doc, fieldList).fields) {
    if ((value !== null && value !== undefined) || filled) problems.push(`field "${field}" is not blank`);
  }
  return problems;
}
