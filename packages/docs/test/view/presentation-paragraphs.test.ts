import { describe, expect, it } from 'vitest';
import {
  caretOffsetX, computeLayout, computeListCounters, SLIDES_LAYOUT_OPTIONS,
  type DocumentLayout, type LayoutOptions,
} from '../../src/view/layout.js';
import { bidiLevels } from '../../src/view/bidi-line.js';
import { findPositionAtPixel } from '../../src/view/find-position-at-pixel.js';
import { formatListNumber, normalizeListStart } from '../../src/model/list-numbering.js';
import { MAX_TAB_STOPS, readDefaultTab, readTabStops } from '../../src/model/tab-stops.js';
import { DEFAULT_BLOCK_STYLE, DEFAULT_PAGE_SETUP, type Block, type BlockMarker, type BlockStyle } from '../../src/model/types.js';
import type { PaginatedLayout } from '../../src/view/pagination.js';
import { resolvePositionPixel } from '../../src/view/peer-cursor.js';
import { computeSelectionRects } from '../../src/view/selection.js';
import type { TextMeasurer } from '../../src/view/measurer.js';

/** Every character is 10px wide, plus its letter spacing. */
const measurer: TextMeasurer = {
  measureWidth: (text, font) => text.length * (10 + (font.letterSpacing ?? 0)),
};

let id = 0;
function para(text: string, style: Partial<BlockStyle> = {}, extra: Partial<Block> = {}): Block {
  return {
    id: `p${id++}`,
    type: 'paragraph',
    inlines: [{ text, style: { fontSize: 7.5 } }],
    style: { ...DEFAULT_BLOCK_STYLE, marginTop: 0, marginBottom: 0, lineHeight: 1, ...style },
    ...extra,
  };
}

function layout(blocks: Block[], width: number, opts: LayoutOptions = {}): DocumentLayout {
  return computeLayout(blocks, measurer, width, undefined, undefined, undefined, undefined, {
    ...SLIDES_LAYOUT_OPTIONS, ...opts,
  }).layout;
}

const words = (l: DocumentLayout, block = 0, line = 0) =>
  l.blocks[block].lines[line].runs.map((r) => [r.text, (l.blocks[block].lines[line].x ?? 0) + r.x]);

describe('list numbering schemes', () => {
  it.each([
    ['alphaUcPeriod', 1, 'A.'], ['alphaLcParenR', 27, 'aa)'], ['alphaLcParenBoth', 28, '(ab)'],
    ['arabicParenR', 3, '3)'], ['arabicPlain', 3, '3'], ['romanUcPeriod', 9, 'IX.'],
    ['circleNumDbPlain', 10, '⑩'], ['circleNumDbPlain', 11, '11'], ['circleNumWdBlackPlain', 1, '❶'],
    ['arabicDbPeriod', 12, '１２．'], ['ea1ChsPeriod', 11, '十一.'], ['ea1ChsPlain', 110, '一百一十'],
    ['ea1ChtPlain', 105, '一百零五'], ['ea1JpnKorPlain', 110, '百十'], ['ea1JpnChsDbPeriod', 20, '二十．'],
    ['thaiNumPeriod', 12, '๑๒.'], ['thaiAlphaParenR', 1, 'ก)'], ['hindiNumPeriod', 3, '३.'],
    ['hebrew2Minus', 2, 'ב-'], ['arabic1Minus', 3, 'ت-'], ['arabic2Minus', 3, 'ج-'], ['bogus', 4, '4.'],
  ])('%s %i is %s', (scheme, n, label) => expect(formatListNumber(scheme, n)).toBe(label));

  it('bounds a stored start', () => {
    expect([NaN, -3, 1e12, '7', 7.9].map(normalizeListStart)).toEqual([1, 1, 32767, 1, 7]);
  });

  const item = (level: number, marker?: BlockMarker, listKind: 'ordered' | 'unordered' = 'ordered') =>
    para('x', {}, { type: 'list-item', listKind, listLevel: level, ...(marker && { marker }) });
  const labels = (blocks: Block[]) => {
    const counters = computeListCounters(blocks);
    return blocks.map((b) => counters.get(b.id));
  };

  it('continues after a deeper paragraph and restarts after a level one', () => {
    const a = { numbering: 'alphaUcPeriod' };
    expect(labels([
      item(0, a), item(1, undefined, 'unordered'), para('sub', {}, { listLevel: 1 }), item(0, a), para('x'), item(0, a),
    ])).toEqual(['A.', undefined, undefined, 'B.', undefined, 'A.']);
  });

  it('starts at startAt, and again when the scheme or start changes', () => {
    const three = { numbering: 'arabicParenR', startAt: 3 };
    expect(labels([item(0, three), item(0, three), item(0, { numbering: 'romanLcPeriod' })])).toEqual(['3)', '4)', 'i.']);
  });

  it('restarts a sublist under each parent', () => {
    const n = { numbering: 'arabicPeriod' };
    expect(labels([item(0, n), item(1, n), item(1, n), item(0, n), item(1, n)])).toEqual(['1.', '1.', '2.', '2.', '1.']);
  });

  it('leaves lists without a scheme as they were', () => {
    expect(labels([item(0), item(1), item(0), item(0, undefined, 'unordered'), item(0)]))
      .toEqual(['1.', 'a.', '2.', undefined, '1.']);
  });
});

