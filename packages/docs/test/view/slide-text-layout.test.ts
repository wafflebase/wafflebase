import { describe, expect, it } from 'vitest';
import {
  computeLayout,
  DOCS_LAYOUT_OPTIONS,
  SLIDES_LAYOUT_OPTIONS,
  type LayoutLine,
  type LayoutOptions,
} from '../../src/view/layout.js';
import { computeTableLayout } from '../../src/view/table-layout.js';
import { paintLayout } from '../../src/view/paint-layout.js';
import { ptToPx } from '../../src/view/theme.js';
import {
  createBlock,
  createTableBlock,
  type Block,
  type BlockStyle,
  type Inline,
} from '../../src/model/types.js';
import { stubMeasurer } from './_stub-measurer.js';

/** 8 px per character, so a width of `8 * n` fits exactly n characters. */
const CH = 8;

function para(texts: string | string[], style: Partial<BlockStyle> = {}): Block {
  const block = createBlock('paragraph');
  const list = typeof texts === 'string' ? [texts] : texts;
  block.inlines = list.map((text, i): Inline => ({ text, style: i % 2 ? { bold: true } : {} }));
  block.style = { ...block.style, marginTop: 0, marginBottom: 0, ...style };
  return block;
}

function lines(block: Block, chars: number, opts?: LayoutOptions): LayoutLine[] {
  return computeLayout(
    [block], stubMeasurer(CH), chars * CH, undefined, undefined, undefined, undefined, opts,
  ).layout.blocks[0].lines;
}
const texts = (ls: LayoutLine[]) => ls.map((l) => l.runs.map((r) => r.text).join(''));

describe('line spacing under the font size', () => {
  const heights = (style: Partial<BlockStyle>) =>
    lines(para(['aaaa ', 'bbbb'], style), 5, SLIDES_LAYOUT_OPTIONS).map((l) => l.height / ptToPx(11));

  it('keeps an unmarked line as tall as the font, as existing decks have it', () => {
    for (const h of heights({ lineHeight: 0.9 })) expect(h).toBeCloseTo(1);
  });

  it('lets marked lines overlap, down to a tenth of the font size', () => {
    for (const h of heights({ lineHeight: 0.84, tightLines: true })) expect(h).toBeCloseTo(0.84);
    for (const h of heights({ lineHeight: 0.01, tightLines: true })) expect(h).toBeCloseTo(0.1);
  });

  it('changes nothing from the font size up', () => {
    expect(heights({ lineHeight: 1.08, tightLines: true })).toEqual(heights({ lineHeight: 1.08 }));
  });
});

describe('exact line pitch (lineHeightPt)', () => {
  it('fixes every line height and puts the baseline at 3/4, whatever the font size', () => {
    const block = para(['aaaa ', 'bbbb'], { lineHeightPt: 12 });
    block.inlines[0].style = { fontSize: 40 };
    for (const opts of [undefined, SLIDES_LAYOUT_OPTIONS, DOCS_LAYOUT_OPTIONS]) {
      const ls = lines(block, 5, opts);
      expect(ls.map((l) => [l.y, l.height, l.baseline])).toEqual([[0, 16, 12], [16, 16, 12]]);
    }
  });

  it('applies to an empty paragraph and ignores 0', () => {
    expect(lines(para('', { lineHeightPt: 30 }), 10)[0].height).toBe(40);
    expect(lines(para('a', { lineHeightPt: 0, lineHeight: 2 }), 10)[0].height)
      .toBeCloseTo(ptToPx(11) * 2);
  });

  it('applies in table cells', () => {
    const table = createTableBlock(1, 1);
    table.tableData!.rows[0].cells[0].blocks = [para('a', { lineHeightPt: 30 })];
    const cell = computeTableLayout(table.tableData!, table.id, stubMeasurer(CH), 200).cells[0][0];
    expect(cell.lines[0]).toMatchObject({ height: 40, baseline: 30 });
  });
});

describe('trailing whitespace', () => {
  it('hangs past the edge instead of wrapping the word', () => {
    expect(texts(lines(para('abc defg hi'), 8))).toEqual(['abc defg ', 'hi']);
    expect(texts(lines(para('abcdefgh   '), 8))).toEqual(['abcdefgh   ']);
  });

  it('is ignored by centre, right and justify', () => {
    expect(lines(para('abcd   ', { alignment: 'center' }), 10)[0].runs[0].x).toBe(3 * CH);
    expect(lines(para('abcd   ', { alignment: 'right' }), 10)[0].runs[0].x).toBe(6 * CH);
    const [first] = lines(para('ab cd efghij', { alignment: 'justify' }), 8);
    const last = first.runs[1];
    expect(last.x + 2 * CH).toBe(8 * CH);
  });
});

