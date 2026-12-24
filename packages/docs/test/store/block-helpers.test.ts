// packages/docs/test/store/block-helpers.test.ts
import { describe, it, expect } from 'vitest';
import { resolveScriptExclusion, resolveOffset, resolveDeleteRange, applyInsertText, applyDeleteText, resolveStyleRange, applyInlineStyle, applySplitBlock, applyMergeBlocks, resolveOffsetForSplit, normalizeInlines } from '../../src/store/block-helpers.js';
import type { Block, ImageData } from '../../src/model/types.js';
import { DEFAULT_BLOCK_STYLE } from '../../src/model/types.js';

function makeBlock(...inlines: Array<{ text: string; style?: Record<string, unknown> }>): Block {
  return {
    id: 'b1',
    type: 'paragraph',
    inlines: inlines.map((i) => ({ text: i.text, style: i.style ?? {} })),
    style: DEFAULT_BLOCK_STYLE,
  };
}

describe('resolveOffset', () => {
  it('resolves within single inline', () => {
    const block = makeBlock({ text: 'Hello' });
    expect(resolveOffset(block, 3)).toEqual({ inlineIndex: 0, charOffset: 3 });
  });

  it('resolves at inline boundary — lands on current inline end', () => {
    const block = makeBlock({ text: 'Hello' }, { text: 'World' });
    expect(resolveOffset(block, 5)).toEqual({ inlineIndex: 0, charOffset: 5 });
  });

  it('resolves in second inline', () => {
    const block = makeBlock({ text: 'Hello' }, { text: 'World' });
    expect(resolveOffset(block, 7)).toEqual({ inlineIndex: 1, charOffset: 2 });
  });

  it('clamps past end to last inline', () => {
    const block = makeBlock({ text: 'Hi' });
    expect(resolveOffset(block, 99)).toEqual({ inlineIndex: 0, charOffset: 2 });
  });

  it('resolves offset 0 in empty inline', () => {
    const block = makeBlock({ text: '' });
    expect(resolveOffset(block, 0)).toEqual({ inlineIndex: 0, charOffset: 0 });
  });

  it('returns a benign position for a block with no inlines', () => {
    // Table blocks carry no inlines (text lives in cell paragraphs). A stray
    // caret on such a block must not crash by indexing inlines[-1].
    const block: Block = {
      id: 'tbl',
      type: 'table',
      inlines: [],
      style: { ...DEFAULT_BLOCK_STYLE },
    };
    expect(() => resolveOffset(block, 0)).not.toThrow();
    expect(resolveOffset(block, 3)).toEqual({ inlineIndex: 0, charOffset: 0 });
  });
});

describe('resolveDeleteRange', () => {
  it('resolves within single inline', () => {
    const block = makeBlock({ text: 'Hello' });
    expect(resolveDeleteRange(block, 1, 3)).toEqual([
      { inlineIndex: 0, charFrom: 1, charTo: 4 },
    ]);
  });

  it('resolves across two inlines', () => {
    const block = makeBlock({ text: 'Hello' }, { text: 'World' });
    expect(resolveDeleteRange(block, 3, 4)).toEqual([
      { inlineIndex: 0, charFrom: 3, charTo: 5 },
      { inlineIndex: 1, charFrom: 0, charTo: 2 },
    ]);
  });

  it('resolves across three inlines', () => {
    const block = makeBlock({ text: 'AA' }, { text: 'BB' }, { text: 'CC' });
    expect(resolveDeleteRange(block, 1, 4)).toEqual([
      { inlineIndex: 0, charFrom: 1, charTo: 2 },
      { inlineIndex: 1, charFrom: 0, charTo: 2 },
      { inlineIndex: 2, charFrom: 0, charTo: 1 },
    ]);
  });

  it('clamps length to block text length', () => {
    const block = makeBlock({ text: 'Hi' });
    expect(resolveDeleteRange(block, 1, 100)).toEqual([
      { inlineIndex: 0, charFrom: 1, charTo: 2 },
    ]);
  });
});

