import { describe, expect, it } from 'vitest';
import { blockTextIndents, listMarkerX, withListIndentSteps } from '../../src/model/list-geometry.js';
import { DEFAULT_BLOCK_STYLE, type Block } from '../../src/model/types.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS, SLIDES_LAYOUT_OPTIONS, type LayoutOptions } from '../../src/view/layout.js';
import type { TextMeasurer } from '../../src/view/measurer.js';

const PX_PER_PT = 96 / 72;
const measurer: TextMeasurer = { measureWidth: (text, font) => text.length * font.size * 0.5 };

let id = 0;
function item(fontSize: number | undefined, listLevel = 0, extra: Partial<Block> = {}): Block {
  return {
    id: `b${id++}`,
    type: 'list-item',
    listKind: 'unordered',
    listLevel,
    inlines: [{ text: 'ab cd ef', style: fontSize === undefined ? {} : { fontSize } }],
    style: { ...DEFAULT_BLOCK_STYLE },
    ...extra,
  };
}
const place = (block: Block) => ({ marker: listMarkerX(block), text: blockTextIndents(block).marginLeft });
const lay = (blocks: Block[], opts: LayoutOptions, width = 2000) =>
  computeLayout(blocks, measurer, width, undefined, undefined, undefined, undefined, opts).layout.blocks;
const slide = (...blocks: Block[]) => lay(blocks, SLIDES_LAYOUT_OPTIONS).map((lb) => {
  const at = place(lb.block);
  expect(lb.lines[0].runs[0].x).toBeCloseTo(at.text);
  return at;
});

describe('the built-in list indent', () => {
  it('stays at 36px a level in Docs, whatever the size', () => {
    for (const pt of [undefined, 11, 18, 44]) {
      for (const level of [0, 1, 2]) {
        const [lb] = lay([item(pt, level)], DOCS_LAYOUT_OPTIONS);
        expect(place(lb.block)).toEqual({ marker: 36 * level + 14, text: 36 * (level + 1) });
        expect(lb.lines[0].runs[0].x).toBe(36 * (level + 1));
      }
    }
  });

  it('keeps a full-width bullet and a two-digit number clear of the text of a slide', () => {
    for (const pt of [11, 18, 27, 44, 96]) {
      for (const level of [0, 1, 2]) {
        const [{ marker, text }] = slide(item(pt, level));
        // "10." is 1.39 em wide in Arial.
        expect(text - marker).toBeGreaterThan(1.39 * pt * PX_PER_PT);
      }
    }
  });

  it('is never less than 36px', () => {
    expect(slide(item(6))).toEqual([{ marker: 14, text: 36 }]);
  });

  it('keeps smaller nested items inside their parent', () => {
    const [a, b, c] = slide(item(27), item(18, 1), item(12, 2));
    expect(b.marker).toBeGreaterThan(a.text);
    expect(c.marker).toBeGreaterThan(b.text);
  });

  it('lines up items of one level, whatever their sizes', () => {
    const [a, b, c] = slide(item(18), item(44), item(27));
    expect(a).toEqual(b);
    expect(c).toEqual(b);
  });

  it('starts over after a paragraph', () => {
    const paragraph = item(11, 0, { type: 'paragraph', listKind: undefined });
    const blocks = lay([item(44), paragraph, item(18)], SLIDES_LAYOUT_OPTIONS);
    expect(place(blocks[2].block)).toEqual(slide(item(18))[0]);
  });

  it('follows the size of the marker when it has its own', () => {
    expect(slide(item(12, 0, { marker: { fontSize: 44 } }))).toEqual(slide(item(44)));
  });

  it('stays finite for a stored size that is not', () => {
    for (const fontSize of [Infinity, NaN, 1e300, 'large' as unknown as number]) {
      const [stepped] = withListIndentSteps([item(fontSize)]);
      expect(Number.isFinite(place(stepped).text)).toBe(true);
    }
  });

  it('leaves authored margins alone, and out of the list beside them', () => {
    const authored = (level: number) => item(44, level, {
      marker: { marginLevel: 0 }, style: { ...DEFAULT_BLOCK_STYLE, marginLeft: 60, textIndent: -50 },
    });
    const blocks = lay([authored(0), authored(1), item(18)], SLIDES_LAYOUT_OPTIONS).map((lb) => place(lb.block));
    expect(blocks.slice(0, 2).map((at) => at.text)).toEqual([60, 96]);
    expect(blocks[2]).toEqual(slide(item(18))[0]);
  });

  it('starts every wrapped line of an item at the same place', () => {
    const [{ block, lines }] = lay([item(44, 1)], SLIDES_LAYOUT_OPTIONS, 400);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line.runs[0].x).toBeCloseTo(place(block).text);
  });

  it('moves the unchanged items of a list when another one grows', () => {
    const [a, b] = [item(18), item(18)];
    const run = (blocks: Block[], dirty?: Set<string>, cache?: ReturnType<typeof computeLayout>['cache']) =>
      computeLayout(blocks, measurer, 2000, dirty, cache, undefined, undefined, SLIDES_LAYOUT_OPTIONS);
    const { cache } = run([a, b]);
    const grown = { ...b, inlines: [{ text: 'ab', style: { fontSize: 44 } }] };
    const [first, second] = run([a, grown], new Set([b.id]), cache).layout.blocks;
    const { text } = slide(item(44))[0];
    expect([first, second].map((lb) => Math.round(lb.lines[0].runs[0].x))).toEqual([Math.round(text), Math.round(text)]);
  });

  it('is not part of what is stored', () => {
    const block = item(44);
    const [stepped] = withListIndentSteps([block]);
    expect(stepped).not.toBe(block);
    expect(JSON.stringify(stepped)).toBe(JSON.stringify(block));
  });
});