describe('where a line breaks', () => {
  it('keeps a word whole across formatting changes', () => {
    expect(texts(lines(para(['one D', 'on', 'e']), 6))).toEqual(['one ', 'Done']);
    expect(texts(lines(para(['one', ' two']), 5))).toEqual(['one ', 'two']);
  });

  it('breaks a multi-run word wider than the line anywhere', () => {
    expect(texts(lines(para(['abcd', 'efgh']), 6))).toEqual(['abcdef', 'gh']);
  });

  it('breaks after a hyphen between letters only', () => {
    expect(texts(lines(para('our top-performing'), 8))).toEqual(['our top-', 'performing'.slice(0, 8), 'ng']);
    expect(texts(lines(para('a 2020-12'), 7))).toEqual(['a ', '2020-12']);
    expect(texts(lines(para('go -flag'), 5))).toEqual(['go ', '-flag']);
  });

  it('leaves an unbroken hyphenated or Hangul word as one run', () => {
    expect(lines(para('top-most'), 20)[0].runs).toHaveLength(1);
    const [line] = lines(para('어울려요 좋아'), 20, SLIDES_LAYOUT_OPTIONS);
    expect(line.runs.map((r) => [r.text, r.x, r.width, r.charOffsets.length]))
      .toEqual([['어울려요 ', 0, 40, 5], ['좋아', 40, 16, 2]]);
  });

  it('breaks Hangul by syllable only when asked', () => {
    const block = para('색이 어울려요.');
    expect(texts(lines(block, 5, SLIDES_LAYOUT_OPTIONS))).toEqual(['색이 어울', '려요.']);
    expect(texts(lines(block, 5))).toEqual(['색이 ', '어울려요.']);
    expect(texts(lines(block, 5, DOCS_LAYOUT_OPTIONS))).toEqual(['색이 ', '어울려요.']);
  });

  it('does not protect a trailing period, but keeps Latin words and CJK punctuation', () => {
    expect(texts(lines(para('어울려요.'), 4, SLIDES_LAYOUT_OPTIONS))).toEqual(['어울려요', '.']);
    expect(texts(lines(para('가나 slide'), 6, SLIDES_LAYOUT_OPTIONS))).toEqual(['가나 ', 'slide']);
    expect(texts(lines(para('日本語です。'), 5, SLIDES_LAYOUT_OPTIONS))).toEqual(['日本語で', 'す。']);
  });

  it('does not reuse cached lines across break modes', () => {
    const block = para('색이 어울려요.');
    const m = stubMeasurer(CH);
    const { cache } = computeLayout([block], m, 5 * CH);
    const { layout } = computeLayout(
      [block], m, 5 * CH, new Set(), cache, undefined, undefined, SLIDES_LAYOUT_OPTIONS,
    );
    expect(texts(layout.blocks[0].lines)[0]).toBe('색이 어울');
  });
});

describe('list geometry', () => {
  function list(marker: Block['marker'], style: Partial<BlockStyle>, level = 1): Block {
    return { ...para('aaaa bbbb', style), type: 'list-item', listKind: 'unordered', listLevel: level, marker };
  }

  function paint(block: Block, width = 1000): { text: string; x: number }[] {
    const drawn: { text: string; x: number }[] = [];
    const ctx = new Proxy({}, {
      get: (_t, key) => key === 'fillText'
        ? (text: string, x: number) => drawn.push({ text, x })
        : () => {},
      set: () => true,
    }) as unknown as CanvasRenderingContext2D;
    paintLayout(ctx, computeLayout([block], stubMeasurer(CH), width).layout, 0, 0);
    return drawn;
  }

  it('puts an authored marker at margin + indent and all text at the margin', () => {
    const block = list({ char: '•', marginLevel: 1 }, { marginLeft: 54, textIndent: -27 });
    const drawn = paint(block, 54 + 5 * CH);
    expect(drawn.find((d) => d.text === '•')!.x).toBe(27);
    expect(drawn.filter((d) => d.text !== '•').map((d) => d.x)).toEqual([54, 54]);
  });

  it('moves one step per level once the item is indented', () => {
    const block = list({ char: '•', marginLevel: 1 }, { marginLeft: 54, textIndent: -27 }, 2);
    expect(paint(block).map((d) => d.x)).toEqual([54 + 36, 54 + 36 + 40, 27 + 36]);
  });

  it('follows centred text', () => {
    const block = list({ marginLevel: 1 }, { marginLeft: 40, textIndent: -20, alignment: 'center' });
    const drawn = paint(block, 40 + 19 * CH);
    expect(drawn[0].x).toBe(40 + 5 * CH);
    expect(drawn[2].x).toBe(20 + 5 * CH);
  });

  it('leaves a built-in list where it was', () => {
    expect(paint(list(undefined, { marginLeft: 10 }))).toEqual([
      { text: 'aaaa ', x: 82 }, { text: 'bbbb', x: 122 }, { text: '○', x: 50 },
    ]);
  });

  it('maps a Wingdings bullet to the shape it draws', () => {
    const block = list({ char: '§', fontFamily: 'Wingdings', marginLevel: 1 }, { marginLeft: 54, textIndent: -27 });
    expect(paint(block).some((d) => d.text === '▪')).toBe(true);
  });
});
