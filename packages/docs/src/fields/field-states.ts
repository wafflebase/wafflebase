import type { Block, Document } from '../model/types.js';
import type {
  Field,
  FieldLine,
  FieldList,
  FieldProblem,
  FieldProblemCode,
  FieldSlot,
  FieldState,
  FieldValue,
} from '../model/fields.js';
import { BlockIndex, fieldSlots, gapsOf, isBlank, readGaps } from './line-reader.js';
import type { BlockPlace, GapText, LineRead } from './line-reader.js';

export interface SlotPlace {
  line: FieldLine;
  place: BlockPlace;
  /** What the blank document has in the gap. */
  blank: string;
  gap: GapText;
}

type OneOf<T extends Field['type']> = Extract<Field, { type: T }>;

const PROBLEMS: Record<FieldProblemCode, string> = {
  MISSING: 'the paragraph it is written in is gone',
  CHANGED: "the document's own text around it was changed",
  UNREADABLE: "its answer repeats the document's own words, so it cannot be told where it ends",
};

/** Reads the answers of one document. Broken lines are read once and kept. */
export class FieldReader {
  readonly index: BlockIndex;
  private readonly reads = new Map<string, LineRead>();

  constructor(
    doc: Document,
    private readonly list: FieldList,
  ) {
    this.index = new BlockIndex(doc);
  }

  problem(field: Field): FieldProblem | undefined {
    for (const { line } of fieldSlots(field)) {
      const read = this.read(line);
      if (!read.ok) {
        return { field: field.id, code: read.code, message: `"${field.label}": ${PROBLEMS[read.code]}.` };
      }
    }
    if (field.type === 'choice' && field.mark === 'strike-others') {
      const reworded = fieldSlots(field).some((slot) => this.slot(slot).gap.text !== this.slot(slot).blank);
      if (reworded) return { field: field.id, code: 'CHANGED', message: `"${field.label}": ${PROBLEMS.CHANGED}.` };
    }
    return undefined;
  }

  private read(name: string): LineRead {
    let read = this.reads.get(name);
    if (!read) {
      const line = this.list.lines[name];
      const place = this.index.get(line.block);
      read = place ? readGaps(line, place.text) : { ok: false, code: 'MISSING' };
      this.reads.set(name, read);
    }
    return read;
  }

  /** Only for a field without a problem. */
  slot(slot: FieldSlot): SlotPlace {
    const line = this.list.lines[slot.line];
    const read = this.read(slot.line);
    const place = this.index.get(line.block);
    if (!read.ok || !place) throw new Error(`Line "${slot.line}" cannot be read`);
    return { line, place, blank: gapsOf(line)[slot.gap], gap: read.gaps[slot.gap] };
  }

  /** The answer in one gap, '' while it is as the blank document has it. */
  text(slot: FieldSlot): string {
    const { gap, blank } = this.slot(slot);
    const text = gap.text.trim();
    return text === blank.trim() ? '' : text;
  }

  /** Whether all of the slot's text is struck, or with `wanted` false, none of it. */
  struck(slot: FieldSlot, wanted = true): boolean {
    const { gap, place } = this.slot(slot);
    return isStruck(place.block, gap.start, gap.end, wanted);
  }

  date(copy: OneOf<'date'>['slots'][number]): string {
    const [y, m, d] = [this.text(copy.y), this.text(copy.m), this.text(copy.d)];
    if (!y && !m && !d) return '';
    const digits = [y, m, d].every((part) => /^\d+$/.test(part));
    // Something a person has begun or written their own way is shown as it is.
    if (!digits) return [y, m, d].join('-');
    return [(y.length === 2 ? this.century(copy.y) : '') + y, m.padStart(2, '0'), d.padStart(2, '0')].join('-');
  }

  /** "20" where the form prints "20  년", so only two digits go in the gap. */
  century(slot: FieldSlot): '' | '20' {
    const { parts } = this.list.lines[slot.line];
    let gap = -1;
    const at = parts.findIndex((part) => typeof part !== 'string' && ++gap === slot.gap);
    const before = parts[at - 1];
    return typeof before === 'string' && /(^|\D)20$/.test(before) ? '20' : '';
  }

  /** The digits of one copy; a blank cell between two of them is a space. */
  digits(copy: FieldSlot[]): string {
    return copy.map((slot) => this.text(slot) || ' ').join('').trim();
  }