describe('applyInsertText', () => {
  it('inserts text in single inline', () => {
    const block = makeBlock({ text: 'Helo' });
    const result = applyInsertText(block, 3, 'l');
    expect(result.inlines[0].text).toBe('Hello');
  });

  it('inserts text at inline boundary', () => {
    const block = makeBlock({ text: 'AB' }, { text: 'CD' });
    const result = applyInsertText(block, 2, 'X');
    expect(result.inlines[0].text).toBe('ABX');
    expect(result.inlines[1].text).toBe('CD');
  });

  it('inserts text at offset 0', () => {
    const block = makeBlock({ text: 'Hello' });
    const result = applyInsertText(block, 0, 'X');
    expect(result.inlines[0].text).toBe('XHello');
  });

  it('preserves inline styles', () => {
    const block = makeBlock({ text: 'AB', style: { bold: true } });
    const result = applyInsertText(block, 1, 'X');
    expect(result.inlines[0].text).toBe('AXB');
    expect(result.inlines[0].style).toEqual({ bold: true });
  });
});

describe('applyDeleteText', () => {
  it('deletes within single inline', () => {
    const block = makeBlock({ text: 'Hello' });
    const result = applyDeleteText(block, 1, 3);
    expect(result.inlines[0].text).toBe('Ho');
  });

  it('deletes across inline boundary with different styles', () => {
    const block = makeBlock({ text: 'Hello' }, { text: 'World', style: { bold: true } });
    const result = applyDeleteText(block, 3, 4);
    expect(result.inlines[0].text).toBe('Hel');
    expect(result.inlines[1].text).toBe('rld');
    expect(result.inlines[1].style).toEqual({ bold: true });
  });

  it('deletes across inline boundary with same styles — merges', () => {
    const block = makeBlock({ text: 'Hello' }, { text: 'World' });
    const result = applyDeleteText(block, 3, 4);
    expect(result.inlines).toHaveLength(1);
    expect(result.inlines[0].text).toBe('Helrld');
  });

  it('removes empty inlines after deletion (keeps at least one)', () => {
    const block = makeBlock({ text: 'AB' }, { text: 'CD' });
    const result = applyDeleteText(block, 0, 2);
    expect(result.inlines).toHaveLength(1);
    expect(result.inlines[0].text).toBe('CD');
  });

  it('keeps one empty inline when all text is deleted', () => {
    const block = makeBlock({ text: 'AB' });
    const result = applyDeleteText(block, 0, 2);
    expect(result.inlines).toHaveLength(1);
    expect(result.inlines[0].text).toBe('');
  });

  it('normalizes adjacent same-style inlines after deletion', () => {
    const block = makeBlock(
      { text: 'AA', style: { bold: true } },
      { text: 'XX' },
      { text: 'BB', style: { bold: true } },
    );
    const result = applyDeleteText(block, 2, 2);
    expect(result.inlines).toHaveLength(1);
    expect(result.inlines[0].text).toBe('AABB');
    expect(result.inlines[0].style).toEqual({ bold: true });
  });
});

describe('resolveStyleRange', () => {
  it('resolves within single inline', () => {
    const block = makeBlock({ text: 'Hello World' });
    expect(resolveStyleRange(block, 6, 11)).toEqual([
      { inlineIndex: 0, charFrom: 6, charTo: 11 },
    ]);
  });

  it('resolves across two inlines', () => {
    const block = makeBlock({ text: 'Hello' }, { text: 'World' });
    expect(resolveStyleRange(block, 3, 8)).toEqual([
      { inlineIndex: 0, charFrom: 3, charTo: 5 },
      { inlineIndex: 1, charFrom: 0, charTo: 3 },
    ]);
  });
});

