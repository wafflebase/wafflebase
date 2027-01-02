import type { Block, Document } from '../model/types.js';
import { getBlockText } from '../model/types.js';
import { laysOutTables } from './fill-measure.js';
import type { Field, FieldLine, FieldProblemCode, FieldSlot } from '../model/fields.js';

/** A paragraph and where its height shows. */
export interface BlockPlace {
  block: Block;
  text: string;
  /**
   * First and last row it is in, of the innermost table around it; counted as
   * in `FillMeasure.rowHeights`. Absent outside tables.
   */
  rows?: [number, number];
  /** How many tables it is inside of. */
  depth: number;
  exactHeight: boolean;
}

/** Paragraphs of the body by block id, those in nested tables included. */
export class BlockIndex {
  private readonly places = new Map<string, BlockPlace | null>();
  private readonly ids = new Set<string>();
  /** Rows of every table that is laid out. */
  readonly rowCount: number;

  constructor(doc: Document) {
    let count = 0;
    const walk = (blocks: Block[], rows: [number, number] | undefined, depth: number, exactHeight: boolean, laidOut = true): void => {
      for (const block of blocks) {
        this.ids.add(block.id);
        if (!block.tableData) {
          // An id found twice names no place; `null` keeps it unusable.
          const place = { block, text: getBlockText(block), rows, depth, exactHeight };
          this.places.set(block.id, this.places.has(block.id) ? null : place);
          continue;
        }
        const { tableData } = block;
        const first = count;
        if (laidOut) count += tableData.rows.length;
        tableData.rows.forEach((row, r) => {
          row.cells.forEach((cell, c) => {
            const last = Math.min(r + Math.max(1, cell.rowSpan ?? 1), tableData.rows.length) - 1;
            // A table that is not laid out has no rows of its own to grow.
            const inside: [number, number] | undefined = laidOut ? [first + r, first + last] : rows;
            walk(cell.blocks, inside, depth + 1, exactHeight || row.exactHeight === true, laidOut && laysOutTables(cell, c, tableData, depth));
          });
        });
      }
    };
    walk(doc.blocks, undefined, 0, false);
    this.rowCount = count;
  }

  /** Whether a block, a table included, has this id, or several do. */
  has(id: string): boolean {
    return this.ids.has(id);
  }

  get(id: string): BlockPlace | undefined {
    return this.places.get(id) ?? undefined;
  }
}

/** One gap as the document has it now. */
export interface GapText {
  start: number;
  end: number;
  text: string;
}

export type LineRead = { ok: true; gaps: GapText[] } | { ok: false; code: FieldProblemCode };

export function lineText(line: FieldLine): string {
  return line.parts.map((part) => (typeof part === 'string' ? part : part.gap)).join('');
}

/** Every slot a field writes to, copies and rows included. */
export function fieldSlots(field: Field): FieldSlot[] {
  switch (field.type) {
    case 'text':
      return field.slots;
    case 'date':
      return field.slots.flatMap(({ y, m, d }) => [y, m, d]);
    case 'choice':
      return field.options.flatMap((option) => option.slots);
    case 'digits':
      return field.slots.flat();
    case 'rows':
      return field.rows.flatMap((row) => Object.values(row).flat());
  }
}

export function slotKey({ line, gap }: FieldSlot): string {
  return `${gap}:${line}`;
}

export function gapsOf(line: FieldLine): string[] {
  return line.parts.flatMap((part) => (typeof part === 'string' ? [] : [part.gap]));
}

export function isBlank(text: string): boolean {
  return text.trim() === '';
}

/**
 * Find the fixed parts from the left and again from the right. Only when both
 * put every part in the same place is there one way to read the gaps.
 */
export function readGaps(line: FieldLine, text: string): LineRead {
  const { parts } = line;
  const fixed = parts.filter((part): part is string => typeof part === 'string');
  const startsFixed = typeof parts[0] === 'string';
  const endsFixed = typeof parts[parts.length - 1] === 'string';
  if (fixed.length === 0) return { ok: true, gaps: [{ start: 0, end: text.length, text }] };

  const left: number[] = [];
  let from = 0;
  for (let i = 0; i < fixed.length; i++) {
    const at = i === 0 && startsFixed ? (text.startsWith(fixed[0]) ? 0 : -1) : text.indexOf(fixed[i], from);
    if (at < 0) return { ok: false, code: 'CHANGED' };
    left.push(at);
    from = at + fixed[i].length;
  }
  if (endsFixed) {
    const last = fixed.length - 1;
    const at = text.length - fixed[last].length;
    if (!text.endsWith(fixed[last]) || at < left[last]) return { ok: false, code: 'CHANGED' };
    if (last === 0 && startsFixed && at !== 0) return { ok: false, code: 'CHANGED' };
    left[last] = at;
  }

  let to = text.length;
  for (let i = fixed.length - 1; i >= 0; i--) {
    const at = i === 0 && startsFixed ? 0 : text.lastIndexOf(fixed[i], to - fixed[i].length);
    if (at !== left[i]) return { ok: false, code: 'UNREADABLE' };
    to = at;
  }

  const gaps: GapText[] = [];
  let next = 0;
  let start = 0;
  for (const part of parts) {
    if (typeof part === 'string') {
      start = left[next++] + part.length;
    } else {
      const end = next < left.length ? left[next] : text.length;
      gaps.push({ start, end, text: text.slice(start, end) });
    }
  }
  return { ok: true, gaps };
}
