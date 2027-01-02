// @vitest-environment dom-free
import { describe, expect, it } from 'vitest';
import yorkie, { type Document as YorkieDocument } from '@yorkie-js/sdk';
import { DEFAULT_BLOCK_STYLE, getBlockText, loadPersonFill } from '@wafflebase/docs';
import type { Block, FieldList, FieldValue, TextMeasurer } from '@wafflebase/docs';
import type { YorkieDocsRoot } from '../../../src/types/docs-document.ts';
import { YorkieDocStore } from '../../../src/app/docs/yorkie-doc-store.ts';

/**
 * What the unit tests of the engine cannot show, as they fill in a plain
 * object: that an answer written by the form panel is in the shared tree, is
 * one undo step there, and merges with what somebody else typed meanwhile.
 */
type Shared = YorkieDocument<YorkieDocsRoot>;

const line = (id: string, text: string): Block => ({
  id, type: 'paragraph', inlines: [{ text, style: { fontSize: 10 } }], style: { ...DEFAULT_BLOCK_STYLE },
});

const LIST = {
  version: 1,
  source: { name: 'Form', revised: '2026-01-02', url: 'https://example.com' },
  pages: 1,
  lines: {
    name: { block: 'name', fontSize: 10, parts: ['Name', { gap: ' '.repeat(12) }, '(seal)'] },
    id: { block: 'id', fontSize: 10, parts: ['No.', { gap: ' '.repeat(20) }] },
  },
  fields: [
    { id: 'name', label: 'Name', type: 'text', slots: [{ line: 'name', gap: 0 }] },
    { id: 'id', label: 'Number', type: 'text', personOnly: true, slots: [{ line: 'id', gap: 0 }] },
  ],
} as unknown as FieldList;

const measurer: TextMeasurer = { measureWidth: (text, font) => text.length * font.size * 0.5 };

const actor = (n: number) => String(n).padStart(24, '0');

function open(): { doc: Shared; store: YorkieDocStore } {
  const doc: Shared = new yorkie.Document<YorkieDocsRoot>(`person-fill-${Math.random()}`);
  doc.setActor(actor(1));
  doc.update((root) => {
    root.content = new yorkie.Tree({ type: 'doc', children: [] }) as unknown as YorkieDocsRoot['content'];
  });
  new YorkieDocStore(doc).setDocument({
    blocks: [line('name', `Name${' '.repeat(12)}(seal)`), line('id', `No.${' '.repeat(20)}`), line('free', 'Free text')],
  });
  return { doc, store: new YorkieDocStore(doc) };
}

/** Read afresh, as somebody who opens the document does. */
const stored = (doc: Shared) =>
  new YorkieDocStore(doc, true).getDocument().blocks.map(getBlockText);

const fill = async (store: YorkieDocStore, id: string, value: FieldValue | null, was: FieldValue | null = null) =>
  (await loadPersonFill()).fillByPerson(store, LIST, id, value, { was, measurer });

describe('an answer of the form panel in the shared document', () => {
  it('keeps the printed words, and is undone and redone in one step', async () => {
    const { doc, store } = open();
    const blank = stored(doc);
    expect(await fill(store, 'name', 'Kim')).toEqual({ ok: true });
    const filled = stored(doc);
    expect(filled[0]).toMatch(/^Name *Kim *\(seal\)$/);

    expect(await fill(store, 'id', '900101-1234567')).toEqual({ ok: true });
    expect(stored(doc)[1]).toContain('900101-1234567');

    store.undo();
    expect(stored(doc)).toEqual(filled);
    store.undo();
    expect(stored(doc)).toEqual(blank);
    store.redo();
    expect(stored(doc)).toEqual(filled);
  });

  it('merges with what somebody else types at the same time', async () => {
    const mine = open();
    const peer: Shared = new yorkie.Document<YorkieDocsRoot>('peer');
    peer.applyChangePack(mine.doc.createChangePack());
    peer.setActor(actor(2));
    const before = peer.createChangePack().getChanges().length;
    const seen = mine.doc.createChangePack().getChanges().length;

    const theirs = new YorkieDocStore(peer);
    theirs.insertText('free', 9, ' of theirs');
    theirs.insertText('id', 23, ' (copy)');
    expect(await fill(mine.store, 'name', 'Kim')).toEqual({ ok: true });

    const fromPeer = peer.createChangePack();
    const fromMine = mine.doc.createChangePack();
    fromPeer.changes = fromPeer.getChanges().slice(before);
    fromMine.changes = fromMine.getChanges().slice(seen);
    mine.doc.applyChangePack(fromPeer);
    peer.applyChangePack(fromMine);

    const merged = stored(mine.doc);
    expect(merged[0]).toMatch(/^Name *Kim *\(seal\)$/);
    expect(merged[1]).toMatch(/ \(copy\)$/);
    expect(merged[2]).toBe('Free text of theirs');
    expect(stored(peer)).toEqual(merged);
  });
});
