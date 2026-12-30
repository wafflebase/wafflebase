import { describe, expect, it } from 'vitest';
import { createBlock, createTableBlock, type Block } from '../../src/model/types.js';
import { parseBlockStyleAttrs, serializeBlockStyleAttrs } from '../../src/model/crdt-attrs.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { paginateLayout } from '../../src/view/pagination.js';
import { capIndents } from '../../src/view/reflow.js';
import { findRowSplitHeight } from '../../src/view/table-layout.js';
import { deserializeClipboard } from '../../src/view/clipboard.js';
import { buildParagraphPropertiesXml } from '../../src/export/docx-style-map.js';
import { stubMeasurer } from './_stub-measurer.js';

/** 10 px a character, 20 px a line. */
const para = (text: string, style: Partial<Block['style']> = {}): Block => ({
  ...createBlock('paragraph'),
  inlines: [{ text, style: {} }],
  style: { ...createBlock('paragraph').style, lineHeightPt: 15, marginTop: 0, marginBottom: 0,
    authoredMarginTop: true, authoredMarginBottom: true, ...style },
});
const lay = (blocks: Block[], width = 100) => computeLayout(
  blocks, stubMeasurer(10), width, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS,
).layout;
const texts = (block: Block) => lay([block]).blocks[0].lines.map((l) => l.runs.map((r) => r.text).join('').trim());

describe('right indent', () => {
  it('narrows every line, and what it is aligned within', () => {
    expect(texts(para('aaaa bbbb cccc'))).toEqual(['aaaa bbbb', 'cccc']);
    expect(texts(para('aaaa bbbb cccc', { marginRight: 40 }))).toEqual(['aaaa', 'bbbb', 'cccc']);
    expect(texts(para('aaaa bbbb cccc', { marginRight: -50 }))).toEqual(['aaaa bbbb cccc']);
    const [line] = lay([para('aaaa', { marginRight: 40, alignment: 'right' })]).blocks[0].lines;
    expect(line.runs[0].x).toBe(20);
  });

  it('takes no more of a reflowed column than the left one', () => {
    expect(capIndents([para('a', { marginRight: 90 })], 100)[0].style.marginRight).toBe(30);
    expect(capIndents([para('a', { marginRight: -90 })], 100)[0].style.marginRight).toBe(0);
    expect(capIndents([para('a', { marginLeft: -40 })], 100)[0].style.marginLeft).toBe(0);
  });
});

it('breaks inside a Hangul word only where the paragraph says so', () => {
  const text = '\uAC00\uB098\uB2E4\uB77C\uB9C8\uBC14 \uAC00\uB098\uB2E4\uB77C\uB9C8\uBC14';
  expect(texts(para(text)).map((t) => t.length)).toEqual([6, 6]);
  expect(texts(para(text, { breakCjk: true }))[0].length).toBeGreaterThan(6);
});

