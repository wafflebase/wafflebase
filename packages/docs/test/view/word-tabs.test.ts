// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { computeLayout, DOCS_LAYOUT_OPTIONS, type DocumentLayout } from '../../src/view/layout.js';
import { layoutForPage } from '../../src/view/header-footer-layout.js';
import { tabLeaderText } from '../../src/view/tab-leader.js';
import { findPositionAtPixel } from '../../src/view/find-position-at-pixel.js';
import { deserializeClipboard, dropPresentationFields, serializeClipboard } from '../../src/view/clipboard.js';
import { parseBlockStyleAttrs, serializeBlockStyleAttrs } from '../../src/model/crdt-attrs.js';
import { MAX_TAB_STOPS } from '../../src/model/tab-stops.js';
import { Doc } from '../../src/model/document.js';
import { MemDocStore } from '../../src/store/memory.js';
import { DEFAULT_BLOCK_STYLE, type Block, type BlockStyle } from '../../src/model/types.js';
import type { TextMeasurer } from '../../src/view/measurer.js';

const measurer: TextMeasurer = { measureWidth: (text) => text.length * 10 };

let id = 0;
const para = (text: string, style: Partial<BlockStyle> = {}): Block => ({
  id: `p${id++}`,
  type: 'paragraph',
  inlines: [{ text, style: { fontSize: 7.5 } }],
  style: { ...DEFAULT_BLOCK_STYLE, marginTop: 0, marginBottom: 0, lineHeight: 1, defaultTab: 50, wordTabs: true, ...style },
});
const layout = (blocks: Block[], width: number): DocumentLayout =>
  computeLayout(blocks, measurer, width, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS).layout;
const lines = (l: DocumentLayout) => l.blocks[0].lines.map((line) => line.runs.map((r) => [r.text, r.x]));

describe('tabs as Word lays them out', () => {
  it('moves a tab that has no stop left on its line to the next', () => {
    expect(lines(layout([para('aaaaaa\tb')], 90))).toEqual([[['aaaaaa', 0]], [['\t', 0], ['b', 50]]]);
  });

  it('ends on a line narrower than any stop', () => {
    expect(lines(layout([para('\t\ta')], 30)).flat().map(([text]) => text)).toEqual(['\t', '\t', 'a']);
  });

  it('reaches a stop inside the right indent', () => {
    const style: Partial<BlockStyle> = { marginRight: 100, tabStops: [{ pos: 300, align: 'right', leader: 'dot' }] };
    const l = layout([para('a\t12', style)], 300);
    expect(lines(l)).toEqual([[['a', 0], ['\t', 10], ['12', 280]]]);
    expect(l.blocks[0].lines[0].runs[1].tabStop).toEqual({ align: 'right', leader: 'dot' });
    expect(findPositionAtPixel(l, 283, 1)?.offset).toBe(2);
  });

  it('keeps the number of a page at its right stop', () => {
    const block = para('\t#', { tabStops: [{ pos: 200, align: 'right' }] });
    block.inlines = [{ text: '\t', style: {} }, { text: '#', style: { pageNumber: true } }];
    const { runs } = layoutForPage(layout([block], 300), 123, measurer).blocks[0].lines[0];
    expect(runs.map((r) => [r.x, r.width])).toEqual([[0, 170], [170, 30]]);
  });
});

describe('a right stop at the edge of the line', () => {
  it('keeps all words behind it, whatever their widths add up to', () => {
    for (let n = 1; n <= 200; n++) {
      const uneven: TextMeasurer = { measureWidth: (text) => Array.from(text).reduce((sum, c) => sum + (c === ' ' ? 2.1 : 7.3) + n / 97, 0) };
      const block = para('ab\t(cd ef g)', { wordTabs: undefined, tabStops: [{ pos: 300, align: 'right' }] });
      const { lines: made } = computeLayout([block], uneven, 290 + n / 7, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS).layout.blocks[0];
      expect(made.length, `width ${n}`).toBe(1);
    }
  });

  it('keeps a picture behind it too', () => {
    for (let n = 1; n <= 200; n++) {
      const uneven: TextMeasurer = { measureWidth: (text) => Array.from(text).reduce((sum, c) => sum + (c === ' ' ? 2.1 : 7.3) + n / 97, 0) };
      const block = para('', { wordTabs: undefined, tabStops: [{ pos: 300, align: 'right' }] });
      block.inlines = [{ text: 'ab\t(cd ef ', style: { fontSize: 7.5 } }, { text: '\uFFFC', style: { image: { src: 'data:,', width: 20, height: 5 } } }];
      const { lines: made } = computeLayout([block], uneven, 290 + n / 7, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS).layout.blocks[0];
      expect(made.length, `width ${n}`).toBe(1);
    }
  });
});

