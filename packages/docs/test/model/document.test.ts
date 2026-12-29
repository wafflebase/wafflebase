import { describe, it, expect } from 'vitest';
import { Doc } from '../../src/model/document.js';
import { type BlockCellInfo, type Inline, createEmptyBlock, createTableBlock, getBlockText, CLEAR_INLINE_STYLE } from '../../src/model/types.js';
import { MemDocStore } from '../../src/store/memory.js';

function buildParentMap(doc: Doc, tableBlockId: string): Map<string, BlockCellInfo> {
  const map = new Map<string, BlockCellInfo>();
  const block = doc.getBlock(tableBlockId);
  if (!block.tableData) return map;
  for (let r = 0; r < block.tableData.rows.length; r++) {
    for (let c = 0; c < block.tableData.rows[r].cells.length; c++) {
      const cell = block.tableData.rows[r].cells[c];
      for (const b of cell.blocks) {
        map.set(b.id, { tableBlockId, rowIndex: r, colIndex: c });
      }
    }
  }
  return map;
}

describe('Doc', () => {
  describe('create', () => {
    it('should create a document with one empty paragraph', () => {
      const doc = Doc.create();
      expect(doc.document.blocks).toHaveLength(1);
      expect(doc.document.blocks[0].type).toBe('paragraph');
      expect(getBlockText(doc.document.blocks[0])).toBe('');
    });
  });

  describe('insertText', () => {
    it('should insert text at the beginning', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello');
      expect(getBlockText(doc.document.blocks[0])).toBe('Hello');
    });

    it('should insert text in the middle', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Helo');
      doc.insertText({ blockId, offset: 2 }, 'l');
      expect(getBlockText(doc.document.blocks[0])).toBe('Hello');
    });

    it('should insert text at the end', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello');
      doc.insertText({ blockId, offset: 5 }, ' World');
      expect(getBlockText(doc.document.blocks[0])).toBe('Hello World');
    });
  });

  describe('deleteText', () => {
    it('should delete text forward', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello World');
      doc.deleteText({ blockId, offset: 5 }, 6);
      expect(getBlockText(doc.document.blocks[0])).toBe('Hello');
    });

    it('should delete a single character', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello');
      doc.deleteText({ blockId, offset: 1 }, 1);
      expect(getBlockText(doc.document.blocks[0])).toBe('Hllo');
    });
  });

  describe('deleteBackward', () => {
    it('should delete the character before the cursor', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello');
      const newPos = doc.deleteBackward({ blockId, offset: 5 });
      expect(getBlockText(doc.document.blocks[0])).toBe('Hell');
      expect(newPos.offset).toBe(4);
    });

    it('should do nothing at the start of the first block', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello');
      const newPos = doc.deleteBackward({ blockId, offset: 0 });
      expect(getBlockText(doc.document.blocks[0])).toBe('Hello');
      expect(newPos.offset).toBe(0);
    });

    it('should merge with previous block at start of block', () => {
      const doc = Doc.create();
      const firstBlockId = doc.document.blocks[0].id;
      doc.insertText({ blockId: firstBlockId, offset: 0 }, 'Hello');
      const secondBlockId = doc.splitBlock(firstBlockId, 5);
      doc.insertText({ blockId: secondBlockId, offset: 0 }, ' World');

      expect(doc.document.blocks).toHaveLength(2);

      const newPos = doc.deleteBackward({ blockId: secondBlockId, offset: 0 });
      expect(doc.document.blocks).toHaveLength(1);
      expect(getBlockText(doc.document.blocks[0])).toBe('Hello World');
      expect(newPos.blockId).toBe(firstBlockId);
      expect(newPos.offset).toBe(5);
    });
  });

  describe('splitBlock', () => {
    it('should split a block at the given offset', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello World');
      const newBlockId = doc.splitBlock(blockId, 5);

      expect(doc.document.blocks).toHaveLength(2);
      expect(getBlockText(doc.document.blocks[0])).toBe('Hello');
      expect(getBlockText(doc.document.blocks[1])).toBe(' World');
      expect(doc.document.blocks[1].id).toBe(newBlockId);
    });

    it('should split at the beginning (empty first block)', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello');
      doc.splitBlock(blockId, 0);

      expect(doc.document.blocks).toHaveLength(2);
      expect(getBlockText(doc.document.blocks[0])).toBe('');
      expect(getBlockText(doc.document.blocks[1])).toBe('Hello');
    });

    it('should split at the end (empty second block)', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello');
      doc.splitBlock(blockId, 5);

      expect(doc.document.blocks).toHaveLength(2);
      expect(getBlockText(doc.document.blocks[0])).toBe('Hello');
      expect(getBlockText(doc.document.blocks[1])).toBe('');
    });
  });

  describe('mergeBlocks', () => {
    it('should merge two blocks', () => {
      const doc = Doc.create();
      const firstBlockId = doc.document.blocks[0].id;
      doc.insertText({ blockId: firstBlockId, offset: 0 }, 'Hello');
      const secondBlockId = doc.splitBlock(firstBlockId, 5);
      doc.insertText({ blockId: secondBlockId, offset: 0 }, ' World');

      doc.mergeBlocks(firstBlockId, secondBlockId);
      expect(doc.document.blocks).toHaveLength(1);
      expect(getBlockText(doc.document.blocks[0])).toBe('Hello World');
    });
  });

  describe('applyInlineStyle', () => {
    it('CLEAR_INLINE_STYLE strips bold/italic/color/fontSize from a styled run', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'HELLO');
      doc.applyInlineStyle(
        { anchor: { blockId, offset: 0 }, focus: { blockId, offset: 5 } },
        { bold: true, italic: true, color: '#ff0000', fontSize: 24 },
      );
      const beforeStyle = doc.document.blocks[0].inlines[0].style;
      expect(beforeStyle.bold).toBe(true);
      expect(beforeStyle.color).toBe('#ff0000');
      expect(beforeStyle.fontSize).toBe(24);

      doc.applyInlineStyle(
        { anchor: { blockId, offset: 0 }, focus: { blockId, offset: 5 } },
        CLEAR_INLINE_STYLE,
      );

      const after = doc.document.blocks[0].inlines[0].style;
      // The spread `{ ...inline.style, ...CLEAR_INLINE_STYLE }` writes
      // `undefined` to every cleared key, which is functionally
      // equivalent to "key removed" for all consumers that read
      // `style.bold` as a boolean. Asserting falsy keeps the test
      // tolerant of either representation.
      expect(after.bold).toBeFalsy();
      expect(after.italic).toBeFalsy();
      expect(after.color).toBeFalsy();
      expect(after.fontSize).toBeFalsy();
    });

    it('CLEAR_INLINE_STYLE only affects the selection range, not other inlines', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'AABB');
      doc.applyInlineStyle(
        { anchor: { blockId, offset: 0 }, focus: { blockId, offset: 4 } },
        { bold: true },
      );
      // Clear only positions 2..4 (the BB).
      doc.applyInlineStyle(
        { anchor: { blockId, offset: 2 }, focus: { blockId, offset: 4 } },
        CLEAR_INLINE_STYLE,
      );

      const inlines = doc.document.blocks[0].inlines;
      // First inline (AA) keeps bold; second inline (BB) lost it.
      const aRun = inlines.find((i) => i.text === 'AA');
      const bRun = inlines.find((i) => i.text === 'BB');
      expect(aRun?.style.bold).toBe(true);
      expect(bRun?.style.bold).toBeFalsy();
    });

    it('should apply bold to a range', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello World');

      doc.applyInlineStyle(
        {
          anchor: { blockId, offset: 0 },
          focus: { blockId, offset: 5 },
        },
        { bold: true },
      );

      const block = doc.document.blocks[0];
      expect(block.inlines).toHaveLength(2);
      expect(block.inlines[0].text).toBe('Hello');
      expect(block.inlines[0].style.bold).toBe(true);
      expect(block.inlines[1].text).toBe(' World');
      expect(block.inlines[1].style.bold).toBeUndefined();
    });

    it('should apply style to middle of text', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello World');

      doc.applyInlineStyle(
        {
          anchor: { blockId, offset: 2 },
          focus: { blockId, offset: 8 },
        },
        { italic: true },
      );

      const block = doc.document.blocks[0];
      expect(block.inlines).toHaveLength(3);
      expect(block.inlines[0].text).toBe('He');
      expect(block.inlines[1].text).toBe('llo Wo');
      expect(block.inlines[1].style.italic).toBe(true);
      expect(block.inlines[2].text).toBe('rld');
    });

    it('should merge adjacent inlines with same style', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'ABCDEF');

      // Bold the whole thing in two steps
      doc.applyInlineStyle(
        {
          anchor: { blockId, offset: 0 },
          focus: { blockId, offset: 3 },
        },
        { bold: true },
      );
      doc.applyInlineStyle(
        {
          anchor: { blockId, offset: 3 },
          focus: { blockId, offset: 6 },
        },
        { bold: true },
      );

      const block = doc.document.blocks[0];
      expect(block.inlines).toHaveLength(1);
      expect(block.inlines[0].text).toBe('ABCDEF');
      expect(block.inlines[0].style.bold).toBe(true);
    });

    it('should apply style across multiple blocks', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello');
      const secondBlockId = doc.splitBlock(blockId, 5);
      doc.insertText({ blockId: secondBlockId, offset: 0 }, 'World');

      doc.applyInlineStyle(
        {
          anchor: { blockId, offset: 3 },
          focus: { blockId: secondBlockId, offset: 3 },
        },
        { underline: true },
      );

      expect(doc.document.blocks[0].inlines[1].text).toBe('lo');
      expect(doc.document.blocks[0].inlines[1].style.underline).toBe(true);
      expect(doc.document.blocks[1].inlines[0].text).toBe('Wor');
      expect(doc.document.blocks[1].inlines[0].style.underline).toBe(true);
    });

    // Issue #749 — turning a boolean style off used to store an explicit
    // `false`, which `inlineStylesEqual` can never match against a neighbour
    // that simply lacks the key, so the run stayed split forever and the dead
    // flag also pinned it against a later style redefinition.
    it('restores a single run when a boolean style is toggled on and off', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'abcdef');
      const range = {
        anchor: { blockId, offset: 2 },
        focus: { blockId, offset: 4 },
      };

      doc.applyInlineStyle(range, { italic: true });
      expect(doc.document.blocks[0].inlines).toHaveLength(3);

      doc.applyInlineStyle(range, { italic: false });

      const inlines = doc.document.blocks[0].inlines;
      expect(inlines).toHaveLength(1);
      expect(inlines[0].text).toBe('abcdef');
      expect('italic' in inlines[0].style).toBe(false);
    });

    it('clears the key for every boolean toggle, not just italic', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'abcdef');
      const range = {
        anchor: { blockId, offset: 2 },
        focus: { blockId, offset: 4 },
      };

      for (const key of ['bold', 'underline', 'strikethrough', 'superscript', 'subscript'] as const) {
        doc.applyInlineStyle(range, { [key]: true });
        doc.applyInlineStyle(range, { [key]: false });
        const inlines = doc.document.blocks[0].inlines;
        expect(inlines).toHaveLength(1);
        expect(key in inlines[0].style).toBe(false);
      }
    });

    it('keeps an explicit false where the named style supplies the flag', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'abcdef');
      // Heading 6's built-in style is italic, so only an explicit `false` can
      // turn it off — clearing the key would be a visual no-op.
      doc.setBlockType(blockId, 'heading', { headingLevel: 6 });

      // One write carrying both a style-supplied key (italic) and a key the
      // style does not supply (bold): the first keeps its explicit `false`,
      // the second is cleared — the mixed branch of `styleOffAsClear`.
      doc.applyInlineStyle(
        { anchor: { blockId, offset: 2 }, focus: { blockId, offset: 4 } },
        { italic: false, bold: false },
      );

      const cd = doc.document.blocks[0].inlines.find((i) => i.text === 'cd');
      expect(cd?.style.italic).toBe(false);
      expect('bold' in (cd?.style ?? {})).toBe(false);
    });

    // `renderRun` underlines an `href` run whose `underline` is absent, so on
    // a link the absent key means *underlined* and clearing it would make
    // underline-off a permanent no-op.
    it('keeps an explicit false when the range carries a hyperlink', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'abcdef');
      const range = {
        anchor: { blockId, offset: 0 },
        focus: { blockId, offset: 6 },
      };
      doc.applyInlineStyle(range, { href: 'https://example.com' });

      doc.applyInlineStyle(range, { underline: false, bold: false });

      const style = doc.document.blocks[0].inlines[0].style;
      expect(style.underline).toBe(false);
      expect('bold' in style).toBe(false);
    });
  });

  /**
   * The one place a stale flag is knowingly left behind. Backspace at the
   * start of a Heading 6 lands its `italic: false` in a paragraph, where no
   * layer supplies italic any more — but sweeping it costs a second store
   * write, which under `YorkieDocStore` is a second undo unit on the hottest
   * editing path. This pins the trade so it cannot be reversed silently; the
   * sweep returns once `DocStore.batch()` exists.
   */
  describe('mergeBlocks', () => {
    it('leaves the style-off flag a merge strands (no sweep on the hot path)', () => {
      const store = new MemDocStore();
      store.setDocument({ blocks: [createEmptyBlock(), createEmptyBlock()] });
      const doc = new Doc(store);
      const [first, second] = doc.document.blocks.map((b) => b.id);
      doc.insertText({ blockId: first, offset: 0 }, 'para');
      doc.insertText({ blockId: second, offset: 0 }, 'head');
      doc.setBlockType(second, 'heading', { headingLevel: 6 });
      doc.applyInlineStyle(
        { anchor: { blockId: second, offset: 0 }, focus: { blockId: second, offset: 4 } },
        { italic: false },
      );

      doc.mergeBlocks(first, second);

      const italicOff = doc.document.blocks[0].inlines.filter(
        (i) => i.style.italic === false,
      );
      expect(italicOff).toHaveLength(1);
      expect(italicOff[0].text).toBe('head');
    });
  });

  // A block-type change is not the only way the layer under a run stops
  // supplying the key its `false` was written against — redefining or
  // resetting the named style does it without touching the run at all.
  describe('dropStaleStyleOffAll', () => {
    it('drops a style-off override a style redefinition stranded', () => {
      const store = new MemDocStore();
      store.setDocument({ blocks: [createEmptyBlock()] });
      const doc = new Doc(store);
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'abcdef');
      doc.setBlockType(blockId, 'heading', { headingLevel: 6 });
      doc.applyInlineStyle(
        { anchor: { blockId, offset: 2 }, focus: { blockId, offset: 4 } },
        { italic: false },
      );
      // Heading 6 is italic, so the explicit `false` is still meaningful here.
      expect(doc.document.blocks[0].inlines).toHaveLength(3);

      store.updateStyleDefinition('heading-6', { inline: { italic: false }, block: {} });

      expect(doc.dropStaleStyleOffAll()).toBe(true);
      const inlines = doc.document.blocks[0].inlines;
      expect(inlines).toHaveLength(1);
      expect(inlines[0].text).toBe('abcdef');
      expect('italic' in inlines[0].style).toBe(false);
    });

    it('leaves an override its style still supplies, and writes nothing', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'abcdef');
      doc.setBlockType(blockId, 'heading', { headingLevel: 6 });
      doc.applyInlineStyle(
        { anchor: { blockId, offset: 2 }, focus: { blockId, offset: 4 } },
        { italic: false },
      );

      expect(doc.dropStaleStyleOffAll()).toBe(false);
      expect(doc.document.blocks[0].inlines.find((i) => i.text === 'cd')?.style.italic).toBe(false);
    });
  });

  describe('setBlockType', () => {
    // The `italic: false` a Heading 6 run legitimately stores is a dead flag
    // the moment the block stops being a Heading 6 — the same #749 hazard,
    // just reached through a block-type change instead of a toggle.
    it('drops a style-off override the new block type no longer defaults', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'abcdef');
      doc.setBlockType(blockId, 'heading', { headingLevel: 6 });
      doc.applyInlineStyle(
        { anchor: { blockId, offset: 2 }, focus: { blockId, offset: 4 } },
        { italic: false },
      );
      expect(doc.document.blocks[0].inlines).toHaveLength(3);

      doc.setBlockType(blockId, 'paragraph');

      const inlines = doc.document.blocks[0].inlines;
      expect(inlines).toHaveLength(1);
      expect(inlines[0].text).toBe('abcdef');
      expect('italic' in inlines[0].style).toBe(false);
    });

    it('should change a paragraph to heading', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'heading', { headingLevel: 2 });
      expect(doc.document.blocks[0].type).toBe('heading');
      expect(doc.document.blocks[0].headingLevel).toBe(2);
    });

    it('should change a heading back to paragraph', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'heading', { headingLevel: 1 });
      doc.setBlockType(blockId, 'paragraph');
      expect(doc.document.blocks[0].type).toBe('paragraph');
      expect(doc.document.blocks[0].headingLevel).toBeUndefined();
    });

    it('should set list-item with kind and level', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'list-item', {
        listKind: 'ordered',
        listLevel: 1,
      });
      const block = doc.document.blocks[0];
      expect(block.type).toBe('list-item');
      expect(block.listKind).toBe('ordered');
      expect(block.listLevel).toBe(1);
    });

    it('should clear old type fields when changing type', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'list-item', {
        listKind: 'ordered',
        listLevel: 2,
      });
      doc.setBlockType(blockId, 'heading', { headingLevel: 3 });
      const block = doc.document.blocks[0];
      expect(block.headingLevel).toBe(3);
      expect(block.listKind).toBeUndefined();
      expect(block.listLevel).toBeUndefined();
    });
  });

  describe('splitBlock — type-aware', () => {
    it('should create paragraph when splitting a heading at end', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'heading', { headingLevel: 1 });
      doc.insertText({ blockId, offset: 0 }, 'Title');
      doc.splitBlock(blockId, 5);
      expect(doc.document.blocks[0].type).toBe('heading');
      expect(doc.document.blocks[1].type).toBe('paragraph');
    });

    it('should preserve heading style when splitting in the middle', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'heading', { headingLevel: 1 });
      doc.insertText({ blockId, offset: 0 }, 'Hello');
      doc.splitBlock(blockId, 3);
      expect(doc.document.blocks[0].type).toBe('heading');
      expect(doc.document.blocks[0].headingLevel).toBe(1);
      expect(doc.document.blocks[1].type).toBe('heading');
      expect(doc.document.blocks[1].headingLevel).toBe(1);
    });

    it('should preserve heading style when splitting at the beginning', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'heading', { headingLevel: 2 });
      doc.insertText({ blockId, offset: 0 }, 'Hello');
      doc.splitBlock(blockId, 0);
      expect(doc.document.blocks[0].type).toBe('heading');
      expect(doc.document.blocks[1].type).toBe('heading');
      expect(doc.document.blocks[1].headingLevel).toBe(2);
    });

    it('should preserve title style when splitting at the beginning', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'title');
      doc.insertText({ blockId, offset: 0 }, 'abcd');
      doc.splitBlock(blockId, 0);
      expect(doc.document.blocks[0].type).toBe('title');
      expect(doc.document.blocks[1].type).toBe('title');
    });

    it('should reset to paragraph when splitting title at the end', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'title');
      doc.insertText({ blockId, offset: 0 }, 'abcd');
      doc.splitBlock(blockId, 4);
      expect(doc.document.blocks[0].type).toBe('title');
      expect(doc.document.blocks[1].type).toBe('paragraph');
    });

    it('should preserve subtitle style when splitting in the middle', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'subtitle');
      doc.insertText({ blockId, offset: 0 }, 'Sub');
      doc.splitBlock(blockId, 1);
      expect(doc.document.blocks[0].type).toBe('subtitle');
      expect(doc.document.blocks[1].type).toBe('subtitle');
    });

    it('should inherit list type when splitting list-item with content', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'list-item', {
        listKind: 'unordered',
        listLevel: 1,
      });
      doc.insertText({ blockId, offset: 0 }, 'Item');
      doc.splitBlock(blockId, 4);
      expect(doc.document.blocks[1].type).toBe('list-item');
      expect(doc.document.blocks[1].listKind).toBe('unordered');
      expect(doc.document.blocks[1].listLevel).toBe(1);
    });

    it('should convert empty list-item to paragraph (exit list)', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'list-item', {
        listKind: 'unordered',
        listLevel: 0,
      });
      const returnedId = doc.splitBlock(blockId, 0);
      expect(returnedId).toBe(blockId);
      expect(doc.document.blocks[0].type).toBe('paragraph');
      expect(doc.document.blocks).toHaveLength(1);
    });

    it('should convert an empty first/only list-item to paragraph on Backspace (exit list)', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'list-item', {
        listKind: 'unordered',
        listLevel: 0,
      });
      const pos = doc.deleteBackward({ blockId, offset: 0 });
      expect(doc.document.blocks[0].type).toBe('paragraph');
      expect(doc.document.blocks).toHaveLength(1);
      expect(pos).toEqual({ blockId, offset: 0 });
    });

    it('should convert a non-first empty list-item to paragraph on Backspace (not merge)', () => {
      const doc = Doc.create();
      const firstId = doc.document.blocks[0].id;
      doc.insertText({ blockId: firstId, offset: 0 }, 'A');
      const secondId = doc.splitBlock(firstId, 1);
      doc.setBlockType(secondId, 'list-item', {
        listKind: 'unordered',
        listLevel: 0,
      });
      expect(doc.document.blocks).toHaveLength(2);
      const pos = doc.deleteBackward({ blockId: secondId, offset: 0 });
      expect(doc.document.blocks).toHaveLength(2);
      expect(doc.document.blocks[1].type).toBe('paragraph');
      expect(pos).toEqual({ blockId: secondId, offset: 0 });
    });

    it('should create paragraph after horizontal-rule', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'horizontal-rule');
      const newId = doc.splitBlock(blockId, 0);
      expect(newId).not.toBe(blockId);
      expect(doc.document.blocks[1].type).toBe('paragraph');
    });

    it('should delete HR when backspacing from paragraph after it', () => {
      const doc = Doc.create();
      const firstId = doc.document.blocks[0].id;
      doc.setBlockType(firstId, 'horizontal-rule');
      // Split to create paragraph after HR
      const paraId = doc.splitBlock(firstId, 0);
      doc.insertText({ blockId: paraId, offset: 0 }, 'Hello');
      expect(doc.document.blocks).toHaveLength(2);
      // Backspace at start of paragraph should delete the HR
      doc.deleteBackward({ blockId: paraId, offset: 0 });
      expect(doc.document.blocks).toHaveLength(1);
      expect(doc.document.blocks[0].type).toBe('paragraph');
      expect(doc.document.blocks[0].inlines[0].text).toBe('Hello');
    });

    it('should clear inlines when converting to horizontal-rule', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'text');
      doc.setBlockType(blockId, 'horizontal-rule');
      expect(doc.document.blocks[0].inlines).toHaveLength(0);
    });

    it('should restore empty inline when converting HR back to paragraph', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'horizontal-rule');
      expect(doc.document.blocks[0].inlines).toHaveLength(0);
      doc.setBlockType(blockId, 'paragraph');
      expect(doc.document.blocks[0].inlines).toHaveLength(1);
      expect(doc.document.blocks[0].inlines[0].text).toBe('');
    });
  });

  describe('page-break', () => {
    it('should create paragraph after page-break on splitBlock', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'page-break');
      const newId = doc.splitBlock(blockId, 0);
      expect(newId).not.toBe(blockId);
      expect(doc.document.blocks[1].type).toBe('paragraph');
    });

    it('should delete page-break when backspacing from paragraph after it', () => {
      const doc = Doc.create();
      const firstId = doc.document.blocks[0].id;
      doc.setBlockType(firstId, 'page-break');
      const paraId = doc.splitBlock(firstId, 0);
      doc.insertText({ blockId: paraId, offset: 0 }, 'Hello');
      doc.deleteBackward({ blockId: paraId, offset: 0 });
      expect(doc.document.blocks).toHaveLength(1);
      expect(doc.document.blocks[0].type).toBe('paragraph');
      expect(doc.document.blocks[0].inlines[0].text).toBe('Hello');
    });

    it('should clear inlines when converting to page-break', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'text');
      doc.setBlockType(blockId, 'page-break');
      expect(doc.document.blocks[0].inlines).toHaveLength(0);
    });

    it('should restore empty inline when converting page-break back to paragraph', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.setBlockType(blockId, 'page-break');
      expect(doc.document.blocks[0].inlines).toHaveLength(0);
      doc.setBlockType(blockId, 'paragraph');
      expect(doc.document.blocks[0].inlines).toHaveLength(1);
    });
  });

  describe('superscript/subscript mutual exclusion', () => {
    it('should clear subscript when applying superscript', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello');
      const range = {
        anchor: { blockId, offset: 0 },
        focus: { blockId, offset: 5 },
      };
      doc.applyInlineStyle(range, { subscript: true });
      expect(doc.document.blocks[0].inlines[0].style.subscript).toBe(true);

      doc.applyInlineStyle(range, { superscript: true });
      expect(doc.document.blocks[0].inlines[0].style.superscript).toBe(true);
      expect(doc.document.blocks[0].inlines[0].style.subscript).toBeUndefined();
    });

    it('should clear superscript when applying subscript', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello');
      const range = {
        anchor: { blockId, offset: 0 },
        focus: { blockId, offset: 5 },
      };
      doc.applyInlineStyle(range, { superscript: true });
      doc.applyInlineStyle(range, { subscript: true });
      expect(doc.document.blocks[0].inlines[0].style.subscript).toBe(true);
      expect(doc.document.blocks[0].inlines[0].style.superscript).toBeUndefined();
    });
  });

  describe('hyperlink', () => {
    it('should apply href to selected text', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'click here');
      const range = {
        anchor: { blockId, offset: 0 },
        focus: { blockId, offset: 10 },
      };
      doc.applyInlineStyle(range, { href: 'https://example.com' });
      expect(doc.document.blocks[0].inlines[0].style.href).toBe('https://example.com');
    });

    it('should remove href by setting undefined', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'link');
      const range = {
        anchor: { blockId, offset: 0 },
        focus: { blockId, offset: 4 },
      };
      doc.applyInlineStyle(range, { href: 'https://example.com' });
      doc.applyInlineStyle(range, { href: undefined });
      expect(doc.document.blocks[0].inlines[0].style.href).toBeUndefined();
    });
  });

  describe('searchText', () => {
    it('should find matches within a single block', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'hello world hello');
      const matches = doc.searchText('hello');
      expect(matches).toHaveLength(2);
      expect(matches[0]).toEqual({ blockId, startOffset: 0, endOffset: 5 });
      expect(matches[1]).toEqual({ blockId, startOffset: 12, endOffset: 17 });
    });

    it('should find matches across multiple blocks', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'hello');
      const newBlockId = doc.splitBlock(blockId, 5);
      doc.insertText({ blockId: newBlockId, offset: 0 }, 'hello again');
      const matches = doc.searchText('hello');
      expect(matches).toHaveLength(2);
    });

    it('should be case-insensitive by default', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello HELLO hello');
      const matches = doc.searchText('hello');
      expect(matches).toHaveLength(3);
    });

    it('should support case-sensitive search', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'Hello HELLO hello');
      const matches = doc.searchText('hello', { caseSensitive: true });
      expect(matches).toHaveLength(1);
      expect(matches[0].startOffset).toBe(12);
    });

    it('should support regex search', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'cat bat hat');
      const matches = doc.searchText('[cbh]at', { useRegex: true });
      expect(matches).toHaveLength(3);
    });

    it('should return empty array for no matches', () => {
      const doc = Doc.create();
      const matches = doc.searchText('xyz');
      expect(matches).toHaveLength(0);
    });

    it('should find match spanning inline boundaries', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.insertText({ blockId, offset: 0 }, 'helloworld');
      doc.applyInlineStyle(
        { anchor: { blockId, offset: 0 }, focus: { blockId, offset: 5 } },
        { bold: true },
      );
      const matches = doc.searchText('lloworl');
      expect(matches).toHaveLength(1);
      expect(matches[0]).toEqual({ blockId, startOffset: 2, endOffset: 9 });
    });
  });

  describe('applyBlockStyle', () => {
    it('should change paragraph alignment', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.applyBlockStyle(blockId, { alignment: 'center' });
      expect(doc.document.blocks[0].style.alignment).toBe('center');
    });

    it('takes off distributed justification when an alignment is chosen', () => {
      const doc = Doc.create();
      const { id } = doc.document.blocks[0];
      const patch = { alignment: 'justify' as const };
      doc.applyBlockStyle(id, { ...patch, justifyKind: 'distribute' });
      doc.applyBlockStyle(id, { marginLeft: 36 });
      expect(doc.document.blocks[0].style.justifyKind).toBe('distribute');
      doc.applyBlockStyle(id, patch);
      expect(doc.document.blocks[0].style.justifyKind).toBeUndefined();
      expect(patch).toEqual({ alignment: 'justify' });
    });

    it('should apply marginLeft to each block independently', () => {
      const doc = Doc.create();
      const block0 = doc.document.blocks[0];
      doc.insertText({ blockId: block0.id, offset: 0 }, 'first');
      const block1Id = doc.splitBlock(block0.id, 5);
      doc.insertText({ blockId: block1Id, offset: 0 }, 'second');

      doc.applyBlockStyle(block0.id, { marginLeft: 36 });
      doc.applyBlockStyle(block1Id, { marginLeft: 36 });

      expect(doc.document.blocks[0].style.marginLeft).toBe(36);
      expect(doc.document.blocks[1].style.marginLeft).toBe(36);
    });
  });
});