describe('applyInlineStyle', () => {
  it('applies style within single inline — splits into 2', () => {
    const block = makeBlock({ text: 'Hello World' });
    const result = applyInlineStyle(block, 6, 11, { bold: true });
    expect(result.inlines).toHaveLength(2);
    expect(result.inlines[0]).toEqual({ text: 'Hello ', style: {} });
    expect(result.inlines[1]).toEqual({ text: 'World', style: { bold: true } });
  });

  it('applies style to entire inline — no split needed', () => {
    const block = makeBlock({ text: 'Hello' });
    const result = applyInlineStyle(block, 0, 5, { italic: true });
    expect(result.inlines).toHaveLength(1);
    expect(result.inlines[0]).toEqual({ text: 'Hello', style: { italic: true } });
  });

  it('applies style across inline boundary', () => {
    const block = makeBlock({ text: 'AB' }, { text: 'CD' });
    const result = applyInlineStyle(block, 1, 3, { bold: true });
    // "A" + "BC"(bold) + "D" — after normalize, "B"+"C" merge since same style
    expect(result.inlines).toHaveLength(3);
    expect(result.inlines[0]).toEqual({ text: 'A', style: {} });
    expect(result.inlines[1]).toEqual({ text: 'BC', style: { bold: true } });
    expect(result.inlines[2]).toEqual({ text: 'D', style: {} });
  });

  it('applies style in middle — splits into 3', () => {
    const block = makeBlock({ text: 'Hello World' });
    const result = applyInlineStyle(block, 2, 5, { underline: true });
    expect(result.inlines).toHaveLength(3);
    expect(result.inlines[0]).toEqual({ text: 'He', style: {} });
    expect(result.inlines[1]).toEqual({ text: 'llo', style: { underline: true } });
    expect(result.inlines[2]).toEqual({ text: ' World', style: {} });
  });

  it('merges with adjacent same-style after apply', () => {
    const block = makeBlock(
      { text: 'AB', style: { bold: true } },
      { text: 'CD' },
      { text: 'EF', style: { bold: true } },
    );
    // Apply bold to "CD" — all three become bold and merge
    const result = applyInlineStyle(block, 2, 4, { bold: true });
    expect(result.inlines).toHaveLength(1);
    expect(result.inlines[0]).toEqual({ text: 'ABCDEF', style: { bold: true } });
  });

  // Issue #793: the highlight picker's "None" passes `''`. Stored verbatim it
  // is a dead value — invisible, but the run can never re-merge.
  it('clears backgroundColor when the highlight picker passes an empty string', () => {
    const block = makeBlock({ text: 'abcdef' });
    const on = applyInlineStyle(block, 2, 4, { backgroundColor: '#FFF176' });
    expect(on.inlines).toHaveLength(3);

    const off = applyInlineStyle(on, 2, 4, { backgroundColor: '' });
    expect(off.inlines).toHaveLength(1);
    expect(off.inlines[0].text).toBe('abcdef');
    expect('backgroundColor' in off.inlines[0].style).toBe(false);
  });

  it('clears color when the text-color picker resets to an empty string', () => {
    const block = makeBlock({ text: 'abcdef' });
    const on = applyInlineStyle(block, 2, 4, { color: '#FF0000' });
    const off = applyInlineStyle(on, 2, 4, { color: '' });
    expect(off.inlines).toHaveLength(1);
    expect('color' in off.inlines[0].style).toBe(false);
  });

  it('clearing one color leaves the other styles on the run', () => {
    const block = makeBlock({ text: 'abcdef' });
    const on = applyInlineStyle(block, 2, 4, { backgroundColor: '#FFF176', bold: true });
    const off = applyInlineStyle(on, 2, 4, { backgroundColor: '' });
    expect(off.inlines).toHaveLength(3);
    expect(off.inlines[1]).toEqual({ text: 'cd', style: { bold: true } });
  });
});

describe('applySplitBlock', () => {
  it('splits block at offset', () => {
    const block = makeBlock({ text: 'Hello World' });
    const [before, after] = applySplitBlock(block, 5, 'b2', 'paragraph');
    expect(before.inlines[0].text).toBe('Hello');
    expect(after.id).toBe('b2');
    expect(after.inlines[0].text).toBe(' World');
  });

  it('splits at start — first block empty', () => {
    const block = makeBlock({ text: 'Hello' });
    const [before, after] = applySplitBlock(block, 0, 'b2', 'paragraph');
    expect(before.inlines[0].text).toBe('');
    expect(after.inlines[0].text).toBe('Hello');
  });

  it('splits at end — second block empty, preserves style', () => {
    const block = makeBlock({ text: 'Hello' });
    const [before, after] = applySplitBlock(block, 5, 'b2', 'paragraph');
    expect(before.inlines[0].text).toBe('Hello');
    expect(after.inlines[0].text).toBe('');
  });

  it('preserves bold style when splitting at end of bold text', () => {
    const block = makeBlock({ text: 'Hello', style: { bold: true } });
    const [before, after] = applySplitBlock(block, 5, 'b2', 'paragraph');
    expect(before.inlines[0].style).toEqual({ bold: true });
    expect(after.inlines[0].text).toBe('');
    expect(after.inlines[0].style).toEqual({ bold: true });
  });

  it('preserves style when splitting at start of styled text', () => {
    const block = makeBlock({ text: 'Hello', style: { italic: true } });
    const [before, after] = applySplitBlock(block, 0, 'b2', 'paragraph');
    expect(before.inlines[0].text).toBe('');
    expect(before.inlines[0].style).toEqual({ italic: true });
    expect(after.inlines[0].text).toBe('Hello');
    expect(after.inlines[0].style).toEqual({ italic: true });
  });

  it('preserves inline styles across split', () => {
    const block = makeBlock(
      { text: 'AB', style: { bold: true } },
      { text: 'CD', style: { italic: true } },
    );
    const [before, after] = applySplitBlock(block, 3, 'b2', 'paragraph');
    expect(before.inlines).toHaveLength(2);
    expect(before.inlines[0]).toEqual({ text: 'AB', style: { bold: true } });
    expect(before.inlines[1]).toEqual({ text: 'C', style: { italic: true } });
    expect(after.inlines).toHaveLength(1);
    expect(after.inlines[0]).toEqual({ text: 'D', style: { italic: true } });
  });
});