describe('tab leaders', () => {
  const tab = (x: number, width: number, leader = 'dot') =>
    ({ x, width, tab: true, tabStop: { align: 'left', leader } }) as never;

  it('sets the dots on a grid, so that those of all lines stand in columns', () => {
    expect(tabLeaderText(tab(12, 100), () => 5)).toEqual({ text: '.'.repeat(19), x: 15 });
    expect(tabLeaderText(tab(21, 91, 'underscore'), () => 5)).toEqual({ text: '_'.repeat(17), x: 25 });
  });

  it('draws nothing without room, and a bounded number of characters', () => {
    expect(tabLeaderText(tab(0, 4), () => 5)).toBeUndefined();
    expect(tabLeaderText(tab(0, 100), () => 0)).toBeUndefined();
    expect(tabLeaderText(tab(0, 1e5), () => 1e-3)!.text.length).toBeLessThanOrEqual(1000);
  });
});

describe('the paragraph mark', () => {
  it('adds no height next to text', () => {
    const heights = (style: Partial<BlockStyle>) => layout([para('aaa bbb', style)], 40).blocks[0].lines.map((l) => l.height);
    expect(heights({ markFontSize: 15 })).toEqual(heights({}));
  });

  it('sizes an empty line after a break', () => {
    const height = (style: Partial<BlockStyle>) => layout([para('a\n', style)], 400).blocks[0].lines[1].height;
    expect(height({ markFontSize: 3.75 })).toBeCloseTo(height({}) / 2);
  });

  it('gives way when the end of the paragraph gets another size', () => {
    const block = para('abc', { markFontSize: 40 });
    const store = new MemDocStore({ blocks: [block] });
    const doc = new Doc(store);
    const size = (from: number, to: number) => doc.applyInlineStyle(
      { anchor: { blockId: block.id, offset: from }, focus: { blockId: block.id, offset: to } }, { fontSize: 9 },
    );
    size(0, 2);
    expect(doc.document.blocks[0].style.markFontSize).toBe(40);
    size(1, 3);
    expect(doc.document.blocks[0].style.markFontSize || undefined).toBeUndefined();
  });
});

describe('storing tabs and the paragraph mark', () => {
  const style: Partial<BlockStyle> = {
    wordTabs: true, defaultTab: 53.5, markFontSize: 20,
    tabStops: [{ pos: 12.25, align: 'left' }, { pos: 600, align: 'right', leader: 'dot' }],
  };

  it('round-trips through the tree attributes', () => {
    expect(parseBlockStyleAttrs(serializeBlockStyleAttrs(style))).toMatchObject(style);
    expect(parseBlockStyleAttrs(serializeBlockStyleAttrs({ tabStops: [], markFontSize: 0 }))).toEqual(DEFAULT_BLOCK_STYLE);
  });

  it('bounds what a peer stored', () => {
    const read = parseBlockStyleAttrs({
      tabStops: `NaN left;1e9 right;-4 left;30 bogus wat;x;${'5 left;'.repeat(9999)}`, defaultTab: '0.001', markFontSize: '1e12',
    });
    expect(read.tabStops).toHaveLength(MAX_TAB_STOPS - 4);
    expect(read.tabStops!.at(-1)).toEqual({ pos: 30, align: 'left' });
    expect(read.defaultTab).toBeUndefined();
    expect(read.markFontSize).toBeLessThan(1e5);
  });

  it('survives copy and paste between documents', () => {
    const data = deserializeClipboard(serializeClipboard({ blocks: [para('a\tb', style)] }));
    dropPresentationFields(data);
    expect(data.blocks[0].style).toMatchObject(style);
  });
});
