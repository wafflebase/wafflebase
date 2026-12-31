/** Footnotes: the references in the body, the numbers they give, and the notes. */
import type { Block, DocPosition, Document, Footnote, FootnoteFormat, Footnotes, Inline } from './types.js';
import { besideStyle, DEFAULT_BLOCK_STYLE, generateBlockId } from './types.js';
import { regionsOf } from './page-regions.js';

/** What a reference is stored as, and shown as by a client that does not know it. */
export const FOOTNOTE_TEXT = '*';

/** px: what a document leaves around its notes when it does not say. */
export const FOOTNOTE_SPACING = { spaceAbove: 12, spaceBelow: 6, spaceBetween: 4 } as const;

/** Most px any of them can be; they come from untrusted documents. */
const MAX_SPACE = 200;

type Noted = Pick<Document, 'blocks' | 'footnotes'>;

export function footnoteReference(id: string): Inline {
  return { text: FOOTNOTE_TEXT, style: { superscript: true, footnote: id } };
}

/**
 * A reference and the text around it in its run, each with where it starts. A
 * client that does not know footnotes types into the run of a reference; only
 * the first `*` of it is one, and without that it is text.
 */
export function referenceParts(inline: Inline): { inline: Inline; start: number }[] {
  const { text, style } = inline;
  if (!style.footnote || text === FOOTNOTE_TEXT) return [{ inline, start: 0 }];
  const at = text.indexOf(FOOTNOTE_TEXT);
  const plain = (from: number, to?: number) => ({ inline: { text: text.slice(from, to), style: besideStyle(style) }, start: from });
  if (at < 0) return [plain(0)];
  return [plain(0, at), { inline: { text: FOOTNOTE_TEXT, style }, start: at }, plain(at + 1)].filter((part) => part.inline.text !== '');
}

/** `blocks` with each reference in a run of its own, to write them to a file. */
export function withReferencesApart(blocks: Block[]): Block[] {
  const joined = (list: readonly Block[]): boolean => list.some(({ inlines, tableData }) =>
    inlines.some(({ text, style }) => style.footnote && text !== FOOTNOTE_TEXT)
    || tableData?.rows.some((row) => row.cells.some((cell) => joined(cell.blocks))));
  if (!joined(blocks)) return blocks;
  return mapInlines(blocks, (inlines) => inlines.flatMap((inline) => referenceParts(inline).map((part) => part.inline)));
}

/** The note a run refers to. */
function noteOf({ text, style }: Inline): string | undefined {
  return text.includes(FOOTNOTE_TEXT) ? style.footnote : undefined;
}

/** The ids `blocks` refer to, tables included, in reading order and each once. */
export function footnoteIds(blocks: readonly Block[]): string[] {
  const ids = new Set<string>();
  const visit = (list: readonly Block[]) => {
    for (const { inlines, tableData } of list) {
      for (const inline of inlines) {
        const id = noteOf(inline);
        if (id) ids.add(id);
      }
      for (const row of tableData?.rows ?? []) for (const cell of row.cells) if (cell.colSpan !== 0) visit(cell.blocks);
    }
  };
  visit(blocks);
  return [...ids];
}

/** What stands for each note, in the text and before it. */
export function footnoteLabels({ blocks, footnotes }: Noted): Map<string, string> {
  return new Map(footnoteIds(blocks).map((id, i) => [id, `${i + 1}${footnotes?.suffix ?? ''}`]));
}

/** Just behind the first reference to the note `id`. */
export function footnotePosition(blocks: readonly Block[], id: string): DocPosition | undefined {
  for (const { id: blockId, inlines, tableData } of blocks) {
    let offset = 0;
    for (const inline of inlines) {
      if (noteOf(inline) === id) return { blockId, offset: offset + inline.text.indexOf(FOOTNOTE_TEXT) + FOOTNOTE_TEXT.length };
      offset += inline.text.length;
    }
    for (const row of tableData?.rows ?? []) {
      for (const cell of row.cells) {
        const inCell = footnotePosition(cell.blocks, id);
        if (inCell) return inCell;
      }
    }
  }
  return undefined;
}

export function hasBlock(blocks: readonly Block[], id: string): boolean {
  return blocks.some((block) => block.id === id
    || block.tableData?.rows.some((row) => row.cells.some((cell) => hasBlock(cell.blocks, id))));
}