describe('tab stops', () => {
  it('bounds what peers wrote', () => {
    expect(readTabStops('x')).toBeUndefined();
    expect(readTabStops([null, { pos: NaN }, { pos: -1 }, { pos: 9, align: 'x' }, { pos: 3, align: 'right' }]))
      .toEqual([{ pos: 3, align: 'right' }, { pos: 9, align: 'left' }]);
    expect(readTabStops(Array(999).fill({ pos: 1, align: 'left' }))).toHaveLength(MAX_TAB_STOPS);
    expect([0, -5, NaN, 1e-9, '9', 50].map(readDefaultTab)).toEqual([undefined, undefined, undefined, undefined, undefined, 50]);
  });

  it('leaves a tab a character without them', () => {
    expect(words(layout([para('ab\tcd')], 500))).toEqual([['ab\t', 0], ['cd', 30]]);
  });

  it('aligns to left, center, right and decimal stops', () => {
    const at = (align: 'left' | 'center' | 'right' | 'decimal') =>
      words(layout([para('ab\t12.5', { tabStops: [{ pos: 100, align }] })], 500));
    expect(at('left')).toEqual([['ab', 0], ['\t', 20], ['12.5', 100]]);
    expect(at('center')[2]).toEqual(['12.5', 80]);
    expect(at('right')[2]).toEqual(['12.5', 60]);
    expect(at('decimal')[2]).toEqual(['12.5', 80]);
  });

  it('falls back to default stops, and to the margin of a hanging paragraph', () => {
    expect(words(layout([para('a\tb\tc', { defaultTab: 50 })], 500)).map(([, x]) => x)).toEqual([0, 10, 50, 60, 100]);
    expect(words(layout([para('a\tb', { defaultTab: 96, marginLeft: 40, textIndent: -40 })], 500)).at(-1)).toEqual(['b', 40]);
  });

  it('keeps a tab past the edge on its line and wraps the text after it', () => {
    const l = layout([para('ab\tcd', { tabStops: [{ pos: 400, align: 'left' }] })], 100);
    expect(l.blocks[0].lines.map((line) => line.runs.map((r) => r.text))).toEqual([['ab', '\t'], ['cd']]);
    expect(l.blocks[0].lines[0].width).toBe(100);
  });

  it('puts the caret and clicks on either side of a tab', () => {
    const l = layout([para('ab\tcd', { tabStops: [{ pos: 100, align: 'left' }] })], 500);
    const tab = l.blocks[0].lines[0].runs[1];
    expect(caretOffsetX(tab, 1, measurer)).toBe(80);
    expect(findPositionAtPixel(l, 30, 1)?.offset).toBe(2);
    expect(findPositionAtPixel(l, 90, 1)?.offset).toBe(3);
  });

  it('justifies only the text after the last tab', () => {
    const l = layout([para('a\tbb cc dddddd', { alignment: 'justify', tabStops: [{ pos: 40, align: 'left' }] })], 105);
    expect(words(l).map(([, x]) => x)).toEqual([0, 10, 40, 85]);
  });
});

