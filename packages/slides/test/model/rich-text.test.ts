import { describe, expect, it } from 'vitest';
import { DEFAULT_BLOCK_STYLE, type InlineStyle } from '@wafflebase/docs';
import { markdownToBlocks, parseInline, type RichTextBase } from '../../src/model/rich-text';
import { buildTableElement } from '../../src/model/table-build';

const base: RichTextBase = {
  inline: { fontSize: 27, color: { kind: 'role', role: 'text' } } as InlineStyle,
  block: { ...DEFAULT_BLOCK_STYLE, alignment: 'center', lineHeight: 1.5 },
};

describe('markdownToBlocks', () => {
  it('turns lines into paragraphs and skips blank lines', () => {
    const blocks = markdownToBlocks('First\n\nSecond', base);
    expect(blocks.map((b) => b.inlines.map((i) => i.text).join(''))).toEqual(['First', 'Second']);
    expect(blocks.every((b) => b.type === 'paragraph')).toBe(true);
    expect(blocks[0].style.alignment).toBe('center');
    expect(blocks[0].inlines[0].style).toEqual(base.inline);
  });

  it('nests bullets by two-space indent and numbers ordered items', () => {
    const blocks = markdownToBlocks('- top\n  - nested\n    * deeper\n1. one\n2) two', base);
    expect(blocks.map((b) => [b.type, b.listKind, b.listLevel])).toEqual([
      ['list-item', 'unordered', 0],
      ['list-item', 'unordered', 1],
      ['list-item', 'unordered', 2],
      ['list-item', 'ordered', 0],
      ['list-item', 'ordered', 0],
    ]);
    expect(blocks[1].inlines[0].text).toBe('nested');
  });

  it('makes headings bold paragraphs', () => {
    const [b] = markdownToBlocks('## Key point', base);
    expect(b.type).toBe('paragraph');
    expect(b.inlines).toEqual([{ text: 'Key point', style: { ...base.inline, bold: true } }]);
  });

  it('returns one empty paragraph for empty input', () => {
    const blocks = markdownToBlocks('', base);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].inlines).toEqual([{ text: '', style: base.inline }]);
  });
});

describe('parseInline', () => {
  const s: InlineStyle = { fontSize: 20 };

  it('reads bold, italic and nested emphasis', () => {
    expect(parseInline('a **b *c* d** e', s)).toEqual([
      { text: 'a ', style: s },
      { text: 'b ', style: { ...s, bold: true } },
      { text: 'c', style: { ...s, bold: true, italic: true } },
      { text: ' d', style: { ...s, bold: true } },
      { text: ' e', style: s },
    ]);
    expect(parseInline('_x_ and *y*', s).map((r) => r.style.italic)).toEqual([true, undefined, true]);
  });

  it('reads colour and highlight spans', () => {
    expect(parseInline('[up 12%]{color=#1a7f37 bg=#fff}', s)).toEqual([
      {
        text: 'up 12%',
        style: {
          ...s,
          color: { kind: 'srgb', value: '#1A7F37' },
          backgroundColor: { kind: 'srgb', value: '#FFFFFF' },
        },
      },
    ]);
  });

  it('reads https links', () => {
    expect(parseInline('[site](https://example.com)', s)).toEqual([
      { text: 'site', style: { ...s, href: 'https://example.com' } },
    ]);
  });

  it('keeps literal text that is not markup', () => {
    for (const src of ['snake_case_name', '2 * 3 * 4', '[note]', '[x]{size=3}', 'a \\*b\\*']) {
      const text = parseInline(src, s).map((r) => r.text).join('');
      expect(text).toBe(src.replace(/\\\*/g, '*'));
    }
  });
});

describe('buildTableElement', () => {
  it('builds a header-styled table keeping the frame-sync invariant', () => {
    const t = buildTableElement({
      x: 100,
      y: 200,
      width: 1200,
      rows: [['Plan', 'Price'], ['Free', '$0'], ['Pro']],
      columnWeights: [2, 1],
      cellFills: [{ row: 2, col: 1, fill: { kind: 'srgb', value: '#FFEEEE' } }],
    });
    expect(t.type).toBe('table');
    expect(t.data.columnWidths).toEqual([800, 400]);
    expect(t.frame.w).toBe(1200);
    expect(t.frame.h).toBeCloseTo(t.data.rows.reduce((a, r) => a + r.height, 0));
    const [head, , last] = t.data.rows;
    expect(head.cells[0].style.fill).toEqual({ kind: 'role', role: 'accent1' });
    expect(head.cells[0].body.blocks[0].inlines[0].style.bold).toBe(true);
    expect(t.data.rows[1].cells[0].style.fill).toBeUndefined();
    expect(last.cells).toHaveLength(2);
    expect(last.cells[1].style.fill).toEqual({ kind: 'srgb', value: '#FFEEEE' });
    expect(last.cells[1].body.blocks[0].inlines[0].text).toBe('');
  });

  it('stretches rows to a requested height and renders markdown cells', () => {
    const t = buildTableElement({
      x: 0,
      y: 0,
      width: 600,
      height: 600,
      header: false,
      markdown: true,
      rows: [['**a**'], ['b']],
    });
    expect(t.frame.h).toBeCloseTo(600);
    expect(t.data.rows[0].cells[0].style.fill).toBeUndefined();
    expect(t.data.rows[0].cells[0].body.blocks[0].inlines[0]).toMatchObject({
      text: 'a',
      style: { bold: true },
    });
  });

  it('grows a row for wrapped text', () => {
    const short = buildTableElement({ x: 0, y: 0, width: 300, rows: [['x']] });
    const long = buildTableElement({ x: 0, y: 0, width: 300, rows: [['x '.repeat(80)]] });
    expect(long.frame.h).toBeGreaterThan(short.frame.h * 2);
  });
});