/**
 * The array that holds a block next to the ones list nesting is implied
 * against. The subtree planner reads a whole hierarchy out of this, so the
 * wrong container is a gesture that silently does nothing (the caret's own
 * block is not in the array it got back) — and the containers it has to
 * resolve include a table cell inside a header, which the body layout's
 * parent map never covers.
 */
describe('Doc siblingBlocksOf', () => {
  /** A 1×1 table whose only cell holds `blocks`. */
  function tableWith(blocks: ReturnType<typeof createEmptyBlock>[]) {
    const table = createTableBlock(1, 1);
    table.tableData!.rows[0].cells[0].blocks = blocks;
    return table;
  }

  it('returns the region array for a top-level block', () => {
    const store = new MemDocStore();
    const body = createEmptyBlock();
    const header = createEmptyBlock();
    const footer = createEmptyBlock();
    store.setDocument({
      blocks: [body],
      header: { blocks: [header], marginFromEdge: 48 },
      footer: { blocks: [footer], marginFromEdge: 48 },
    });
    const doc = new Doc(store);
    expect(doc.siblingBlocksOf(body.id)).toBe(doc.document.blocks);
    expect(doc.siblingBlocksOf(header.id)).toBe(doc.document.header!.blocks);
    expect(doc.siblingBlocksOf(footer.id)).toBe(doc.document.footer!.blocks);
  });

  it('returns the cell array for a block inside a body table cell', () => {
    const store = new MemDocStore();
    const cellBlock = createEmptyBlock();
    store.setDocument({ blocks: [tableWith([cellBlock])] });
    const doc = new Doc(store);
    const cell = doc.document.blocks[0].tableData!.rows[0].cells[0];
    expect(doc.siblingBlocksOf(cellBlock.id)).toBe(cell.blocks);
  });

  // The case that motivates the method: `layout.blockParentMap` is the *body*
  // layout's, so a caret inside a header table cell resolves through neither
  // the map nor the body walk.
  it('returns the cell array for a block inside a header or footer table', () => {
    const store = new MemDocStore();
    const inHeader = createEmptyBlock();
    const inFooter = createEmptyBlock();
    store.setDocument({
      blocks: [createEmptyBlock()],
      header: { blocks: [tableWith([inHeader])], marginFromEdge: 48 },
      footer: { blocks: [tableWith([inFooter])], marginFromEdge: 48 },
    });
    const doc = new Doc(store);
    const headerCell =
      doc.document.header!.blocks[0].tableData!.rows[0].cells[0];
    const footerCell =
      doc.document.footer!.blocks[0].tableData!.rows[0].cells[0];
    expect(doc.siblingBlocksOf(inHeader.id)).toBe(headerCell.blocks);
    expect(doc.siblingBlocksOf(inFooter.id)).toBe(footerCell.blocks);
  });

  it('resolves a nested table cell, and an unknown block is undefined', () => {
    const store = new MemDocStore();
    const deep = createEmptyBlock();
    store.setDocument({ blocks: [tableWith([tableWith([deep])])] });
    const doc = new Doc(store);
    const inner = doc.document.blocks[0].tableData!.rows[0].cells[0].blocks[0];
    expect(doc.siblingBlocksOf(deep.id)).toBe(
      inner.tableData!.rows[0].cells[0].blocks,
    );
    expect(doc.siblingBlocksOf('no-such-block')).toBeUndefined();
  });

  // A stale parent map is an ordinary state (only the layout pass rebuilds
  // it), so the full walk has to stand on its own — and an entry naming a
  // table a peer has since removed must not throw out of the middle of a
  // gesture.
  it('falls back to the walk when the parent map is missing or stale', () => {
    const store = new MemDocStore();
    const cellBlock = createEmptyBlock();
    store.setDocument({ blocks: [tableWith([cellBlock])] });
    const doc = new Doc(store);
    const cell = doc.document.blocks[0].tableData!.rows[0].cells[0];

    doc.setBlockParentMap(new Map());
    expect(doc.siblingBlocksOf(cellBlock.id)).toBe(cell.blocks);

    doc.setBlockParentMap(
      new Map([
        [
          cellBlock.id,
          { tableBlockId: 'removed-by-peer', rowIndex: 0, colIndex: 0 },
        ],
      ]),
    );
    expect(doc.siblingBlocksOf(cellBlock.id)).toBe(cell.blocks);
  });
});