const IMG: ImageData = { src: 'https://example.com/img.jpg', width: 100, height: 100 };

describe('resolveOffsetForSplit — image skip', () => {
  it('returns same as resolveOffset for text inlines', () => {
    const block = makeBlock({ text: 'Hello' });
    expect(resolveOffsetForSplit(block, 3)).toEqual({ inlineIndex: 0, charOffset: 3 });
  });

  it('skips image inline when offset resolves to end of image', () => {
    // "AB"(2) + image(1) + "CD"(2).
    // offset=3 → resolveOffset maps to {1, 1} (end of image inline).
    // resolveOffsetForSplit must skip to {2, 0} (start of "CD") so
    // splitLevel=2 never splits through the image element.
    const block = makeBlock(
      { text: 'AB' },
      { text: '\uFFFC', style: { image: IMG } },
      { text: 'CD' },
    );
    expect(resolveOffset(block, 3)).toEqual({ inlineIndex: 1, charOffset: 1 });
    expect(resolveOffsetForSplit(block, 3)).toEqual({ inlineIndex: 2, charOffset: 0 });
  });

  it('does not skip when offset resolves to text inline before image', () => {
    // offset=2 → resolveOffset maps to {0, 2} (end of "AB"), not image.
    const block = makeBlock(
      { text: 'AB' },
      { text: '\uFFFC', style: { image: IMG } },
      { text: 'CD' },
    );
    expect(resolveOffsetForSplit(block, 2)).toEqual({ inlineIndex: 0, charOffset: 2 });
  });

  it('does not skip when image is last inline (no next inline to skip to)', () => {
    const block = makeBlock(
      { text: 'Hello' },
      { text: '\uFFFC', style: { image: IMG } },
    );
    // offset=6 → {1, 1} on image, but no next inline
    expect(resolveOffsetForSplit(block, 6)).toEqual({ inlineIndex: 1, charOffset: 1 });
  });

  it('does not skip for text inline after image', () => {
    const block = makeBlock(
      { text: '\uFFFC', style: { image: IMG } },
      { text: 'Hello' },
    );
    // offset=3 → resolveOffset maps to {1, 2} (text inline, not image)
    expect(resolveOffsetForSplit(block, 3)).toEqual({ inlineIndex: 1, charOffset: 2 });
  });
});

describe('applySplitBlock — image boundary (cache path)', () => {
  it('keeps image in before-block when offset is at image end', () => {
    // offset=3 is at image inlineEnd. applySplitBlock uses (inlineEnd <= offset)
    // which correctly puts the image in before-block.
    const block = makeBlock(
      { text: 'AB' },
      { text: '\uFFFC', style: { image: IMG } },
      { text: 'CD' },
    );
    const [before, after] = applySplitBlock(block, 3, 'b2', 'paragraph');

    expect(before.inlines).toHaveLength(2);
    expect(before.inlines[0].text).toBe('AB');
    expect(before.inlines[1].text).toBe('\uFFFC');
    expect(before.inlines[1].style.image).toEqual(IMG);

    expect(after.inlines).toHaveLength(1);
    expect(after.inlines[0].text).toBe('CD');
    expect(after.inlines[0].style.image).toBeUndefined();
  });

  it('keeps image in before-block when image is at end of block', () => {
    const block = makeBlock(
      { text: 'Hello' },
      { text: '\uFFFC', style: { image: IMG } },
    );
    const [before, after] = applySplitBlock(block, 6, 'b2', 'paragraph');

    expect(before.inlines).toHaveLength(2);
    expect(before.inlines[1].text).toBe('\uFFFC');
    expect(before.inlines[1].style.image).toEqual(IMG);

    expect(after.inlines).toHaveLength(1);
    expect(after.inlines[0].text).toBe('');
    expect(after.inlines[0].style.image).toBeUndefined();
  });
});