/** Whether a block belongs to a note that nothing refers to. */
export function inHiddenFootnote({ blocks, footnotes }: Noted, blockId: string): boolean {
  const note = footnotes?.notes.find((stored) => hasBlock(stored.blocks, blockId));
  return !!note && !footnoteIds(blocks).includes(note.id);
}

/** `blocks` without what refers to a footnote, for a place that cannot have one. */
export function withoutFootnotes(blocks: Block[]): Block[] {
  if (footnoteIds(blocks).length === 0) return blocks;
  return mapInlines(withReferencesApart(blocks), (inlines) => {
    const kept = inlines.filter(({ style }) => !style.footnote);
    return kept.length > 0 || inlines.length === 0 ? kept : [{ text: '', style: {} }];
  });
}

/** Of a note that was lost, or has not come yet: an empty one to type in. */
export function emptyFootnote(id: string): Footnote {
  return {
    id,
    // The same id each time: the caret has to find it again.
    blocks: [{
      id: `${id}-0`, type: 'paragraph', inlines: [{ text: '', style: { fontSize: 10 } }],
      style: { ...DEFAULT_BLOCK_STYLE, marginBottom: 0, authoredMarginBottom: true },
    }],
  };
}

/** The notes the body refers to, by their number. */
export function shownFootnotes(doc: Noted): Footnote[] {
  const ids = footnoteIds(doc.blocks);
  if (ids.length === 0) return [];
  const stored = new Map<string, Footnote>();
  for (const note of doc.footnotes?.notes ?? []) if (note.blocks.length > 0 && !stored.has(note.id)) stored.set(note.id, note);
  return ids.map((id) => stored.get(id) ?? emptyFootnote(id));
}

/** Every top-level list of blocks: the body, headers and footers, and the notes. */
export function blockListsOf(doc: Document): Block[][] {
  return [doc.blocks, ...regionsOf(doc).map(([, { blocks }]) => blocks), ...(doc.footnotes?.notes ?? []).map(({ blocks }) => blocks)];
}

/** A copy of the format with only what it can have. */
export function footnoteFormat(value: unknown): FootnoteFormat {
  const format: FootnoteFormat = {};
  if (typeof value !== 'object' || value === null) return format;
  const given = value as Record<string, unknown>;
  for (const key of ['spaceAbove', 'spaceBelow', 'spaceBetween'] as const) {
    const px = given[key];
    if (typeof px === 'number' && px >= 0 && Number.isFinite(px)) format[key] = Math.min(px, MAX_SPACE);
  }
  if (given.suffix === ')' || given.suffix === '.') format.suffix = given.suffix;
  return format;
}

/** The format as it is stored beside the notes; `undefined` when there is nothing to say. */
export function serializeFootnoteFormat(footnotes: Footnotes | undefined): string | undefined {
  const format = footnoteFormat(footnotes);
  return Object.keys(format).length > 0 ? JSON.stringify(format) : undefined;
}

export function parseFootnoteFormat(json: unknown): FootnoteFormat {
  if (typeof json !== 'string' || json.length === 0) return {};
  try {
    return footnoteFormat(JSON.parse(json));
  } catch {
    return {};
  }
}

/** The blocks with new ids for the notes they refer to, and which new id stands for which. */
export function withNewFootnotes(blocks: Block[]): { blocks: Block[]; ids: Map<string, string> } {
  const ids = new Map(footnoteIds(blocks).map((id) => [id, generateBlockId()]));
  if (ids.size === 0) return { blocks, ids };
  const renamed = mapInlines(blocks, (inlines) => inlines.map((inline) => (inline.style.footnote
    ? { ...inline, style: { ...inline.style, footnote: ids.get(inline.style.footnote) } } : inline)));
  return { blocks: renamed, ids };
}

function mapInlines(blocks: Block[], change: (inlines: Inline[]) => Inline[]): Block[] {
  return blocks.map((block) => ({
    ...block,
    inlines: change(block.inlines),
    ...(block.tableData && {
      tableData: {
        ...block.tableData,
        rows: block.tableData.rows.map((row) => ({
          ...row, cells: row.cells.map((cell) => ({ ...cell, blocks: mapInlines(cell.blocks, change) })),
        })),
      },
    }),
  }));
}
