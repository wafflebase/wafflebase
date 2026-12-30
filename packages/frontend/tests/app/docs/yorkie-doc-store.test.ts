// @vitest-environment dom-free
import { describe, it, beforeEach, afterEach, expect, vi } from 'vitest';
import yorkie from '@yorkie-js/sdk';
import { YorkieDocStore } from '../../../src/app/docs/yorkie-doc-store.ts';
import { Doc, generateBlockId, DEFAULT_BLOCK_STYLE, DEFAULT_HEADER_MARGIN_FROM_EDGE, createTableBlock, createTableCell, MAX_CELL_PADDING, MAX_FONT_SIZE, MAX_IMAGE_SIZE, MAX_LIST_LEVEL, MAX_ROW_HEIGHT, MAX_TABLE_NESTING_DEPTH } from '@wafflebase/docs';
import type { Block, HeaderFooter, Inline, TableRow, TableCell as TCell } from '@wafflebase/docs';

function makeBlock(text: string, style?: Partial<Block['style']>): Block {
  return {
    id: generateBlockId(),
    type: 'paragraph',
    inlines: [{ text, style: {} }],
    style: { ...DEFAULT_BLOCK_STYLE, ...style },
  };
}

function makeTableDoc(): { tableBlock: Block; doc: { blocks: Block[] } } {
  const tableBlock = createTableBlock(2, 2);
  return { tableBlock, doc: { blocks: [makeBlock('before'), tableBlock, makeBlock('after')] } };
}