describe('applyDeleteText — image inline', () => {
  const IMG: ImageData = { src: 'img.png', width: 100, height: 80 };

  it('drops image style from fallback when last image inline is deleted', () => {
    // Simulates Backspace at end of an image-only block: deleteText(0, 1)
    // removes the ORC. The fallback inline must NOT retain style.image,
    // otherwise the cache renders a ghost duplicate of the deleted image.
    const block = makeBlock({ text: '\uFFFC', style: { image: IMG } });
    const result = applyDeleteText(block, 0, 1);
    expect(result.inlines).toHaveLength(1);
    expect(result.inlines[0].text).toBe('');
    expect(result.inlines[0].style.image).toBeUndefined();
  });

  it('preserves non-image styles on the fallback when the last image inline is deleted', () => {
    // Only the image attribute is meaningless on an empty inline; sibling
    // styles (bold, color, etc.) on the cursor's anchor should survive so
    // typing into the now-empty block continues with the prior formatting.
    const block = makeBlock({
      text: '\uFFFC',
      style: { image: IMG, bold: true, color: '#ff0000' },
    });
    const result = applyDeleteText(block, 0, 1);
    expect(result.inlines).toHaveLength(1);
    expect(result.inlines[0].text).toBe('');
    expect(result.inlines[0].style.image).toBeUndefined();
    expect(result.inlines[0].style.bold).toBe(true);
    expect(result.inlines[0].style.color).toBe('#ff0000');
  });
});

describe('applyMergeBlocks', () => {
  it('merges two blocks into one', () => {
    const a = makeBlock({ text: 'Hello' });
    const b = makeBlock({ text: ' World' });
    const result = applyMergeBlocks(a, b);
    expect(result.inlines).toHaveLength(1);
    expect(result.inlines[0].text).toBe('Hello World');
  });

  it('merges and normalizes same-style inlines', () => {
    const a = makeBlock({ text: 'AB', style: { bold: true } });
    const b = makeBlock({ text: 'CD', style: { bold: true } });
    const result = applyMergeBlocks(a, b);
    expect(result.inlines).toHaveLength(1);
    expect(result.inlines[0].text).toBe('ABCD');
  });

  it('keeps different-style inlines separate', () => {
    const a = makeBlock({ text: 'AB', style: { bold: true } });
    const b = makeBlock({ text: 'CD', style: { italic: true } });
    const result = applyMergeBlocks(a, b);
    expect(result.inlines).toHaveLength(2);
    expect(result.inlines[0]).toEqual({ text: 'AB', style: { bold: true } });
    expect(result.inlines[1]).toEqual({ text: 'CD', style: { italic: true } });
  });
});

describe('normalizeInlines — structural inlines never merge', () => {
  const IMG: ImageData = { src: 'img.png', width: 100, height: 80 };

  it('keeps two identical adjacent images as two runs', () => {
    // Copy an image and paste it beside itself: the two runs compare EQUAL
    // (`imageDataEqual` is by value), and merging them would give a
    // two-character run under one `style.image` — one image lost while the
    // offsets still count both.
    const inlines = normalizeInlines([
      { text: '\uFFFC', style: { image: IMG } },
      { text: '\uFFFC', style: { image: IMG } },
    ]);
    expect(inlines).toHaveLength(2);
  });

  it('does not let a style write merge an image into its identical neighbour', () => {
    // The write is a pure clear of `bold`, which makes the first image run
    // byte-identical to the second. Reached through applyInlineStyle because
    // that is the path a B/I/U/S toggle-off takes.
    const block = makeBlock(
      { text: '\uFFFC', style: { image: IMG, bold: true } },
      { text: '\uFFFC', style: { image: IMG } },
    );
    const result = applyInlineStyle(block, 0, 1, { bold: undefined });
    expect(result.inlines).toHaveLength(2);
    expect(result.inlines[0].style.image).toEqual(IMG);
    expect(result.inlines[1].style.image).toEqual(IMG);
  });

  it('keeps two page-number inlines separate', () => {
    const inlines = normalizeInlines([
      { text: '1', style: { pageNumber: true } },
      { text: '1', style: { pageNumber: true } },
    ]);
    expect(inlines).toHaveLength(2);
  });

  it('still merges plain text runs', () => {
    const inlines = normalizeInlines([
      { text: 'AB', style: { bold: true } },
      { text: 'CD', style: { bold: true } },
    ]);
    expect(inlines).toHaveLength(1);
    expect(inlines[0].text).toBe('ABCD');
  });
});

