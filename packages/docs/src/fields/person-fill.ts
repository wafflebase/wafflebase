// Filling in a form by hand, in the editor. For the browser entry only: it
// shows and writes the person-only fields, which no server may
// (docs/design/docs/docs-fillable-forms.md, "Filling in the editor").
import type { DocPosition, Document, InlineStyle } from '../model/types.js';
import { resolvePageSetup } from '../model/types.js';
import type { Field, FieldList, FieldProblemCode, FieldSlot, FieldState, FieldValue, FillEdit, FillErrorCode } from '../model/fields.js';
import type { DocStore } from '../store/store.js';
import { CanvasTextMeasurer } from '../view/canvas-measurer.js';
import { docsLayoutOptions } from '../view/footnote-area.js';
import { bodyPageSetup } from '../view/header-footer-layout.js';
import { computeLayout, disposeMeasureCache, DOCS_LAYOUT_OPTIONS } from '../view/layout.js';
import type { TextMeasurer } from '../view/measurer.js';
import { paginateLayout } from '../view/pagination.js';
import { contentWidths } from '../view/section-setup.js';
import { FieldReader, readFieldStates } from './field-states.js';
import { applyFillEdits } from './fill-edits.js';
import { fillMeasure } from './fill-measure.js';
import { BlockIndex, fieldSlots } from './line-reader.js';
import { planPersonFill } from './plan-fill.js';

/** `[start, end)` of one paragraph's text. */
export interface TextRange {
  blockId: string;
  start: number;
  end: number;
}

/** A field as the person filling in the form sees it: no answer is held back. */
export interface PersonField extends FieldState {
  /** Null while blank, and where `problem` keeps it from being read. */
  value: FieldValue | null;
  /** Null for a field without a blank, such as a signature. */
  filled: boolean | null;
  problem?: FieldProblemCode;
  /** Digits: every cell has to be filled. */
  exact?: boolean;
  /** Where its answers go, in the form's order; its paragraphs if it has a problem. */
  places: FieldPlace[];
}

/** In a field of rows, with the cell it belongs to. */
export type FieldPlace = TextRange & { row?: number; column?: string };

export function readPersonFields(doc: Document, list: FieldList): PersonField[] {
  const reader = new FieldReader(doc, list);
  const { fields } = readFieldStates(doc, list);
  return list.fields.map((field, i) => {
    const problem = reader.problem(field)?.code;
    return {
      ...fields[i],
      value: problem ? null : reader.value(field),
      filled: problem ? null : reader.filled(field),
      ...(problem ? { problem } : {}),
      ...(field.type === 'digits' && field.exact ? { exact: true } : {}),
      places: problem ? paragraphs(reader.index, list, field) : places(reader, field),
    };
  });
}

function places(reader: FieldReader, field: Field): FieldPlace[] {
  const at = (slot: FieldSlot): TextRange => {
    const { line, gap } = reader.slot(slot);
    return { blockId: line.block, start: gap.start, end: gap.end };
  };
  if (field.type !== 'rows') return fieldSlots(field).map(at);
  return field.rows.flatMap((cells, row) => Object.entries(cells).flatMap(([column, slots]) =>
    slots.map((slot) => ({ ...at(slot), row, column }))));
}

function paragraphs(index: BlockIndex, list: FieldList, field: Field): TextRange[] {
  return [...new Set(fieldSlots(field).map((slot) => list.lines[slot.line].block))].flatMap((blockId) => {
    const place = index.get(blockId);
    return place ? [{ blockId, start: 0, end: place.text.length }] : [];
  });
}

export type PersonFillOutcome =
  | { ok: true }
  | { ok: false; code: FillErrorCode | 'CHANGED_MEANWHILE' };

export interface PersonFillOptions {
  /** What the field held when the person began to edit it: any other answer there now is kept. */
  was: FieldValue | null;
  allowOverflow?: boolean;
  /** For tests; the editor's own otherwise. */
  measurer?: TextMeasurer;
}

/** How long to wait for the faces of letters the document did not have yet. */
const FONT_WAIT = 3000;

/**
 * Write one answer, or with null empty the field, as one undo step. Only the
 * blanks of the field are written to, so edits of others elsewhere stay.
 */
