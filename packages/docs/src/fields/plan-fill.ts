import type { Document } from '../model/types.js';
import type {
  Field,
  FieldList,
  FieldValue,
  FillEdit,
  FillError,
  FillOptions,
  FillOutcome,
  FillPlan,
  FillSpan,
} from '../model/fields.js';
import { FieldReader, blankGroups } from './field-states.js';
import type { SlotPlace } from './field-states.js';
import { MAX_TOTAL, blankCopies, checkValue, valueSize } from './field-values.js';
import type { SlotWrite } from './field-values.js';
import { applyFillEdits } from './fill-edits.js';
import { answerWords } from './answer-words.js';
import { fitUnits, narrowVariants, ownScale, textOf, writeVariants } from './fit.js';
import type { FillMeasure } from './fill-measure.js';
import type { FitUnit, Overflow } from './fit.js';
import { isBlank } from './line-reader.js';

/**
 * Work out the edits that fill `values` into `doc`. Nothing is changed: the
 * outcome is either every edit, with values set smaller where a table row
 * would grow, or every error.
 *
 * The layout is compared with the same document with the given fields blank, so
 * neither a person's edits nor answers already there count as running over.
 * `measure` is to give the lines of the paragraphs in `blocks`.
 */
export function planFill(
  doc: Document,
  list: FieldList,
  values: Record<string, FieldValue>,
  options: FillOptions,
  measure: Measure,
): FillOutcome {
  return plan(doc, list, values, options, measure, false);
}

/**
 * `planFill` for what a person typed themselves: it takes the person-only
 * fields and identity numbers too. Not in the node entry, so that no server,
 * and so no agent, can call it. Keep it out of there, and do not make it an
 * option of `planFill`.
 */
export function planPersonFill(
  doc: Document,
  list: FieldList,
  values: Record<string, FieldValue>,
  options: FillOptions,
  measure: Measure,
): FillOutcome {
  return plan(doc, list, values, options, measure, true);
}

type Measure = (doc: Document, blocks: ReadonlySet<string>) => FillMeasure;

function plan(
  doc: Document,
  list: FieldList,
  values: Record<string, FieldValue>,
  options: FillOptions,
  measure: Measure,
  byPerson: boolean,
): FillOutcome {
  const reader = new FieldReader(doc, list);
  const { writes, errors } = collectWrites(list, values, options, reader, byPerson);
  if (errors.length > 0) return { ok: false, errors };

  const fixed: { slot: SlotPlace; span: FillSpan }[] = [];
  const units: FitUnit[] = [];
  for (const { field, write } of writes) {
    const slot = reader.slot(write.slot);
    if (write.strike !== undefined) {
      if (!reader.struck(write.slot, write.strike)) {
        const { start, end, text } = slot.gap;
        fixed.push({ slot, span: { start, end, text, strikethrough: write.strike } });
      }
    } else if (write.text === null) {
      const span = blankSpan(slot);
      if (span) fixed.push({ slot, span });
    } else {
      const { variants, excess } = writeVariants(slot, write.text, field.type === 'choice');
      units.push({ field: field.id, part: write.part, slot, value: write.text, variants, narrow: narrowVariants(slot, variants), excess, words: field.type === 'choice' ? [] : answerWords(write.text), at: 0 });
    }
  }

  const edits = (): FillEdit[] => {
    const spans = [...fixed];
    for (const { slot, variants, at } of units) {
      const variant = variants[at];
      const span = variant ? gapSpan(slot, variant.text, variant.fontSize, variant.charScale ?? ownScale(slot)) : blankSpan(slot);
      if (span) spans.push({ slot, span });
    }
    const merged = mergeSpans(spans);
    const whole = new Set(units.filter((unit) => unit.keepWords).map((unit) => unit.slot.line.block));
    for (const edit of merged) if (whole.has(edit.block)) edit.keepWords = true;
    return merged;
  };
  /** Where the gap of a unit starts in its paragraph, as filled now. */
  const startOf = ({ slot }: FitUnit): number => {
    let start = slot.gap.start;
    const before = ({ slot: other }: { slot: SlotPlace }): boolean =>
      other.line.block === slot.line.block && other.gap.start < slot.gap.start;
    for (const { span } of fixed.filter(before)) start += span.text.length - (span.end - span.start);
    for (const other of units.filter(before)) start += textOf(other).length - other.slot.gap.text.length;
    return start;
  };
  const blocks = new Set(units.map(({ slot }) => slot.line.block));
  const layout = (): FillMeasure => {
    const result = measure(applyFillEdits(doc, edits()), blocks);
    // Without this a wrong count would hide values that run over.
    if (result.rowHeights.length !== reader.index.rowCount) throw new Error('Layout and document differ in table rows');
    return result;
  };

  const { overflows, pages } = fitUnits(units, options.allowOverflow === true, layout, startOf);
  if (overflows.length > 0 && !options.allowOverflow) return { ok: false, errors: overflowErrors(list, overflows) };

  return { ok: true, plan: { edits: edits(), ...summary(list, values, options, reader, units), pages } };
}