describe('YorkieDocStore', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let doc: any;
  let store: YorkieDocStore;

  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    doc = new yorkie.Document<any>(`test-${Date.now()}-${Math.random()}`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    doc.update((root: any) => {
      root.content = new yorkie.Tree({
        type: 'doc',
        children: [],
      });
    });
    store = new YorkieDocStore(doc);
  });

  afterEach(() => {
    // One test spies on `doc.getUndoStackForTest`; `doc` is rebuilt per test
    // but the spy is restored here so nothing leaks if that ever changes.
    vi.restoreAllMocks();
  });

  describe('setDocument and getDocument', () => {
    it('should set and retrieve a document', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      const result = store.getDocument();
      expect(result.blocks.length).toBe(1);
      expect(result.blocks[0].inlines[0].text).toBe('Hello');
      expect(result.blocks[0].id).toBe(block.id);
    });

    it('should handle empty document', () => {
      store.setDocument({ blocks: [] });
      expect(store.getDocument().blocks.length).toBe(0);
    });

    it('should handle multiple blocks', () => {
      const b1 = makeBlock('First');
      const b2 = makeBlock('Second');
      store.setDocument({ blocks: [b1, b2] });
      const result = store.getDocument();
      expect(result.blocks.length).toBe(2);
      expect(result.blocks[0].inlines[0].text).toBe('First');
      expect(result.blocks[1].inlines[0].text).toBe('Second');
    });

    it('should preserve block styles', () => {
      const block = makeBlock('Centered', { alignment: 'center', lineHeight: 2.0 });
      store.setDocument({ blocks: [block] });
      const result = store.getDocument();
      expect(result.blocks[0].style.alignment).toBe('center');
      expect(result.blocks[0].style.lineHeight).toBe(2.0);
    });

    it('should preserve inline styles', () => {
      const block: Block = {
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [
          { text: 'Bold', style: { bold: true, fontSize: 14 } },
          { text: ' Normal', style: {} },
        ],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      store.setDocument({ blocks: [block] });
      const result = store.getDocument();
      expect(result.blocks[0].inlines.length).toBe(2);
      expect(result.blocks[0].inlines[0].style.bold).toBe(true);
      expect(result.blocks[0].inlines[0].style.fontSize).toBe(14);
    });

    it('should preserve letter and word spacing', () => {
      // Hangul imports carry 자간 and space widths; both must survive the
      // Yorkie Tree round trip or the text reflows after a reload.
      const block: Block = {
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [{ text: '약 25만', style: { letterSpacing: -1.82, wordSpacing: 4.03, charScale: 0.9, hangulFaces: 'A|B|C|D' } }],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      store.setDocument({ blocks: [block] });
      // A fresh store: `store` would answer from the clone it cached.
      const style = new YorkieDocStore(doc).getDocument().blocks[0].inlines[0].style;
      expect(style.letterSpacing).toBe(-1.82);
      expect(style.wordSpacing).toBe(4.03);
      expect(style.charScale).toBe(0.9);
      expect(style.hangulFaces).toBe('A|B|C|D');
    });
  });

  describe('list markers and capitals', () => {
    const marker = { char: '→', marginLevel: 1, fontFamily: 'Wingdings', fontSize: 14, color: '#FF0000' };
    const listItem = (): Block => ({
      id: generateBlockId(),
      type: 'list-item',
      listKind: 'unordered',
      listLevel: 1,
      inlines: [{ text: 'Pasted from a slide', style: { caps: 'small' } }],
      style: { ...DEFAULT_BLOCK_STYLE, marginLeft: 54, textIndent: -27 },
      marker,
    });
    /** What a client that opens the document reads, not the writer's cache. */
    const reread = () => new YorkieDocStore(doc).getDocument().blocks;

    it('survive a reload, an update and a split', () => {
      const block = listItem();
      store.setDocument({ blocks: [makeBlock('x')] });
      store.insertBlockAfter(store.getDocument().blocks[0].id, block);
      expect(reread()[1]).toEqual(block);

      store.updateBlock(block.id, { ...block, marker: { ...marker, char: '•' } });
      expect(reread()[1].marker?.char).toBe('•');

      store.splitBlock(block.id, 6, 'second', 'list-item');
      expect(reread()[2].marker).toEqual({ ...marker, char: '•' });
      expect(reread()).toEqual(store.getDocument().blocks);
    });

    it('split off an empty item keeps it', () => {
      const block = { ...listItem(), inlines: [] };
      store.setDocument({ blocks: [block] });
      const fresh = new YorkieDocStore(doc);
      fresh.splitBlock(block.id, 0, 'second', 'list-item');
      expect(reread()[1].marker).toEqual(marker);
    });

    it('clear with their style, and write nothing when absent', () => {
      const block = listItem();
      store.setDocument({ blocks: [block, makeBlock('plain')] });
      store.applyStyle(block.id, 0, 19, { caps: undefined });
      const [list, plain] = reread();
      expect(list.inlines[0].style).not.toHaveProperty('caps');
      expect(plain).not.toHaveProperty('marker');
      expect(doc.toJSON()).not.toContain('undefined');
    });
  });

  describe('getBlock', () => {
    it('should find block by ID', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      const found = store.getBlock(block.id);
      expect(found).toBeTruthy();
      expect(found.inlines[0].text).toBe('Hello');
    });

    it('should return undefined for missing block', () => {
      expect(store.getBlock('nonexistent')).toBe(undefined);
    });
  });

  describe('updateBlock', () => {
    it('should update block content', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.updateBlock(block.id, { ...block, inlines: [{ text: 'World', style: {} }] });
      const found = store.getBlock(block.id);
      expect(found).toBeTruthy();
      expect(found.inlines[0].text).toBe('World');
    });

    it('should throw for missing block', () => {
      expect(() => store.updateBlock('missing', makeBlock('x'))).toThrow(/Block not found/);
    });
  });

  describe('insertBlock', () => {
    it('should insert at the given index', () => {
      const b1 = makeBlock('First');
      store.setDocument({ blocks: [b1] });
      const b2 = makeBlock('Second');
      store.insertBlock(0, b2);
      const result = store.getDocument();
      expect(result.blocks.length).toBe(2);
      expect(result.blocks[0].inlines[0].text).toBe('Second');
      expect(result.blocks[1].inlines[0].text).toBe('First');
    });
  });

  describe('deleteBlock', () => {
    it('should delete by ID', () => {
      const b1 = makeBlock('First');
      const b2 = makeBlock('Second');
      store.setDocument({ blocks: [b1, b2] });
      store.deleteBlock(b1.id);
      const result = store.getDocument();
      expect(result.blocks.length).toBe(1);
      expect(result.blocks[0].id).toBe(b2.id);
    });

    it('should throw for missing block', () => {
      expect(() => store.deleteBlock('missing')).toThrow(/Block not found/);
    });
  });

  describe('deleteBlockByIndex', () => {
    it('should delete by index', () => {
      const b1 = makeBlock('First');
      const b2 = makeBlock('Second');
      store.setDocument({ blocks: [b1, b2] });
      store.deleteBlockByIndex(0);
      const result = store.getDocument();
      expect(result.blocks.length).toBe(1);
      expect(result.blocks[0].id).toBe(b2.id);
    });
  });

  it('stores what is cropped off a picture', () => {
    const whole = { src: 'a.png', width: 10, height: 10 };
    const image = { ...whole, cropTop: 0.25 };
    const block = { ...makeBlock('x'), inlines: [{ text: '\uFFFC', style: { image } }] };
    store.setDocument({ blocks: [block] });
    // The writer answers from its cache; a new store reads what is stored.
    const stored = () => new YorkieDocStore(doc).getDocument().blocks[0].inlines[0].style.image;
    expect(stored()).toEqual(image);
    store.applyStyle(block.id, 0, 1, { image: { ...whole, cropLeft: 0.5 } });
    expect(stored()).toEqual({ ...whole, cropLeft: 0.5 });
  });

  it('stores where a floating picture is, and where it is moved to', () => {
    const inLine = { src: 'a.png', width: 10, height: 10 };
    const image = { ...inLine, float: { x: -3.5, y: 7, fromPage: true as const, behind: true as const } };
    const block = { ...makeBlock('x'), inlines: [{ text: '\uFFFC', style: { image } }] };
    store.setDocument({ blocks: [block] });
    const shown = () => store.getDocument().blocks[0].inlines[0].style.image;
    expect(shown()).toEqual(image);
    const moved = { ...image, float: { x: 1, y: 2 } };
    store.updateBlock(block.id, { ...block, inlines: [{ text: '\uFFFC', style: { image: moved } }] });
    expect(shown()).toEqual(moved);
    store.updateBlock(block.id, { ...block, inlines: [{ text: '\uFFFC', style: { image: inLine } }] });
    expect(shown()).toEqual(inLine);
  });

  it('stores a right indent and the flags that keep a paragraph together', () => {
    const style = {
      marginRight: 12, breakCjk: true, hangulWidths: true, spaceSqueeze: 25, halfEmSpaces: true, shrinkSpaces: true, spacingOverflow: true, widowControl: true, keepNext: true, keepLines: true,
    };
    store.setDocument({ blocks: [makeBlock('Hello', style)] });
    expect(new YorkieDocStore(doc).getDocument().blocks[0].style).toMatchObject(style);
  });

  it('stores tab stops, keeps them when a paragraph is split, and clears a mark size', () => {
    const style = {
      wordTabs: true, defaultTab: 53.5, tabStops: [{ pos: 50, align: 'left' as const }, { pos: 600, align: 'right' as const, leader: 'dot' as const }],
    };
    const block = makeBlock('Hello', { ...style, markFontSize: 20 });
    store.setDocument({ blocks: [block] });
    expect(store.getDocument().blocks[0].style).toMatchObject({ ...style, markFontSize: 20 });
    store.applyBlockStyle(block.id, { markFontSize: 0 });
    store.splitBlock(block.id, 2, 'next', 'paragraph');
    const { blocks } = store.getDocument();
    expect(blocks).toHaveLength(2);
    for (const half of blocks) {
      expect(half.style).toMatchObject(style);
      expect(half.style.markFontSize || undefined).toBeUndefined();
    }
  });

  describe('the start of a landscape section', () => {
    const section = { pageOrientation: 'landscape' as const, pageTop: 40, pageBottom: 40, pageLeft: 60, pageRight: 60 };
    const starts = () => new YorkieDocStore(doc).getDocument().blocks.map(({ style }) => style.pageOrientation ?? '');

    it('is stored, and stays with the first half of its paragraph', () => {
      for (const inlines of [undefined, []]) {
        const block = { ...makeBlock('Hello', section), ...(inlines && { inlines }) };
        store.setDocument({ blocks: [block] });
        expect(new YorkieDocStore(doc).getDocument().blocks[0].style).toMatchObject(section);
        const fresh = new YorkieDocStore(doc);
        fresh.splitBlock(block.id, inlines ? 0 : 2, 'next', 'paragraph');
        expect(starts()).toEqual(['landscape', '']);
        expect(fresh.getDocument().blocks.map(({ style }) => style.pageOrientation ?? '')).toEqual(['landscape', '']);
      }
    });

    it('goes to the next paragraph with a merge, and back with one undo', () => {
      const blocks = [makeBlock('a'), makeBlock('b', section), makeBlock('c')];
      store.setDocument({ blocks });
      const model = new Doc(store);
      model.mergeBlocks(blocks[0].id, blocks[1].id);
      expect(starts()).toEqual(['', 'landscape']);
      store.undo();
      expect(starts()).toEqual(['', 'landscape', '']);
      expect(new YorkieDocStore(doc).getDocument().blocks[2].style.pageTop).toBeUndefined();
      store.redo();
      expect(starts()).toEqual(['', 'landscape']);
    });
  });

  it('keeps direct line pitches when styles are reset', () => {
    const block = makeBlock('Hello', { minLineHeightPt: 20, breakCjk: true });
    const exact = makeBlock('World', { lineHeightPt: 18 });
    store.setDocument({ blocks: [block, exact] });
    store.resetAllStyles();
    const { blocks } = new YorkieDocStore(doc).getDocument();
    expect(blocks[0].style.minLineHeightPt).toBe(20);
    expect(blocks[0].style.breakCjk).toBe(true);
    expect(blocks[1].style.breakCjk).toBeUndefined();
    expect(blocks[1].style.lineHeightPt).toBe(18);
  });

  describe('pageSetup', () => {
    it('should return defaults when not set', () => {
      const setup = store.getPageSetup();
      expect(setup.paperSize.name).toBe('Letter');
    });

    it('should set and get pageSetup', () => {
      store.setPageSetup({
        paperSize: { name: 'A4', width: 794, height: 1123 },
        orientation: 'portrait',
        margins: { top: 72, bottom: 72, left: 72, right: 72 },
      });
      const setup = store.getPageSetup();
      expect(setup.paperSize.name).toBe('A4');
      expect(setup.margins.top).toBe(72);
    });
  });

  describe('undo/redo (Yorkie history)', () => {
    it('should undo insertText', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.insertText(block.id, 5, ' World');
      expect(store.getBlock(block.id)?.inlines[0].text).toBe('Hello World');
      store.undo();
      expect(store.getBlock(block.id)?.inlines[0].text).toBe('Hello');
    });

    it('should redo after undo', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.insertText(block.id, 5, '!');
      store.undo();
      store.redo();
      expect(store.getBlock(block.id)?.inlines[0].text).toBe('Hello!');
    });

    it('applyStyle → undo → style removed', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.applyStyle(block.id, 0, 5, { bold: true });
      expect(store.getBlock(block.id)?.inlines[0].style.bold).toBe(true);
      store.undo();
      const afterUndo = store.getBlock(block.id)!;
      const text = afterUndo.inlines.map((i) => i.text).join('');
      expect(text).toBe('Hello');
      expect(afterUndo.inlines[0].style.bold).not.toBe(true);
    });

    // Issue #749 — a B/I/U/S toggle-off now clears the key instead of storing
    // `false`, so the hottest editing path emits a Yorkie `removeStyleByPath`
    // op. Undo of that op is therefore load-bearing: TreeStyleOperation's
    // remove branch builds its reverse from the previous attribute values, so
    // Cmd+Z has to put the flag back.
    it('applyStyle clearing a key → undo → key restored', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.applyStyle(block.id, 0, 5, { bold: true });
      expect(store.getBlock(block.id)?.inlines[0].style.bold).toBe(true);

      store.applyStyle(block.id, 0, 5, { bold: undefined });
      expect(store.getBlock(block.id)?.inlines[0].style.bold).toBeUndefined();

      store.undo();
      expect(store.getBlock(block.id)?.inlines[0].style.bold).toBe(true);

      store.redo();
      expect(store.getBlock(block.id)?.inlines[0].style.bold).toBeUndefined();
    });

    // Superscript and subscript are mutually exclusive, and the store writes
    // the same patch twice — to its local Block cache and to the Tree CRDT.
    // The cache resolved the exclusion (via applyInlineStyleHelper) while the
    // tree write did not, so the CRDT kept both flags and a reload showed a
    // run that was superscript *and* subscript. Read back through a fresh
    // store so the assertion sees the tree, not the cache.
    it('a superscript write clears subscript in the tree, not just the cache', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.applyStyle(block.id, 0, 5, { subscript: true });
      store.applyStyle(block.id, 0, 5, { superscript: true });

      const fromTree = new YorkieDocStore(doc).getBlock(block.id);
      expect(fromTree?.inlines[0].style.superscript).toBe(true);
      expect(fromTree?.inlines[0].style.subscript).toBeUndefined();
    });

    it('splitBlock → undo → blocks merged back', () => {
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });
      const newId = generateBlockId();
      store.splitBlock(block.id, 5, newId, 'paragraph');
      expect(store.getDocument().blocks.length).toBe(2);
      store.undo();
      const d = store.getDocument();
      expect(d.blocks.length).toBe(1);
      expect(d.blocks[0].inlines[0].text).toBe('HelloWorld');
    });

    // TODO(yorkie-undo): mergeBlock undo not yet supported by Yorkie Tree —
    // editByPath merge cannot be reversed. Re-enable when SDK supports it.
    it.skip('mergeBlock → undo → blocks restored', () => {
      const b1 = makeBlock('Hello');
      const b2 = makeBlock(' World');
      store.setDocument({ blocks: [b1, b2] });
      store.mergeBlock(b1.id, b2.id);
      expect(store.getDocument().blocks.length).toBe(1);
      store.undo();
      expect(store.getDocument().blocks.length).toBe(2);
    });

    it('multiple undos → redo all → original state restored', () => {
      const block = makeBlock('A');
      store.setDocument({ blocks: [block] });
      store.insertText(block.id, 1, 'B');
      store.insertText(block.id, 2, 'C');
      expect(store.getBlock(block.id)?.inlines[0].text).toBe('ABC');
      store.undo();
      expect(store.getBlock(block.id)?.inlines[0].text).toBe('AB');
      store.undo();
      expect(store.getBlock(block.id)?.inlines[0].text).toBe('A');
      store.redo();
      expect(store.getBlock(block.id)?.inlines[0].text).toBe('AB');
      store.redo();
      expect(store.getBlock(block.id)?.inlines[0].text).toBe('ABC');
    });

    it('splitBlock → undo → redo round-trip', () => {
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });

      const newId = 'split-redo-test';
      store.splitBlock(block.id, 5, newId, 'paragraph');
      const afterSplit = store.getDocument();
      expect(afterSplit.blocks.length).toBe(2);
      expect(afterSplit.blocks[0].inlines[0].text).toBe('Hello');
      expect(afterSplit.blocks[1].inlines[0].text).toBe('World');

      store.undo();
      const afterUndo = store.getDocument();
      expect(afterUndo.blocks.length).toBe(1);
      expect(afterUndo.blocks[0].inlines[0].text).toBe('HelloWorld');

      store.redo();
      const afterRedo = store.getDocument();
      expect(
        afterRedo.blocks.length,
        `Expected 2 blocks, got ${afterRedo.blocks.length}`
      ).toBe(2);
      expect(afterRedo.blocks[0].inlines[0].text).toBe('Hello');
      expect(afterRedo.blocks[1].inlines[0].text).toBe('World');
    });

    // TODO(yorkie-undo): Yorkie SDK redo duplicates text inserted into
    // split-created blocks. The CRDT redo of block creation revives
    // text nodes that were independently undone, causing duplication
    // when the insertText redo fires.
    it.skip('splitBlock + insertText(new block) + undo all + redo all', () => {
      const block = makeBlock('asdf');
      store.setDocument({ blocks: [block] });
      const newBlockId = 'block-set-split';
      store.splitBlock(block.id, 4, newBlockId, 'paragraph');
      store.insertText(newBlockId, 0, 'xyz');
      while (store.canUndo()) store.undo();
      while (store.canRedo()) store.redo();
      const d = store.getDocument();
      expect(d.blocks.length).toBe(2);
      expect(d.blocks[0].inlines[0].text).toBe('asdf');
      expect(d.blocks[1].inlines[0].text).toBe('xyz');
    });

    it('insertText + splitBlock (no second insert) + undo all + redo all', () => {
      const block = makeBlock('');
      store.setDocument({ blocks: [block] });
      store.insertText(block.id, 0, 'asdf');
      store.splitBlock(block.id, 4, 'block-no-insert', 'paragraph');
      while (store.canUndo()) store.undo();
      while (store.canRedo()) store.redo();
      const d = store.getDocument();
      expect(d.blocks.length, `Expected 2, got ${d.blocks.length}`).toBe(2);
      expect(d.blocks[0].inlines[0].text).toBe('asdf');
      expect(d.blocks[1].inlines[0].text).toBe('');
    });

    it('canUndo/canRedo reflect Yorkie history state', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      // setDocument sets the undo floor — can't undo past initial load
      expect(store.canUndo()).toBe(false);
      expect(store.canRedo()).toBe(false);
      // After a mutation, canUndo should be true
      store.insertText(block.id, 5, '!');
      expect(store.canUndo()).toBe(true);
      store.undo();
      expect(store.canRedo()).toBe(true);
      // After undoing the mutation, can't undo past setDocument
      expect(store.canUndo()).toBe(false);
    });

    // Yorkie caps the undo stack at 50 (`MaxUndoRedoStackDepth`) and
    // `pushUndo` drops the OLDEST entry once it is full — the undo floor's
    // own entries first. `canUndo()` used to compare the stack's *length*
    // against the depth the floor was recorded at, so once entries started
    // falling off the bottom it stopped one undo per dropped entry early,
    // stranding edits that were still on the stack (issue #1045).
    it('undo reaches every entry left on the stack after the cap drops the floor', () => {
      const block = makeBlock('');
      store.setDocument({ blocks: [block] });
      // setDocument's own write, plus the tree-creating update in beforeEach.
      const floorDepth = doc.getUndoStackForTest().length;
      expect(floorDepth).toBeGreaterThan(0);

      // Overflow the cap by more than the floor, so the floor is dropped.
      const writes = 50 + floorDepth + 5;
      for (let i = 0; i < writes; i++) store.insertText(block.id, 0, 'x');
      expect(doc.getUndoStackForTest().length).toBe(50);

      let undone = 0;
      let safety = 200;
      while (store.canUndo() && safety-- > 0) {
        store.undo();
        undone++;
      }
      // Every one of the 50 surviving entries is above the (now dropped)
      // floor. The length-vs-depth comparison stopped at 50 - floorDepth.
      expect(undone).toBe(50);
    });

    // `getUndoStackForTest()` is, by its name, not a stable contract: it
    // returns the live array today, but an SDK that started handing back a
    // copy of rebuilt entries would make the identity lookup miss every
    // time, and "the floor is gone" is the *permissive* answer. So identity
    // is verified when the floor is marked, and a store that cannot verify
    // it falls back to the depth comparison rather than trusting a lookup
    // it knows is meaningless.
    it('falls back to the depth floor when the undo stack is not identity-stable', () => {
      // Copy both the array and its entries on every read, i.e. the worst
      // case the identity lookup could be handed.
      const live = doc.getUndoStackForTest.bind(doc);
      vi.spyOn(doc, 'getUndoStackForTest').mockImplementation(() =>
        live().map((entry) => [...entry]),
      );

      const block = makeBlock('Hello');
      const seededStore = new YorkieDocStore(doc);
      seededStore.setDocument({ blocks: [block] });

      // The floor still holds: nothing above it yet, and the identity
      // lookup — which would have found nothing and said "undo away" — is
      // not consulted at all.
      expect(seededStore.canUndo()).toBe(false);
      seededStore.insertText(block.id, 5, '!');
      expect(seededStore.canUndo()).toBe(true);
      seededStore.undo();
      expect(seededStore.canUndo()).toBe(false);

      // The case that separates the guard from its absence: a stack sitting
      // exactly AT the cap with the floor still on it. The identity lookup
      // cannot find a copied mark, and a not-found mark at the cap is the
      // "dropped for good" latch — which clears the floor and hands back
      // `true` until Yorkie's own history runs out, undoing the initial load
      // itself. The guard never enters that branch, so the depth still
      // fences the load off.
      const floorDepth = doc.getUndoStackForTest().length;
      const writes = 50 - floorDepth;
      for (let i = 0; i < writes; i++) seededStore.insertText(block.id, 5, 'x');
      expect(doc.getUndoStackForTest().length).toBe(50);

      let undone = 0;
      let safety = 200;
      while (seededStore.canUndo() && safety-- > 0) {
        seededStore.undo();
        undone++;
      }
      expect(undone).toBe(writes);
      // And the seeded document survived, which is the property the floor
      // exists for.
      const survived = seededStore.getDocument();
      expect(survived.blocks.length).toBe(1);
      expect(survived.blocks[0].inlines[0].text).toBe('Hello');
    });

    it('undo should restore cursor position via presence', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      // Simulate editor flow: updateCursorPos sets presence, then mutation
      store.updateCursorPos({ blockId: block.id, offset: 5 });
      store.setCursorForHistory({ blockId: block.id, offset: 5 });
      store.insertText(block.id, 5, ' World');
      store.undo();
      const restored = store.getPresenceCursorPos();
      expect(restored).toEqual({ blockId: block.id, offset: 5 });
    });

    it('redo should restore post-mutation cursor position via presence', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.updateCursorPos({ blockId: block.id, offset: 5 });
      store.setCursorForHistory({ blockId: block.id, offset: 5 });
      store.insertText(block.id, 5, ' World');
      store.undo();
      store.redo();
      const restored = store.getPresenceCursorPos();
      expect(restored).toEqual({ blockId: block.id, offset: 11 });
    });

    it('undo deleteText should restore cursor position', () => {
      const block = makeBlock('Hello World');
      store.setDocument({ blocks: [block] });
      store.updateCursorPos({ blockId: block.id, offset: 5 });
      store.setCursorForHistory({ blockId: block.id, offset: 5 });
      store.deleteText(block.id, 5, 6);
      store.undo();
      const restored = store.getPresenceCursorPos();
      expect(restored).toEqual({ blockId: block.id, offset: 5 });
    });

    it('undo splitBlock should restore cursor position', () => {
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });
      store.updateCursorPos({ blockId: block.id, offset: 5 });
      store.setCursorForHistory({ blockId: block.id, offset: 5 });
      const newId = 'new-block-for-cursor';
      store.splitBlock(block.id, 5, newId, 'paragraph');
      store.undo();
      const restored = store.getPresenceCursorPos();
      expect(restored).toEqual({ blockId: block.id, offset: 5 });
    });

    // --- caret lineAffinity survives the edit (issue #933) ---

    it('an edit does not erase the caret lineAffinity from presence', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      const pos = { blockId: block.id, offset: 5, lineAffinity: 'forward' as const };
      store.updateCursorPos(pos);
      store.setCursorForHistory(pos);
      // `recordHistoryPresence` republishes the caret inside every mutation.
      // It was typed `{blockId, offset}`, which is how the wrap-boundary
      // reading was documented as "erased after each edit" — pin the runtime
      // contract so narrowing it again (or rebuilding the position field by
      // field) fails here. Text ops that move the caret pass a freshly built
      // post-edit position instead: a different offset, so the pre-edit
      // reading genuinely does not apply.
      store.applyStyle(block.id, 0, 5, { bold: true });
      expect(store.getPresenceCursorPos()?.lineAffinity).toBe('forward');
    });

    it('undo restores the caret lineAffinity that was recorded', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      const pos = { blockId: block.id, offset: 5, lineAffinity: 'forward' as const };
      store.updateCursorPos(pos);
      store.setCursorForHistory(pos);
      store.insertText(block.id, 5, ' World');
      store.undo();
      expect(store.getPresenceCursorPos()).toEqual(pos);
    });

    it('leaves a position with no affinity exactly as it was', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      const pos = { blockId: block.id, offset: 5 };
      store.updateCursorPos(pos);
      store.setCursorForHistory(pos);
      store.insertText(block.id, 5, ' World');
      store.undo();
      // No materialized `lineAffinity: undefined` key: the resolve paths
      // spread it, and `deepStrictEqual` in the integration suites reads an
      // own undefined property as different from an absent one.
      expect(Object.keys(store.getPresenceCursorPos() ?? {}).sort())
        .toEqual(['blockId', 'offset']);
    });

    // --- selection-range restore (issue #340) ---

    it('undo should restore the active selection range via presence', () => {
      const block = makeBlock('Hello World');
      store.setDocument({ blocks: [block] });
      const sel = {
        anchor: { blockId: block.id, offset: 0 },
        focus: { blockId: block.id, offset: 5 },
      };
      // Editor flow: caret at focus, pre-edit selection published, then the
      // mutation (typing over the selection).
      store.updateCursorPos({ blockId: block.id, offset: 5 }, sel);
      store.setCursorForHistory({ blockId: block.id, offset: 5 }, sel);
      store.insertText(block.id, 5, 'X');
      store.undo();
      expect(store.getPresenceSelection()).toEqual(sel);
    });

    it('redo should collapse the selection (post-edit caret only)', () => {
      const block = makeBlock('Hello World');
      store.setDocument({ blocks: [block] });
      const sel = {
        anchor: { blockId: block.id, offset: 0 },
        focus: { blockId: block.id, offset: 5 },
      };
      store.updateCursorPos({ blockId: block.id, offset: 5 }, sel);
      store.setCursorForHistory({ blockId: block.id, offset: 5 }, sel);
      store.insertText(block.id, 5, 'X');
      store.undo();
      store.redo();
      const restored = store.getPresenceSelection();
      // A collapsed range (anchor === focus) reads as "no selection".
      expect(restored?.anchor).toEqual(restored?.focus);
    });

    it('undo applyStyle should restore the styled selection range', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      const sel = {
        anchor: { blockId: block.id, offset: 0 },
        focus: { blockId: block.id, offset: 5 },
      };
      store.updateCursorPos({ blockId: block.id, offset: 5 }, sel);
      store.setCursorForHistory({ blockId: block.id, offset: 5 }, sel);
      store.applyStyle(block.id, 0, 5, { bold: true });
      store.undo();
      expect(store.getPresenceSelection()).toEqual(sel);
    });

    it('type-over (delete + insert = two units) restores the selection on the second undo', () => {
      const block = makeBlock('Hello World');
      store.setDocument({ blocks: [block] });
      const sel = {
        anchor: { blockId: block.id, offset: 0 },
        focus: { blockId: block.id, offset: 5 },
      };
      // Unit 1: delete the selected range (records the pre-edit selection).
      store.updateCursorPos({ blockId: block.id, offset: 5 }, sel);
      store.setCursorForHistory({ blockId: block.id, offset: 5 }, sel);
      store.deleteText(block.id, 0, 5);
      // Unit 2: insert the typed text (no selection, collapsed caret).
      store.setCursorForHistory({ blockId: block.id, offset: 0 }, null);
      store.insertText(block.id, 0, 'X');
      store.undo(); // undo insert → post-delete state (collapsed)
      const afterFirst = store.getPresenceSelection();
      expect(afterFirst?.anchor).toEqual(afterFirst?.focus);
      store.undo(); // undo delete → original selection restored
      expect(store.getPresenceSelection()).toEqual(sel);
    });

    // --- IME composition undo (issue #318) ---
    //
    // The fixed IME path keeps interim composing text out of the model and
    // commits a composed syllable in a single `insertText` (one
    // `doc.update()`), so one composed character is exactly one Yorkie undo
    // unit. These guard that contract at the store level; the docs package
    // covers the "interim text never reaches the model" half.
    function blockText(id: string): string {
      return store.getBlock(id)?.inlines.map((i) => i.text).join('') ?? '';
    }

    it('a single committed syllable adds exactly one undo unit', () => {
      const block = makeBlock('');
      store.setDocument({ blocks: [block] });
      const before = doc.getUndoStackForTest().length;
      // What compositionend now does: commit the whole syllable at once.
      store.insertText(block.id, 0, '가');
      expect(doc.getUndoStackForTest().length).toBe(before + 1);
      expect(blockText(block.id)).toBe('가');
    });

    it('one undo removes a composed syllable cleanly (no toggle)', () => {
      const block = makeBlock('가');
      store.setDocument({ blocks: [block] });
      store.insertText(block.id, 1, '나'); // commit a second syllable
      expect(blockText(block.id)).toBe('가나');
      store.undo();
      // Gone in ONE undo — not toggled back on by a second undo unit.
      expect(blockText(block.id)).toBe('가');
    });

    it('clamps an out-of-model cursor offset before publishing to presence', () => {
      // During IME composition the caret can sit past the model length
      // because the composing text is view-local. Presence must not publish
      // that out-of-model offset to peers.
      const block = makeBlock('가'); // model length 1
      store.setDocument({ blocks: [block] });
      store.updateCursorPos({ blockId: block.id, offset: 3 }, null);
      expect(store.getPresenceCursorPos()).toEqual({ blockId: block.id, offset: 1 });
    });

    it('leaves an in-range cursor offset untouched in presence', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.updateCursorPos({ blockId: block.id, offset: 3 }, null);
      expect(store.getPresenceCursorPos()).toEqual({ blockId: block.id, offset: 3 });
    });

    // Regression (issue #609): docs-view.tsx's throttled onCursorMove →
    // updateCursorPos() republishes the live, view-local composing offset to
    // presence on every interim composition render — a separate doc.update()
    // with no addToHistory guard. If that write lands between
    // setCursorForHistory() staging the correct pre-edit caret and the
    // syllable's own commit, it corrupts the value Yorkie's undo restores.
    // clampPosToModel normally masks this (an interim offset past the
    // not-yet-updated block length clamps back to the staged position), but
    // not when there is trailing content after the caret, since the interim
    // offset can land exactly at (not past) the current model length.
    it('undo restores the staged pre-composition cursor, not a racing interim publish', () => {
      const block = makeBlock('aa');
      store.setDocument({ blocks: [block] });
      // compositionstart: saveSnapshot() stages the pre-edit caret (between
      // the two "a"s), then the collaboration layer anchors composition start.
      store.setCursorForHistory({ blockId: block.id, offset: 1 });
      store.setCompositionStart({ blockId: block.id, offset: 1 });
      // Race: the throttled live-cursor publisher fires mid-composition with
      // the view-local composing offset (caret after the trailing "a").
      // offset 2 == the current model length ("aa"), so clampPosToModel does
      // not catch it.
      store.updateCursorPos({ blockId: block.id, offset: 2 });
      // compositionend commits the syllable as a single insertText (one
      // doc.update()).
      store.insertText(block.id, 1, '가');
      store.setCompositionStart(null);
      store.undo();
      const restored = store.getPresenceCursorPos();
      expect(restored).toEqual({ blockId: block.id, offset: 1 });
    });

    it('contrast: the legacy interim-write churn produced many undo units', () => {
      const block = makeBlock('');
      store.setDocument({ blocks: [block] });
      const before = doc.getUndoStackForTest().length;
      // The pre-fix per-compositionupdate pattern: each insert/delete was its
      // own doc.update(), so one syllable stacked several reversible units at
      // the same position — the reported on/off toggle.
      store.insertText(block.id, 0, 'ㄱ');
      store.deleteText(block.id, 0, 1);
      store.insertText(block.id, 0, '가');
      store.deleteText(block.id, 0, 1);
      store.insertText(block.id, 0, '가');
      expect(doc.getUndoStackForTest().length).toBeGreaterThan(before + 1);
    });

    // Regression: ensureTree() in docs-view.tsx populates the Tree with an
    // initial block via doc.update() *before* YorkieDocStore is constructed.
    // When the doc already has blocks, editor.ts skips its setDocument
    // fallback, so undoFloor would stay at 0. Repeated undo could then
    // unwind ensureTree's update and destroy the initial block — leaving
    // the cursor pointing at a non-existent block id and crashing
    // text-editor.ts:handleInput with "Block not found".
    it('repeated undo cannot remove blocks present at construction', () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const seededDoc: any = new yorkie.Document<any>(`seed-${Date.now()}-${Math.random()}`);
      const initialId = `block-${Date.now()}-init`;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      seededDoc.update((root: any) => {
        root.content = new yorkie.Tree({
          type: 'doc',
          children: [
            {
              type: 'block',
              attributes: {
                id: initialId,
                type: 'paragraph',
                alignment: 'left',
                lineHeight: '1.5',
                marginTop: '0',
                marginBottom: '8',
                textIndent: '0',
                marginLeft: '0',
              },
              children: [{ type: 'inline', children: [] }],
            },
          ],
        });
      });

      const seededStore = new YorkieDocStore(seededDoc);
      expect(seededStore.getDocument().blocks[0].id).toBe(initialId);

      // Simulate user typing "asdf" then Enter then "asdf" then Enter then "asdf",
      // matching the reported reproduction.
      seededStore.insertText(initialId, 0, 'asdf');
      const id2 = `block-${Date.now()}-2`;
      seededStore.splitBlock(initialId, 4, id2, 'paragraph');
      seededStore.insertText(id2, 0, 'asdf');
      const id3 = `block-${Date.now()}-3`;
      seededStore.splitBlock(id2, 4, id3, 'paragraph');
      seededStore.insertText(id3, 0, 'asdf');

      // Undo until the store says we cannot undo any further.
      let safety = 100;
      while (seededStore.canUndo() && safety-- > 0) {
        seededStore.undo();
      }

      // The initial block must still be reachable. Without the fix, the
      // ensureTree-style update is reachable via undo and the initial block
      // is destroyed.
      const blocks = seededStore.getDocument().blocks;
      expect(
        blocks.some((b) => b.id === initialId),
        `initial block ${initialId} must survive repeated undo, got ${JSON.stringify(blocks.map((b) => b.id))}`
      ).toBeTruthy();
    });
  });

  // `batch()` is the seam that lets one user action make several store
  // writes and still cost one Cmd+Z. Yorkie takes its undo units from
  // `doc.update()`, so the only way to group N writes is to run them inside
  // one update — the ambient-root pattern `YorkieSlidesStore` already uses
  // (docs/design/slides/slides-native-undo.md).
  describe('batch()', () => {
    it('collapses several writes into a single undo unit', () => {
      const block = makeBlock('hello');
      store.setDocument({ blocks: [block] });
      const before = doc.getUndoStackForTest().length;
      store.batch(() => {
        store.insertText(block.id, 5, ' world');
        store.applyStyle(block.id, 0, 5, { bold: true });
        store.applyBlockStyle(block.id, { alignment: 'center' });
      });
      expect(doc.getUndoStackForTest().length).toBe(before + 1);
    });

    it('one undo reverts every write in the batch', () => {
      const block = makeBlock('hello');
      store.setDocument({ blocks: [block] });
      store.batch(() => {
        store.insertText(block.id, 5, ' world');
        store.applyStyle(block.id, 0, 5, { bold: true });
      });
      expect(store.getBlock(block.id)!.inlines.map((i) => i.text).join('')).toBe('hello world');

      store.undo();
      const reverted = store.getBlock(block.id)!;
      expect(reverted.inlines.map((i) => i.text).join('')).toBe('hello');
      expect(reverted.inlines.every((i) => i.style.bold !== true)).toBe(true);
    });

    it('a nested batch does not open a second undo unit', () => {
      const block = makeBlock('hello');
      store.setDocument({ blocks: [block] });
      const before = doc.getUndoStackForTest().length;
      store.batch(() => {
        store.applyStyle(block.id, 0, 5, { bold: true });
        store.batch(() => {
          store.applyStyle(block.id, 0, 5, { italic: true });
        });
        store.applyBlockStyle(block.id, { alignment: 'right' });
      });
      expect(doc.getUndoStackForTest().length).toBe(before + 1);

      // The undo-unit count alone cannot tell "the nested write joined the
      // outer unit" apart from "the nested write was dropped or misrouted
      // into a discarded context": both read as +1. Assert the nested body's
      // write actually landed, and through a FRESH store so the assertion
      // sees the CRDT rather than the mutating store's optimistic cache.
      const fromTree = new YorkieDocStore(doc).getBlock(block.id)!;
      expect(fromTree.inlines[0].style.bold).toBe(true);
      expect(fromTree.inlines[0].style.italic).toBe(true);
      expect(fromTree.style.alignment).toBe('right');
    });

    it('every write in a batch reaches the CRDT, not just the cache', () => {
      // The happy-path batch assertions above read back through the store's
      // own optimistic cache, which each write updates independently of the
      // Yorkie write. A batch whose writes never reached the Tree would pass
      // them; it cannot pass this.
      const block = makeBlock('hello');
      store.setDocument({ blocks: [block] });
      store.batch(() => {
        store.insertText(block.id, 5, ' world');
        store.applyStyle(block.id, 0, 5, { bold: true });
        store.applyBlockStyle(block.id, { alignment: 'center' });
      });

      const fromTree = new YorkieDocStore(doc).getBlock(block.id)!;
      expect(fromTree.inlines.map((i) => i.text).join('')).toBe('hello world');
      expect(fromTree.inlines[0].style.bold).toBe(true);
      expect(fromTree.style.alignment).toBe('center');
    });

    // --- reads inside an open batch ---------------------------------------
    //
    // Writes route through the ambient root (`withUpdate`); reads route
    // through `readRoot()`, which returns that same ambient root while the
    // batch's single `doc.update` is open. These pin that a read taken
    // mid-batch observes the batch's own earlier writes — the property the
    // whole seam rests on, since `Doc.dropStaleStyleOffAll()` decides what to
    // write from a `getDocument()` taken after the registry write in the same
    // batch.

    it('a read inside a batch observes the batch\'s own earlier writes', () => {
      const block = makeBlock('hello');
      store.setDocument({ blocks: [block] });
      let seenText: string | undefined;
      let seenBold: boolean | undefined;
      let seenPaper: string | undefined;
      store.batch(() => {
        store.insertText(block.id, 5, ' world');
        store.applyStyle(block.id, 0, 5, { bold: true });
        store.setPageSetup({
          paperSize: { name: 'A4', width: 794, height: 1123 },
          orientation: 'portrait',
          margins: { top: 72, bottom: 72, left: 72, right: 72 },
        });
        const mid = store.getBlock(block.id)!;
        seenText = mid.inlines.map((i) => i.text).join('');
        seenBold = mid.inlines[0].style.bold;
        seenPaper = store.getPageSetup().paperSize.name;
      });
      expect(seenText).toBe('hello world');
      expect(seenBold).toBe(true);
      expect(seenPaper).toBe('A4');
    });

    it('a mid-batch read forced past the cache still sees the in-progress writes', () => {
      // `getBlock` above can be served by the optimistic cache. Invalidate it
      // inside the batch so the read is forced down to the Yorkie root, which
      // is where the ambient-root routing actually matters.
      const block = makeBlock('hello');
      store.setDocument({ blocks: [block] });
      let seen: string | undefined;
      store.batch(() => {
        store.insertText(block.id, 5, ' world');
        // Drop the cache the way a remote change would.
        (store as unknown as { dirty: boolean; cachedDoc: unknown }).dirty = true;
        (store as unknown as { dirty: boolean; cachedDoc: unknown }).cachedDoc = null;
        seen = store.getBlock(block.id)!.inlines.map((i) => i.text).join('');
      });
      expect(seen).toBe('hello world');
      // And the batch still committed as one unit.
      expect(new YorkieDocStore(doc).getBlock(block.id)!.inlines.map((i) => i.text).join(''))
        .toBe('hello world');
    });

    it('the store is readable again after a batch throws', () => {
      const block = makeBlock('hello');
      store.setDocument({ blocks: [block] });
      expect(() =>
        store.batch(() => {
          store.insertText(block.id, 5, ' world');
          throw new Error('boom');
        }),
      ).toThrow('boom');
      // The rolled-back write must not be visible through the cache either —
      // `batch()` drops it on the throw path.
      expect(store.getBlock(block.id)!.inlines.map((i) => i.text).join('')).toBe('hello');
    });

    it('setDocument() inside a batch throws', () => {
      // `setDocument` reads the undo stack *after* its write to set the undo
      // floor. Inside a batch the change is not pushed until the batch's
      // single `doc.update` closes, so the floor would land one unit low and
      // the whole loaded document would become undoable. `MemDocStore`
      // enforces the same rule, so code tested against the memory store
      // cannot pass and then throw only under the collaborative one.
      const block = makeBlock('hello');
      store.setDocument({ blocks: [block] });
      expect(() =>
        store.batch(() => {
          store.setDocument({ blocks: [makeBlock('replaced')] });
        }),
      ).toThrow(/setDocument/);
      // The guard fires before the write, so nothing landed and the store is
      // still usable afterwards.
      expect(
        new YorkieDocStore(doc).getBlock(block.id)!.inlines.map((i) => i.text).join(''),
      ).toBe('hello');
      store.setDocument({ blocks: [makeBlock('replaced')] });
      expect(store.getDocument().blocks[0].inlines[0].text).toBe('replaced');
    });

    it('an empty batch pushes no undo unit', () => {
      store.setDocument({ blocks: [makeBlock('hello')] });
      const before = doc.getUndoStackForTest().length;
      store.batch(() => {});
      expect(doc.getUndoStackForTest().length).toBe(before);
    });

    it('holds back a non-history presence write inside a batch', () => {
      // Yorkie's `setReversePresence` *deletes* reverse-presence keys when
      // `addToHistory` is falsy. Across two `doc.update`s that is harmless;
      // folded into one change it would erase whatever the batch's own
      // `recordHistoryPresence` staged, so undo would restore the post-edit
      // caret. The write is held out of the batch's change rather than
      // folded in — and replayed in a change of its own once the batch
      // commits, since `TextEditor.withUndoUnit` now wraps the
      // `cursor.moveTo()` whose publish is the live caret peers see.
      const block = makeBlock('hello');
      store.setDocument({ blocks: [block] });
      const before = doc.getUndoStackForTest().length;
      store.batch(() => {
        store.updateCursorPos({ blockId: block.id, offset: 2 }, null);
        store.applyStyle(block.id, 0, 5, { bold: true });
        // Nothing published while the batch's change is still open.
        expect(store.getPresenceCursorPos()).toBeUndefined();
      });
      // One undo unit: the replayed presence write carries no `addToHistory`
      // and so pushes none of its own.
      expect(doc.getUndoStackForTest().length).toBe(before + 1);
      expect(store.getPresenceCursorPos()).toEqual({ blockId: block.id, offset: 2 });
    });

    it('restores the pre-edit caret when a batch also publishes a cursor', () => {
      // The failure the skip above prevents: with the presence write folded
      // in, undo restored offset 2 (post-edit) instead of the staged 0.
      const block = makeBlock('hello');
      store.setDocument({ blocks: [block] });
      store.setCursorForHistory({ blockId: block.id, offset: 0 });
      store.batch(() => {
        store.applyStyle(block.id, 0, 5, { bold: true });
        store.updateCursorPos({ blockId: block.id, offset: 2 }, null);
      });
      store.undo();
      expect(store.getPresenceCursorPos()).toEqual({ blockId: block.id, offset: 0 });
    });

    it('a non-history presence write outside a batch still publishes', () => {
      const block = makeBlock('hello');
      store.setDocument({ blocks: [block] });
      store.updateCursorPos({ blockId: block.id, offset: 2 }, null);
      expect(store.getPresenceCursorPos()).toEqual({ blockId: block.id, offset: 2 });
    });

    it('replays only the caret the batch ended on, selection included', () => {
      // An undo unit publishes the caret several times (the edit's own
      // `moveTo`, then the selection collapse); the one peers must end up
      // with is the last, so the hold is last-write-wins rather than a queue.
      const block = makeBlock('hello');
      store.setDocument({ blocks: [block] });
      store.batch(() => {
        store.updateCursorPos({ blockId: block.id, offset: 1 }, null);
        store.updateCursorPos(
          { blockId: block.id, offset: 4 },
          { anchor: { blockId: block.id, offset: 2 }, focus: { blockId: block.id, offset: 4 } },
        );
      });
      expect(store.getPresenceCursorPos()).toEqual({ blockId: block.id, offset: 4 });
      expect(store.getPresenceSelection()).toEqual({
        anchor: { blockId: block.id, offset: 2 },
        focus: { blockId: block.id, offset: 4 },
      });
    });

    it('drops the held caret when the batch throws', () => {
      // Yorkie discards the whole update on a throw, so the writes that caret
      // described never landed — publishing it would point peers at a
      // position this replica does not hold either.
      const block = makeBlock('hello');
      store.setDocument({ blocks: [block] });
      expect(() =>
        store.batch(() => {
          store.updateCursorPos({ blockId: block.id, offset: 2 }, null);
          throw new Error('boom');
        }),
      ).toThrow('boom');
      expect(store.getPresenceCursorPos()).toBeUndefined();
    });

    it('publishes no caret at all from a batch on a read-only mount', () => {
      // The read-only gate is upstream of the hold: a viewer's presence write
      // is the `rw` PushPull the auth webhook refuses, so it must not be
      // deferred into one either.
      const block = makeBlock('hello');
      store.setDocument({ blocks: [block] });
      const readOnlyStore = new YorkieDocStore(doc, true);
      readOnlyStore.batch(() => {
        readOnlyStore.updateCursorPos({ blockId: block.id, offset: 2 }, null);
      });
      expect(readOnlyStore.getPresenceCursorPos()).toBeUndefined();
      readOnlyStore.dispose();
    });

    it('rethrows and does not leave the ambient root open', () => {
      const block = makeBlock('hello');
      store.setDocument({ blocks: [block] });
      expect(() =>
        store.batch(() => {
          throw new Error('boom');
        }),
      ).toThrow('boom');
      // The next write must still land — a leaked ambient root would send it
      // into a discarded change context.
      store.applyStyle(block.id, 0, 5, { bold: true });
      expect(new YorkieDocStore(doc).getBlock(block.id)!.inlines[0].style.bold).toBe(true);
    });

    // --- boundary guards -------------------------------------------------
    //
    // The hazard `batch()` introduces is the mirror image of the one it
    // fixes: collapsing genuinely separate user actions into one undo unit.
    // Slides pins this with a churn test; these two pin the boundary
    // directly. Nothing outside the named-style entry points calls `batch()`,
    // so ordinary editing must keep exactly the granularity it had.

    it('unbatched consecutive writes stay separate undo units', () => {
      const block = makeBlock('');
      store.setDocument({ blocks: [block] });
      const before = doc.getUndoStackForTest().length;
      store.insertText(block.id, 0, 'a');
      store.insertText(block.id, 1, 'b');
      store.insertText(block.id, 2, 'c');
      expect(doc.getUndoStackForTest().length).toBe(before + 3);
    });

    it('two typing bursts in two batches stay two undo units', () => {
      const block = makeBlock('');
      store.setDocument({ blocks: [block] });
      const before = doc.getUndoStackForTest().length;
      store.batch(() => {
        store.insertText(block.id, 0, 'first');
      });
      store.batch(() => {
        store.insertText(block.id, 5, ' second');
      });
      expect(doc.getUndoStackForTest().length).toBe(before + 2);

      store.undo();
      expect(store.getBlock(block.id)!.inlines.map((i) => i.text).join('')).toBe('first');
    });
  });

  describe('applyStyle attribute removal', () => {
    // Re-read via a fresh store over the same doc to bypass the optimistic
    // cache and assert the CRDT Tree (source of truth) actually changed.
    const reread = (b: Block) =>
      new YorkieDocStore(doc).getBlock(b.id)!;

    it('clears href from the Tree when applyStyle gets { href: undefined }', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.applyStyle(block.id, 0, 5, { href: 'https://example.com' });
      expect(reread(block).inlines[0].style.href).toBe('https://example.com');

      store.applyStyle(block.id, 0, 5, { href: undefined });
      expect(reread(block).inlines[0].style.href).toBeUndefined();
    });

    it('keeps other styles when only href is cleared', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.applyStyle(block.id, 0, 5, { bold: true, href: 'https://example.com' });
      store.applyStyle(block.id, 0, 5, { href: undefined });
      const inline = reread(block).inlines[0];
      expect(inline.style.href).toBeUndefined();
      expect(inline.style.bold).toBe(true);
    });

    // Regression: editor.clearFormatting() calls applyStyle with every
    // inline format key set to `undefined`. The Yorkie store must tear
    // those attributes off the underlying Tree node — not just the
    // in-memory cache — or a peer / reload sees zombie attrs. Same class
    // of bug as 20260526-docs-unlink-href, but covering the broader key
    // set (fontFamily, fontSize, color, bold, ...).
    it('clearFormatting-style applyStyle({ ...: undefined }) removes attrs from the Tree', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      // Initial: bold + color + Roboto + 20pt + italic. We will clear
      // every key except `italic` to assert non-cleared keys survive.
      store.applyStyle(block.id, 0, 5, {
        bold: true,
        italic: true,
        color: '#ff0000',
        fontFamily: 'Roboto',
        fontSize: 20,
      });
      const initial = reread(block).inlines[0];
      expect(initial.style.bold).toBe(true);
      expect(initial.style.italic).toBe(true);
      expect(initial.style.color).toBe('#ff0000');
      expect(initial.style.fontFamily).toBe('Roboto');
      expect(initial.style.fontSize).toBe(20);

      // Same key set as editor.ts clearFormatting() minus `italic`.
      store.applyStyle(block.id, 0, 5, {
        bold: undefined,
        underline: undefined,
        strikethrough: undefined,
        fontSize: undefined,
        fontFamily: undefined,
        color: undefined,
        backgroundColor: undefined,
        superscript: undefined,
        subscript: undefined,
        href: undefined,
      });

      const cleared = reread(block).inlines[0];
      expect(cleared.style.bold).toBeUndefined();
      expect(cleared.style.fontSize).toBeUndefined();
      expect(cleared.style.fontFamily).toBeUndefined();
      expect(cleared.style.color).toBeUndefined();
      // Non-cleared key survives.
      expect(cleared.style.italic).toBe(true);
    });

    // Issue #793: the highlight picker's "None" passes `''`, not `undefined`.
    // Written verbatim it leaves a dead `backgroundColor=""` attribute on the
    // Tree node — invisible, but a peer / reload still sees a highlight there
    // and the run can never re-merge with its neighbours.
    it('clears backgroundColor from the Tree when applyStyle gets an empty string', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.applyStyle(block.id, 0, 5, { backgroundColor: '#FFF176' });
      expect(reread(block).inlines[0].style.backgroundColor).toBe('#FFF176');

      store.applyStyle(block.id, 0, 5, { backgroundColor: '' });
      const inline = reread(block).inlines[0];
      expect('backgroundColor' in inline.style).toBe(false);
    });

    it('keeps other styles when a highlight is cleared with an empty string', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.applyStyle(block.id, 0, 5, { bold: true, color: '#ff0000', backgroundColor: '#FFF176' });
      store.applyStyle(block.id, 0, 5, { backgroundColor: '' });
      const inline = reread(block).inlines[0];
      expect('backgroundColor' in inline.style).toBe(false);
      expect(inline.style.bold).toBe(true);
      expect(inline.style.color).toBe('#ff0000');
    });
  });

  describe('caching', () => {
    it('getDocument returns a deep clone (mutations do not affect store)', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      const doc = store.getDocument();
      doc.blocks[0].inlines[0].text = 'Mutated';
      expect(store.getDocument().blocks[0].inlines[0].text).toBe('Hello');
    });
  });

  describe('text ops on a table block are safe no-ops', () => {
    // A header/footer table whose cell hit-testing is not yet wired can leave
    // the caret on the table block itself. insertText/deleteText there must
    // not crash (resolveOffset indexing inlines[-1]) or corrupt the table.
    it('insertText/deleteText on a header table block do nothing', () => {
      const tableBlock = createTableBlock(2, 2);
      tableBlock.tableData!.rows[0].cells[0].blocks[0].inlines[0].text = 'cell';
      store.setDocument({
        blocks: [makeBlock('body')],
        header: { blocks: [tableBlock, makeBlock('after')], marginFromEdge: 48 },
      });

      expect(() => store.insertText(tableBlock.id, 0, 'x')).not.toThrow();
      expect(() => store.deleteText(tableBlock.id, 0, 1)).not.toThrow();

      const fresh = new YorkieDocStore(doc).getDocument();
      const headerTable = fresh.header!.blocks.find((b) => b.type === 'table')!;
      expect(headerTable.inlines.length).toBe(0);
      expect(headerTable.tableData!.rows[0].cells[0].blocks[0].inlines[0].text).toBe('cell');
    });

    it('insertText into a header table CELL block edits that cell', () => {
      // P1 hit-testing resolves a header-table click to the cell's inner
      // paragraph block; typing there must edit the cell and round-trip.
      const tableBlock = createTableBlock(2, 2);
      store.setDocument({
        blocks: [makeBlock('body')],
        header: { blocks: [tableBlock, makeBlock('after')], marginFromEdge: 48 },
      });
      const cellBlockId = tableBlock.tableData!.rows[0].cells[1].blocks[0].id;

      store.insertText(cellBlockId, 0, 'Hi');

      const fresh = new YorkieDocStore(doc).getDocument();
      const headerTable = fresh.header!.blocks.find((b) => b.type === 'table')!;
      expect(headerTable.tableData!.rows[0].cells[1].blocks[0].inlines[0].text).toBe('Hi');
    });
  });

  describe('insertTableRow', () => {
    it('should insert a row without affecting other rows', () => {
      const { tableBlock, doc } = makeTableDoc();
      store.setDocument(doc);

      const cellBlock = tableBlock.tableData!.rows[0].cells[0].blocks[0];
      cellBlock.inlines[0].text = 'keep me';
      store.updateBlock(tableBlock.id, tableBlock);

      const newRow: TableRow = { cells: [createTableCell(), createTableCell()] };
      store.insertTableRow(tableBlock.id, 1, newRow);

      const result = store.getDocument();
      const td = result.blocks[1].tableData!;
      expect(td.rows.length).toBe(3);
      expect(td.rows[0].cells[0].blocks[0].inlines[0].text).toBe('keep me');
      expect(td.rows[1].cells.length).toBe(2);
      expect(td.rows[2].cells[0].blocks[0].inlines[0].text).toBe('');
    });
  });

  describe('deleteTableRow', () => {
    it('should delete a row and preserve others', () => {
      const { tableBlock, doc } = makeTableDoc();
      store.setDocument(doc);

      const cell10 = tableBlock.tableData!.rows[1].cells[0].blocks[0];
      cell10.inlines[0].text = 'row 1';
      store.updateBlock(tableBlock.id, tableBlock);

      store.deleteTableRow(tableBlock.id, 0);

      const result = store.getDocument();
      const td = result.blocks[1].tableData!;
      expect(td.rows.length).toBe(1);
      expect(td.rows[0].cells[0].blocks[0].inlines[0].text).toBe('row 1');
    });
  });

  describe('insertTableColumn', () => {
    it('should insert a column in every row', () => {
      const { tableBlock, doc } = makeTableDoc();
      store.setDocument(doc);

      const newCells: TCell[] = [createTableCell(), createTableCell()];
      store.insertTableColumn(tableBlock.id, 1, newCells);

      const result = store.getDocument();
      const td = result.blocks[1].tableData!;
      expect(td.rows[0].cells.length).toBe(3);
      expect(td.rows[1].cells.length).toBe(3);
    });
  });

  describe('deleteTableColumn', () => {
    it('should delete a column from every row', () => {
      const { tableBlock, doc } = makeTableDoc();
      store.setDocument(doc);

      store.deleteTableColumn(tableBlock.id, 0);

      const result = store.getDocument();
      const td = result.blocks[1].tableData!;
      expect(td.rows[0].cells.length).toBe(1);
      expect(td.rows[1].cells.length).toBe(1);
    });
  });

  describe('region-aware table structural ops (header / footer)', () => {
    // Regression: resolveTableTreePath was body-only, so structural ops on a
    // header/footer table threw "Table block not found" in the real editor
    // (the MemDocStore path is region-aware, which masked it in unit tests).
    //
    // Assertions read through a FRESH YorkieDocStore so they parse the actual
    // Yorkie tree rather than the mutating store's patched cache — otherwise a
    // wrong-but-non-throwing tree path would still pass via the cache splice.
    const fromTree = () => new YorkieDocStore(doc).getDocument();

    it('insertTableRow into a header table does not throw and grows the table', () => {
      const tableBlock = createTableBlock(2, 2);
      store.setDocument({
        blocks: [makeBlock('body')],
        header: { blocks: [tableBlock, makeBlock('after')], marginFromEdge: 48 },
      });
      expect(() =>
        store.insertTableRow(tableBlock.id, 2, { cells: [createTableCell(), createTableCell()] }),
      ).not.toThrow();
      const headerTable = fromTree().header!.blocks.find((b) => b.type === 'table')!;
      expect(headerTable.tableData!.rows.length).toBe(3);
    });

    it('deleteTableRow / insertTableColumn / deleteTableColumn work on a header table', () => {
      const tableBlock = createTableBlock(2, 2);
      store.setDocument({
        blocks: [makeBlock('body')],
        header: { blocks: [tableBlock], marginFromEdge: 48 },
      });
      const id = tableBlock.id;
      const headerTd = () => fromTree().header!.blocks[0].tableData!;
      expect(() => store.insertTableColumn(id, 1, [createTableCell(), createTableCell()])).not.toThrow();
      expect(headerTd().rows[0].cells.length).toBe(3);
      expect(() => store.deleteTableColumn(id, 0)).not.toThrow();
      expect(headerTd().rows[0].cells.length).toBe(2);
      expect(() => store.deleteTableRow(id, 0)).not.toThrow();
      expect(headerTd().rows.length).toBe(1);
    });

    describe('headers and footers of the first and even pages', () => {
      const region = (text: string) => ({ blocks: [makeBlock(text)], marginFromEdge: 48 });
      const textOf = (hf?: HeaderFooter) => hf?.blocks.map((b) => b.inlines.map((i) => i.text).join(''));
      const all = () => ({
        blocks: [makeBlock('body'), makeBlock('more')],
        footer: region('footer'),
        firstHeader: region('firstHeader'),
        firstFooter: { blocks: [], marginFromEdge: 20 },
        evenHeader: region('evenHeader'),
        evenFooter: region('evenFooter'),
      });

      it('come back from the tree as they were written', () => {
        for (const document of [all(), { ...all(), header: region('header') }]) {
          store.setDocument(document);
          expect(fromTree()).toEqual(document);
        }
      });

      it('are edited in place', () => {
        const document = all();
        store.setDocument(document);
        for (const key of ['footer', 'firstHeader', 'evenHeader', 'evenFooter'] as const) {
          store.insertText(document[key].blocks[0].id, 0, '>');
          expect(store.getBlock(document[key].blocks[0].id)?.inlines[0].text).toBe(`>${key}`);
        }
        store.splitBlock(document.evenFooter.blocks[0].id, 1, generateBlockId(), 'paragraph');
        const stored = fromTree();
        expect(stored.blocks.map((b) => b.inlines[0].text)).toEqual(['body', 'more']);
        expect([stored.footer, stored.firstHeader, stored.evenHeader, stored.evenFooter].map(textOf))
          .toEqual([['>footer'], ['>firstHeader'], ['>evenHeader'], ['>', 'evenFooter']]);
      });

      it('are set and removed one by one, in any order', () => {
        store.setDocument({ blocks: [makeBlock('body')] });
        store.setRegion('evenFooter', region('even'));
        store.setRegion('firstHeader', region('first'));
        store.setFooter(region('foot'));
        store.setHeader(region('head'));
        store.setRegion('firstHeader', region('other'));
        let stored = fromTree();
        expect([stored.header, stored.footer, stored.firstHeader, stored.evenFooter].map(textOf))
          .toEqual([['head'], ['foot'], ['other'], ['even']]);
        expect(stored.blocks[0].inlines[0].text).toBe('body');
        store.setFooter(undefined);
        store.setRegion('evenFooter', undefined);
        stored = fromTree();
        expect(Object.keys(stored).sort()).toEqual(['blocks', 'firstHeader', 'header']);
      });

      it('hold tables whose rows can change', () => {
        const table = createTableBlock(2, 2);
        store.setDocument({ ...all(), evenHeader: { blocks: [makeBlock('x'), table], marginFromEdge: 48 } });
        store.insertTableRow(table.id, 2, { cells: [createTableCell(), createTableCell()] });
        store.insertText(table.tableData!.rows[0].cells[1].blocks[0].id, 0, 'cell');
        const rows = fromTree().evenHeader!.blocks[1].tableData!.rows;
        expect(rows).toHaveLength(3);
        expect(rows[0].cells[1].blocks[0].inlines[0].text).toBe('cell');
      });
    });

    it('insertTableRow into a footer table targets the footer region', () => {
      const tableBlock = createTableBlock(2, 2);
      store.setDocument({
        blocks: [makeBlock('body')],
        footer: { blocks: [makeBlock('foot'), tableBlock], marginFromEdge: 48 },
      });
      expect(() =>
        store.insertTableRow(tableBlock.id, 2, { cells: [createTableCell(), createTableCell()] }),
      ).not.toThrow();
      const tree = fromTree();
      const footerTable = tree.footer!.blocks.find((b) => b.type === 'table')!;
      expect(footerTable.tableData!.rows.length).toBe(3);
      // Body untouched.
      expect(tree.blocks.length).toBe(1);
    });
  });

  describe('updateTableCell', () => {
    it('should update one cell without affecting others', () => {
      const { tableBlock, doc } = makeTableDoc();
      store.setDocument(doc);

      const cell00 = tableBlock.tableData!.rows[0].cells[0];
      cell00.blocks[0].inlines[0].text = 'original 00';
      const cell11 = tableBlock.tableData!.rows[1].cells[1];
      cell11.blocks[0].inlines[0].text = 'original 11';
      store.updateBlock(tableBlock.id, tableBlock);

      const updatedCell = createTableCell();
      updatedCell.blocks[0].inlines[0].text = 'updated 00';
      store.updateTableCell(tableBlock.id, 0, 0, updatedCell);

      const result = store.getDocument();
      const td = result.blocks[1].tableData!;
      expect(td.rows[0].cells[0].blocks[0].inlines[0].text).toBe('updated 00');
      expect(td.rows[1].cells[1].blocks[0].inlines[0].text).toBe('original 11');
    });
  });

  describe('updateTableAttrs', () => {
    it('should update column widths without affecting cell content', () => {
      const { tableBlock, doc } = makeTableDoc();
      store.setDocument(doc);

      const cell00 = tableBlock.tableData!.rows[0].cells[0];
      cell00.blocks[0].inlines[0].text = 'keep me';
      store.updateBlock(tableBlock.id, tableBlock);

      store.updateTableAttrs(tableBlock.id, { cols: [0.7, 0.3] });

      const result = store.getDocument();
      const td = result.blocks[1].tableData!;
      expect(td.columnWidths).toEqual([0.7, 0.3]);
      expect(td.rows[0].cells[0].blocks[0].inlines[0].text).toBe('keep me');
    });
  });

  describe('granular table ops preserve surrounding blocks', () => {
    it('should not affect blocks before and after the table', () => {
      const { tableBlock, doc } = makeTableDoc();
      store.setDocument(doc);

      store.insertTableRow(tableBlock.id, 1, { cells: [createTableCell(), createTableCell()] });

      const result = store.getDocument();
      expect(result.blocks[0].inlines[0].text).toBe('before');
      expect(result.blocks[2].inlines[0].text).toBe('after');
    });
  });

  describe('splitBlock', () => {
    it('should split a block at offset into two blocks', () => {
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });
      store.splitBlock(block.id, 5, 'new-block-id', 'paragraph');
      const result = store.getDocument();
      expect(result.blocks.length).toBe(2);
      expect(result.blocks[0].inlines[0].text).toBe('Hello');
      expect(result.blocks[1].inlines[0].text).toBe('World');
      expect(result.blocks[1].id).toBe('new-block-id');
      expect(result.blocks[1].type).toBe('paragraph');
    });

    it('should split at start — first block gets empty inline', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.splitBlock(block.id, 0, 'new-id', 'paragraph');
      const result = store.getDocument();
      expect(result.blocks.length).toBe(2);
      expect(result.blocks[0].inlines[0].text).toBe('');
      expect(result.blocks[1].inlines[0].text).toBe('Hello');
    });

    it('should split at end — second block gets empty inline', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.splitBlock(block.id, 5, 'new-id', 'paragraph');
      const result = store.getDocument();
      expect(result.blocks.length).toBe(2);
      expect(result.blocks[0].inlines[0].text).toBe('Hello');
      expect(result.blocks[1].inlines[0].text).toBe('');
    });

    it('should allow insertText into the empty block created by split-at-end', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.splitBlock(block.id, 5, 'new-id', 'paragraph');
      const after = store.getDocument();
      const emptyBlockId = after.blocks[1].id;
      // This must not throw "unacceptable path"
      store.insertText(emptyBlockId, 0, 'World');
      const result = store.getDocument();
      expect(result.blocks[1].inlines[0].text).toBe('World');
    });

    it('should allow insertText after splitting an empty block (double Enter)', () => {
      // Simulates: type "Hello" → Enter → Enter → type "World" in middle empty block
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });

      // First Enter: split at end of "Hello"
      store.splitBlock(block.id, 5, 'empty-block-1', 'paragraph');
      const step1 = store.getDocument();
      expect(step1.blocks.length).toBe(2);

      // Second Enter: split the empty block at offset 0
      store.splitBlock('empty-block-1', 0, 'empty-block-2', 'paragraph');
      const step2 = store.getDocument();
      expect(step2.blocks.length).toBe(3);

      // Now try to insert text into the first empty block (block index 1)
      // This must not throw "YorkieError: unacceptable path"
      store.insertText('empty-block-1', 0, 'World');
      const result = store.getDocument();
      expect(result.blocks[1].inlines[0].text).toBe('World');
    });

    it('should splitBlock on a block with no inline children in Yorkie tree', () => {
      // A block with no inline children should be splittable (Enter key).
      const blockId = 'orphan-block';
      store.setDocument({
        blocks: [
          {
            id: blockId,
            type: 'paragraph',
            inlines: [{ text: '', style: {} }],
            style: { ...DEFAULT_BLOCK_STYLE },
          },
        ],
      });

      // Remove the inline child from the Yorkie tree
      doc.update((root) => {
        root.content.editByPath([0, 0], [0, 1]);
      });

      // This must not throw "YorkieError: unacceptable path"
      store.splitBlock(blockId, 0, 'new-block', 'paragraph');
      const result = store.getDocument();
      expect(result.blocks.length).toBe(2);
    });

    it('should insertText into a block with no inline children in Yorkie tree', () => {
      // Reproduce the production bug: a block exists in the Yorkie tree
      // with no inline children (e.g. due to prior edits or GC).
      const blockId = 'orphan-block';
      // Set up a normal document first
      store.setDocument({
        blocks: [
          {
            id: blockId,
            type: 'paragraph',
            inlines: [{ text: '', style: {} }],
            style: { ...DEFAULT_BLOCK_STYLE },
          },
        ],
      });

      // Now manually remove the inline child from the Yorkie tree
      // to simulate the production state where a block has no inlines.
      doc.update((root) => {
        const tree = root.content;
        // Remove the inline child at path [0, 0] to [0, 1]
        tree.editByPath([0, 0], [0, 1]);
      });

      // Verify the Yorkie tree block has no inline children
      const tree = doc.getRoot().content;
      const treeRoot = tree.getRootTreeNode();
      const blockNode = treeRoot.children[0];
      const inlines = (blockNode.children || []).filter((c) => c.type === 'inline');
      expect(inlines.length, 'block should have no inline children').toBe(0);

      // This must not throw "YorkieError: unacceptable path"
      store.insertText(blockId, 0, 'Hello');
      const result = store.getDocument();
      expect(result.blocks[0].inlines[0].text).toBe('Hello');
    });

    it('should preserve surrounding blocks', () => {
      const b1 = makeBlock('Before');
      const b2 = makeBlock('SplitMe');
      const b3 = makeBlock('After');
      store.setDocument({ blocks: [b1, b2, b3] });
      store.splitBlock(b2.id, 5, 'new-id', 'paragraph');
      const result = store.getDocument();
      expect(result.blocks.length).toBe(4);
      expect(result.blocks[0].inlines[0].text).toBe('Before');
      expect(result.blocks[1].inlines[0].text).toBe('Split');
      expect(result.blocks[2].inlines[0].text).toBe('Me');
      expect(result.blocks[3].inlines[0].text).toBe('After');
    });

    it('split at end of an image-only block does not duplicate the image in the Yorkie tree', () => {
      const blockId = generateBlockId();
      const block: Block = {
        id: blockId,
        type: 'paragraph',
        inlines: [
          { text: '\uFFFC', style: { image: { src: 'img.png', width: 100, height: 80 } } },
        ],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      store.setDocument({ blocks: [block] });

      store.splitBlock(blockId, 1, 'after-image', 'paragraph');

      // Pin the producer fix: the second <block>'s inline must have no
      // image.* attributes in the Yorkie tree itself. (The read-time filter
      // would otherwise mask a regression here.)
      const treeRoot = doc.getRoot().content.getRootTreeNode();
      const newBlockNode = treeRoot.children[1];
      const newInlines = (newBlockNode.children ?? []).filter(
        (c: { type: string }) => c.type === 'inline',
      );
      expect(newInlines.length, 'new block has exactly one inline').toBe(1);
      const treeAttrs = (newInlines[0].attributes ?? {}) as Record<string, string>;
      const treeImageKeys = Object.keys(treeAttrs).filter((k) => k.startsWith('image.'));
      expect(
        treeImageKeys,
        `new block inline must have no image.* attributes; saw ${treeImageKeys.join(', ')}`
      ).toEqual([]);

      // Read fresh through the filter to mirror a peer / reload view.
      const fresh = new YorkieDocStore(doc);
      const result = fresh.getDocument();
      expect(result.blocks.length).toBe(2);
      expect(result.blocks[0].inlines[0].text).toBe('\uFFFC');
      expect(result.blocks[0].inlines[0].style.image, 'before block keeps image').toBeTruthy();
      expect(result.blocks[1].inlines[0].text).toBe('');
      expect(result.blocks[1].inlines[0].style.image).toBe(undefined);
    });

    it('split at end of a block whose last inline is an image preserves only one image', () => {
      const blockId = generateBlockId();
      const block: Block = {
        id: blockId,
        type: 'paragraph',
        inlines: [
          { text: 'Hello', style: {} },
          { text: '\uFFFC', style: { image: { src: 'img.png', width: 100, height: 80 } } },
        ],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      store.setDocument({ blocks: [block] });

      // offset 6 = end of "Hello" (5) + image (1)
      store.splitBlock(blockId, 6, 'after-image', 'paragraph');

      // Pin the producer fix at the tree level.
      const treeRoot = doc.getRoot().content.getRootTreeNode();
      const newBlockNode = treeRoot.children[1];
      const newInlines = (newBlockNode.children ?? []).filter(
        (c: { type: string }) => c.type === 'inline',
      );
      for (const inl of newInlines) {
        const attrs = (inl.attributes ?? {}) as Record<string, string>;
        const keys = Object.keys(attrs).filter((k) => k.startsWith('image.'));
        expect(keys, `new block inline must not carry image.*; saw ${keys.join(', ')}`).toEqual([]);
      }

      const fresh = new YorkieDocStore(doc);
      const result = fresh.getDocument();
      expect(result.blocks.length).toBe(2);
      const beforeImage = result.blocks[0].inlines.find((i) => i.style.image);
      expect(beforeImage, 'before block has the image').toBeTruthy();
      const afterImage = result.blocks[1].inlines.find((i) => i.style.image);
      expect(afterImage, 'after block must not duplicate the image style').toBe(undefined);
    });
  });

  describe('deleteText', () => {
    it('should keep at least one inline when deleting all text from a block with multiple empty inlines', () => {
      // Reproduce the production bug (server_seq=630):
      // 1. Block has 2 empty inlines (from split producing split fragments)
      // 2. Text is inserted into the first inline
      // 3. Text is deleted — cleanup loop should keep at least 1 inline
      const b1 = makeBlock('Hello');
      const b2 = makeBlock('World');
      store.setDocument({ blocks: [b1, b2] });

      // Split b1 at end → creates a new empty block between b1 and b2
      const newBlockId = generateBlockId();
      store.splitBlock(b1.id, 5, newBlockId, 'paragraph');

      // Now manually add a second empty inline to simulate split fragments
      // (production scenario: split on a block that already had an empty inline)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      doc.update((root: any) => {
        const tree = root.content;
        tree.editByPath([1, 1], [1, 1], {
          type: 'inline',
          attributes: {},
          children: [],
        });
      });

      // Verify the block now has 2 empty inlines in the Yorkie tree
      const treeBefore = doc.getRoot().content;
      const rootBefore = treeBefore.getRootTreeNode();
      const blockBefore = rootBefore.children[1];
      const inlinesBefore = (blockBefore.children || []).filter(
        (c: { type: string }) => c.type === 'inline',
      );
      expect(inlinesBefore.length, 'block should have 2 empty inlines').toBe(2);

      // Insert text into the block, then delete it
      store.insertText(newBlockId, 0, 'X');
      store.deleteText(newBlockId, 0, 1);

      // The block must still have at least 1 inline child
      const treeAfter = doc.getRoot().content;
      const rootAfter = treeAfter.getRootTreeNode();
      const blockAfter = rootAfter.children[1];
      const inlinesAfter = (blockAfter.children || []).filter(
        (c: { type: string }) => c.type === 'inline',
      );
      expect(
        inlinesAfter.length,
        `block should have exactly 1 inline, got ${inlinesAfter.length}`
      ).toBe(1);

      // getDocument should also work without errors
      const result = store.getDocument();
      expect(result.blocks[1].inlines.length).toBe(1);
    });
  });

  describe('mergeBlock', () => {
    it('should merge two adjacent blocks into one', () => {
      const b1 = makeBlock('Hello');
      const b2 = makeBlock(' World');
      store.setDocument({ blocks: [b1, b2] });
      store.mergeBlock(b1.id, b2.id);
      const result = store.getDocument();
      expect(result.blocks.length).toBe(1);
      expect(result.blocks[0].inlines[0].text).toBe('Hello World');
      expect(result.blocks[0].id).toBe(b1.id);
    });

    it('should preserve surrounding blocks', () => {
      const b1 = makeBlock('Before');
      const b2 = makeBlock('Hello');
      const b3 = makeBlock(' World');
      const b4 = makeBlock('After');
      store.setDocument({ blocks: [b1, b2, b3, b4] });
      store.mergeBlock(b2.id, b3.id);
      const result = store.getDocument();
      expect(result.blocks.length).toBe(3);
      expect(result.blocks[0].inlines[0].text).toBe('Before');
      expect(result.blocks[1].inlines[0].text).toBe('Hello World');
      expect(result.blocks[2].inlines[0].text).toBe('After');
    });

    it('should throw when merging a block with itself', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      expect(() => store.mergeBlock(block.id, block.id)).toThrow(/Cannot merge/);
    });

    it('should drop a bulleted headings remembered level when it holds no text', () => {
      // An emptied bulleted heading that absorbs the next bullet's body text
      // no longer holds the heading it remembers, so the level must leave both
      // the cache and the tree — otherwise un-listing promotes body text
      // that was never a heading (#783 follow-up).
      const emptied: Block = {
        id: generateBlockId(),
        type: 'list-item',
        listKind: 'unordered',
        listLevel: 0,
        headingLevel: 2,
        inlines: [{ text: '', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      const next: Block = {
        id: generateBlockId(),
        type: 'list-item',
        listKind: 'unordered',
        listLevel: 0,
        inlines: [{ text: 'body text', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      store.setDocument({ blocks: [emptied, next] });
      store.mergeBlock(emptied.id, next.id);

      const merged = store.getBlock(emptied.id)!;
      expect(merged.inlines.map((i) => i.text).join('')).toBe('body text');
      expect(merged.headingLevel).toBe(undefined);
      // Re-read from the tree, not the cache.
      expect(new YorkieDocStore(doc).getBlock(emptied.id)!.headingLevel).toBe(undefined);
    });

    it('should keep the remembered level when the bulleted heading keeps its text', () => {
      const bulleted: Block = {
        id: generateBlockId(),
        type: 'list-item',
        listKind: 'unordered',
        listLevel: 0,
        headingLevel: 2,
        inlines: [{ text: 'Title', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      const next = makeBlock(' addendum');
      store.setDocument({ blocks: [bulleted, next] });
      store.mergeBlock(bulleted.id, next.id);

      const merged = store.getBlock(bulleted.id)!;
      expect(merged.inlines.map((i) => i.text).join('')).toBe('Title addendum');
      expect(merged.headingLevel).toBe(2);
      expect(new YorkieDocStore(doc).getBlock(bulleted.id)!.headingLevel).toBe(2);
    });
  });

  describe('applyStyle', () => {
    it('should apply bold to a middle range', () => {
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });
      store.applyStyle(block.id, 3, 8, { bold: true });
      const result = store.getBlock(block.id)!;
      expect(result.inlines.length).toBe(3);
      expect(result.inlines[0].text).toBe('Hel');
      expect(result.inlines[0].style.bold).toBe(undefined);
      expect(result.inlines[1].text).toBe('loWor');
      expect(result.inlines[1].style.bold).toBe(true);
      expect(result.inlines[2].text).toBe('ld');
      expect(result.inlines[2].style.bold).toBe(undefined);
    });

    it('should apply bold to block start', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.applyStyle(block.id, 0, 3, { bold: true });
      const result = store.getBlock(block.id)!;
      expect(result.inlines.length).toBe(2);
      expect(result.inlines[0].text).toBe('Hel');
      expect(result.inlines[0].style.bold).toBe(true);
      expect(result.inlines[1].text).toBe('lo');
      expect(result.inlines[1].style.bold).toBe(undefined);
    });

    it('should apply bold to block end', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.applyStyle(block.id, 3, 5, { bold: true });
      const result = store.getBlock(block.id)!;
      expect(result.inlines.length).toBe(2);
      expect(result.inlines[0].text).toBe('Hel');
      expect(result.inlines[0].style.bold).toBe(undefined);
      expect(result.inlines[1].text).toBe('lo');
      expect(result.inlines[1].style.bold).toBe(true);
    });

    it('should apply bold to entire block', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.applyStyle(block.id, 0, 5, { bold: true });
      const result = store.getBlock(block.id)!;
      expect(result.inlines.length).toBe(1);
      expect(result.inlines[0].text).toBe('Hello');
      expect(result.inlines[0].style.bold).toBe(true);
    });

    it('should apply style across existing multi-inline block', () => {
      const block: Block = {
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [
          { text: 'Hello', style: { bold: true } },
          { text: 'World', style: {} },
        ],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      store.setDocument({ blocks: [block] });
      store.applyStyle(block.id, 3, 8, { italic: true });
      const result = store.getBlock(block.id)!;
      expect(result.inlines.length).toBe(4);
      expect(result.inlines[0].text).toBe('Hel');
      expect(result.inlines[0].style.bold).toBe(true);
      expect(result.inlines[0].style.italic).toBe(undefined);
      expect(result.inlines[1].text).toBe('lo');
      expect(result.inlines[1].style.bold).toBe(true);
      expect(result.inlines[1].style.italic).toBe(true);
      expect(result.inlines[2].text).toBe('Wor');
      expect(result.inlines[2].style.italic).toBe(true);
      expect(result.inlines[3].text).toBe('ld');
      expect(result.inlines[3].style.italic).toBe(undefined);
    });

    it('should work correctly after text insert', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.insertText(block.id, 5, ' World');
      store.applyStyle(block.id, 6, 11, { bold: true });
      const result = store.getBlock(block.id)!;
      expect(result.inlines.length).toBe(2);
      expect(result.inlines[0].text).toBe('Hello ');
      expect(result.inlines[0].style.bold).toBe(undefined);
      expect(result.inlines[1].text).toBe('World');
      expect(result.inlines[1].style.bold).toBe(true);
    });

    it('should toggle bold off when re-applied to same range', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.applyStyle(block.id, 0, 3, { bold: true });
      // Now un-bold "Hel"
      store.applyStyle(block.id, 0, 3, { bold: false });
      const result = store.getBlock(block.id)!;
      // Text is preserved across inlines
      const fullText = result.inlines.map((i) => i.text).join('');
      expect(fullText).toBe('Hello');
      // The first inline covering "Hel" should have bold:false (not true)
      expect(result.inlines[0].style.bold).toBe(false);
    });

    it('should preserve bold for text inserted inside bold region', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.applyStyle(block.id, 0, 5, { bold: true });
      store.insertText(block.id, 3, 'XX');
      const result = store.getBlock(block.id)!;
      const fullText = result.inlines.map((i) => i.text).join('');
      expect(fullText).toBe('HelXXlo');
      // All text should be bold since insertion inherits the inline style
      for (const inline of result.inlines) {
        expect(inline.style.bold, `"${inline.text}" should be bold`).toBe(true);
      }
    });
  });

  describe('split then merge round-trip', () => {
    it('should produce the original text after split then merge', () => {
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });
      store.splitBlock(block.id, 5, 'new-id', 'paragraph');
      const afterSplit = store.getDocument();
      expect(afterSplit.blocks.length).toBe(2);

      store.mergeBlock(afterSplit.blocks[0].id, afterSplit.blocks[1].id);
      const afterMerge = store.getDocument();
      expect(afterMerge.blocks.length).toBe(1);
      expect(afterMerge.blocks[0].inlines[0].text).toBe('HelloWorld');
    });
  });

  describe('splitBlock with styled inlines', () => {
    it('should preserve inline styles across split at inline boundary', () => {
      const block: Block = {
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [
          { text: 'Bold', style: { bold: true } },
          { text: 'Normal', style: {} },
        ],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      store.setDocument({ blocks: [block] });
      // Split at offset 4 (end of "Bold")
      store.splitBlock(block.id, 4, 'new-id', 'paragraph');
      const result = store.getDocument();
      expect(result.blocks[0].inlines[0].text).toBe('Bold');
      expect(result.blocks[0].inlines[0].style.bold).toBe(true);
      expect(result.blocks[1].inlines[0].text).toBe('Normal');
    });

    it('should preserve bold style when splitting inside a bold inline', () => {
      const block: Block = {
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [{ text: 'HelloWorld', style: { bold: true } }],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      store.setDocument({ blocks: [block] });
      store.splitBlock(block.id, 5, 'new-id', 'paragraph');
      const result = store.getDocument();
      expect(result.blocks[0].inlines[0].text).toBe('Hello');
      expect(result.blocks[0].inlines[0].style.bold).toBe(true);
      expect(result.blocks[1].inlines[0].text).toBe('World');
      expect(
        result.blocks[1].inlines[0].style.bold,
        'bold style should be preserved on the right half after split'
      ).toBe(true);
    });

    it('should preserve bold attr in Yorkie Tree after split (not just cache)', () => {
      const block: Block = {
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [{ text: 'HelloWorld', style: { bold: true } }],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      store.setDocument({ blocks: [block] });
      store.splitBlock(block.id, 5, 'new-id', 'paragraph');

      // Read directly from Yorkie Tree, bypassing the cache
      const root = doc.getRoot();
      const tree = root.content;
      const treeRoot = tree.getRootTreeNode();
      const afterBlock = treeRoot.children[1];
      const afterInline = afterBlock.children[0];
      expect(
        afterInline.attributes?.bold,
        'Yorkie Tree node should have bold attribute after split'
      ).toBe('true');
    });

    it('should preserve bold style when peer reads from Tree after remote split', () => {
      const block: Block = {
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [{ text: 'HelloWorld', style: { bold: true } }],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      store.setDocument({ blocks: [block] });
      store.splitBlock(block.id, 5, 'new-id', 'paragraph');

      // Simulate remote-change: invalidate cache so getDocument() re-parses from Tree
      // @ts-expect-error accessing private field for test
      store.dirty = true;
      // @ts-expect-error accessing private field for test
      store.cachedDoc = null;

      const result = store.getDocument();
      expect(result.blocks[1].inlines[0].text).toBe('World');
      expect(
        result.blocks[1].inlines[0].style.bold,
        'peer should see bold style after remote split'
      ).toBe(true);
    });

    it('should preserve multiple inline styles when splitting mid-inline', () => {
      const block: Block = {
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [{ text: 'HelloWorld', style: { bold: true, italic: true, fontSize: 18 } }],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      store.setDocument({ blocks: [block] });
      store.splitBlock(block.id, 5, 'new-id', 'paragraph');
      const result = store.getDocument();
      expect(result.blocks[1].inlines[0].text).toBe('World');
      expect(result.blocks[1].inlines[0].style.bold).toBe(true);
      expect(result.blocks[1].inlines[0].style.italic).toBe(true);
      expect(result.blocks[1].inlines[0].style.fontSize).toBe(18);
    });
  });

  describe('cache index with header offset', () => {
    it('splitBlock should not duplicate body content when header exists', () => {
      // When a header is present, tree path [1] maps to body blocks[0].
      // The cache update must use the body-relative index, not the tree path.
      const header = makeBlock('Header');
      const body = makeBlock('asdf');
      const trailing = makeBlock('');
      store.setDocument({ blocks: [body, trailing] });
      store.setHeader({ blocks: [header], marginFromEdge: 48 });

      store.splitBlock(body.id, 4, 'new-id', 'paragraph');
      const result = store.getDocument();
      expect(result.blocks.length).toBe(3);
      const text0 = result.blocks[0].inlines.map((i: Inline) => i.text).join('');
      const text1 = result.blocks[1].inlines.map((i: Inline) => i.text).join('');
      expect(text0, 'First body block should keep "asdf"').toBe('asdf');
      expect(text1, 'New block should be empty, not duplicated').toBe('');
    });

    it('mergeBlock should merge correct body blocks when header exists', () => {
      const header = makeBlock('Header');
      const b1 = makeBlock('Hello');
      const b2 = makeBlock('World');
      store.setDocument({ blocks: [b1, b2] });
      store.setHeader({ blocks: [header], marginFromEdge: 48 });

      store.mergeBlock(b1.id, b2.id);
      const result = store.getDocument();
      expect(result.blocks.length).toBe(1);
      const text = result.blocks[0].inlines.map((i: Inline) => i.text).join('');
      expect(text).toBe('HelloWorld');
    });

    it('deleteBlock should delete correct body block when header exists', () => {
      const header = makeBlock('Header');
      const b1 = makeBlock('Keep');
      const b2 = makeBlock('Delete');
      store.setDocument({ blocks: [b1, b2] });
      store.setHeader({ blocks: [header], marginFromEdge: 48 });

      store.deleteBlock(b2.id);
      const result = store.getDocument();
      expect(result.blocks.length).toBe(1);
      expect(result.blocks[0].inlines[0].text).toBe('Keep');
    });
  });

  describe('splitBlock with block-level attributes', () => {
    it('should split heading into paragraph — heading attrs stay on first block', () => {
      const block: Block = {
        id: generateBlockId(),
        type: 'heading',
        headingLevel: 2,
        inlines: [{ text: 'HelloWorld', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      store.setDocument({ blocks: [block] });
      store.splitBlock(block.id, 5, 'new-id', 'paragraph');
      const result = store.getDocument();
      expect(result.blocks[0].type).toBe('heading');
      expect(result.blocks[0].headingLevel).toBe(2);
      expect(result.blocks[1].type).toBe('paragraph');
      expect(result.blocks[1].headingLevel).toBe(undefined);
    });

    it('should split list-item into list-item — list attrs preserved on both', () => {
      const block: Block = {
        id: generateBlockId(),
        type: 'list-item',
        listKind: 'ordered',
        listLevel: 1,
        inlines: [{ text: 'HelloWorld', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      store.setDocument({ blocks: [block] });
      store.splitBlock(block.id, 5, 'new-id', 'list-item');
      const result = store.getDocument();
      expect(result.blocks[0].type).toBe('list-item');
      expect(result.blocks[0].listKind).toBe('ordered');
      expect(result.blocks[0].listLevel).toBe(1);
      expect(result.blocks[1].type).toBe('list-item');
      expect(result.blocks[1].listKind).toBe('ordered');
      expect(result.blocks[1].listLevel).toBe(1);
    });

    it('should not carry a bulleted heading level onto the split-off list-item', () => {
      // The remembered heading belongs to the block that was bulleted; the
      // new bullet is body text and must exit the list as a paragraph (#783).
      const block: Block = {
        id: generateBlockId(),
        type: 'list-item',
        listKind: 'unordered',
        listLevel: 0,
        headingLevel: 2,
        inlines: [{ text: 'HelloWorld', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      store.setDocument({ blocks: [block] });
      store.splitBlock(block.id, 5, 'new-id', 'list-item');
      const result = store.getDocument();
      expect(result.blocks[1].type).toBe('list-item');
      expect(result.blocks[1].headingLevel).toBe(undefined);
      // Re-read from the tree, not the cache.
      const fromTree = new YorkieDocStore(doc).getBlock('new-id')!;
      expect(fromTree.headingLevel).toBe(undefined);
    });

    it('should move a bulleted heading level onto the split-off block at offset 0', () => {
      // A split at the very start hands the whole heading text to the new
      // block, so the memory travels with it instead of stranding on the
      // empty leading bullet (#783 follow-up).
      const block: Block = {
        id: generateBlockId(),
        type: 'list-item',
        listKind: 'unordered',
        listLevel: 0,
        headingLevel: 2,
        inlines: [{ text: 'HelloWorld', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
      };
      store.setDocument({ blocks: [block] });
      store.splitBlock(block.id, 0, 'new-id', 'list-item');

      const result = store.getDocument();
      expect(result.blocks[0].headingLevel).toBe(undefined);
      expect(result.blocks[1].headingLevel).toBe(2);
      // Re-read from the tree, not the cache.
      const fresh = new YorkieDocStore(doc);
      expect(fresh.getBlock(block.id)!.headingLevel).toBe(undefined);
      expect(fresh.getBlock('new-id')!.headingLevel).toBe(2);
    });
  });

  function makeTableWithText(): { tableBlock: Block; cellBlockId: string } {
    const tableBlock = createTableBlock(2, 2);
    // Put text in cell [0][0]
    const cellBlock = tableBlock.tableData!.rows[0].cells[0].blocks[0];
    cellBlock.inlines = [{ text: 'Hello', style: {} }];
    return { tableBlock, cellBlockId: cellBlock.id };
  }

  describe('table cell internal edits', () => {

    it('should insertText into a table cell block', () => {
      const { tableBlock, cellBlockId } = makeTableWithText();
      store.setDocument({ blocks: [tableBlock] });
      store.insertText(cellBlockId, 5, ' World');
      const result = store.getBlock(cellBlockId)!;
      expect(result.inlines[0].text).toBe('Hello World');
    });

    it('should deleteText from a table cell block', () => {
      const { tableBlock, cellBlockId } = makeTableWithText();
      store.setDocument({ blocks: [tableBlock] });
      store.deleteText(cellBlockId, 0, 3);
      const result = store.getBlock(cellBlockId)!;
      expect(result.inlines[0].text).toBe('lo');
    });

    it('should insertText at middle of cell text', () => {
      const { tableBlock, cellBlockId } = makeTableWithText();
      store.setDocument({ blocks: [tableBlock] });
      store.insertText(cellBlockId, 2, 'XX');
      const result = store.getBlock(cellBlockId)!;
      const fullText = result.inlines.map((i) => i.text).join('');
      expect(fullText).toBe('HeXXllo');
    });

    it('should work with table preceded by other blocks', () => {
      const { tableBlock, cellBlockId } = makeTableWithText();
      const before = makeBlock('Before');
      store.setDocument({ blocks: [before, tableBlock] });
      store.insertText(cellBlockId, 5, '!');
      const result = store.getBlock(cellBlockId)!;
      expect(result.inlines[0].text).toBe('Hello!');
    });

    it('should applyStyle to a table cell block', () => {
      const { tableBlock, cellBlockId } = makeTableWithText();
      store.setDocument({ blocks: [tableBlock] });
      store.applyStyle(cellBlockId, 0, 3, { bold: true });
      const result = store.getBlock(cellBlockId)!;
      expect(result.inlines[0].text).toBe('Hel');
      expect(result.inlines[0].style.bold).toBe(true);
      expect(result.inlines[1].text).toBe('lo');
      expect(result.inlines[1].style.bold).toBe(undefined);
    });

    it('should applyStyle after insertText in cell', () => {
      const { tableBlock, cellBlockId } = makeTableWithText();
      store.setDocument({ blocks: [tableBlock] });
      store.insertText(cellBlockId, 5, ' World');
      store.applyStyle(cellBlockId, 6, 11, { italic: true });
      const result = store.getBlock(cellBlockId)!;
      const fullText = result.inlines.map((i) => i.text).join('');
      expect(fullText).toBe('Hello World');
      expect(result.inlines[1].text).toBe('World');
      expect(result.inlines[1].style.italic).toBe(true);
    });

    it('should edit different cells independently', () => {
      const tableBlock = createTableBlock(2, 2);
      const cell00 = tableBlock.tableData!.rows[0].cells[0].blocks[0];
      const cell11 = tableBlock.tableData!.rows[1].cells[1].blocks[0];
      cell00.inlines = [{ text: 'A', style: {} }];
      cell11.inlines = [{ text: 'B', style: {} }];
      store.setDocument({ blocks: [tableBlock] });

      store.insertText(cell00.id, 1, '1');
      store.insertText(cell11.id, 1, '2');

      expect(store.getBlock(cell00.id)!.inlines[0].text).toBe('A1');
      expect(store.getBlock(cell11.id)!.inlines[0].text).toBe('B2');
    });

    it('should splitBlock inside a table cell', () => {
      const { tableBlock, cellBlockId } = makeTableWithText();
      store.setDocument({ blocks: [tableBlock] });
      const newId = generateBlockId();
      store.splitBlock(cellBlockId, 3, newId, 'paragraph');
      // Original cell block should have "Hel"
      const before = store.getBlock(cellBlockId)!;
      expect(before.inlines[0].text).toBe('Hel');
      // New block should have "lo"
      const after = store.getBlock(newId)!;
      expect(after.inlines[0].text).toBe('lo');
      // Table still has 1 top-level block
      const doc = store.getDocument();
      expect(doc.blocks.length).toBe(1);
      // Cell now has 2 blocks
      const cell = doc.blocks[0].tableData!.rows[0].cells[0];
      expect(cell.blocks.length).toBe(2);
    });

    it('should mergeBlock inside a table cell', () => {
      const { tableBlock, cellBlockId } = makeTableWithText();
      store.setDocument({ blocks: [tableBlock] });
      // Split first, then merge back
      const newId = generateBlockId();
      store.splitBlock(cellBlockId, 3, newId, 'paragraph');
      store.mergeBlock(cellBlockId, newId);
      // Should be back to one block with "Hello"
      const result = store.getBlock(cellBlockId)!;
      const fullText = result.inlines.map((i) => i.text).join('');
      expect(fullText).toBe('Hello');
      const doc = store.getDocument();
      const cell = doc.blocks[0].tableData!.rows[0].cells[0];
      expect(cell.blocks.length).toBe(1);
    });

    it('should split and merge without affecting other cells', () => {
      const tableBlock = createTableBlock(2, 2);
      const cell00 = tableBlock.tableData!.rows[0].cells[0].blocks[0];
      const cell01 = tableBlock.tableData!.rows[0].cells[1].blocks[0];
      cell00.inlines = [{ text: 'Hello', style: {} }];
      cell01.inlines = [{ text: 'World', style: {} }];
      store.setDocument({ blocks: [tableBlock] });

      const newId = generateBlockId();
      store.splitBlock(cell00.id, 2, newId, 'paragraph');

      // cell00 split into 2 blocks
      const doc = store.getDocument();
      expect(doc.blocks[0].tableData!.rows[0].cells[0].blocks.length).toBe(2);
      // cell01 unchanged
      expect(doc.blocks[0].tableData!.rows[0].cells[1].blocks.length).toBe(1);
      expect(store.getBlock(cell01.id)!.inlines[0].text).toBe('World');
    });
  });

  describe('local caret anchoring', () => {
    it('resolves a body caret after upstream text is inserted', () => {
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });
      store.updateCursorPos({ blockId: block.id, offset: 5 });

      store.insertText(block.id, 0, 'Hey ');

      const resolved = store.resolveAnchoredLocalCursor();
      expect(resolved.cursor).toEqual({ blockId: block.id, offset: 9 });
    });

    it('resolves a non-collapsed selection after upstream text is inserted', () => {
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });
      store.updateCursorPos(
        { blockId: block.id, offset: 8 },
        {
          anchor: { blockId: block.id, offset: 2 },
          focus: { blockId: block.id, offset: 8 },
        },
      );

      store.insertText(block.id, 0, 'Hey ');

      const resolved = store.resolveAnchoredLocalCursor();
      expect(resolved.selection).toEqual({
        anchor: { blockId: block.id, offset: 6 },
        focus: { blockId: block.id, offset: 12 },
        tableCellRange: undefined,
      });
    });

    it('resolves a header caret independently from body blocks', () => {
      const headerBlock = makeBlock('HeaderText');
      const bodyBlock = makeBlock('BodyText');
      store.setDocument({
        header: { blocks: [headerBlock], marginFromEdge: 48 },
        blocks: [bodyBlock],
      });
      store.updateCursorPos({ blockId: headerBlock.id, offset: 6 });

      store.insertText(headerBlock.id, 0, 'Top ');

      const resolved = store.resolveAnchoredLocalCursor();
      expect(resolved.cursor).toEqual({ blockId: headerBlock.id, offset: 10 });
    });

    it('resolves a footer caret independently from body blocks', () => {
      const bodyBlock = makeBlock('BodyText');
      const footerBlock = makeBlock('FooterText');
      store.setDocument({
        blocks: [bodyBlock],
        footer: { blocks: [footerBlock], marginFromEdge: 48 },
      });
      store.updateCursorPos({ blockId: footerBlock.id, offset: 6 });

      store.insertText(footerBlock.id, 0, 'Low ');

      const resolved = store.resolveAnchoredLocalCursor();
      expect(resolved.cursor).toEqual({ blockId: footerBlock.id, offset: 10 });
    });

    it('resolves a table-cell caret through nested tree paths', () => {
      const { tableBlock, cellBlockId } = makeTableWithText();
      store.setDocument({ blocks: [tableBlock] });
      store.updateCursorPos({ blockId: cellBlockId, offset: 2 });

      store.insertText(cellBlockId, 0, 'Yo ');

      const resolved = store.resolveAnchoredLocalCursor();
      expect(resolved.cursor).toEqual({ blockId: cellBlockId, offset: 5 });
    });

    it('round-trips a body DocPosition when nothing changes', () => {
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });
      store.updateCursorPos({ blockId: block.id, offset: 4 });

      const resolved = store.resolveAnchoredLocalCursor();
      expect(resolved.cursor).toEqual({ blockId: block.id, offset: 4 });
    });

    it('leaves the resolved caret unchanged when text is inserted after it', () => {
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });
      store.updateCursorPos({ blockId: block.id, offset: 5 });

      store.insertText(block.id, 7, 'XYZ');

      const resolved = store.resolveAnchoredLocalCursor();
      expect(resolved.cursor).toEqual({ blockId: block.id, offset: 5 });
    });

    it('keeps the local caret before text inserted at the same boundary', () => {
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });
      store.updateCursorPos({ blockId: block.id, offset: 5 });

      // Simulate a remote insert exactly at the anchored boundary.
      store.insertText(block.id, 5, 'X');

      const resolved = store.resolveAnchoredLocalCursor();
      expect(resolved.cursor).toEqual({ blockId: block.id, offset: 5 });
    });

    it('shifts the resolved caret left when upstream text is deleted', () => {
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });
      store.updateCursorPos({ blockId: block.id, offset: 8 });

      store.deleteText(block.id, 1, 3);

      const resolved = store.resolveAnchoredLocalCursor();
      expect(resolved.cursor).toEqual({ blockId: block.id, offset: 5 });
    });

    it('clamps the resolved caret when the surrounding text is deleted', () => {
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });
      store.updateCursorPos({ blockId: block.id, offset: 5 });

      store.deleteText(block.id, 2, 6);

      const resolved = store.resolveAnchoredLocalCursor();
      expect(resolved.cursor!.blockId).toBe(block.id);
      const remaining = store.getBlock(block.id)!;
      const length = remaining.inlines.reduce((s, i) => s + i.text.length, 0);
      expect(resolved.cursor!.offset).toBeGreaterThanOrEqual(0);
      expect(resolved.cursor!.offset).toBeLessThanOrEqual(length);
    });

    it('clamps to the surviving original block after a split deletes the anchored text', () => {
      // splitBlock uses delete+insert (not native Yorkie splitLevel=2) so an
      // anchor pointing into the deleted "after" portion no longer resolves
      // through CRDT semantics. Fallback clamps to the end of the surviving
      // original block, which keeps the caret visible without a crash.
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });
      store.updateCursorPos({ blockId: block.id, offset: 7 });

      const newBlockId = generateBlockId();
      store.splitBlock(block.id, 5, newBlockId, 'paragraph');

      const resolved = store.resolveAnchoredLocalCursor();
      expect(resolved.cursor!.blockId).toBe(block.id);
      expect(resolved.cursor!.offset).toBe(5);
    });

    it('falls back into the surviving region block after a merge removes the anchored block', () => {
      // mergeBlock also uses delete+insert, so an anchor inside the deleted
      // block falls through the deterministic ladder to the previous region
      // block's end. The logical offset is not preserved through the merge.
      const first = makeBlock('Hello');
      const second = makeBlock('World');
      store.setDocument({ blocks: [first, second] });
      store.updateCursorPos({ blockId: second.id, offset: 3 });

      store.mergeBlock(first.id, second.id);

      const resolved = store.resolveAnchoredLocalCursor();
      expect(resolved.cursor!.blockId).toBe(first.id);
      const merged = store.getBlock(first.id)!;
      const mergedLength = merged.inlines.reduce((s, i) => s + i.text.length, 0);
      expect(resolved.cursor!.offset).toBe(mergedLength);
    });

    it('falls back to the end of the previous region block when the anchor block is deleted', () => {
      const first = makeBlock('Hello');
      const second = makeBlock('World');
      store.setDocument({ blocks: [first, second] });
      store.updateCursorPos({ blockId: second.id, offset: 2 });

      store.deleteBlock(second.id);

      const resolved = store.resolveAnchoredLocalCursor();
      expect(resolved.cursor!.blockId).toBe(first.id);
      expect(resolved.cursor!.offset).toBe(5);
    });

    it('resolves the composition start anchor after upstream text shifts', () => {
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });
      store.updateCursorPos({ blockId: block.id, offset: 5 });
      store.setCompositionStart({ blockId: block.id, offset: 5 });

      store.insertText(block.id, 0, 'Hey ');

      const resolved = store.resolveAnchoredLocalCursor();
      expect(resolved.compositionStart).toEqual({ blockId: block.id, offset: 9 });
    });

    it('clears the composition anchor when composition ends', () => {
      const block = makeBlock('HelloWorld');
      store.setDocument({ blocks: [block] });
      store.setCompositionStart({ blockId: block.id, offset: 4 });
      store.setCompositionStart(null);

      const resolved = store.resolveAnchoredLocalCursor();
      expect(resolved.compositionStart).toBeNull();
    });
  });

  describe('setBlockType', () => {
    it('should change block type to heading', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.setBlockType(block.id, 'heading', { headingLevel: 2 });
      const result = store.getBlock(block.id)!;
      expect(result.type).toBe('heading');
      expect(result.headingLevel).toBe(2);
      expect(result.inlines[0].text).toBe('Hello');
    });

    it('should change heading to paragraph, clearing headingLevel', () => {
      const block: Block = {
        id: generateBlockId(),
        type: 'heading',
        inlines: [{ text: 'Title', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
        headingLevel: 1,
      };
      store.setDocument({ blocks: [block] });
      store.setBlockType(block.id, 'paragraph');
      const result = store.getBlock(block.id)!;
      expect(result.type).toBe('paragraph');
      expect(result.headingLevel).toBe(undefined);
    });

    it('should keep headingLevel in the tree when changing to list-item', () => {
      // Bulleting a heading applies the bullet *to* the heading, so the level
      // survives in the tree and un-listing can restore it (#783).
      const block: Block = {
        id: generateBlockId(),
        type: 'heading',
        inlines: [{ text: 'Title', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
        headingLevel: 2,
      };
      store.setDocument({ blocks: [block] });
      store.setBlockType(block.id, 'list-item', { listKind: 'ordered', listLevel: 0 });
      const result = store.getBlock(block.id)!;
      expect(result.type).toBe('list-item');
      expect(result.headingLevel, 'headingLevel should be remembered').toBe(2);
      expect(result.listKind).toBe('ordered');
      // Re-read from the tree, not the cache.
      const fromTree = new YorkieDocStore(doc).getBlock(block.id)!;
      expect(fromTree.headingLevel).toBe(2);

      // An explicit "Normal text" still clears it.
      store.setBlockType(block.id, 'paragraph');
      expect(store.getBlock(block.id)!.headingLevel).toBe(undefined);
      expect(new YorkieDocStore(doc).getBlock(block.id)!.headingLevel).toBe(undefined);
    });

    it('should drop an authored bullet when the block leaves its list', () => {
      const block: Block = {
        id: generateBlockId(),
        type: 'list-item',
        inlines: [{ text: 'Item', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
        listKind: 'unordered',
        listLevel: 0,
        marker: { char: '▶', marginLevel: 3, color: '#FF0000' },
      };
      store.setDocument({ blocks: [block] });
      store.setBlockType(block.id, 'paragraph');
      expect(store.getBlock(block.id)!.marker).toBe(undefined);
      store.setBlockType(block.id, 'list-item', { listKind: 'unordered', listLevel: 0 });
      // Re-read from the tree, not the cache.
      expect(new YorkieDocStore(doc).getBlock(block.id)!.marker).toBe(undefined);
    });

    it('should remove stale listKind/listLevel from tree when changing to paragraph', () => {
      const block: Block = {
        id: generateBlockId(),
        type: 'list-item',
        inlines: [{ text: 'Item', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
        listKind: 'unordered',
        listLevel: 1,
      };
      store.setDocument({ blocks: [block] });
      store.setBlockType(block.id, 'paragraph');
      const result = store.getBlock(block.id)!;
      expect(result.type).toBe('paragraph');
      expect(result.listKind, 'listKind should be removed').toBe(undefined);
      expect(result.listLevel, 'listLevel should be removed').toBe(undefined);
    });

    it('should change heading level on existing heading', () => {
      const block: Block = {
        id: generateBlockId(),
        type: 'heading',
        inlines: [{ text: 'Title', style: {} }],
        style: { ...DEFAULT_BLOCK_STYLE },
        headingLevel: 1,
      };
      store.setDocument({ blocks: [block] });
      store.setBlockType(block.id, 'heading', { headingLevel: 3 });
      const result = store.getBlock(block.id)!;
      expect(result.type).toBe('heading');
      expect(result.headingLevel).toBe(3);
    });

    it('should change to list-item with kind and level', () => {
      const block = makeBlock('Item');
      store.setDocument({ blocks: [block] });
      store.setBlockType(block.id, 'list-item', { listKind: 'ordered', listLevel: 1 });
      const result = store.getBlock(block.id)!;
      expect(result.type).toBe('list-item');
      expect(result.listKind).toBe('ordered');
      expect(result.listLevel).toBe(1);
    });

    it('should clear inlines for horizontal-rule', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.setBlockType(block.id, 'horizontal-rule');
      const result = store.getBlock(block.id)!;
      expect(result.type).toBe('horizontal-rule');
      expect(result.inlines.length).toBe(0);
    });

    it('should work for cell-internal blocks', () => {
      const { tableBlock, cellBlockId } = makeTableWithText();
      store.setDocument({ blocks: [tableBlock] });
      store.setBlockType(cellBlockId, 'heading', { headingLevel: 3 });
      const result = store.getBlock(cellBlockId)!;
      expect(result.type).toBe('heading');
      expect(result.headingLevel).toBe(3);
    });

    // Removing the stale type attributes over a path range would span the
    // block's whole subtree, so retyping a table block would also strip
    // `listKind`/`listLevel`/`headingLevel` from every block nested in its
    // cells. The removal must hit the table node alone — read back through a
    // fresh store to bypass the cache.
    it('should not strip list/heading attrs from blocks nested in its cells', () => {
      const tableBlock = createTableBlock(1, 2);
      const listCellBlock = tableBlock.tableData!.rows[0].cells[0].blocks[0];
      listCellBlock.type = 'list-item';
      listCellBlock.listKind = 'ordered';
      listCellBlock.listLevel = 1;
      listCellBlock.inlines = [{ text: 'Item', style: {} }];
      const headingCellBlock = tableBlock.tableData!.rows[0].cells[1].blocks[0];
      headingCellBlock.type = 'heading';
      headingCellBlock.headingLevel = 2;
      headingCellBlock.inlines = [{ text: 'Title', style: {} }];
      store.setDocument({ blocks: [tableBlock] });

      // Retyping the table block clears headingLevel/listKind/listLevel — the
      // attributes the nested cell blocks legitimately carry.
      store.setBlockType(tableBlock.id, 'table');

      const fresh = new YorkieDocStore(doc).getDocument();
      const cells = fresh.blocks[0].tableData!.rows[0].cells;
      expect(cells[0].blocks[0].type).toBe('list-item');
      expect(cells[0].blocks[0].listKind, 'nested listKind should survive').toBe('ordered');
      expect(cells[0].blocks[0].listLevel, 'nested listLevel should survive').toBe(1);
      expect(cells[1].blocks[0].type).toBe('heading');
      expect(cells[1].blocks[0].headingLevel, 'nested headingLevel should survive').toBe(2);

      // A table node's children are its rows: `block.inlines` is always `[]`,
      // so the "ensure at least one empty inline" branch must not run here.
      // The reader filters children by type `row`, so a stray inline node
      // spliced in front of row 0 would be invisible above while shifting
      // every `[...tablePath, row, cell, …]` path by one.
      const tableNode = doc.getRoot().content.getRootTreeNode()
        .children[0] as unknown as { children: Array<{ type: string }> };
      expect(tableNode.children.map((c) => c.type)).toEqual(['row']);
    });
  });

  describe('applyBlockStyle', () => {
    it('should apply alignment', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.applyBlockStyle(block.id, { alignment: 'center' });
      const result = store.getBlock(block.id)!;
      expect(result.style.alignment).toBe('center');
      // Other defaults preserved
      expect(result.style.lineHeight).toBe(DEFAULT_BLOCK_STYLE.lineHeight);
    });

    it('should merge with existing style', () => {
      const block = makeBlock('Hello', { alignment: 'right', marginTop: 10 });
      store.setDocument({ blocks: [block] });
      store.applyBlockStyle(block.id, { marginTop: 20 });
      const result = store.getBlock(block.id)!;
      expect(result.style.alignment).toBe('right');
      expect(result.style.marginTop).toBe(20);
    });

    it('should work for cell-internal blocks', () => {
      const { tableBlock, cellBlockId } = makeTableWithText();
      store.setDocument({ blocks: [tableBlock] });
      store.applyBlockStyle(cellBlockId, { alignment: 'center' });
      const result = store.getBlock(cellBlockId)!;
      expect(result.style.alignment).toBe('center');
    });
  });

  describe('applyCellStyle', () => {
    it('should apply background color to a cell', () => {
      const tableBlock = createTableBlock(2, 2);
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellStyle(tableBlock.id, 0, 0, { backgroundColor: '#ff0000' });
      const doc = store.getDocument();
      const cell = doc.blocks[0].tableData!.rows[0].cells[0];
      expect(cell.style.backgroundColor).toBe('#ff0000');
    });

    it('should merge with existing cell style', () => {
      const tableBlock = createTableBlock(1, 1);
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellStyle(tableBlock.id, 0, 0, { backgroundColor: '#ff0000' });
      store.applyCellStyle(tableBlock.id, 0, 0, { verticalAlign: 'middle' });
      const doc = store.getDocument();
      const cell = doc.blocks[0].tableData!.rows[0].cells[0];
      expect(cell.style.backgroundColor).toBe('#ff0000');
      expect(cell.style.verticalAlign).toBe('middle');
    });

    it('should store, clear and keep the diagonals of a cell across a merge and a split', () => {
      const line = { width: 1.13, color: 'rgb(1, 2, 3)', style: 'solid' as const };
      const tableBlock = createTableBlock(1, 2);
      const [first] = tableBlock.tableData!.rows[0].cells;
      first.style = { padding: 4, borderDiagonalDown: line, borderDiagonalUp: line };
      store.setDocument({ blocks: [tableBlock] });
      const style = () => new YorkieDocStore(doc).getDocument().blocks[0].tableData!.rows[0].cells[0].style;
      expect(style()).toEqual(first.style);
      const document = new Doc(store);
      document.mergeCells(tableBlock.id, { start: { rowIndex: 0, colIndex: 0 }, end: { rowIndex: 0, colIndex: 1 } });
      expect(style()).toEqual(first.style);
      document.splitCell(tableBlock.id, { rowIndex: 0, colIndex: 0 });
      expect(style()).toEqual(first.style);
      store.applyCellStyle(tableBlock.id, 0, 0, { borderDiagonalUp: undefined });
      expect(style()).toEqual({ padding: 4, borderDiagonalDown: line });
    });

    it('should store a vertical padding of its own, zero included', () => {
      const tableBlock = createTableBlock(1, 1);
      tableBlock.tableData!.rows[0].cells[0].style = { padding: 4, paddingY: 0 };
      store.setDocument({ blocks: [tableBlock] });
      const style = () => new YorkieDocStore(doc).getDocument().blocks[0].tableData!.rows[0].cells[0].style;
      expect(style()).toMatchObject({ padding: 4, paddingY: 0 });
      store.applyCellStyle(tableBlock.id, 0, 0, { paddingY: undefined });
      expect(style().paddingY).toBe(undefined);
    });

    it('should not affect other cells', () => {
      const tableBlock = createTableBlock(2, 2);
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellStyle(tableBlock.id, 0, 0, { backgroundColor: '#ff0000' });
      const doc = store.getDocument();
      expect(doc.blocks[0].tableData!.rows[0].cells[1].style.backgroundColor).toBe(undefined);
      expect(doc.blocks[0].tableData!.rows[1].cells[0].style.backgroundColor).toBe(undefined);
    });

    // Attributes are last-writer-wins per key: re-sending the cell's other
    // styles or its spans would undo a peer's concurrent change to them. The
    // two-client version lives in yorkie-doc-store-concurrent.integration.ts.
    it('should write only the keys it was given', () => {
      const tableBlock = createTableBlock(2, 2);
      const target = tableBlock.tableData!.rows[0].cells[0];
      target.colSpan = 2;
      target.style = { verticalAlign: 'middle' };
      store.setDocument({ blocks: [tableBlock] });

      const styleByPath = vi.spyOn(yorkie.Tree.prototype, 'styleByPath');
      store.applyCellStyle(tableBlock.id, 0, 0, { backgroundColor: '#ff0000' });

      expect(styleByPath.mock.calls).toEqual([
        [[0, 0, 0], { backgroundColor: '#ff0000' }],
      ]);
      const cell = store.getDocument().blocks[0].tableData!.rows[0].cells[0];
      expect(cell.colSpan).toBe(2);
      expect(cell.style.verticalAlign).toBe('middle');
    });

    // Issue #728: "No fill" clears the key by passing it as `undefined`.
    // styleByPath only merges, so the removal has to reach the Tree node
    // itself — read it back through a fresh store to bypass the cache.
    it('should clear the fill in the CRDT when backgroundColor is undefined', () => {
      const tableBlock = createTableBlock(1, 1);
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellStyle(tableBlock.id, 0, 0, {
        backgroundColor: '#ff0000',
        verticalAlign: 'middle',
      });
      store.applyCellStyle(tableBlock.id, 0, 0, { backgroundColor: undefined });

      const fresh = new YorkieDocStore(doc).getDocument();
      const cell = fresh.blocks[0].tableData!.rows[0].cells[0];
      expect(cell.style.backgroundColor).toBe(undefined);
      // Untouched keys survive the removal.
      expect(cell.style.verticalAlign).toBe('middle');
    });

    // A path range spanning the cell subtree would remove `backgroundColor`
    // from every element node inside the cell too — the text highlight of
    // each inline, and every nested-table cell. The removal must hit the
    // cell node alone.
    it('should not strip backgroundColor from nodes inside the cell', () => {
      const tableBlock = createTableBlock(1, 1);
      const inner = tableBlock.tableData!.rows[0].cells[0].blocks[0];
      inner.inlines[0].text = 'hello';
      inner.inlines[0].style = { backgroundColor: '#00ff00' };
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellStyle(tableBlock.id, 0, 0, { backgroundColor: '#ff0000' });
      store.applyCellStyle(tableBlock.id, 0, 0, { backgroundColor: undefined });

      const fresh = new YorkieDocStore(doc).getDocument();
      const cell = fresh.blocks[0].tableData!.rows[0].cells[0];
      expect(cell.style.backgroundColor).toBe(undefined);
      expect(cell.blocks[0].inlines[0].style.backgroundColor).toBe('#00ff00');
    });

    // Issue #793: the same clear reached through the picker's other spelling.
    // `''` is normalized into the explicitly-undefined form above, so it takes
    // that one removal path instead of merging a dead empty color over the old
    // one — which `serializeCellStyle` would drop while `styleByPath` left the
    // previous attribute standing on the node. Re-read through a fresh store
    // to bypass the optimistic cache.
    it('should clear the fill in the CRDT when backgroundColor is an empty string', () => {
      const tableBlock = createTableBlock(1, 1);
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellStyle(tableBlock.id, 0, 0, {
        backgroundColor: '#ff0000',
        verticalAlign: 'middle',
      });
      store.applyCellStyle(tableBlock.id, 0, 0, { backgroundColor: '' });

      const cached = store.getDocument().blocks[0].tableData!.rows[0].cells[0];
      expect(cached.style.backgroundColor).toBeUndefined();

      const fresh = new YorkieDocStore(doc).getDocument();
      const cell = fresh.blocks[0].tableData!.rows[0].cells[0];
      // Not merely falsy — the attribute is gone from the Tree node.
      expect('backgroundColor' in cell.style).toBe(false);
      // Untouched keys survive the removal.
      expect(cell.style.verticalAlign).toBe('middle');
    });
  });

  // The backend (`packages/backend/src/yorkie/docs-tree.ts`) encodes the same
  // Yorkie Tree attributes with its own copy of this codec, so the two must
  // agree on what a partial/absent field looks like on the wire.
  describe('block style codec', () => {
    it('should omit absent style fields instead of writing "undefined"', () => {
      const block = {
        id: generateBlockId(),
        type: 'paragraph',
        inlines: [{ text: 'x', style: {} }],
        style: {},
      } as unknown as Block;
      store.setDocument({ blocks: [block] });

      const attrs = doc.getRoot().content.getRootTreeNode().children[0]
        .attributes as Record<string, string>;
      expect(attrs).not.toHaveProperty('lineHeight');
      expect(attrs).not.toHaveProperty('alignment');

      const style = new YorkieDocStore(doc).getDocument().blocks[0].style;
      expect(style).toEqual(DEFAULT_BLOCK_STYLE);
    });

    it('should read a legacy poisoned style as the block defaults', () => {
      // Documents written by the pre-guard serializer hold the literal
      // string "undefined"; `Number(...)` of that is NaN and
      // `normalizeBlockStyle` is a bare spread, so the read has to guard.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      doc.update((root: any) => {
        root.content = new yorkie.Tree({
          type: 'doc',
          children: [
            {
              type: 'block',
              attributes: {
                id: 'b1',
                type: 'paragraph',
                lineHeight: 'undefined',
                marginTop: 'undefined',
                marginBottom: 'not-a-number',
                textIndent: 'Infinity',
              },
              children: [
                { type: 'inline', attributes: {}, children: [{ type: 'text', value: 'x' }] },
              ],
            },
          ],
        });
      });

      const style = new YorkieDocStore(doc).getDocument().blocks[0].style;
      expect(style.lineHeight).toBe(DEFAULT_BLOCK_STYLE.lineHeight);
      expect(style.marginTop).toBe(DEFAULT_BLOCK_STYLE.marginTop);
      expect(style.marginBottom).toBe(DEFAULT_BLOCK_STYLE.marginBottom);
      expect(style.textIndent).toBe(DEFAULT_BLOCK_STYLE.textIndent);
      for (const value of Object.values(style)) {
        if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
      }
    });

    // The renderer that lays out and paints the header runs on *this* copy of
    // the codec, so the NaN guard has to hold here and not just on the
    // backend's reader: `Number('undefined')` as a page offset paints nothing.
    it('should read a legacy poisoned header marginFromEdge as the default', () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      doc.update((root: any) => {
        root.content = new yorkie.Tree({
          type: 'doc',
          children: [
            { type: 'header', attributes: { marginFromEdge: 'undefined' }, children: [] },
            {
              type: 'block',
              attributes: { id: 'b1', type: 'paragraph' },
              children: [
                { type: 'inline', attributes: {}, children: [{ type: 'text', value: 'x' }] },
              ],
            },
            { type: 'footer', attributes: { marginFromEdge: 'NaN' }, children: [] },
          ],
        });
      });

      const read = new YorkieDocStore(doc).getDocument();
      expect(read.header!.marginFromEdge).toBe(DEFAULT_HEADER_MARGIN_FROM_EDGE);
      expect(read.footer!.marginFromEdge).toBe(DEFAULT_HEADER_MARGIN_FROM_EDGE);
    });

    it('should omit an absent header marginFromEdge instead of writing "undefined"', () => {
      store.setDocument({
        blocks: [makeBlock('body')],
        header: { blocks: [makeBlock('head')] } as unknown as HeaderFooter,
      });

      // An empty attribute map reads back as `undefined`, which is exactly
      // the point: nothing was persisted for the absent field.
      const headerAttrs = (doc.getRoot().content.getRootTreeNode().children[0]
        .attributes ?? {}) as Record<string, string>;
      expect(headerAttrs).not.toHaveProperty('marginFromEdge');
      expect(
        new YorkieDocStore(doc).getDocument().header!.marginFromEdge,
      ).toBe(DEFAULT_HEADER_MARGIN_FROM_EDGE);
    });
  });

  describe('applyCellSpan', () => {
    it('should set colSpan on a cell', () => {
      const tableBlock = createTableBlock(2, 3);
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellSpan(tableBlock.id, 0, 0, { colSpan: 2 });
      const doc = store.getDocument();
      const cell = doc.blocks[0].tableData!.rows[0].cells[0];
      expect(cell.colSpan).toBe(2);
    });

    it('should set rowSpan on a cell', () => {
      const tableBlock = createTableBlock(3, 2);
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellSpan(tableBlock.id, 0, 0, { rowSpan: 3 });
      const doc = store.getDocument();
      expect(doc.blocks[0].tableData!.rows[0].cells[0].rowSpan).toBe(3);
    });

    it('should set both colSpan and rowSpan', () => {
      const tableBlock = createTableBlock(3, 3);
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellSpan(tableBlock.id, 0, 0, { colSpan: 2, rowSpan: 2 });
      const doc = store.getDocument();
      const cell = doc.blocks[0].tableData!.rows[0].cells[0];
      expect(cell.colSpan).toBe(2);
      expect(cell.rowSpan).toBe(2);
    });

    it('should remove colSpan when set to 1 (default)', () => {
      const tableBlock = createTableBlock(2, 3);
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellSpan(tableBlock.id, 0, 0, { colSpan: 3 });
      expect(store.getDocument().blocks[0].tableData!.rows[0].cells[0].colSpan).toBe(3);
      // Setting to 1 removes it (default)
      store.applyCellSpan(tableBlock.id, 0, 0, { colSpan: 1 });
      const doc = store.getDocument();
      expect(doc.blocks[0].tableData!.rows[0].cells[0].colSpan).toBe(undefined);
    });

    it('should remove rowSpan when set to 1 (default)', () => {
      const tableBlock = createTableBlock(3, 2);
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellSpan(tableBlock.id, 0, 0, { rowSpan: 2 });
      expect(store.getDocument().blocks[0].tableData!.rows[0].cells[0].rowSpan).toBe(2);
      store.applyCellSpan(tableBlock.id, 0, 0, { rowSpan: 1 });
      const doc = store.getDocument();
      expect(doc.blocks[0].tableData!.rows[0].cells[0].rowSpan).toBe(undefined);
    });

    // The span removal is index-scoped to the cell's opening tag rather than
    // a path range, because a path range spans the cell's whole subtree and
    // Yorkie would strip `colSpan` from every nested-table cell inside it.
    // Read back through a fresh store so the assertion sees the CRDT itself
    // and not the write-through cache.
    it('should clear colSpan in the CRDT without touching nested cells', () => {
      const outer = createTableBlock(1, 1);
      const nested = createTableBlock(1, 1);
      nested.tableData!.rows[0].cells[0].colSpan = 2;
      outer.tableData!.rows[0].cells[0].blocks = [nested];
      store.setDocument({ blocks: [outer] });
      store.applyCellStyle(outer.id, 0, 0, { backgroundColor: '#ff0000' });
      store.applyCellSpan(outer.id, 0, 0, { colSpan: 2 });
      store.applyCellSpan(outer.id, 0, 0, { colSpan: 1 });

      const fresh = new YorkieDocStore(doc).getDocument();
      const cell = fresh.blocks[0].tableData!.rows[0].cells[0];
      expect(cell.colSpan).toBe(undefined);
      // The index-scoped removal takes out the named attributes only — the
      // cell's other style attributes, and every node inside it, survive.
      expect(cell.style.backgroundColor).toBe('#ff0000');
      expect(cell.blocks[0].tableData!.rows[0].cells[0].colSpan).toBe(2);
    });

    it('should set colSpan=0 for covered cells', () => {
      const tableBlock = createTableBlock(2, 2);
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellSpan(tableBlock.id, 0, 1, { colSpan: 0 });
      const doc = store.getDocument();
      expect(doc.blocks[0].tableData!.rows[0].cells[1].colSpan).toBe(0);
    });

    it('should not affect other cell properties', () => {
      const tableBlock = createTableBlock(2, 2);
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellStyle(tableBlock.id, 0, 0, { backgroundColor: '#ff0000' });
      store.applyCellSpan(tableBlock.id, 0, 0, { colSpan: 2 });
      const doc = store.getDocument();
      const cell = doc.blocks[0].tableData!.rows[0].cells[0];
      expect(cell.colSpan).toBe(2);
      expect(cell.style.backgroundColor).toBe('#ff0000');
    });

    it('should only update specified span property', () => {
      const tableBlock = createTableBlock(3, 3);
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellSpan(tableBlock.id, 0, 0, { colSpan: 2, rowSpan: 3 });
      // Update only rowSpan, colSpan should remain
      store.applyCellSpan(tableBlock.id, 0, 0, { rowSpan: 2 });
      const doc = store.getDocument();
      const cell = doc.blocks[0].tableData!.rows[0].cells[0];
      expect(cell.colSpan).toBe(2);
      expect(cell.rowSpan).toBe(2);
    });

    it('should clear both spans (splitCell scenario)', () => {
      const tableBlock = createTableBlock(3, 3);
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellSpan(tableBlock.id, 0, 0, { colSpan: 2, rowSpan: 2 });
      // Simulate splitCell: clear both spans
      store.applyCellSpan(tableBlock.id, 0, 0, { colSpan: 1, rowSpan: 1 });
      const doc = store.getDocument();
      const cell = doc.blocks[0].tableData!.rows[0].cells[0];
      expect(cell.colSpan).toBe(undefined);
      expect(cell.rowSpan).toBe(undefined);
    });

    it('should decrement rowSpan (deleteRow scenario)', () => {
      const tableBlock = createTableBlock(3, 2);
      store.setDocument({ blocks: [tableBlock] });
      store.applyCellSpan(tableBlock.id, 0, 0, { rowSpan: 3 });
      // Simulate deleteRow: decrement rowSpan
      store.applyCellSpan(tableBlock.id, 0, 0, { rowSpan: 2 });
      const doc = store.getDocument();
      expect(doc.blocks[0].tableData!.rows[0].cells[0].rowSpan).toBe(2);
    });
  });

  describe('deleteRow with spanning cells', () => {
    it('should decrement rowSpan when deleting a row spanned by a cell above', () => {
      const tableBlock = createTableBlock(3, 2);
      store.setDocument({ blocks: [tableBlock] });
      // Set rowSpan=2 on cell (0,0) — spans rows 0-1
      store.applyCellSpan(tableBlock.id, 0, 0, { rowSpan: 2 });
      // Mark cell (1,0) as covered
      store.applyCellSpan(tableBlock.id, 1, 0, { colSpan: 0 });

      // Delete row 1 — rowSpan should shrink to 1 (removed)
      // Simulate Doc.deleteRow: adjust spans then delete row
      store.applyCellSpan(tableBlock.id, 0, 0, { rowSpan: 1 });
      store.deleteTableRow(tableBlock.id, 1);

      const doc = store.getDocument();
      const td = doc.blocks[0].tableData!;
      expect(td.rows.length).toBe(2);
      expect(td.rows[0].cells[0].rowSpan).toBe(undefined);
    });

    it('should decrement rowSpan from 3 to 2 when deleting a middle spanned row', () => {
      const tableBlock = createTableBlock(4, 2);
      store.setDocument({ blocks: [tableBlock] });
      // Set rowSpan=3 on cell (0,0) — spans rows 0-2
      store.applyCellSpan(tableBlock.id, 0, 0, { rowSpan: 3 });

      // Delete row 1 — rowSpan should shrink to 2
      store.applyCellSpan(tableBlock.id, 0, 0, { rowSpan: 2 });
      store.deleteTableRow(tableBlock.id, 1);

      const doc = store.getDocument();
      expect(doc.blocks[0].tableData!.rows.length).toBe(3);
      expect(doc.blocks[0].tableData!.rows[0].cells[0].rowSpan).toBe(2);
    });
  });

  describe('deleteColumn with spanning cells', () => {
    it('should decrement colSpan when deleting a column spanned by a cell to the left', () => {
      const tableBlock = createTableBlock(2, 3);
      store.setDocument({ blocks: [tableBlock] });
      // Set colSpan=2 on cell (0,0) — spans cols 0-1
      store.applyCellSpan(tableBlock.id, 0, 0, { colSpan: 2 });
      store.applyCellSpan(tableBlock.id, 0, 1, { colSpan: 0 });

      // Delete col 1 — colSpan should shrink to 1 (removed)
      store.applyCellSpan(tableBlock.id, 0, 0, { colSpan: 1 });
      store.deleteTableColumn(tableBlock.id, 1);

      const doc = store.getDocument();
      const td = doc.blocks[0].tableData!;
      expect(td.rows[0].cells.length).toBe(2);
      expect(td.rows[0].cells[0].colSpan).toBe(undefined);
    });

    it('should decrement colSpan from 3 to 2 when deleting a middle spanned column', () => {
      const tableBlock = createTableBlock(2, 4);
      store.setDocument({ blocks: [tableBlock] });
      // Set colSpan=3 on cell (0,0) — spans cols 0-2
      store.applyCellSpan(tableBlock.id, 0, 0, { colSpan: 3 });

      // Delete col 1 — colSpan should shrink to 2
      store.applyCellSpan(tableBlock.id, 0, 0, { colSpan: 2 });
      store.deleteTableColumn(tableBlock.id, 1);

      const doc = store.getDocument();
      expect(doc.blocks[0].tableData!.rows[0].cells.length).toBe(3);
      expect(doc.blocks[0].tableData!.rows[0].cells[0].colSpan).toBe(2);
    });
  });

  describe('splitCell via applyCellSpan', () => {
    it('should clear spans on top-left cell and restore covered cells', () => {
      const tableBlock = createTableBlock(3, 3);
      store.setDocument({ blocks: [tableBlock] });

      // Simulate merge: set colSpan=2, rowSpan=2 on top-left, mark covered cells
      store.applyCellSpan(tableBlock.id, 0, 0, { colSpan: 2, rowSpan: 2 });
      store.applyCellSpan(tableBlock.id, 0, 1, { colSpan: 0 });
      store.applyCellSpan(tableBlock.id, 1, 0, { colSpan: 0 });
      store.applyCellSpan(tableBlock.id, 1, 1, { colSpan: 0 });

      // Verify merge state
      const merged = store.getDocument();
      expect(merged.blocks[0].tableData!.rows[0].cells[0].colSpan).toBe(2);
      expect(merged.blocks[0].tableData!.rows[0].cells[0].rowSpan).toBe(2);
      expect(merged.blocks[0].tableData!.rows[0].cells[1].colSpan).toBe(0);

      // Simulate splitCell: clear spans on all cells
      store.applyCellSpan(tableBlock.id, 0, 0, { colSpan: 1, rowSpan: 1 });
      store.applyCellSpan(tableBlock.id, 0, 1, { colSpan: 1 });
      store.applyCellSpan(tableBlock.id, 1, 0, { colSpan: 1 });
      store.applyCellSpan(tableBlock.id, 1, 1, { colSpan: 1 });

      // All cells should have no span attributes
      const doc = store.getDocument();
      const td = doc.blocks[0].tableData!;
      expect(td.rows[0].cells[0].colSpan).toBe(undefined);
      expect(td.rows[0].cells[0].rowSpan).toBe(undefined);
      expect(td.rows[0].cells[1].colSpan).toBe(undefined);
      expect(td.rows[1].cells[0].colSpan).toBe(undefined);
      expect(td.rows[1].cells[1].colSpan).toBe(undefined);
    });
  });

  describe('insertImageInline', () => {
    it('should insert an image inline at offset', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.insertImageInline(block.id, 3, {
        text: '\uFFFC',
        style: { image: { src: 'test.png', width: 100, height: 50 } },
      });
      const result = store.getBlock(block.id)!;
      const fullText = result.inlines.map((i) => i.text).join('');
      expect(fullText).toBe('Hel\uFFFClo');
      const imgInline = result.inlines.find((i) => i.style.image);
      expect(imgInline, 'Image inline should exist').toBeTruthy();
      expect(imgInline!.style.image!.src).toBe('test.png');
    });

    it('should insert image at beginning of block', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.insertImageInline(block.id, 0, {
        text: '\uFFFC',
        style: { image: { src: 'img.png', width: 50, height: 50 } },
      });
      const result = store.getBlock(block.id)!;
      expect(result.inlines[0].text).toBe('\uFFFC');
      expect(result.inlines[0].style.image).toBeTruthy();
    });

    it('should insert image at end of block without empty trailing inline', () => {
      const block = makeBlock('Hello');
      store.setDocument({ blocks: [block] });
      store.insertImageInline(block.id, 5, {
        text: '\uFFFC',
        style: { image: { src: 'end.png', width: 100, height: 50 } },
      });
      const result = store.getBlock(block.id)!;
      const fullText = result.inlines.map((i) => i.text).join('');
      expect(fullText).toBe('Hello\uFFFC');
      // No empty trailing inline should exist
      for (const il of result.inlines) {
        expect(il.text.length > 0, `Inline should not be empty: "${il.text}"`).toBeTruthy();
      }
    });

    it('should work for cell-internal blocks', () => {
      const { tableBlock, cellBlockId } = makeTableWithText();
      store.setDocument({ blocks: [tableBlock] });
      store.insertImageInline(cellBlockId, 2, {
        text: '\uFFFC',
        style: { image: { src: 'cell.png', width: 80, height: 60 } },
      });
      const result = store.getBlock(cellBlockId)!;
      const fullText = result.inlines.map((i) => i.text).join('');
      expect(fullText.includes('\uFFFC'), 'Image char should be present').toBeTruthy();
    });
  });

  describe('insertBlockAfter', () => {
    it('should insert a block after a top-level sibling', () => {
      const b1 = makeBlock('First');
      const b2 = makeBlock('Second');
      store.setDocument({ blocks: [b1, b2] });

      const newBlock = makeBlock('Inserted');
      store.insertBlockAfter(b1.id, newBlock);

      const result = store.getDocument();
      expect(result.blocks.length).toBe(3);
      expect(result.blocks[0].inlines[0].text).toBe('First');
      expect(result.blocks[1].inlines[0].text).toBe('Inserted');
      expect(result.blocks[2].inlines[0].text).toBe('Second');
    });

    it('should insert a block after a cell-internal sibling', () => {
      const { tableBlock, doc } = makeTableDoc();
      store.setDocument(doc);

      const cellBlockId = tableBlock.tableData!.rows[0].cells[0].blocks[0].id;
      const newBlock = makeBlock('CellInserted');
      store.insertBlockAfter(cellBlockId, newBlock);

      const result = store.getDocument();
      const cell = result.blocks[1].tableData!.rows[0].cells[0];
      expect(cell.blocks.length).toBe(2);
      expect(cell.blocks[1].inlines[0].text).toBe('CellInserted');
    });

    it('should insert a block after a body sibling when header exists', () => {
      const b1 = makeBlock('Body1');
      const b2 = makeBlock('Body2');
      const headerBlock = makeBlock('Header');
      store.setDocument({
        blocks: [b1, b2],
        header: { blocks: [headerBlock], marginFromEdge: 48 },
      });

      const newBlock = makeBlock('Inserted');
      store.insertBlockAfter(b1.id, newBlock);

      const result = store.getDocument();
      expect(result.blocks.length).toBe(3);
      expect(result.blocks[0].inlines[0].text).toBe('Body1');
      expect(result.blocks[1].inlines[0].text).toBe('Inserted');
      expect(result.blocks[2].inlines[0].text).toBe('Body2');
      // Header should be unchanged
      expect(result.header!.blocks.length).toBe(1);
      expect(result.header!.blocks[0].inlines[0].text).toBe('Header');
    });

    it('should insert a table block after a cell-internal sibling', () => {
      const { tableBlock, doc } = makeTableDoc();
      store.setDocument(doc);

      const cellBlockId = tableBlock.tableData!.rows[0].cells[0].blocks[0].id;
      const nestedTable = createTableBlock(2, 2);
      store.insertBlockAfter(cellBlockId, nestedTable);

      const result = store.getDocument();
      const cell = result.blocks[1].tableData!.rows[0].cells[0];
      expect(cell.blocks.length).toBe(2);
      expect(cell.blocks[1].type).toBe('table');
      expect(cell.blocks[1].tableData!.rows.length).toBe(2);
    });
  });

  describe('insertBlocksAfter', () => {
    it('should insert every block in order after a top-level sibling', () => {
      const b1 = makeBlock('First');
      const b2 = makeBlock('Last');
      store.setDocument({ blocks: [b1, b2] });

      store.insertBlocksAfter(b1.id, [
        makeBlock('A'),
        makeBlock('B'),
        makeBlock('C'),
      ]);

      const texts = store.getDocument().blocks.map((b) => b.inlines[0].text);
      expect(texts).toEqual(['First', 'A', 'B', 'C', 'Last']);
    });

    it('should insert every block in order after a cell-internal sibling', () => {
      const { tableBlock, doc } = makeTableDoc();
      store.setDocument(doc);

      const cellBlockId = tableBlock.tableData!.rows[0].cells[0].blocks[0].id;
      store.insertBlocksAfter(cellBlockId, [makeBlock('A'), makeBlock('B')]);

      const cell = store.getDocument().blocks[1].tableData!.rows[0].cells[0];
      expect(cell.blocks.map((b) => b.inlines[0].text)).toEqual(['', 'A', 'B']);
    });

    it('should insert after a body sibling when a header exists', () => {
      const b1 = makeBlock('Body1');
      const b2 = makeBlock('Body2');
      store.setDocument({
        blocks: [b1, b2],
        header: { blocks: [makeBlock('Header')], marginFromEdge: 48 },
      });

      store.insertBlocksAfter(b1.id, [makeBlock('A'), makeBlock('B')]);

      const result = store.getDocument();
      expect(result.blocks.map((b) => b.inlines[0].text)).toEqual([
        'Body1', 'A', 'B', 'Body2',
      ]);
      expect(result.header!.blocks.map((b) => b.inlines[0].text)).toEqual(['Header']);
    });

    it('should carry nested table blocks', () => {
      const b1 = makeBlock('First');
      store.setDocument({ blocks: [b1] });

      store.insertBlocksAfter(b1.id, [makeBlock('A'), createTableBlock(2, 2)]);

      const result = store.getDocument();
      expect(result.blocks.length).toBe(3);
      expect(result.blocks[2].type).toBe('table');
      expect(result.blocks[2].tableData!.rows.length).toBe(2);
    });

    it('should be a no-op for an empty list', () => {
      const b1 = makeBlock('First');
      store.setDocument({ blocks: [b1] });
      const before = doc.getUndoStackForTest().length;

      store.insertBlocksAfter(b1.id, []);

      expect(store.getDocument().blocks.length).toBe(1);
      expect(doc.getUndoStackForTest().length).toBe(before);
    });

    // The whole point of the batched primitive: Yorkie counts one
    // doc.update() as one undo unit, so a per-block loop would make a
    // 3-block paste take three Cmd+Z presses (and push three changes to
    // every peer).
    it('should produce exactly one undo unit for the whole batch', () => {
      const b1 = makeBlock('First');
      store.setDocument({ blocks: [b1] });
      const before = doc.getUndoStackForTest().length;

      store.insertBlocksAfter(b1.id, [
        makeBlock('A'),
        makeBlock('B'),
        makeBlock('C'),
      ]);

      expect(doc.getUndoStackForTest().length).toBe(before + 1);

      store.undo();
      expect(store.getDocument().blocks.map((b) => b.inlines[0].text)).toEqual(['First']);
    });

    // `getDocument()` after a write returns the cache (`dirty === false`), so
    // the assertions above would pass even if `editBulkByPath` had put the
    // nodes at the wrong tree path. A second store over the same Yorkie
    // document has no warm cache and reads the tree directly, which is what
    // actually pins the path arithmetic.
    it('should leave the read cache agreeing with a fresh read of the tree', () => {
      const b1 = makeBlock('First');
      const b2 = makeBlock('Last');
      store.setDocument({ blocks: [b1, b2] });
      store.insertBlocksAfter(b1.id, [makeBlock('A'), makeBlock('B')]);

      const fresh = new YorkieDocStore(doc);
      expect(fresh.getDocument().blocks.map((b) => b.inlines[0].text)).toEqual([
        'First', 'A', 'B', 'Last',
      ]);
      expect(store.getDocument().blocks.map((b) => b.inlines[0].text)).toEqual(
        fresh.getDocument().blocks.map((b) => b.inlines[0].text),
      );
    });

    it('should write cell-internal inserts to the right tree path', () => {
      const { tableBlock, doc: initial } = makeTableDoc();
      store.setDocument(initial);

      const cellBlockId = tableBlock.tableData!.rows[0].cells[0].blocks[0].id;
      store.insertBlocksAfter(cellBlockId, [makeBlock('A'), makeBlock('B')]);

      // Deep-path arithmetic is the easiest thing to get wrong here, so read
      // it back off the tree rather than out of the cache.
      const fresh = new YorkieDocStore(doc);
      const cell = fresh.getDocument().blocks[1].tableData!.rows[0].cells[0];
      expect(cell.blocks.map((b) => b.inlines[0].text)).toEqual(['', 'A', 'B']);
      // Neighbouring cells and the surrounding body are untouched.
      expect(fresh.getDocument().blocks[1].tableData!.rows[0].cells[1].blocks.length).toBe(1);
      expect(fresh.getDocument().blocks.map((b) => b.type)).toEqual([
        'paragraph', 'table', 'paragraph',
      ]);
    });

    it('should write header-offset body inserts to the right tree path', () => {
      const b1 = makeBlock('Body1');
      const b2 = makeBlock('Body2');
      store.setDocument({
        blocks: [b1, b2],
        header: { blocks: [makeBlock('Header')], marginFromEdge: 48 },
      });

      store.insertBlocksAfter(b1.id, [makeBlock('A'), makeBlock('B')]);

      const fresh = new YorkieDocStore(doc);
      expect(fresh.getDocument().blocks.map((b) => b.inlines[0].text)).toEqual([
        'Body1', 'A', 'B', 'Body2',
      ]);
      expect(fresh.getDocument().header!.blocks.map((b) => b.inlines[0].text)).toEqual([
        'Header',
      ]);
    });
  });

  describe('deleteBlock (cell-internal)', () => {
    it('should delete a cell-internal block when multiple blocks exist', () => {
      const { tableBlock, doc } = makeTableDoc();
      // Add a second block to the cell
      const secondBlock = makeBlock('Second');
      tableBlock.tableData!.rows[0].cells[0].blocks.push(secondBlock);
      store.setDocument(doc);

      // Delete the first block
      const firstBlockId = tableBlock.tableData!.rows[0].cells[0].blocks[0].id;
      store.deleteBlock(firstBlockId);

      const result = store.getDocument();
      const cell = result.blocks[1].tableData!.rows[0].cells[0];
      expect(cell.blocks.length).toBe(1);
      expect(cell.blocks[0].inlines[0].text).toBe('Second');
    });
  });


  describe('insertText next to a structural inline (#871)', () => {
    // The cache and the Yorkie tree carry the same edit through two separate
    // code paths. Only the tree crosses the network and survives a reload, so
    // a guard applied to the cache alone still stores the defect: the text is
    // absorbed into the page-number run, which the renderer replaces whole
    // with the page's number. These assert the tree, and that both agree.
    type TreeInline = {
      type: string;
      attributes?: Record<string, string>;
      children?: Array<{ type: string; value?: string }>;
    };

    function treeInlinesAt(...path: number[]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let node: any = doc.getRoot().content.getRootTreeNode();
      for (const index of path) node = node.children[index];
      return ((node.children ?? []) as TreeInline[])
        .filter((c) => c.type === 'inline')
        .map((i) => ({
          text: (i.children ?? [])
            .filter((c) => c.type === 'text')
            .map((t) => t.value)
            .join(''),
          attrs: (i.attributes ?? {}) as Record<string, string>,
        }));
    }

    const treeInlines = (blockIndex: number) => treeInlinesAt(blockIndex);

    function blockWith(inlines: Inline[]): Block {
      return {
        id: generateBlockId(),
        type: 'paragraph',
        inlines,
        style: { ...DEFAULT_BLOCK_STYLE },
      };
    }

    it('keeps text typed after a page number out of its inline', () => {
      const block = blockWith([{ text: '#', style: { pageNumber: true } }]);
      store.setDocument({ blocks: [block] });

      store.insertText(block.id, 1, 'abc');

      const inlines = treeInlines(0);
      expect(inlines.length, 'page number and typed text are separate runs').toBe(2);
      expect(inlines[0].text).toBe('#');
      expect(inlines[0].attrs.pageNumber).toBe('true');
      expect(inlines[1].text).toBe('abc');
      expect(
        inlines[1].attrs.pageNumber,
        'typed text must not carry pageNumber',
      ).toBeUndefined();
    });

    it('leaves the cache and the tree with the same run structure', () => {
      // Fixing one path and not the other is worse than fixing neither: the
      // screen reads the cache and looks correct until the next reload
      // rebuilds it from the tree.
      const block = blockWith([{ text: '#', style: { pageNumber: true } }]);
      store.setDocument({ blocks: [block] });

      store.insertText(block.id, 1, 'abc');

      const cache = store.getDocument().blocks[0].inlines.map((i) => i.text);
      const tree = treeInlines(0).map((i) => i.text);
      expect(tree, 'cache and tree must describe the same runs').toEqual(cache);
    });

    it('keeps text typed after an image out of its inline', () => {
      // The image half of the same rule: pinned because the fix rewrites the
      // branch it already took.
      const block = blockWith([
        { text: '\uFFFC', style: { image: { src: 'x.png', width: 10, height: 10 } } },
      ]);
      store.setDocument({ blocks: [block] });

      store.insertText(block.id, 1, 'abc');

      const inlines = treeInlines(0);
      expect(inlines.length).toBe(2);
      expect(inlines[1].text).toBe('abc');
      expect(
        Object.keys(inlines[1].attrs).filter((k) => k.startsWith('image.')),
      ).toEqual([]);
    });

    it('keeps text typed after a page number in a HEADER out of its inline', () => {
      // The region the bug was reported in, and the only one a page number
      // can be inserted into at all: `insertPageNumber` refuses outside a
      // header or footer. A header block reaches the tree down a different
      // path than a body block, so the body cases above cannot stand in.
      const headerBlock = blockWith([{ text: '#', style: { pageNumber: true } }]);
      store.setDocument({
        blocks: [blockWith([{ text: 'body', style: {} }])],
        header: { blocks: [headerBlock], marginFromEdge: 48 },
      });

      store.insertText(headerBlock.id, 1, 'abc');

      const inlines = treeInlinesAt(0, 0);
      expect(inlines.length, 'page number and typed text are separate runs').toBe(2);
      expect(inlines[0].text).toBe('#');
      expect(inlines[0].attrs.pageNumber).toBe('true');
      expect(inlines[1].text).toBe('abc');
      expect(inlines[1].attrs.pageNumber).toBeUndefined();

      const cache = store.getDocument().header!.blocks[0].inlines.map((i) => i.text);
      expect(inlines.map((i) => i.text), 'cache and tree agree').toEqual(cache);
    });

    it('never cuts a page-number run that already absorbed text into two', () => {
      // A document edited before this rule existed holds runs like this one.
      // The tree puts the typed text after the whole run; the cache must not
      // cut through it, or one page number becomes two on screen and the two
      // paths stop describing the same document.
      const block = blockWith([{ text: '#abc', style: { pageNumber: true } }]);
      store.setDocument({ blocks: [block] });

      store.insertText(block.id, 2, 'X');

      const inlines = treeInlines(0);
      expect(inlines.filter((i) => i.attrs.pageNumber === 'true')).toHaveLength(1);
      expect(inlines.map((i) => i.text)).toEqual(['#abc', 'X']);
      expect(
        store.getDocument().blocks[0].inlines.map((i) => i.text),
        'cache and tree must describe the same runs',
      ).toEqual(['#abc', 'X']);
    });
  });

  /**
   * This store is a *duplicate* parser of `packages/docs/src/model/crdt-tree.ts`,
   * and it is the copy that reads a collaborator's attributes in the live
   * editor. Every number below arrives as a Tree attribute string that
   * nothing validated — a peer's write, or a document a `PUT` filled — and
   * each becomes geometry: a font size and a line height become a line's
   * height, a cell's line heights are summed into its row height, and the
   * paginator splits an oversized row one page per loop iteration. So the
   * bands are asserted here as well as in the docs package: the two parsers
   * have no shared test, and the frontend has no `tsc` lane to catch a band
   * wired to the wrong field.
   *
   * Read back through a *second* store over the same Yorkie document, which
   * is what a peer is: the writing store answers `getDocument()` from the
   * document it cached on write, so it would never run the parse.
   */
  describe('bands the numeric attributes a peer can write', () => {
    const peerRead = () => new YorkieDocStore(doc).getDocument();

    const blockWithStyle = (style: Inline['style']): Block => ({
      id: generateBlockId(),
      type: 'paragraph',
      inlines: [{ text: 'x', style }],
      style: { ...DEFAULT_BLOCK_STYLE },
    });

    /** A 1×1 table, with `mutate` applied before it is written. */
    function writeTable(mutate: (block: Block) => void): Block {
      const table = createTableBlock(1, 1);
      mutate(table);
      store.setDocument({ blocks: [table] });
      return peerRead().blocks[0];
    }

    it('bands a peer-written fontSize', () => {
      const fontSizeOf = (fontSize: number) => {
        store.setDocument({ blocks: [blockWithStyle({ fontSize })] });
        return peerRead().blocks[0].inlines[0].style.fontSize;
      };

      expect(fontSizeOf(11)).toBe(11);
      expect(fontSizeOf(MAX_FONT_SIZE)).toBe(MAX_FONT_SIZE);
      // Non-finite or non-positive is dropped, so the resolved default
      // applies.
      expect(fontSizeOf(Infinity)).toBeUndefined();
      expect(fontSizeOf(NaN)).toBeUndefined();
      expect(fontSizeOf(0)).toBeUndefined();
      expect(fontSizeOf(-11)).toBeUndefined();
      // Finite but above the ceiling is clamped and kept *present*.
      expect(fontSizeOf(1e9)).toBe(MAX_FONT_SIZE);
    });

    it('drops a peer-written image whose size is out of band', () => {
      const imageOf = (width: number, height: number) => {
        store.setDocument({
          blocks: [blockWithStyle({ image: { src: 'x.png', width, height } })],
        });
        return peerRead().blocks[0].inlines[0].style.image;
      };

      expect(imageOf(300, 200)).toMatchObject({ width: 300, height: 200 });
      expect(imageOf(MAX_IMAGE_SIZE, MAX_IMAGE_SIZE)).toBeDefined();
      expect(imageOf(300, Infinity)).toBeUndefined();
      expect(imageOf(300, NaN)).toBeUndefined();
      expect(imageOf(1e9, 200)).toBeUndefined();
      expect(imageOf(300, -200)).toBeUndefined();
    });

    it('bands a peer-written cell padding', () => {
      const paddingOf = (padding: number) =>
        writeTable((table) => {
          table.tableData!.rows[0].cells[0].style.padding = padding;
        }).tableData!.rows[0].cells[0].style.padding;

      expect(paddingOf(8)).toBe(8);
      // Non-finite or negative is dropped, so the layout's default padding
      // applies.
      expect(paddingOf(Infinity)).toBeUndefined();
      expect(paddingOf(NaN)).toBeUndefined();
      expect(paddingOf(-4)).toBeUndefined();
      // Finite but above the ceiling is clamped and kept *present*.
      expect(paddingOf(1e9)).toBe(MAX_CELL_PADDING);
    });

    it('round-trips table keepTogether and row cantSplit', () => {
      const flagged = writeTable((table) => {
        table.tableData!.keepTogether = true;
        table.tableData!.rows[0].cantSplit = true;
        table.tableData!.rows[0].repeatHeader = true;
        table.tableData!.rows[0].exactHeight = true;
      });
      expect(flagged.tableData!.keepTogether).toBe(true);
      expect(flagged.tableData!.rows[0]).toMatchObject({ cantSplit: true, repeatHeader: true, exactHeight: true });

      const plain = writeTable(() => {});
      expect(plain.tableData!.keepTogether).toBeUndefined();
      expect(plain.tableData!.rows[0].cantSplit).toBeUndefined();
      expect(plain.tableData!.rows[0].repeatHeader).toBeUndefined();
      expect(plain.tableData!.rows[0].exactHeight).toBeUndefined();
    });

    it('round-trips whose rules size the cells', () => {
      for (const cellLayout of ['hwp', 'word'] as const) {
        const flagged = writeTable((table) => {
          table.tableData!.cellLayout = cellLayout;
        });
        expect(flagged.tableData!.cellLayout).toBe(cellLayout);
      }
      expect(writeTable(() => {}).tableData!.cellLayout).toBeUndefined();
    });

    it('round-trips the line a box hangs on', () => {
      const anchorOf = (anchorHeight?: number) => writeTable((table) => {
        table.tableData!.anchorHeight = anchorHeight;
      }).tableData!.anchorHeight;
      expect(anchorOf(13.5)).toBe(13.5);
      expect(anchorOf(-1)).toBeUndefined();
      expect(anchorOf()).toBeUndefined();
    });

    it('bands a peer-written rowHeights entry, keeping its position', () => {
      // The read is cloned through JSON on the way out, so an entry the band
      // dropped comes back as `null` rather than `undefined`. Both mean
      // "auto" to every consumer (`normalizeRowHeight` rejects either), so
      // they are compared as one value here.
      const heightsOf = (rowHeights: (number | undefined)[]) =>
        writeTable((table) => {
          table.tableData!.rowHeights = rowHeights;
        }).tableData!.rowHeights!.map((h) => h ?? undefined);

      expect(heightsOf([40])).toEqual([40]);
      expect(heightsOf([Infinity])).toEqual([undefined]);
      expect(heightsOf([NaN])).toEqual([undefined]);
      expect(heightsOf([-40])).toEqual([undefined]);
      expect(heightsOf([1e9])).toEqual([MAX_ROW_HEIGHT]);
      // A poisoned entry must not shift its neighbours onto other rows.
      expect(heightsOf([40, Infinity, 60])).toEqual([40, undefined, 60]);
      // An absent entry is the serializer's own "auto" marker.
      expect(heightsOf([40, undefined])).toEqual([40, undefined]);
    });

    it('bands a peer-written listLevel', () => {
      const levelOf = (listLevel: number) => {
        const block: Block = {
          ...blockWithStyle({}),
          type: 'list-item',
          listKind: 'unordered',
          listLevel,
        };
        store.setDocument({ blocks: [block] });
        return peerRead().blocks[0].listLevel;
      };

      expect(levelOf(2)).toBe(2);
      expect(levelOf(MAX_LIST_LEVEL)).toBe(MAX_LIST_LEVEL);
      // Non-finite reads as the outermost level rather than as geometry no
      // reader can multiply: the layout indent, the marker table index, the
      // markdown `repeat` and the PDF painter all take it raw from here.
      expect(levelOf(Infinity)).toBe(0);
      expect(levelOf(NaN)).toBe(0);
      expect(levelOf(-4)).toBe(0);
      expect(levelOf(1e9)).toBe(MAX_LIST_LEVEL);
    });
  });


  describe('the write side carries the read side\'s nesting cap', () => {
    /** A block holding a table nested `depth` levels deep. */
    function nestedTableBlock(depth: number): Block {
      let block = createTableBlock(1, 1);
      for (let d = 1; d < depth; d++) {
        const outer = createTableBlock(1, 1);
        outer.tableData!.rows[0].cells[0].blocks = [block];
        block = outer;
      }
      return block;
    }

    it('writes a document nested up to the cap', () => {
      expect(() =>
        store.setDocument({ blocks: [nestedTableBlock(MAX_TABLE_NESTING_DEPTH)] }),
      ).not.toThrow();
    });

    it('refuses a full write of a document that reached the cap', () => {
      // `getDocument()` truncates a table at the cap to `rows: []`, so
      // rewriting the whole tree from that model would push a read-time
      // truncation into the CRDT as a *deletion* of rows a peer wrote.
      expect(() =>
        store.setDocument({ blocks: [nestedTableBlock(MAX_TABLE_NESTING_DEPTH + 1)] }),
      ).toThrow(/nested at or past/);
    });

    /**
     * The cap has to survive the *incremental* writers too. Each of them edits
     * at a tree path that may already sit inside many tables, so a depth
     * counter restarted at 0 would let a paste or an insert write straight
     * past the ceiling — the full-document refusal above would then be the
     * only thing the cap ever bound.
     */
    describe('the incremental writers count from where they write', () => {
      /**
       * The raw CRDT node at `path`, read straight off the Yorkie tree.
       *
       * Neither store-level read answers this question: the writing store
       * replies from its own cache (updated with the model it was handed, not
       * with what it wrote), and a fresh store's reader applies the *read*
       * cap, which truncates a table past the ceiling however it was written.
       * Only the tree itself distinguishes "written with no rows" from
       * "written with rows and hidden on the way back".
       */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      function rawNodeAt(path: number[]): any {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let node: any = doc.getRoot().content.getRootTreeNode();
        for (const index of path) node = node.children[index];
        return node;
      }

      /**
       * The tree path of the cell of the `depth`-th table in the chain: one
       * step to the body block, then a (row, cell, block) triplet per table
       * entered, then (row, cell) into the last one.
       */
      function cellPath(depth: number): number[] {
        const path = [0];
        for (let d = 1; d < depth; d++) path.push(0, 0, 0);
        return [...path, 0, 0];
      }

      /** Rows actually written under the block node at `path`. */
      function writtenRowCount(path: number[]): number {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const children: any[] = rawNodeAt(path).children ?? [];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return children.filter((c: any) => c.type === 'row').length;
      }

      /** Walk `depth` tables down the chain's first cell. */
      function descend(blocks: Block[], depth: number): Block {
        let block = blocks[0];
        for (let d = 1; d < depth; d++) {
          block = block.tableData!.rows[0].cells[0].blocks[0];
        }
        return block;
      }

      /** The id of the block in the innermost cell of the written chain. */
      function writeChainAndGetLeaf(depth: number): string {
        store.setDocument({ blocks: [nestedTableBlock(depth)] });
        return descend(store.getDocument().blocks, depth)
          .tableData!.rows[0].cells[0].blocks[0].id;
      }

      it('insertBlockAfter writes a nested table with no rows at the cap', () => {
        const leafId = writeChainAndGetLeaf(MAX_TABLE_NESTING_DEPTH);
        // That leaf sits inside `MAX_TABLE_NESTING_DEPTH` tables, so a table
        // inserted beside it is *at* the cap. Counting from 0 here — the bug
        // this pins — would write its two rows into the CRDT instead.
        store.insertBlockAfter(leafId, createTableBlock(2, 2));

        // …blocks[1] of the innermost cell is the inserted table.
        const inserted = [...cellPath(MAX_TABLE_NESTING_DEPTH), 1];
        expect(rawNodeAt(inserted).attributes.type).toBe('table');
        expect(writtenRowCount(inserted)).toBe(0);
      });

      it('one table short of the cap, the same insert keeps its rows', () => {
        const leafId = writeChainAndGetLeaf(MAX_TABLE_NESTING_DEPTH - 1);
        store.insertBlockAfter(leafId, createTableBlock(2, 2));

        expect(
          writtenRowCount([...cellPath(MAX_TABLE_NESTING_DEPTH - 1), 1]),
        ).toBe(2);
      });

      it('updateTableCell writes a cell whose nested table is at the cap with no rows', () => {
        // The chain's innermost table is at depth `cap - 1`, so the blocks
        // inside its cells are at the cap.
        store.setDocument({ blocks: [nestedTableBlock(MAX_TABLE_NESTING_DEPTH)] });
        const innermost = descend(store.getDocument().blocks, MAX_TABLE_NESTING_DEPTH);

        store.updateTableCell(innermost.id, 0, 0, {
          blocks: [createTableBlock(2, 2)],
          style: {},
        });

        expect(writtenRowCount([...cellPath(MAX_TABLE_NESTING_DEPTH), 0])).toBe(0);
      });

      /**
       * The other half of the cap on the write side, and the destructive one:
       * a reader hands a table at the ceiling back with `rows: []`, so a writer
       * that *replaces* an existing range from that model turns its own
       * read-time truncation into a deletion of rows a peer wrote — replicated
       * to everyone. `writeFullDocument` already refused that for the whole
       * tree; the incremental writers owe it over their own slice.
       */
      describe('a replacing writer refuses to delete rows it never read', () => {
        /**
         * Rows past the ceiling, the way a peer leaves them: a table written at
         * the cap (rowless, as the test above pins) with a row then written
         * *into* it. No reader will ever hand those rows back.
         */
        function peerRowsPastTheCap(): { tableId: string; treePath: number[] } {
          store.setDocument({ blocks: [nestedTableBlock(MAX_TABLE_NESTING_DEPTH)] });
          const leafId = descend(store.getDocument().blocks, MAX_TABLE_NESTING_DEPTH)
            .tableData!.rows[0].cells[0].blocks[0].id;
          const atCap = createTableBlock(1, 1);
          store.insertBlockAfter(leafId, atCap);
          const treePath = [...cellPath(MAX_TABLE_NESTING_DEPTH), 1];
          // Written straight into the tree, not through `insertTableRow`:
          // that writer now declines past the cap (the test below pins it), so
          // this shape is only reachable from a client that does not carry the
          // cap at all — which is exactly what "a peer" means here.
          doc.update((root) => {
            root.content.editByPath([...treePath, 0], [...treePath, 0], {
              type: 'row',
              attributes: {},
              children: [
                {
                  type: 'cell',
                  attributes: {},
                  children: [
                    {
                      type: 'block',
                      attributes: { type: 'paragraph' },
                      children: [
                        {
                          type: 'inline',
                          attributes: {},
                          children: [{ type: 'text', value: 'peer' }],
                        },
                      ],
                    },
                  ],
                },
              ],
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any);
          });
          return { tableId: atCap.id, treePath };
        }

        it('insertTableRow declines to add a row no reader would read', () => {
          store.setDocument({ blocks: [nestedTableBlock(MAX_TABLE_NESTING_DEPTH)] });
          const leafId = descend(store.getDocument().blocks, MAX_TABLE_NESTING_DEPTH)
            .tableData!.rows[0].cells[0].blocks[0].id;
          const atCap = createTableBlock(1, 1);
          store.insertBlockAfter(leafId, atCap);
          const treePath = [...cellPath(MAX_TABLE_NESTING_DEPTH), 1];
          expect(writtenRowCount(treePath)).toBe(0);

          // Writing here would create the very "rows nobody can read" state the
          // replacing writers then refuse to overwrite — the block would be
          // unwritable for the rest of the document's life.
          store.insertTableRow(
            atCap.id,
            0,
            createTableBlock(1, 1).tableData!.rows[0],
          );
          expect(writtenRowCount(treePath)).toBe(0);
        });

        it('insertTableColumn declines past the cap as well', () => {
          store.setDocument({ blocks: [nestedTableBlock(MAX_TABLE_NESTING_DEPTH)] });
          const leafId = descend(store.getDocument().blocks, MAX_TABLE_NESTING_DEPTH)
            .tableData!.rows[0].cells[0].blocks[0].id;
          const atCap = createTableBlock(1, 1);
          store.insertBlockAfter(leafId, atCap);
          const treePath = [...cellPath(MAX_TABLE_NESTING_DEPTH), 1];

          expect(() =>
            store.insertTableColumn(atCap.id, 0, [createTableCell()]),
          ).not.toThrow();
          // Nothing was added: the table has no row nodes to add a cell to.
          expect(writtenRowCount(treePath)).toBe(0);
        });

        it('a table one short of the cap still takes a row', () => {
          store.setDocument({
            blocks: [nestedTableBlock(MAX_TABLE_NESTING_DEPTH - 1)],
          });
          const leafId = descend(
            store.getDocument().blocks,
            MAX_TABLE_NESTING_DEPTH - 1,
          ).tableData!.rows[0].cells[0].blocks[0].id;
          const belowCap = createTableBlock(1, 1);
          store.insertBlockAfter(leafId, belowCap);
          const treePath = [...cellPath(MAX_TABLE_NESTING_DEPTH - 1), 1];
          expect(writtenRowCount(treePath)).toBe(1);

          store.insertTableRow(
            belowCap.id,
            0,
            createTableBlock(1, 1).tableData!.rows[0],
          );
          expect(writtenRowCount(treePath)).toBe(2);
        });

        it('updateBlock declines, leaving the rows in the tree', () => {
          const { tableId, treePath } = peerRowsPastTheCap();
          expect(writtenRowCount(treePath)).toBe(1);

          // A fresh reader is what a peer is: it truncates that table to no
          // rows, which is the model every write path would be handed.
          const peer = new YorkieDocStore(doc);
          const truncated = descend(peer.getDocument().blocks, MAX_TABLE_NESTING_DEPTH)
            .tableData!.rows[0].cells[0].blocks[1];
          expect(truncated.id).toBe(tableId);
          expect(truncated.tableData!.rows).toEqual([]);

          // Declined, not thrown: every caller reaches this through a `Doc`
          // mutator from the middle of an editor command.
          expect(() => peer.updateBlock(tableId, truncated)).not.toThrow();
          expect(writtenRowCount(treePath)).toBe(1);
        });

        it('updateTableCell declines for the cell that holds them', () => {
          const { treePath } = peerRowsPastTheCap();
          const peer = new YorkieDocStore(doc);
          const innermost = descend(
            peer.getDocument().blocks,
            MAX_TABLE_NESTING_DEPTH,
          );
          const cell = innermost.tableData!.rows[0].cells[0];

          expect(() =>
            peer.updateTableCell(innermost.id, 0, 0, cell),
          ).not.toThrow();
          expect(writtenRowCount(treePath)).toBe(1);
        });

        /**
         * The gate has to key on what is being *replaced*, not on what the
         * replacement carries: the cell-rectangle delete swaps a cell's
         * contents for a fresh empty paragraph, which holds no table at all,
         * and would have walked straight past a gate keyed on the replacement
         * while still deleting the peer's rows.
         */
        it('updateTableCell declines even when the replacement has no table', () => {
          const { treePath } = peerRowsPastTheCap();
          const peer = new YorkieDocStore(doc);
          const innermost = descend(
            peer.getDocument().blocks,
            MAX_TABLE_NESTING_DEPTH,
          );

          peer.updateTableCell(innermost.id, 0, 0, {
            blocks: [
              {
                id: 'replacement',
                type: 'paragraph',
                inlines: [{ text: '', style: {} }],
                style: { ...DEFAULT_BLOCK_STYLE },
              },
            ],
            style: {},
          });
          expect(writtenRowCount(treePath)).toBe(1);
        });

        /** `updateBlock`'s twin of the case above. */
        it('updateBlock declines even when the replacement has no table', () => {
          const { treePath } = peerRowsPastTheCap();
          const peer = new YorkieDocStore(doc);
          const innermost = descend(
            peer.getDocument().blocks,
            MAX_TABLE_NESTING_DEPTH,
          );
          const cell = innermost.tableData!.rows[0].cells[0];
          // The cell's own first block is a paragraph; replacing the *cell's
          // table block* — the one whose cell holds the truncated table — with
          // a plain paragraph would drop the peer's rows with it.
          peer.updateBlock(innermost.id, {
            id: innermost.id,
            type: 'paragraph',
            inlines: [{ text: 'flattened', style: {} }],
            style: { ...DEFAULT_BLOCK_STYLE },
          });
          expect(cell.blocks.length).toBeGreaterThan(0);
          expect(writtenRowCount(treePath)).toBe(1);
        });

        it('an ordinary block write in the same document still lands', () => {
          peerRowsPastTheCap();
          const peer = new YorkieDocStore(doc);
          const leaf = descend(peer.getDocument().blocks, MAX_TABLE_NESTING_DEPTH)
            .tableData!.rows[0].cells[0].blocks[0];

          expect(() =>
            peer.updateBlock(leaf.id, {
              ...leaf,
              inlines: [{ text: 'typed', style: {} }],
            }),
          ).not.toThrow();
        });
      });
    });
  });

});

describe('YorkieDocStore remote events', () => {
  // A whole-document `snapshot` replaces the root without a `remote-change`,
  // so it must reach the same invalidation and repaint path.
  it.each(['remote-change', 'snapshot'] as const)(
    'invalidates the cache and notifies on %s',
    (type) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const doc = new yorkie.Document<any>(`test-${Date.now()}-${Math.random()}`);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      doc.update((root: any) => {
        root.content = new yorkie.Tree({ type: 'doc', children: [] });
      });
      const store = new YorkieDocStore(doc);
      const before = store.getDocument();
      const onRemoteChange = vi.fn();
      store.onRemoteChange = onRemoteChange;

      (doc as unknown as { publish(events: unknown[]): void }).publish([
        { type },
      ]);

      expect(onRemoteChange).toHaveBeenCalledTimes(1);
      // Dropped cache: the next read is rebuilt, not the memoized object.
      expect(store.getDocument()).not.toBe(before);
    },
  );
});