export async function fillByPerson(
  store: DocStore,
  list: FieldList,
  id: string,
  value: FieldValue | null,
  { was, allowOverflow = false, measurer = new CanvasTextMeasurer() }: PersonFillOptions,
): Promise<PersonFillOutcome> {
  const plan = () => {
    const doc = store.getDocument();
    const outcome = planPersonFill(
      doc, list, value === null ? {} : { [id]: value },
      { clear: value === null ? [id] : [], overwrite: true, allowOverflow },
      (filled, blocks) => measure(filled, measurer, blocks),
    );
    return { doc, outcome };
  };
  try {
    let { doc, outcome } = plan();
    // Measuring new letters is what makes the browser fetch their faces.
    if (typeof document !== 'undefined' && document.fonts?.status === 'loading') {
      await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, FONT_WAIT))]);
      disposeMeasureCache(measurer);
      ({ doc, outcome } = plan());
    }
    if (!outcome.ok) return { ok: false, code: outcome.errors[0].code };
    const now = readPersonFields(doc, list).find((field) => field.id === id);
    if (JSON.stringify(now?.value ?? null) !== JSON.stringify(was)) return { ok: false, code: 'CHANGED_MEANWHILE' };
    return writeFillEdits(store, doc, outcome.plan.edits) ? { ok: true } : { ok: false, code: 'FIELD_BROKEN' };
  } finally {
    disposeMeasureCache(measurer);
  }
}

/** As the editor lays the pages out, whatever view they are shown in. */
function measure(doc: Document, measurer: TextMeasurer, blocks: ReadonlySet<string>) {
  const setup = resolvePageSetup(doc.pageSetup);
  const { layout } = computeLayout(
    doc.blocks, measurer, contentWidths(doc.blocks, setup), undefined, undefined, undefined, doc.styles, docsLayoutOptions(doc),
  );
  const { pages } = paginateLayout(layout, bodyPageSetup(doc, setup, measurer, DOCS_LAYOUT_OPTIONS));
  return fillMeasure(layout, pages.length, blocks);
}

/**
 * Make `edits`, planned on `doc`, in the store that holds it. What is written
 * is what `applyFillEdits` gives, which the layout was measured on. False,
 * with nothing written, when a picture or a note stands in a blank.
 */
export function writeFillEdits(store: DocStore, doc: Document, edits: FillEdit[]): boolean {
  if (edits.length === 0) return true;
  const before = new BlockIndex(doc);
  const after = new BlockIndex(applyFillEdits(doc, edits));
  const inTheWay = edits.some(({ block, spans }) => charStyles(before.get(block)!.block.inlines).some((style, at) =>
    (style.image || style.footnote || style.pageNumber) && spans.some(({ start, end }) => start <= at && at < end)));
  if (inTheWay) return false;

  // Undo puts the caret here, and scrolls to it.
  const caret: DocPosition = { blockId: edits[0].block, offset: edits[0].spans[0].start };
  if ('setCursorForHistory' in store) {
    (store as { setCursorForHistory(pos: DocPosition, selection: null): void }).setCursorForHistory(caret, null);
  }
  store.batch(() => {
    for (const { block, spans, keepWords } of edits) {
      if (keepWords) store.applyBlockStyle(block, { keepWords: true });
      // From the right, so that the places to the left stay what they were.
      for (const { start, end, text } of [...spans].reverse()) {
        if (before.get(block)!.text.slice(start, end) === text) continue;
        // Behind the first letter of the blank, so the answer joins its run and not the one before.
        const at = start === end ? start : start + 1;
        if (text !== '') store.insertText(block, at, text);
        if (end > at) store.deleteText(block, at + text.length, end - at);
        if (at > start) store.deleteText(block, start, 1);
      }
      restyle(store, block, charStyles(after.get(block)!.block.inlines));
    }
  });
  return true;
}

/** Give each letter of the paragraph the style it has in `wanted`, writing only what differs. */
function restyle(store: DocStore, block: string, wanted: InlineStyle[]): void {
  const now = charStyles(store.getBlock(block)?.inlines ?? []);
  let from = 0;
  while (from < wanted.length) {
    const patch = styleChange(now[from] ?? {}, wanted[from]);
    const key = JSON.stringify(patch, (_, value) => value === undefined ? null : value);
    let to = from + 1;
    while (to < wanted.length && now[to] === now[from] && wanted[to] === wanted[from]) to++;
    if (key !== '{}') store.applyStyle(block, from, to, patch);
    from = to;
  }
}

function styleChange(from: InlineStyle, to: InlineStyle): Partial<InlineStyle> {
  const keys = new Set([...Object.keys(from), ...Object.keys(to)]) as Set<keyof InlineStyle>;
  return Object.fromEntries([...keys].filter((key) => JSON.stringify(from[key]) !== JSON.stringify(to[key])).map((key) => [key, to[key]]));
}

/** The style of every letter; letters of one run share the object. */
function charStyles(inlines: { text: string; style: InlineStyle }[]): InlineStyle[] {
  return inlines.flatMap(({ text, style }) => Array.from({ length: text.length }, () => style));
}