function collectWrites(
  list: FieldList,
  values: Record<string, FieldValue>,
  options: FillOptions,
  reader: FieldReader,
  byPerson: boolean,
): { writes: { field: Field; write: SlotWrite }[]; errors: FillError[] } {
  const fields = new Map(list.fields.map((field) => [field.id, field]));
  const errors: FillError[] = [];
  const writes: { field: Field; write: SlotWrite }[] = [];
  const usable = (id: string): Field | undefined => {
    const field = fields.get(id);
    if (!field) {
      // The caller chose this text, so only something shaped like an id is repeated.
      const named = /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : '?';
      errors.push({ field: named, code: 'UNKNOWN_FIELD', message: 'The document has no such field; list its fields first.' });
      return undefined;
    }
    if (field.personOnly && !byPerson) {
      errors.push({
        field: id,
        code: 'PERSON_ONLY',
        message: `"${field.label}" is for the person to write, in the document or on paper.`,
      });
      return undefined;
    }
    const problem = reader.problem(field);
    if (problem) {
      errors.push({ field: id, code: 'FIELD_BROKEN', message: `${problem.message.slice(0, -1)}; only a person can fill it now.` });
      return undefined;
    }
    return field;
  };

  const clear = [...new Set(options.clear ?? [])];
  for (const id of clear) {
    const field = usable(id);
    if (!field) continue;
    if (Object.prototype.hasOwnProperty.call(values, id)) {
      errors.push({ field: id, code: 'BAD_VALUE', message: `"${field.label}" is both filled and cleared.` });
      continue;
    }
    for (const copy of blankCopies(field)) for (const write of copy.writes) writes.push({ field, write });
  }

  let total = 0;
  for (const [id, value] of Object.entries(values)) {
    if (clear.includes(id)) continue;
    total += valueSize(value);
    if (total > MAX_TOTAL) {
      const named = fields.has(id) ? id : '?';
      errors.push({ field: named, code: 'BAD_VALUE', message: `The values are over ${MAX_TOTAL} characters together.` });
      break;
    }
    const field = usable(id);
    if (!field) continue;
    // A person may write an identity number anywhere, as they may in the page.
    const checked = checkValue(byPerson ? { ...field, corporateNumber: true } : field, value, reader);
    if ('error' in checked) {
      errors.push(checked.error);
      continue;
    }
    // Fewer rows than before: without overwrite, the ones after them stay.
    const changing = checked.copies.filter((copy) => !copy.same && !(copy.extra && !options.overwrite));
    if (!options.overwrite && changing.some((copy) => !copy.blank)) {
      errors.push({
        field: id,
        code: 'ALREADY_FILLED',
        message: `"${field.label}" has a different value; pass overwrite to replace it.`,
      });
      continue;
    }
    for (const copy of changing) for (const write of copy.writes) writes.push({ field, write });
  }
  return { writes, errors };
}

/**
 * Replace the gap's text with `target`, leaving the spaces both have at either
 * end, so they keep their own style.
 */
