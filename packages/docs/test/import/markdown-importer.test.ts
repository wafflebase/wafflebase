import { describe, it, expect } from 'vitest';
import {
  MARKDOWN_CODE_FONT,
  parseMarkdownToBlocks,
} from '../../src/import/markdown-importer.js';
import { serializeMarkdown } from '../../src/serialize/markdown.js';
import { LIST_INDENT_PX, type Block } from '../../src/model/types.js';

function parse(md: string): Block[] {
  return parseMarkdownToBlocks(md);
}

function roundTrip(md: string): string {
  return serializeMarkdown({ blocks: parse(md) });
}

describe('parseMarkdownToBlocks', () => {
  it('returns no blocks for empty input', () => {
    expect(parse('')).toEqual([]);
    expect(parse('   \n\n')).toEqual([]);
  });

  it('maps headings 1–6 with their level', () => {
    const blocks = parse('# One\n\n###### Six');
    expect(blocks.map((b) => [b.type, b.headingLevel])).toEqual([
      ['heading', 1],
      ['heading', 6],
    ]);
    expect(blocks[0].inlines).toEqual([{ text: 'One', style: {} }]);
  });

  it('maps inline styles to runs', () => {
    const [b] = parse(
      'a **bold** *it* ~~gone~~ `code` [link](https://example.com) ***both***',
    );
    expect(b.type).toBe('paragraph');
    expect(b.inlines).toEqual([
      { text: 'a ', style: {} },
      { text: 'bold', style: { bold: true } },
      { text: ' ', style: {} },
      { text: 'it', style: { italic: true } },
      { text: ' ', style: {} },
      { text: 'gone', style: { strikethrough: true } },
      { text: ' ', style: {} },
      { text: 'code', style: { fontFamily: MARKDOWN_CODE_FONT } },
      { text: ' ', style: {} },
      { text: 'link', style: { href: 'https://example.com' } },
      { text: ' ', style: {} },
      { text: 'both', style: { bold: true, italic: true } },
    ]);
  });

  it('refuses javascript: links (markdown-it validateLink)', () => {
    const [b] = parse('[x](javascript:alert(1))');
    expect(b.inlines.every((i) => i.style.href === undefined)).toBe(true);
  });

  it('folds soft breaks to a space and keeps hard breaks as \\n', () => {
    const [b] = parse('one\ntwo  \nthree');
    expect(b.inlines).toEqual([{ text: 'one two\nthree', style: {} }]);
  });

  it('keeps a single newline as \\n with breaks on', () => {
    const [b] = parseMarkdownToBlocks('one\ntwo', { breaks: true });
    expect(b.inlines).toEqual([{ text: 'one\ntwo', style: {} }]);
  });

  it('maps bullet, ordered and nested lists', () => {
    const blocks = parse('- a\n  - b\n    - c\n- d\n\n1. x\n2. y');
    expect(
      blocks.map((b) => [b.type, b.listKind, b.listLevel, b.inlines[0].text]),
    ).toEqual([
      ['list-item', 'unordered', 0, 'a'],
      ['list-item', 'unordered', 1, 'b'],
      ['list-item', 'unordered', 2, 'c'],
      ['list-item', 'unordered', 0, 'd'],
      ['list-item', 'ordered', 0, 'x'],
      ['list-item', 'ordered', 0, 'y'],
    ]);
  });

  it('keeps task-list checkboxes as literal text', () => {
    const blocks = parse('- [ ] todo\n- [x] done');
    expect(blocks.map((b) => b.inlines[0].text)).toEqual([
      '[ ] todo',
      '[x] done',
    ]);
  });

  it('continues a loose list item paragraph on a new line', () => {
    const [b] = parse('- first\n\n  second');
    expect(b.type).toBe('list-item');
    expect(b.inlines).toEqual([{ text: 'first\nsecond', style: {} }]);
  });

  it('degrades blockquotes to indented paragraphs', () => {
    const blocks = parse('> quoted\n>\n> > deeper');
    expect(blocks.map((b) => [b.type, b.style.marginLeft])).toEqual([
      ['paragraph', LIST_INDENT_PX],
      ['paragraph', LIST_INDENT_PX * 2],
    ]);
  });

  it('boxes code blocks: one monospace paragraph per line in a grey cell', () => {
    const blocks = parse('```ts\nconst a = 1;\n\n  return a;\n```');
    expect(blocks).toHaveLength(1);
    const [box] = blocks;
    expect(box.type).toBe('table');
    expect(box.tableData?.columnWidths).toEqual([1]);
    const [cell] = box.tableData!.rows[0].cells;
    expect(cell.style.backgroundColor).toBe('#F6F8FA');
    expect(cell.style.borderLeft?.style).toBe('solid');
    expect(cell.blocks.map((b) => b.inlines)).toEqual([
      [{ text: 'const a = 1;', style: { fontFamily: MARKDOWN_CODE_FONT } }],
      [{ text: '', style: { fontFamily: MARKDOWN_CODE_FONT } }],
      [{ text: '  return a;', style: { fontFamily: MARKDOWN_CODE_FONT } }],
    ]);
    expect(cell.blocks.every((b) => b.style.marginBottom === 0)).toBe(true);
  });

  it('maps horizontal rules and the page-break marker', () => {
    const blocks = parse('a\n\n---\n\n<!-- pagebreak -->\n\nb');
    expect(blocks.map((b) => b.type)).toEqual([
      'paragraph',
      'horizontal-rule',
      'page-break',
      'paragraph',
    ]);
    expect(blocks[1].inlines).toEqual([]);
  });

  it('keeps raw HTML as literal text', () => {
    const [b] = parse('<script>alert(1)</script>');
    expect(b.type).toBe('paragraph');
    expect(b.inlines[0].text).toBe('<script>alert(1)</script>');
  });

  it('maps GFM tables, padding short rows', () => {
    const [t] = parse('| A | **B** |\n| --- | --- |\n| 1 |');
    expect(t.type).toBe('table');
    expect(t.inlines).toEqual([]);
    expect(t.tableData?.columnWidths).toEqual([0.5, 0.5]);
    const cells = t.tableData!.rows.map((r) =>
      r.cells.map((c) => c.blocks[0].inlines),
    );
    expect(cells).toEqual([
      [[{ text: 'A', style: {} }], [{ text: 'B', style: { bold: true } }]],
      [[{ text: '1', style: {} }], [{ text: '', style: {} }]],
    ]);
  });

  it('degrades images to linked alt text', () => {
    const [b] = parse(
      '![logo](https://x.test/a.png) ![d](data:image/png;base64,AA)',
    );
    expect(b.inlines[0]).toEqual({
      text: 'logo',
      style: { href: 'https://x.test/a.png' },
    });
    expect(b.inlines.some((i) => i.style.image)).toBe(false);
    expect(b.inlines.at(-1)?.style.href).toBeUndefined();
  });

  it('assigns fresh unique ids, including table cell blocks', () => {
    const blocks = parse('# a\n\nb\n\n| x | y |\n|---|---|\n| 1 | 2 |');
    const ids = [
      ...blocks.map((b) => b.id),
      ...blocks.flatMap(
        (b) =>
          b.tableData?.rows.flatMap((r) =>
            r.cells.flatMap((c) => c.blocks.map((cb) => cb.id)),
          ) ?? [],
      ),
    ];
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => id.length > 0)).toBe(true);
  });

  it('uses a caller-provided id factory', () => {
    let n = 0;
    const blocks = parseMarkdownToBlocks('a\n\nb', {
      generateId: () => `id-${n++}`,
    });
    expect(blocks.map((b) => b.id)).toEqual(['id-0', 'id-1']);
  });
});

describe('Markdown round trip (md → blocks → md)', () => {
  it.each([
    ['heading + paragraph', '# Title\n\nSome text'],
    [
      'all heading levels',
      '## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six',
    ],
    [
      'inline styles',
      'a **bold** *italic* ~~strike~~ [link](https://example.com) end',
    ],
    ['nested bullets', '- a\n  - b\n    - c\n- d'],
    ['ordered list', '1. one\n1. two\n1. three'],
    ['horizontal rule', 'above\n\n---\n\nbelow'],
    ['page break', 'above\n\n<!-- pagebreak -->\n\nbelow'],
    ['table', '| A | B |\n| --- | --- |\n| 1 | 2 |'],
    ['escaped specials', 'literal \\*stars\\* and \\[brackets\\]'],
  ])('%s is stable', (_name, md) => {
    expect(roundTrip(md)).toBe(md);
  });

  it('is idempotent after the first pass for degraded constructs', () => {
    const md =
      '> quote\n\n```\ncode\n```\n\n- [ ] task\n\n![a](https://x.test/i.png)';
    const once = roundTrip(md);
    expect(roundTrip(once)).toBe(once);
  });
});