describe('distributed text', () => {
  it('spreads the characters of every line to both edges', () => {
    const l = layout([para('abcde', { alignment: 'justify', justifyKind: 'distribute' })], 90);
    const [run] = l.blocks[0].lines[0].runs;
    expect(run.charOffsets).toEqual([20, 40, 60, 80, 90]);
    expect(run.inline.style.letterSpacing).toBeCloseTo(7.5);
    expect(l.blocks[0].block.inlines[0].style.letterSpacing).toBeUndefined();
  });

  it('leaves the last line of Thai distribution alone', () => {
    const l = layout([para('abcde', { alignment: 'justify', justifyKind: 'thai' })], 90);
    expect(l.blocks[0].lines[0].runs[0].width).toBe(50);
  });
});

describe('right-to-left paragraphs', () => {
  it('orders words from the right and keeps Latin phrases together', () => {
    const l = layout([para('אב ab cd גד', { rtl: true, alignment: 'right' })], 200);
    expect(words(l)).toEqual([['אב ', 170], ['ab ', 120], ['cd', 150], [' ', 110], ['גד', 90]]);
  });

  it('mirrors the indent, the empty line and the marker', () => {
    const style = { rtl: true, alignment: 'right' as const, marginLeft: 40, textIndent: -20 };
    const extra = { type: 'list-item' as const, listKind: 'unordered' as const, listLevel: 0, marker: { marginLevel: 0 } };
    const [full, empty] = layout([para('אב', style, extra), para('', style, extra)], 200).blocks;
    expect(full.lines[0].runs[0].x).toBe(140);
    expect(full.lines[0].markerRight).toBe(180);
    expect((empty.lines[0].x ?? 0) + (empty.lines[0].markerRight ?? 0)).toBe(180);
    expect((empty.lines[0].x ?? 0) + 40).toBe(160);
  });

  it('puts clicks and the caret on the reading side', () => {
    const l = layout([para('אבג', { rtl: true, alignment: 'right' })], 100);
    const [run] = l.blocks[0].lines[0].runs;
    expect([0, 1, 3].map((o) => run.x + caretOffsetX(run, o, measurer))).toEqual([100, 90, 70]);
    expect([99, 88, 71, 5].map((x) => findPositionAtPixel(l, x, 1)?.offset)).toEqual([0, 1, 3, 3]);
  });
});

describe('distributed marks', () => {
  it('gives a mark the space of its letter, as canvas letter spacing does', () => {
    const l = layout([para('\u0e17\u0e35\u0e48\u0e19', { alignment: 'justify', justifyKind: 'distribute' })], 100);
    const [run] = l.blocks[0].lines[0].runs;
    // Two letters, 60px to spread: all of it after the first one's marks.
    expect(run.charOffsets).toEqual([70, 80, 90, 100]);
    expect(run.width).toBe(100);
  });

  it('leaves the measured widths of a word alone', () => {
    const block = () => para('ab cd', { alignment: 'justify', justifyKind: 'distribute' });
    expect(words(layout([block(), block()], 100))).toEqual(words(layout([block(), block()], 100)));
    const l = layout([block(), para('ab cd')], 100);
    expect(l.blocks[1].lines[0].runs[0].charOffsets).toEqual([10, 20, 30]);
  });
});

