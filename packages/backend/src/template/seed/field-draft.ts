import type {
  Field,
  FieldLine,
  FieldList,
  FieldSlot,
  FillEdit,
  LinePart,
} from '@wafflebase/docs';
import type { DocsDocument } from '../../yorkie/yorkie.types';

/**
 * A first field list for a converted form, for a person to finish: it finds
 * the blanks, and guesses a label from the text next to each. Names, groups,
 * help, copies, required and person-only are for the person to add.
 */

type Block = DocsDocument['blocks'][number];

const text = (block: Block): string =>
  block.inlines.map((inline) => inline.text).join('');

/**
 * `[  ]`, `□`, `(    )`, `____`, and the blanks around 년 월 일. A tab stop
 * (`prepareForm`) stands before the blank of a date and ends one in brackets; an
 * imported date may have tabs alone, which are the blanks then.
 */
const DATE =
  /(\t+|[^\S\t]*|_+)년\t?([^\S\t]+|\s*_+|\t+)월\t?([^\S\t]+|\s*_+|\t+)일/dg;
const BOX = /[[［(]([ \u2007]+\t?)[\]］)]|(□)|(_{2,})/dg;

interface Gap {
  start: number;
  end: number;
  kind: 'date' | 'box' | 'text';
}

function findGaps(line: string): Gap[] {
  const gaps: Gap[] = [];
  const add = (match: RegExpExecArray, kind: (i: number) => Gap['kind']) => {
    for (let i = 1; i < match.length; i++) {
      const range = match.indices![i];
      if (range) gaps.push({ start: range[0], end: range[1], kind: kind(i) });
    }
  };
  for (const m of line.matchAll(DATE)) add(m, () => 'date');
  const inDate = (at: number) =>
    gaps.some((g) => g.kind === 'date' && at >= g.start && at < g.end);
  for (const m of line.matchAll(BOX)) {
    if (inDate(m.index)) continue;
    const box = m[2] !== undefined || /^[[［]/.test(m[0]);
    add(m, () => (box ? 'box' : 'text'));
  }
  // "성명: " and "주소  " wait for an answer at their end.
  if (/[:\s]$/.test(line) && gaps.every((g) => g.end < line.length)) {
    gaps.push({ start: line.length, end: line.length, kind: 'text' });
  }
  return gaps.sort((a, b) => a.start - b.start);
}

function toParts(line: string, gaps: readonly Gap[]): LinePart[] {
  const parts: LinePart[] = [];
  let at = 0;
  for (const { start, end } of gaps) {
    if (start > at) parts.push(line.slice(at, start));
    parts.push({ gap: line.slice(start, end) });
    at = end;
  }
  if (at < line.length) parts.push(line.slice(at));
  return parts;
}

/** Longer text above a blank is a sentence, not its label. */
const LABEL_LENGTH = 40;

const label = (s: string): string => s.replace(/\s+/g, ' ').trim();

export function draftFields(
  doc: DocsDocument,
): Pick<FieldList, 'lines' | 'fields'> {
  const lines: Record<string, FieldLine> = {};
  const fields: Field[] = [];

  const visit = (block: Block, before: string): void => {
    const line = text(block);
    const blank = line.trim() === '';
    const gaps: Gap[] = blank
      ? [{ start: 0, end: line.length, kind: 'text' }]
      : findGaps(line);
    if (gaps.length === 0) return;
    const name = block.id;
    lines[name] = {
      block: block.id,
      parts: toParts(line, gaps),
      fontSize: block.inlines[0]?.style.fontSize ?? 10,
    };
    const slot = (gap: number): FieldSlot => ({ line: name, gap });
    const boxes: { value: string; slots: FieldSlot[] }[] = [];
    for (let i = 0; i < gaps.length; i++) {
      const id = `${name}_${i}`;
      const next = gaps[i + 1]?.start;
      if (gaps[i].kind === 'date') {
        const slots = [{ y: slot(i), m: slot(i + 1), d: slot(i + 2) }];
        fields.push({
          id,
          label: label(before) || '날짜',
          type: 'date',
          slots,
        });
        i += 2;
      } else if (gaps[i].kind === 'box') {
        const value = label(
          line.slice(gaps[i].end, next).replace(/^[\]］)]|[[［(]\s*$/g, ''),
        );
        boxes.push({ value: value || String(i + 1), slots: [slot(i)] });
      } else {
        const own = label(line.slice(gaps[i - 1]?.end ?? 0, gaps[i].start));
        fields.push({
          id,
          label: own.replace(/[(:]+$/, '') || label(before) || id,
          type: 'text',
          slots: [slot(i)],
        });
      }
    }
    if (boxes.length > 0) {
      fields.push({
        id: `${name}_choice`,
        label: label(before) || name,
        type: 'choice',
        mark: 'check',
        options: boxes,
      });
    }
  };

  const walkTables = (blocks: readonly Block[]): void => {
    for (const block of blocks) {
      for (const row of block.tableData?.rows ?? []) {
        let left = '';
        for (const cell of row.cells) {
          if (cell.colSpan === 0) continue;
          const words = cell.blocks.map(text).join(' ');
          // The office fills the shaded cells.
          const shaded = !/^(#fff(fff)?)?$/i.test(
            cell.style.backgroundColor ?? '',
          );
          if (!shaded) {
            // Of a run of blank paragraphs only the first is a blank to fill;
            // one with no label before it, or a whole sentence, is spacing.
            let above = left;
            let wasBlank = false;
            for (const inner of cell.blocks) {
              const blank = !inner.tableData && text(inner).trim() === '';
              const spacing =
                wasBlank || label(above) === '' || above.length > LABEL_LENGTH;
              if (!inner.tableData && !(blank && spacing)) {
                visit(inner, above);
              }
              if (!blank) above = text(inner) || above;
              wasBlank = blank;
            }
          }
          walkTables(cell.blocks);
          if (words.trim() !== '') left = words;
        }
      }
    }
  };
  walkTables(doc.blocks);
  for (const block of doc.blocks) {
    if (!block.tableData && text(block).trim() !== '') visit(block, '');
  }
  return { lines, fields };
}

/** Every slot of a field, with what to call it on a marked page. */
export function fieldSlots(field: Field): { slot: FieldSlot; name: string }[] {
  const { id } = field;
  switch (field.type) {
    case 'text':
      return field.slots.map((slot) => ({ slot, name: id }));
    case 'date':
      return field.slots.flatMap((s) => [
        { slot: s.y, name: id },
        { slot: s.m, name: 'm' },
        { slot: s.d, name: 'd' },
      ]);
    case 'choice':
      return field.options.flatMap((o, i) =>
        o.slots.map((slot) => ({ slot, name: `${id}:${i + 1}` })),
      );
    case 'digits':
      return field.slots.flatMap((copy) =>
        copy.map((slot, i) => ({ slot, name: i === 0 ? id : String(i + 1) })),
      );
    case 'rows':
      return field.rows.flatMap((row, i) =>
        Object.entries(row).flatMap(([column, slots]) =>
          slots.map((slot) => ({ slot, name: `${id}[${i + 1}].${column}` })),
        ),
      );
  }
}

/**
 * Edits that write each field's id into its own blanks, so a page shows which
 * blank is which. A person-only field gets a `*`.
 */
export function markFields(list: FieldList): FillEdit[] {
  const names = new Map<string, string>();
  for (const field of list.fields) {
    for (const { slot, name } of fieldSlots(field)) {
      names.set(
        `${slot.line}/${slot.gap}`,
        field.personOnly ? `${name}*` : name,
      );
    }
  }
  return Object.entries(list.lines).map(([line, { block, parts }]) => {
    const spans: FillEdit['spans'] = [];
    let at = 0;
    let gap = 0;
    for (const part of parts) {
      const own = typeof part === 'string' ? part : part.gap;
      if (typeof part !== 'string') {
        spans.push({
          start: at,
          end: at + own.length,
          text: names.get(`${line}/${gap}`) ?? '?',
          fontSize: 6,
        });
        gap++;
      }
      at += own.length;
    }
    const expected = parts
      .map((p) => (typeof p === 'string' ? p : p.gap))
      .join('');
    return { block, expected, spans };
  });
}