describe('Doc editContext', () => {
  it('should default to body context', () => {
    const doc = Doc.create();
    expect(doc.editContext).toBe('body');
  });

  it('should find header blocks via getBlock', () => {
    const store = new MemDocStore();
    const headerBlock = createEmptyBlock();
    store.setDocument({
      blocks: [createEmptyBlock()],
      header: { blocks: [headerBlock], marginFromEdge: 48 },
    });
    const doc = new Doc(store);
    const found = doc.getBlock(headerBlock.id);
    expect(found.id).toBe(headerBlock.id);
  });

  it('should use context blocks for getBlockIndex', () => {
    const store = new MemDocStore();
    const bodyBlock = createEmptyBlock();
    const headerBlock = createEmptyBlock();
    store.setDocument({
      blocks: [bodyBlock],
      header: { blocks: [headerBlock], marginFromEdge: 48 },
    });
    const doc = new Doc(store);
    expect(doc.getBlockIndex(headerBlock.id)).toBe(-1);
    doc.editContext = 'header';
    expect(doc.getBlockIndex(headerBlock.id)).toBe(0);
  });

  it('should return context blocks via getContextBlocks', () => {
    const store = new MemDocStore();
    const bodyBlock = createEmptyBlock();
    const headerBlock = createEmptyBlock();
    const footerBlock = createEmptyBlock();
    store.setDocument({
      blocks: [bodyBlock],
      header: { blocks: [headerBlock], marginFromEdge: 48 },
      footer: { blocks: [footerBlock], marginFromEdge: 48 },
    });
    const doc = new Doc(store);
    expect(doc.getContextBlocks()).toHaveLength(1);
    expect(doc.getContextBlocks()[0].id).toBe(bodyBlock.id);
    doc.editContext = 'header';
    expect(doc.getContextBlocks()[0].id).toBe(headerBlock.id);
    doc.editContext = 'footer';
    expect(doc.getContextBlocks()[0].id).toBe(footerBlock.id);
  });

  it('should ensureHeader create header with empty paragraph', () => {
    const store = new MemDocStore();
    store.setDocument({ blocks: [createEmptyBlock()] });
    const doc = new Doc(store);
    expect(doc.document.header).toBeUndefined();
    doc.ensureHeader();
    expect(doc.document.header).toBeDefined();
    expect(doc.document.header!.blocks).toHaveLength(1);
    expect(doc.document.header!.blocks[0].type).toBe('paragraph');
    expect(doc.document.header!.marginFromEdge).toBe(48);
  });

  it('should ensureFooter create footer with empty paragraph', () => {
    const store = new MemDocStore();
    store.setDocument({ blocks: [createEmptyBlock()] });
    const doc = new Doc(store);
    doc.ensureFooter();
    expect(doc.document.footer).toBeDefined();
    expect(doc.document.footer!.blocks).toHaveLength(1);
    expect(doc.document.footer!.marginFromEdge).toBe(48);
  });

  it('should insertText in header context', () => {
    const store = new MemDocStore();
    const headerBlock = createEmptyBlock();
    store.setDocument({
      blocks: [createEmptyBlock()],
      header: { blocks: [headerBlock], marginFromEdge: 48 },
    });
    const doc = new Doc(store);
    doc.editContext = 'header';
    doc.insertText({ blockId: headerBlock.id, offset: 0 }, 'Hello');
    expect(doc.document.header!.blocks[0].inlines[0].text).toBe('Hello');
  });

  it('should deleteBackward merge header blocks', () => {
    const store = new MemDocStore();
    const b1 = createEmptyBlock();
    const b2 = createEmptyBlock();
    store.setDocument({
      blocks: [createEmptyBlock()],
      header: { blocks: [b1, b2], marginFromEdge: 48 },
    });
    const doc = new Doc(store);
    doc.editContext = 'header';
    store.insertText(b1.id, 0, 'A');
    store.insertText(b2.id, 0, 'B');
    doc.refresh();
    const newPos = doc.deleteBackward({ blockId: b2.id, offset: 0 });
    expect(newPos.blockId).toBe(b1.id);
    expect(newPos.offset).toBe(1);
    expect(doc.document.header!.blocks).toHaveLength(1);
  });
});