  /**
   * The options chosen in one copy. Null while nothing is marked; with
   * strike-others every option can be struck, which chooses none.
   */
  choice(field: OneOf<'choice'>, copy: number): string[] | null {
    const marked = field.options.map(({ slots }) =>
      field.mark === 'check' ? this.text(slots[copy]) !== '' : this.struck(slots[copy]),
    );
    if (!marked.includes(true)) return null;
    return field.options.filter((_, i) => marked[i] === (field.mark === 'check')).map((option) => option.value);
  }

  /** The answer of a field without a problem. Copies are read until one has it. */
  value(field: Field): FieldValue | null {
    switch (field.type) {
      case 'text':
        return first(field.slots, (slot) => this.text(slot));
      case 'date':
        return first(field.slots, (copy) => this.date(copy));
      case 'digits':
        return first(field.slots, (copy) => this.digits(copy));
      case 'choice': {
        for (let copy = 0; copy < field.options[0].slots.length; copy++) {
          const chosen = this.choice(field, copy);
          if (!chosen || chosen.length === 0) continue;
          return field.multiple || chosen.length > 1 ? chosen : chosen[0];
        }
        return null;
      }
      case 'rows': {
        const rows = field.rows.map((row) => {
          const answers: Record<string, string> = {};
          for (const { id } of field.columns) {
            const answer = first(row[id], (slot) => this.text(slot));
            if (answer !== null) answers[id] = answer;
          }
          return answers;
        });
        while (rows.length > 0 && Object.keys(rows[rows.length - 1]).length === 0) rows.pop();
        return rows.length > 0 ? rows : null;
      }
    }
  }

  /** Whether anything is in the field; null when it has no place of its own. */
  filled(field: Field): boolean | null {
    return fieldSlots(field).length === 0 ? null : this.value(field) !== null;
  }
}

function first<T>(copies: T[], read: (copy: T) => string): string | null {
  for (const copy of copies) {
    const value = read(copy);
    if (value !== '') return value;
  }
  return null;
}

function isStruck(block: Block, start: number, end: number, wanted: boolean): boolean {
  let pos = 0;
  for (const { text, style } of block.inlines) {
    const from = Math.max(pos, start);
    const to = Math.min(pos + text.length, end);
    if (from < to && !isBlank(text.slice(from - pos, to - pos)) && !!style.strikethrough !== wanted) return false;
    pos += text.length;
  }
  return end > start;
}

/** Every field with its answer as the document has it now. */
export function readFieldStates(doc: Document, list: FieldList): { fields: FieldState[]; problems: FieldProblem[] } {
  const reader = new FieldReader(doc, list);
  const problems: FieldProblem[] = [];
  const fields = list.fields.map((field) => {
    const problem = reader.problem(field);
    if (problem) problems.push(problem);
    const state: FieldState = { id: field.id, label: field.label, type: field.type };
    if (field.group !== undefined) state.group = field.group;
    if (field.help !== undefined) state.help = field.help;
    if (field.required) state.required = true;
    if (field.type === 'text' && field.multiline) state.multiline = true;
    if (field.type === 'choice') {
      if (field.multiple) state.multiple = true;
      state.options = field.options.map((option) => option.value);
    }
    if (field.type === 'digits' && field.slots.length > 0) state.length = field.slots[0].length;
    if (field.type === 'rows') {
      state.columns = field.columns.map(({ id, label }) => ({ id, label }));
      state.maxRows = field.rows.length;
    }
    if (field.personOnly) {
      state.personOnly = true;
      state.filled = problem ? null : reader.filled(field);
    } else {
      state.value = problem ? null : reader.value(field);
    }
    return state;
  });
  return { fields, problems };
}

/**
 * The groups of `atLeastOne` that no field of answers, to spread into a result;
 * nothing when there is none. A field nobody can read may well be filled.
 */
export function missingOneOf(
  list: FieldList,
  { fields, problems }: { fields: FieldState[]; problems: FieldProblem[] },
): { missingOneOf?: string[][] } {
  const unreadable = new Set(problems.map((problem) => problem.field));
  const blank = new Set(fields.filter(({ id, value }) => !value?.length && !unreadable.has(id)).map(({ id }) => id));
  return blankGroups(list, (id) => blank.has(id));
}

export function blankGroups({ atLeastOne = [] }: FieldList, isBlank: (id: string) => boolean): { missingOneOf?: string[][] } {
  const groups = atLeastOne.filter((group) => group.every(isBlank));
  return groups.length > 0 ? { missingOneOf: groups } : {};
}
