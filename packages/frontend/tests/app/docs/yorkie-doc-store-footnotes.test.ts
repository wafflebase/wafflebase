// @vitest-environment dom-free
import { beforeEach, describe, expect, it } from 'vitest';
import yorkie from '@yorkie-js/sdk';
import { createTableBlock, DEFAULT_BLOCK_STYLE, Doc, generateBlockId } from '@wafflebase/docs';
import type { Block, Document } from '@wafflebase/docs';
import { YorkieDocStore } from '../../../src/app/docs/yorkie-doc-store.ts';

const para = (id: string, text: string): Block => ({
  id, type: 'paragraph', inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE },
});
const refers = (note: string) => ({ text: '*', style: { superscript: true, footnote: note } });
const noted = (): Document => ({
  blocks: [{ ...para('body', 'one'), inlines: [{ text: 'one', style: {} }, refers('n1')] }, para('end', 'end')],
  footnotes: { suffix: ')', spaceAbove: 20, notes: [{ id: 'n1', blocks: [para('p1', 'First'), para('p2', 'more')] }] },
});

describe('YorkieDocStore footnotes', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let doc: any;
  let store: YorkieDocStore;

  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    doc = new yorkie.Document<any>(`test-${Date.now()}-${Math.random()}`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    doc.update((root: any) => { root.content = new yorkie.Tree({ type: 'doc', children: [] }); });
    store = new YorkieDocStore(doc);
  });

  /** What someone who opens the document reads: the stored tree, not the cache. */
  const stored = () => new YorkieDocStore(doc, true).getDocument();
  const texts = (blocks: Block[]) => blocks.map(({ inlines }) => inlines.map(({ text }) => text).join(''));
  const notes = () => (stored().footnotes?.notes ?? []).map(({ blocks }) => texts(blocks));

  it('come back as they were written, and go with the next document', () => {
    store.setDocument(noted());
    expect(stored().footnotes).toMatchObject(noted().footnotes!);
    expect(stored().blocks[0].inlines[1].style).toMatchObject({ footnote: 'n1', superscript: true });

    store.setDocument({ blocks: [para('b', 'x')] });
    expect(stored().footnotes).toBeUndefined();
  });

  it('take every kind of edit in the tree of notes', () => {
    store.setDocument(noted());
    store.insertText('p1', 5, ' note');
    store.deleteText('p2', 0, 2);
    store.applyStyle('p1', 0, 5, { bold: true });
    expect(notes()).toEqual([['First note', 're']]);
    expect(stored().footnotes!.notes[0].blocks[0].inlines[0]).toMatchObject({ text: 'First', style: { bold: true } });

    store.splitBlock('p1', 5, generateBlockId(), 'paragraph');
    expect(notes()).toEqual([['First', ' note', 're']]);
    const [, second] = stored().footnotes!.notes[0].blocks;
    store.mergeBlock('p1', second.id);
    expect(notes()).toEqual([['First note', 're']]);
    store.deleteBlock('p2');
    expect(notes()).toEqual([['First note']]);
    // The body has had none of it.
    expect(texts(stored().blocks)).toEqual(['one*', 'end']);
  });

  it('take edits in a table of theirs', () => {
    const table = createTableBlock(1, 2);
    table.tableData!.rows[0].cells[1].blocks = [para('cell', 'in')];
    const document = noted();
    document.footnotes!.notes[0].blocks.push(table);
    store.setDocument(document);

    store.insertText('cell', 2, 'side');
    store.insertTableRow(table.id, 1, { cells: [{ blocks: [para('c0', 'new')], style: {} }, { blocks: [para('c1', '')], style: {} }] });

    const { rows } = stored().footnotes!.notes[0].blocks[2].tableData!;
    expect(rows.map(({ cells }) => cells.map(({ blocks }) => texts(blocks).join()))).toEqual([['', 'inside'], ['new', '']]);
  });

  it('are made and taken back together with what refers to them', () => {
    store.setDocument({ blocks: [para('body', 'text')] });
    const editing = new Doc(store);
    store.snapshot();
    const id = editing.insertFootnote({ blockId: 'body', offset: 4 });
    expect(texts(stored().blocks)).toEqual(['text*']);
    expect(stored().footnotes!.notes.map((note) => note.id)).toEqual([id]);

    store.undo();
    expect(texts(stored().blocks)).toEqual(['text']);
    store.redo();
    expect(texts(stored().blocks)).toEqual(['text*']);
    expect(stored().blocks[0].inlines[1].style.footnote).toBe(id);
    expect(notes()).toEqual([['']]);
  });

  it('leave nothing behind when their number was all the text of a block', () => {
    store.setDocument({ blocks: [{ ...para('body', ''), inlines: [refers('n1')] }], footnotes: { notes: [{ id: 'n1', blocks: [para('p1', 'First')] }] } });
    store.deleteText('body', 0, 1);
    expect(stored().blocks[0].inlines).toEqual([{ text: '', style: {} }]);
    store.undo();
    expect(stored().blocks[0].inlines).toMatchObject([refers('n1')]);
    store.redo();
    expect(stored().blocks[0].inlines).toEqual([{ text: '', style: {} }]);
  });

  it('are written once for two asked for by one id', () => {
    store.setDocument(noted());
    store.addFootnotes([{ id: 'n1', blocks: [para('x', 'other')] }, { id: 'n2', blocks: [para('y', 'Second')] }]);
    expect(notes()).toEqual([['First', 'more'], ['Second']]);
  });
});