describe('image inlines', () => {
  it('should insert an image inline into a block', () => {
    const doc = Doc.create();
    const blockId = doc.document.blocks[0].id;
    doc.insertText({ blockId, offset: 0 }, 'Hello');

    const imageInline: Inline = {
      text: '\uFFFC',
      style: {
        image: { src: '/images/test.png', width: 200, height: 100 },
      },
    };
    doc.insertImageInline(blockId, 5, imageInline);

    const block = doc.document.blocks[0];
    expect(getBlockText(block)).toBe('Hello\uFFFC');
    expect(block.inlines[block.inlines.length - 1].style.image?.src).toBe('/images/test.png');
  });

  it('should delete an image inline with backspace', () => {
    const doc = Doc.create();
    const blockId = doc.document.blocks[0].id;
    const imageInline: Inline = {
      text: '\uFFFC',
      style: {
        image: { src: '/images/test.png', width: 200, height: 100 },
      },
    };
    doc.insertImageInline(blockId, 0, imageInline);
    expect(getBlockText(doc.document.blocks[0])).toBe('\uFFFC');

    doc.deleteText({ blockId, offset: 0 }, 1);
    expect(getBlockText(doc.document.blocks[0])).toBe('');
  });

  it('should insert an image inline in the middle of a block', () => {
    const doc = Doc.create();
    const blockId = doc.document.blocks[0].id;
    doc.insertText({ blockId, offset: 0 }, 'Hello');

    const imageInline: Inline = {
      text: '\uFFFC',
      style: {
        image: { src: '/images/test.png', width: 200, height: 100 },
      },
    };
    doc.insertImageInline(blockId, 2, imageInline);

    const block = doc.document.blocks[0];
    expect(getBlockText(block)).toBe('He\uFFFCllo');
    // Verify inline structure: 'He' | image | 'llo'
    const imageIdx = block.inlines.findIndex(i => i.style.image);
    expect(imageIdx).toBeGreaterThan(0);
    expect(imageIdx).toBeLessThan(block.inlines.length - 1);
  });

  it('should insert an image inline into a table cell block', () => {
    const doc = Doc.create();
    const tableBlockId = doc.insertTable(1, 2, 2);
    doc.setBlockParentMap(buildParentMap(doc, tableBlockId));
    const tableBlock = doc.getBlock(tableBlockId);
    const cellBlockId = tableBlock.tableData!.rows[0].cells[0].blocks[0].id;

    const imageInline: Inline = {
      text: '\uFFFC',
      style: {
        image: { src: '/images/cell.png', width: 100, height: 50 },
      },
    };
    doc.insertImageInline(cellBlockId, 0, imageInline);

    const cellBlock = doc.getBlock(cellBlockId);
    expect(cellBlock.inlines.some(i => i.style.image?.src === '/images/cell.png')).toBe(true);
  });

  describe('batch', () => {
    it('runs the body through the store batch', () => {
      const doc = Doc.create();
      const blockId = doc.document.blocks[0].id;
      doc.batch(() => {
        doc.insertText({ blockId, offset: 0 }, 'hello');
      });
      expect(getBlockText(doc.getBlock(blockId))).toBe('hello');
    });

    it('re-reads the cached document when the body throws', () => {
      // A store that rolls the whole batch back leaves the cache describing
      // writes that never committed. Simulated here with a store whose
      // `batch()` discards everything `fn` wrote — exactly what
      // `YorkieDocStore` does when its single `doc.update` throws.
      const store = new MemDocStore();
      store.setDocument({ blocks: [createEmptyBlock()] });
      const blockId = store.getDocument().blocks[0].id;
      const committed = store.getDocument();
      store.batch = (fn: () => void): void => {
        try {
          fn();
        } finally {
          store.replaceDocument(committed);
        }
      };

      const doc = new Doc(store);
      expect(() =>
        doc.batch(() => {
          doc.insertText({ blockId, offset: 0 }, 'never lands');
          throw new Error('boom');
        }),
      ).toThrow('boom');

      // Without the refresh, `doc.document` still holds "never lands" — a
      // block state the store does not have, which every later read answers
      // from.
      expect(getBlockText(doc.getBlock(blockId))).toBe('');
    });
  });
});