function gapSpan({ gap }: SlotPlace, target: string, fontSize?: number, charScale?: number): FillSpan | undefined {
  if (gap.text === target) return undefined;
  const shorter = Math.min(gap.text.length, target.length);
  const isSpace = (char: string): boolean => isBlank(char);
  let head = 0;
  while (head < shorter && gap.text[head] === target[head] && isSpace(target[head])) head++;
  let tail = 0;
  while (
    tail < shorter - head &&
    gap.text[gap.text.length - 1 - tail] === target[target.length - 1 - tail] &&
    isSpace(target[target.length - 1 - tail])
  ) {
    tail++;
  }
  const span: FillSpan = {
    start: gap.start + head,
    end: gap.end - tail,
    text: target.slice(head, target.length - tail),
  };
  if (fontSize !== undefined) span.fontSize = fontSize;
  if (charScale !== undefined) span.charScale = charScale;
  return span;
}

/** Put the blank document's text back, at the size the line's values have. */
function blankSpan(slot: SlotPlace): FillSpan | undefined {
  return gapSpan(slot, slot.blank, isBlank(slot.gap.text) ? undefined : slot.line.fontSize, ownScale(slot));
}

function mergeSpans(spans: { slot: SlotPlace; span: FillSpan }[]): FillEdit[] {
  const edits = new Map<string, FillEdit>();
  for (const { slot, span } of spans) {
    const { block } = slot.line;
    let edit = edits.get(block);
    if (!edit) edits.set(block, (edit = { block, expected: slot.place.text, spans: [] }));
    edit.spans.push(span);
  }
  for (const edit of edits.values()) edit.spans.sort((a, b) => a.start - b.start);
  return [...edits.values()];
}

function overflowErrors(list: FieldList, overflows: Overflow[]): FillError[] {
  const errors: (FillError & { lines: number; part?: string })[] = [];
  for (const { unit, height, cut } of overflows) {
    const size = unit.variants[unit.variants.length - 1].fontSize;
    // Points to pixels, with the space between lines.
    const lines = height === undefined ? 0 : Math.max(1, Math.round(height / (size * (4 / 3) * 1.3)));
    // Copies of one answer differ in width; the worst of them says it all.
    const other = errors.find((error) => error.field === unit.field && error.part === unit.part);
    if (other && other.lines >= lines) continue;
    if (other) errors.splice(errors.indexOf(other), 1);
    const label = list.fields.find((field) => field.id === unit.field)?.label ?? unit.field;
    const over = lines === 0 ? 'onto another page' : `by about ${lines} ${lines === 1 ? 'line' : 'lines'}`;
    const how = cut ? 'has a number or word that would be cut in two at the end of a line' : `runs over ${over}`;
    errors.push({
      field: unit.field,
      code: 'OVERFLOW',
      message: `"${label}"${unit.part ? ` (${unit.part})` : ''} ${how}, even at ${size} pt; shorten it, or allow overflow.`,
      lines,
      part: unit.part,
    });
  }
  return errors.map(({ field, code, message }) => ({ field, code, message }));
}

function summary(
  list: FieldList,
  values: Record<string, FieldValue>,
  { clear = [] }: FillOptions,
  reader: FieldReader,
  units: FitUnit[],
): Pick<FillPlan, 'filled' | 'shrunk' | 'missingRequired' | 'missingOneOf' | 'personOnly'> {
  const given = new Set(Object.keys(values));
  const shrunk = new Map<string, { field: string; from: number; to: number }>();
  for (const { field, slot, variants, at } of units) {
    const from = slot.line.fontSize;
    const to = variants[at].fontSize;
    const other = shrunk.get(field);
    if (to < from && (!other || to < other.to)) shrunk.set(field, { field, from, to });
  }
  const ids = (keep: (field: Field) => boolean): string[] => list.fields.filter(keep).map((field) => field.id);
  const isBlank = (field: Field): boolean =>
    !given.has(field.id) &&
    // A broken field may well be filled; `problems` lists it.
    !reader.problem(field) &&
    (clear.includes(field.id) || reader.value(field) === null);
  const blank = new Set(ids((field) => !field.personOnly && isBlank(field)));
  return {
    filled: ids((field) => given.has(field.id)),
    shrunk: [...shrunk.values()],
    missingRequired: ids((field) => field.required === true && blank.has(field.id)),
    ...blankGroups(list, (id) => blank.has(id)),
    personOnly: ids((field) => field.personOnly === true && (reader.problem(field) !== undefined || !reader.filled(field))),
  };
}