describe('applyInsertText — structural inlines never absorb text', () => {
  const IMG: ImageData = { src: 'img.png', width: 100, height: 80 };

  it('splits typed text out of a page-number inline', () => {
    // A page number is a '#' placeholder carrying `pageNumber`, and the
    // renderer replaces such a run WHOLE with the page's number. Text merged
    // into it is therefore text that can never be drawn: the caret advances
    // over characters that are in the model and absent from the screen (#871).
    const block = makeBlock({ text: '#', style: { pageNumber: true } });
    const result = applyInsertText(block, 1, 'abc');

    expect(result.inlines).toHaveLength(2);
    expect(result.inlines[0]).toEqual({ text: '#', style: { pageNumber: true } });
    expect(result.inlines[1].text).toBe('abc');
    expect(result.inlines[1].style.pageNumber).toBeUndefined();
  });

  it('splits typed text out of a page-number inline when typed before it', () => {
    const block = makeBlock({ text: '#', style: { pageNumber: true } });
    const result = applyInsertText(block, 0, 'abc');

    expect(result.inlines).toHaveLength(2);
    expect(result.inlines[0].text).toBe('abc');
    expect(result.inlines[0].style.pageNumber).toBeUndefined();
    expect(result.inlines[1]).toEqual({ text: '#', style: { pageNumber: true } });
  });

  it('carries the text styles of a page number onto the typed text', () => {
    // Only the structural flag is dropped. A bold page number is bold text
    // plus a page number, and typing next to it continues the bold text.
    const block = makeBlock({ text: '#', style: { pageNumber: true, bold: true } });
    const result = applyInsertText(block, 1, 'abc');

    expect(result.inlines[1].style).toEqual({ bold: true });
  });

  it('splits typed text out of an image inline', () => {
    // The image half of the same rule, pinned here because the fix for #871
    // rewrites this branch: widening it must not change what images do.
    const block = makeBlock({ text: '￼', style: { image: IMG } });
    const result = applyInsertText(block, 1, 'abc');

    expect(result.inlines).toHaveLength(2);
    expect(result.inlines[0]).toEqual({ text: '￼', style: { image: IMG } });
    expect(result.inlines[1].text).toBe('abc');
    expect(result.inlines[1].style.image).toBeUndefined();
  });

  it('never cuts a page-number run that already absorbed text into two', () => {
    // Every document edited before this rule existed holds runs like this
    // one, which is the population the fix is for. Cutting it at the caret
    // would leave TWO runs carrying `pageNumber`, and the renderer replaces
    // each of them whole with the page's number — so one page number would
    // become two on screen. It also disagrees with the Yorkie tree, which
    // inserts the new node after the run rather than through it.
    const block = makeBlock({ text: '#abc', style: { pageNumber: true } });
    const result = applyInsertText(block, 2, 'X');

    expect(result.inlines.filter((i) => i.style.pageNumber)).toHaveLength(1);
    expect(result.inlines).toEqual([
      { text: '#abc', style: { pageNumber: true } },
      { text: 'X', style: {} },
    ]);
  });
});

it('forgets how far a script was raised once it is turned off or on', () => {
  expect(resolveScriptExclusion({ superscript: undefined })).toHaveProperty('baselineShift', undefined);
  expect(resolveScriptExclusion({ subscript: true, baselineShift: -0.1 })).toMatchObject({ baselineShift: -0.1 });
  expect(resolveScriptExclusion({ bold: true })).toEqual({ bold: true });
});
