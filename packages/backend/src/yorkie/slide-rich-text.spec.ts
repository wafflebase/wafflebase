import { DEFAULT_BLOCK_STYLE } from '@wafflebase/docs';
import type { Block, InlineStyle } from '@wafflebase/docs';
import { slideMarkdownToBlocks, type SlideTextBase } from './slide-rich-text';

const base: SlideTextBase = {
  inline: { fontSize: 27, color: { kind: 'role', role: 'text' } },
  block: { ...DEFAULT_BLOCK_STYLE, alignment: 'center', lineHeight: 1.5 },
};

const md = (src: string): Block[] => slideMarkdownToBlocks(src, base);
const texts = (blocks: Block[]): string[] =>
  blocks.map((b) => b.inlines.map((i) => i.text).join(''));

/** The runs of a one-paragraph source, with the base style factored out. */
function runs(src: string): Array<{ text: string; style: InlineStyle }> {
  const [b] = md(src);
  return b.inlines.map(({ text, style }) => {
    const own: Record<string, unknown> = { ...style };
    for (const key of Object.keys(base.inline)) {
      const k = key as keyof InlineStyle;
      if (style[k] === base.inline[k]) delete own[key];
    }
    return { text, style: own as InlineStyle };
  });
}

describe('slideMarkdownToBlocks', () => {
  it('starts every block from the base style; blank lines only separate', () => {
    const blocks = md('First\n\n\nSecond');
    expect(texts(blocks)).toEqual(['First', 'Second']);
    expect(blocks.every((b) => b.type === 'paragraph')).toBe(true);
    expect(blocks[0].style.alignment).toBe('center');
    expect(blocks[0].style.lineHeight).toBe(1.5);
    expect(blocks[0].inlines[0].style).toEqual(base.inline);
  });

  it('makes each line of a paragraph its own paragraph', () => {
    const blocks = md('Line one\nLine **two**');
    expect(texts(blocks)).toEqual(['Line one', 'Line two']);
    expect(new Set(blocks.map((b) => b.id)).size).toBe(2);
    expect(blocks[1].inlines[1].style).toEqual({ ...base.inline, bold: true });
    // In a list item the line break stays inside the item.
    expect(texts(md('- a\nb'))).toEqual(['a\nb']);
  });

  it('nests bullets by indent and numbers ordered items', () => {
    const blocks = md('- top\n  - nested\n    * deeper\n\n1. one\n2. two');
    expect(blocks.map((b) => [b.type, b.listKind, b.listLevel])).toEqual([
      ['list-item', 'unordered', 0],
      ['list-item', 'unordered', 1],
      ['list-item', 'unordered', 2],
      ['list-item', 'ordered', 0],
      ['list-item', 'ordered', 0],
    ]);
    expect(texts(blocks)).toEqual(['top', 'nested', 'deeper', 'one', 'two']);
    expect(blocks[1].inlines[0].style).toEqual(base.inline);
    expect(blocks[1].style.alignment).toBe('center');
  });

  it('nests an ordered item under its parent text (three spaces)', () => {
    const blocks = md('1. one\n   1. sub');
    expect(blocks.map((b) => [b.listKind, b.listLevel])).toEqual([
      ['ordered', 0],
      ['ordered', 1],
    ]);
  });

  it('makes headings bold paragraphs', () => {
    const [b] = md('## Key point');
    expect(b.type).toBe('paragraph');
    expect(b.headingLevel).toBeUndefined();
    expect(b.inlines).toEqual([
      { text: 'Key point', style: { ...base.inline, bold: true } },
    ]);
  });

  it('returns one empty paragraph for empty input', () => {
    for (const src of ['', '  \n', '---']) {
      const blocks = md(src);
      expect(blocks).toHaveLength(1);
      expect(blocks[0].inlines).toEqual([{ text: '', style: base.inline }]);
    }
  });

  it('reads bold, italic and nested emphasis over the base style', () => {
    expect(runs('a **b *c* d** e')).toEqual([
      { text: 'a ', style: {} },
      { text: 'b ', style: { bold: true } },
      { text: 'c', style: { bold: true, italic: true } },
      { text: ' d', style: { bold: true } },
      { text: ' e', style: {} },
    ]);
    expect(runs('_x_ and *y*').map((r) => r.style.italic)).toEqual([
      true,
      undefined,
      true,
    ]);
  });

  it('reads colour and highlight spans as srgb colours', () => {
    expect(runs('[up 12%]{color=#1a7f37 bg=#fff}')).toEqual([
      {
        text: 'up 12%',
        style: {
          color: { kind: 'srgb', value: '#1A7F37' },
          backgroundColor: { kind: 'srgb', value: '#FFFFFF' },
        },
      },
    ]);
  });

  it('reads https links and alignment', () => {
    expect(runs('[site](https://example.com)')).toEqual([
      { text: 'site', style: { href: 'https://example.com' } },
    ]);
    const [b] = slideMarkdownToBlocks('Left {align=left}', {
      ...base,
      block: { ...base.block, alignment: 'right' },
    });
    expect(b.style.alignment).toBe('right'); // `left` is the importer default
    expect(md('Right {align=right}')[0].style.alignment).toBe('right');
  });

  it('keeps literal text that is not markup', () => {
    for (const src of [
      'snake_case_name',
      '2 * 3 * 4',
      '[note]',
      '[x]{size=3}',
      'a \\*b\\*',
    ]) {
      expect(texts(md(src))).toEqual([src.replace(/\\\*/g, '*')]);
    }
  });

  it('unwraps callouts and code, and flattens a table to rows', () => {
    const blocks = md(
      '> [!NOTE]\n> Prices exclude VAT.\n\n' +
        '```\nlet a = 1;\nlet b = 2;\n```\n\n' +
        '| Plan | Price |\n|---|---|\n| Pro | $9 |\n\n---\n\nEnd',
    );
    expect(texts(blocks)).toEqual([
      'Note',
      'Prices exclude VAT.',
      'let a = 1;',
      'let b = 2;',
      'Plan | Price',
      'Pro | $9',
      'End',
    ]);
    expect(blocks.every((b) => b.type === 'paragraph')).toBe(true);
    expect(blocks[0].inlines[0].style).toMatchObject({
      bold: true,
      fontSize: 27,
      color: { kind: 'srgb', value: '#0969DA' },
    });
    expect(blocks[2].inlines[0].style.fontFamily).toBe('Courier New');
  });
});
