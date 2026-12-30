import { describe, expect, it } from 'vitest';
import { createBlock, type Block, type InlineStyle } from '../../src/model/types.js';
import { parseBlockStyleAttrs, serializeBlockStyleAttrs } from '../../src/model/crdt-attrs.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { paginateLayout } from '../../src/view/pagination.js';
import { stubMeasurer } from './_stub-measurer.js';

const HANGUL = { hangulWidths: true, spacingOverflow: true };
/** 15 pt text, 20 px high. */
const para = (text: string, style: Partial<Block['style']> = {}, inline: InlineStyle = {}): Block => ({
  ...createBlock('paragraph'),
  inlines: [{ text, style: { fontSize: 15, ...inline } }],
  style: { ...createBlock('paragraph').style, lineHeight: 2, marginTop: 0, marginBottom: 0,
    authoredLineHeight: true, authoredMarginTop: true, authoredMarginBottom: true, ...HANGUL, ...style },
});
const lay = (blocks: Block[]) => computeLayout(
  blocks, stubMeasurer(10), 400, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS,
).layout;
const paged = (blocks: Block[], height: number) => paginateLayout(lay(blocks), {
  paperSize: { name: 'x', width: 400, height: height + 60 }, orientation: 'portrait',
  margins: { top: 0, right: 0, bottom: 60, left: 0 },
}).pages.map((page) => page.lines.map((line) => [line.blockIndex, Math.round(line.y)]));
const pitch = lay([para('a')]).blocks[0].lines[0].height;

describe('pages of Hangul', () => {
  it('fit a line by its text, not by the gap below, nor by a pitch closer than the text', () => {
    expect(paged([para('a'), para('b')], pitch + 20.5)).toHaveLength(1);
    expect(paged([para('a'), para('b')], pitch + 19)).toHaveLength(2);
    // Lines 5 px apart are still 20 px high.
    const close = { lineHeightPt: 3.75 };
    expect(paged([para('a', close), para('b', close)], 24)).toHaveLength(2);
    expect(paged([para('a', close), para('b', close)], 25.5)).toHaveLength(1);
  });

  it('end above a line that fits to the unit, on the A4 of Hangul', () => {
    expect(paged([para('a'), para('b')], pitch + 20)).toHaveLength(2);
    expect(paged([para('a'), para('b')], pitch + 20.1)).toHaveLength(1);
    // That A4 is 1122.5 px high, and ours 1123.
    const a4 = (room: number, style = {}) => paginateLayout(lay([para('a', style), para('b', style)]), {
      paperSize: { name: 'A4', width: 794, height: 1123 }, orientation: 'portrait',
      margins: { top: 0, right: 0, bottom: 84188 / 75 - pitch - 20 - room, left: 0 },
    }).pages.length;
    expect(a4(-0.2)).toBe(2);
    expect(a4(0.1)).toBe(1);
    // A picture may stand at the very end.
    const picture: Block = { ...para(''), inlines: [{ text: '\ufffc', style: { image: { src: 'x', width: 50, height: 40 } } }] };
    const [{ height }] = lay([picture]).blocks[0].lines;
    expect(paged([para('a'), picture], pitch + height)).toHaveLength(1);
    // Other documents have all of the page.
    const own = { hangulWidths: undefined, spacingOverflow: undefined };
    expect(paged([para('a', own), para('b', own)], 2 * pitch)).toHaveLength(1);
  });

  it('keep what belongs together there as well', () => {
    const pages = (...blocks: Block[]) => paged(blocks, 2 * pitch + 20.02).map((page) => page.map(([block]) => block));
    expect(pages(para('a'), para('b', { keepNext: true }), para('c'))).toEqual([[0], [1, 2]]);
    expect(pages(para('a'), para('b\nc', { widowControl: true }))).toEqual([[0], [1, 1]]);
    expect(pages(para('a'), para('b'), para('', { hideAtPageTop: true }), para('c'))).toEqual([[0, 1, 2], [3]]);
    // No page holds these two paragraphs, so only the lines of the first stay together.
    expect(pages(para('a'), para('b\nc', { keepNext: true, widowControl: true }), para('d', { marginTop: 30 }))).toEqual([[0], [1, 1], [2]]);
  });

  it('keep the space before a paragraph at the top', () => {
    const blocks = (style = {}) => [para('a', style), para('b', { marginTop: 12, ...style })];
    expect(paged(blocks(), 25)).toEqual([[[0, 0]], [[1, 12]]]);
    expect(paged(blocks({ spacingOverflow: false }), pitch + 5)).toEqual([[[0, 0]], [[1, 0]]]);
  });

  it('do not start with an empty line where the paragraph says so, for two of them', () => {
    const empty = () => para('', { hideAtPageTop: true });
    const y = Math.round(pitch);
    expect(paged([para('a'), empty(), empty(), para('b')], pitch + 5)).toEqual([[[0, 0], [1, y], [2, y]], [[3, 0]]]);
    const blocksOf = (blocks: Block[]) => paged(blocks, pitch + 5).map((page) => page.map(([block]) => block));
    // The second goes with the first, though it would fit where that did not.
    const low = para('', { hideAtPageTop: true }, { fontSize: 3 });
    expect(blocksOf([para('a'), empty(), low, para('b')])).toEqual([[0, 1, 2], [3]]);
    expect(blocksOf([para('a'), empty(), empty(), empty()])).toEqual([[0, 1, 2], [3]]);
    expect(blocksOf([para('a'), para(''), para('')])).toEqual([[0], [1], [2]]);
    // With text on it, it is a line as any other.
    expect(paged([para('a'), para('b', { hideAtPageTop: true })], pitch + 5)).toHaveLength(2);
    expect(parseBlockStyleAttrs(serializeBlockStyleAttrs(empty().style))).toMatchObject({ hideAtPageTop: true });
  });
});

describe('the paragraph mark of Hangul', () => {
  const heights = (style: Partial<Block['style']>) => lay([para('a\nb', style)]).blocks[0].lines.map((l) => l.height);

  it('makes the last line as high as itself when larger than the text', () => {
    const [first, last] = heights({ markFontSize: 30 });
    expect(first).toBeCloseTo(pitch);
    expect(last).toBeGreaterThan(pitch * 1.5);
    const others = heights({ markFontSize: 30, hangulWidths: undefined });
    expect(others[1]).toBeCloseTo(others[0]);
  });
});

it('puts the gap of the text below a picture in Hangul, however high the picture', () => {
  const picture = (style: Partial<Block['style']> = {}) => lay([
    para('\uFFFC', style, { image: { src: 'a', width: 100, height: 200 } }),
  ]).blocks[0].lines[0].height;
  expect(picture()).toBeCloseTo(200 + pitch - 20);
  expect(picture({ lineHeightPt: 12 })).toBeCloseTo(196);
});

describe('a justified line of Hangul', () => {
  it('is spread when it wraps, not when it ends in a line break', () => {
    const lines = (style: Partial<Block['style']>) => lay([para('aa bb\ncc', { alignment: 'justify', ...style })]).blocks[0].lines;
    const start = (style: Partial<Block['style']>) => lines(style)[0].runs.find((run) => run.text.includes('bb'))!.x;
    expect(start({})).toBeLessThan(60);
    expect(start({ hangulWidths: undefined })).toBeGreaterThan(100);
  });
});