describe('paragraphs kept together', () => {
  const setup = {
    paperSize: { name: 'x', width: 100, height: 100 }, orientation: 'portrait' as const,
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
  };
  /** Lines of each block per page, on pages of five lines. */
  const pages = (blocks: Block[]) => paginateLayout(lay(blocks), setup).pages.map(
    (page) => page.lines.reduce<Record<number, number>>((n, l) => ({ ...n, [l.blockIndex]: (n[l.blockIndex] ?? 0) + 1 }), {}),
  );
  const lines = (n: number, style = {}) => para(Array(n).fill('a').join('\n'), style);

  it('leaves no single line at either end of a page', () => {
    const on = { widowControl: true };
    expect(pages([lines(4), lines(4)])).toEqual([{ 0: 4, 1: 1 }, { 1: 3 }]);
    expect(pages([lines(4), lines(4, on)])).toEqual([{ 0: 4 }, { 1: 4 }]);
    expect(pages([lines(2), lines(4, on)])).toEqual([{ 0: 2, 1: 2 }, { 1: 2 }]);
    expect(pages([lines(3), lines(3, on)])).toEqual([{ 0: 3 }, { 1: 3 }]);
    expect(pages([lines(11, on)])).toEqual([{ 0: 5 }, { 0: 4 }, { 0: 2 }]);
  });

  it('keeps a paragraph whole, and with the next one', () => {
    expect(pages([lines(3), lines(4, { keepLines: true })])).toEqual([{ 0: 3 }, { 1: 4 }]);
    expect(pages([lines(7, { keepLines: true })])).toEqual([{ 0: 5 }, { 0: 2 }]);
    expect(pages([lines(4), lines(1, { keepNext: true }), lines(1)])).toEqual([{ 0: 4 }, { 1: 1, 2: 1 }]);
    expect(pages([lines(4), lines(1, { keepNext: true })])).toEqual([{ 0: 4, 1: 1 }]);
    // Of more than a page of them, only the last pageful can stay together.
    const many = Array.from({ length: 7 }, () => lines(1, { keepNext: true }));
    expect(pages([lines(2), ...many]).map((page) => Object.keys(page).length)).toEqual([3, 5]);
  });

  it('lets the space under the last line go over the end where the paragraph says so', () => {
    // Lines of 30 px each, about half of it space: 90 px, then text that ends within the 100.
    const spaced = (n: number, style = {}) => {
      const block = lines(n, { lineHeightPt: 0, lineHeight: 2, authoredLineHeight: true, ...style });
      block.inlines[0].style = { fontSize: 9.75 };
      return block;
    };
    const on = { spacingOverflow: true };
    const [first] = lay([spaced(1)]).blocks[0].lines;
    expect(3 * first.height).toBeLessThan(100);
    expect(3 * first.height + first.textHeight!).toBeGreaterThan(100);
    const pitch = { ...setup, paperSize: { ...setup.paperSize, height: 3 * first.height + first.textHeight! + 1 } };
    const split = (blocks: Block[]) => paginateLayout(lay(blocks), pitch).pages.map((page) => page.lines.length);
    expect(split([spaced(5)])).toEqual([3, 2]);
    expect(split([spaced(5, on)])).toEqual([4, 1]);
    // Also where lines are kept together, and never the least height a line is given.
    expect(split([spaced(2), spaced(2, { ...on, keepLines: true })])).toEqual([4]);
    expect(split([spaced(5, { ...on, minLineHeightPt: first.height * 0.75 })])).toEqual([3, 2]);
  });

  it('takes the end of a long paragraph along with the next one', () => {
    const next = { keepNext: true };
    expect(pages([lines(1), lines(4, next), lines(1)])).toEqual([{ 0: 1, 1: 3 }, { 1: 1, 2: 1 }]);
    expect(pages([lines(1), lines(4, { ...next, widowControl: true }), lines(1)])).toEqual([{ 0: 1, 1: 2 }, { 1: 2, 2: 1 }]);
    expect(pages([lines(1), lines(4, { ...next, keepLines: true }), lines(1)])).toEqual([{ 0: 1 }, { 1: 4, 2: 1 }]);
    expect(pages([lines(5, next), lines(1)])).toEqual([{ 0: 4 }, { 0: 1, 1: 1 }]);
    expect(pages([lines(4, next), lines(1)])).toEqual([{ 0: 4, 1: 1 }]);
  });

  it('leaves room for as much of a table as must stay whole', () => {
    const table = createTableBlock(1, 1);
    const cell = table.tableData!.rows[0].cells[0];
    cell.style = { padding: 0, paddingY: 0 };
    cell.blocks = [lines(2, { widowControl: true })];
    expect(pages([lines(3), lines(1, { keepNext: true }), table])).toEqual([{ 0: 3 }, { 1: 1, 2: 1 }]);
  });

  it('does not follow a long chain once per paragraph of it', () => {
    // On one endless page, or in lines of next to no height, the height of the
    // page never ends the walk.
    const layout = lay([para('a', { keepNext: true })]);
    let reads = 0;
    const one = layout.blocks[0];
    const block = { ...one.block, get style() { reads++; return { ...one.block.style, keepNext: true }; } };
    const line = { ...one.lines[0], height: 0.001 };
    const blocks = Array.from({ length: 3000 }, () => ({ ...one, block, lines: [line] }));
    for (const continuous of [false, true]) {
      reads = 0;
      paginateLayout({ ...layout, blocks }, setup, { continuous });
      expect(reads).toBeLessThan(3000 * 1000);
    }
  });

  it('does not end a page on one line of a cell either', () => {
    const table = createTableBlock(1, 1);
    const cell = table.tableData!.rows[0].cells[0];
    cell.style = { padding: 0, paddingY: 0 };
    const split = (n: number, height: number, style = {}) => {
      cell.blocks = [lines(n, style)];
      return findRowSplitHeight(lay([table]).blocks[0].layoutTable!, 0, height, table.tableData);
    };
    expect(split(2, 30)).toBe(20);
    expect(split(2, 30, { widowControl: true })).toBe(0);
    expect(split(5, 85, { widowControl: true })).toBe(60);
    expect(split(5, 85, { keepLines: true })).toBe(0);
  });
});

describe('storing them', () => {
  const style = { marginRight: -12, breakCjk: true, spacingOverflow: true, widowControl: true, keepNext: true, keepLines: true };

  it('survives the tree attributes, the clipboard and DOCX', () => {
    const block = para('a', style);
    expect(parseBlockStyleAttrs(serializeBlockStyleAttrs(block.style))).toEqual(block.style);
    const pasted = deserializeClipboard(JSON.stringify({ version: 1, blocks: [{ ...block, style: { ...block.style, keepNext: 'x' } }] }));
    expect(pasted.blocks[0].style).toMatchObject({ marginRight: -12, breakCjk: true, widowControl: true, keepLines: true });
    expect(pasted.blocks[0].style).not.toHaveProperty('keepNext');
    const xml = buildParagraphPropertiesXml(block.style);
    expect(xml).toContain('<w:keepNext/><w:keepLines/><w:widowControl/><w:wordWrap w:val="0"/>');
    expect(xml).toContain('w:right="-180"');
  });
});