describe('bidirectional text', () => {
  /** The characters as drawn, left to right. */
  const drawn = (l: DocumentLayout, line = 0) =>
    l.blocks[0].lines[line].runs
      .flatMap((r) => [...r.text].map((char, i) => ({ char, x: r.x + caretOffsetX(r, r.rtl ? i + 1 : i, measurer) })))
      .sort((a, b) => a.x - b.x)
      .map((c) => c.char)
      .join('');

  it.each([
    ['ab אבג דה cd', false, 'ab הד גבא cd'],
    ['ab אב 12 גד cd', false, 'ab דג 12 בא cd'],
    ['ab (אב) cd', false, 'ab (בא) cd'],
    ['אב ab 12 cd גד', true, 'דג ab 12 cd בא'],
    ['אב 1,250.5% גד', true, 'דג 1,250.5% בא'],
    ['אב (ab) גד', true, 'דג )ab( בא'],
    ['HTML-אב x', false, 'HTML-בא x'],
    ['ab אב!', false, 'ab בא!'],
    ['ab 12', false, 'ab 12'],
  ])('%s, right to left: %s', (text, rtl, visual) => {
    expect(drawn(layout([para(text, { rtl, alignment: rtl ? 'right' : 'left' })], 400))).toBe(visual);
  });

  it('resolves marks, Arabic digits and unmatched brackets', () => {
    const levels = (text: string, rtl = false) => [...(bidiLevels(text, rtl) ?? [])].join('');
    expect(levels('abc')).toBe('');
    expect(levels('a\u0628\u064e 1')).toBe('01112');
    expect(levels('\u05d0-1', true)).toBe('112');
    expect(levels('a(\u05d0')).toBe('001');
    expect(() => levels('('.repeat(1000) + '\u05d0' + ')'.repeat(1000))).not.toThrow();
  });

  it('is off unless the host asks for it', () => {
    const block = para('ab אב גד');
    const docs = computeLayout([block], measurer, 400).layout;
    expect(words(docs)).toEqual([['ab ', 0], ['אב ', 30], ['גד', 60]]);
    expect(docs.blocks[0].lines[0].bidi).toBeUndefined();
    expect(words(layout([block], 400))).toEqual([['ab ', 0], ['אב ', 50], ['גד', 30]]);
  });

  it('keeps space at a wrap on the paragraph side, and spreads justified words', () => {
    const l = layout([para('אב גד הו זח', { alignment: 'justify' })], 90);
    expect(words(l)).toEqual([['אב ', 60], ['גד ', 25], ['הו', 0], [' ', 90]]);
    const wide = layout([para('אב גד הו זחטיכל', { alignment: 'justify' })], 100);
    expect(drawn(wide)).toBe('וה דג בא ');
    expect(Math.max(...wide.blocks[0].lines[0].runs.map((r) => (r.text === ' ' ? 0 : r.x + r.width)))).toBe(100);
  });

  it('puts a decimal point on its stop from either side', () => {
    const style = { tabStops: [{ pos: 100, align: 'decimal' as const }] };
    const point = (block: Block) => {
      const run = layout([block], 200).blocks[0].lines[0].runs.find((r) => r.text.includes('.'))!;
      return run.x + run.text.indexOf('.') * 10;
    };
    expect(point(para('ab\t1.25', style))).toBe(100);
    expect(point(para('ab\tאב 1.25', style))).toBe(100);
    // Measured from the right edge: the point ends at 200 - 100.
    expect(point(para('אב\t1.25', { ...style, rtl: true, alignment: 'right' }))).toBe(90);
  });

  it('keeps a tab between the texts it separates', () => {
    const l = layout([para('אב\tגד', { tabStops: [{ pos: 100, align: 'left' }] })], 200);
    expect(words(l)).toEqual([['אב', 0], ['\t', 20], ['גד', 100]]);
  });

  it('gives a click the character under it on both sides of a change', () => {
    // ab_ | cba | _de : the phrase is drawn at 30–60.
    const l = layout([para('ab אבג de')], 200);
    const at = (x: number) => findPositionAtPixel(l, x, 1);
    expect(at(58)).toMatchObject({ offset: 3, lineAffinity: 'forward' });
    expect(at(28)).toMatchObject({ offset: 3, lineAffinity: 'backward' });
    expect(at(32)).toMatchObject({ offset: 6, lineAffinity: 'backward' });
    expect(at(62)).toMatchObject({ offset: 6, lineAffinity: 'forward' });
    expect(at(48)).toMatchObject({ offset: 4 });
  });

  it('draws the caret where it was clicked and selects what is under it', () => {
    const block = para('ab אבג de');
    const l = layout([block], 200);
    const page = {
      pages: [{ pageIndex: 0, width: 200, height: 100, lines: [{ blockIndex: 0, lineIndex: 0, line: l.blocks[0].lines[0], x: 0, y: 0 }] }],
      pageSetup: { ...DEFAULT_PAGE_SETUP, margins: { top: 0, bottom: 0, left: 0, right: 0 } },
    } as unknown as PaginatedLayout;
    const caret = (offset: number, lineAffinity: 'forward' | 'backward') =>
      resolvePositionPixel({ blockId: block.id, offset }, lineAffinity, page, l, measurer, 0)!.x;
    const origin = caret(0, 'backward');
    expect([caret(3, 'forward'), caret(3, 'backward'), caret(6, 'backward'), caret(6, 'forward')].map((x) => x - origin))
      .toEqual([60, 30, 30, 60]);
    const rects = computeSelectionRects(
      { anchor: { blockId: block.id, offset: 1 }, focus: { blockId: block.id, offset: 4 } }, page, l, measurer, 0,
    );
    expect(rects.map((r) => [r.x - origin, r.width])).toEqual([[10, 20], [50, 10]]);
  });
});

describe('columns and centred text', () => {
  const blocks = () => ['a', 'b', 'c', 'd', 'e'].map((t) => para(t));

  it('fills each column to the height, the last one past it', () => {
    const l = layout(blocks(), 220, { columns: { count: 2, gap: 20, height: 20 } });
    expect(l.blocks.map((b) => [b.lines[0].x, b.y])).toEqual([[0, 0], [0, 10], [120, 0], [120, 10], [120, 20]]);
    expect(l.totalHeight).toBe(30);
    expect(findPositionAtPixel(l, 125, 11)?.blockId).toBe(l.blocks[3].block.id);
  });

  it('starts right-to-left columns on the right', () => {
    const l = layout(blocks(), 220, { columns: { count: 2, gap: 20, height: 20, rtl: true } });
    expect(l.blocks.map((b) => b.lines[0].x)).toEqual([120, 120, 0, 0, 0]);
  });

  it('puts a line taller than the column in it rather than looping', () => {
    const l = layout(blocks(), 220, { columns: { count: 16, gap: 1e6, height: 0 } });
    expect(l.blocks.map((b) => b.lines[0].column)).toEqual([0, 1, 2, 3, 4]);
  });

  it('centres the text as one box, lines keeping their alignment', () => {
    const l = layout([para('aaaa'), para('bb'), para('cc', { alignment: 'center' })], 100, { centerText: true });
    expect([0, 1, 2].map((b) => words(l, b)[0][1])).toEqual([30, 30, 40]);
  });

  it('does not write into the layout cache', () => {
    const source = blocks();
    const opts = { ...SLIDES_LAYOUT_OPTIONS, columns: { count: 2, gap: 20, height: 20 } };
    const first = computeLayout(source, measurer, 220, undefined, undefined, undefined, undefined, opts);
    const again = computeLayout(source, measurer, 220, new Set(), first.cache, undefined, undefined, opts);
    expect(again.layout.blocks.map((b) => [b.lines[0].x, b.y])).toEqual(first.layout.blocks.map((b) => [b.lines[0].x, b.y]));
  });
});
