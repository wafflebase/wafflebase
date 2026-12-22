import { describe, it, expect } from 'vitest';
import {
  MARKDOWN_CODE_FONT,
  collectMarkdownImageSources,
  parseMarkdownToBlocks,
  type MarkdownImageOptions,
} from '../../src/import/markdown-importer.js';
import {
  LIST_INDENT_PX,
  getBlockText,
  type Block,
} from '../../src/model/types.js';

function parse(md: string): Block[] {
  return parseMarkdownToBlocks(md);
}

function cellBlocks(table: Block): Block[] {
  expect(table.type).toBe('table');
  return table.tableData!.rows[0].cells[0].blocks;
}

describe('extended Markdown: blockquotes', () => {
  it('styles quoted text italic grey and keeps nesting indentation', () => {
    const blocks = parse('> quoted\n>\n> > deeper');
    expect(blocks.map((b) => [b.type, b.style.marginLeft])).toEqual([
      ['paragraph', LIST_INDENT_PX],
      ['paragraph', LIST_INDENT_PX * 2],
    ]);
    expect(blocks[0].inlines).toEqual([
      { text: 'quoted', style: { italic: true, color: '#5F6368' } },
    ]);
  });

  it('keeps an author colour inside a quote', () => {
    const [b] = parse('> a [red]{color=#ff0000}');
    expect(b.inlines).toEqual([
      { text: 'a ', style: { italic: true, color: '#5F6368' } },
      { text: 'red', style: { italic: true, color: '#FF0000' } },
    ]);
  });

  it('styles list items inside a quote', () => {
    const [b] = parse('> - item');
    expect(b.type).toBe('list-item');
    expect(b.inlines[0].style.italic).toBe(true);
  });
});

describe('extended Markdown: code blocks', () => {
  it('boxes indented code too', () => {
    const [box] = parse('    x = 1\n    y = 2');
    expect(cellBlocks(box).map(getBlockText)).toEqual(['x = 1', 'y = 2']);
  });

  it('boxes an empty fence as one empty line', () => {
    const [box] = parse('```\n```');
    expect(cellBlocks(box).map(getBlockText)).toEqual(['']);
  });

  it('indents a code box under its list item', () => {
    const blocks = parse('- step\n\n  ```\n  run\n  ```');
    expect(blocks.map((b) => b.type)).toEqual(['list-item', 'table']);
    expect(blocks[1].style.marginLeft).toBe(LIST_INDENT_PX);
  });

  it('does not read attribute syntax inside code', () => {
    const [box] = parse('```\n[x]{color=#fff} {align=center}\n```');
    expect(getBlockText(cellBlocks(box)[0])).toBe(
      '[x]{color=#fff} {align=center}',
    );
  });
});

describe('extended Markdown: callouts', () => {
  it.each([
    ['NOTE', 'Note', '#0969DA', '#DDF4FF'],
    ['TIP', 'Tip', '#1A7F37', '#DAFBE1'],
    ['IMPORTANT', 'Important', '#8250DF', '#FBEFFF'],
    ['WARNING', 'Warning', '#9A6700', '#FFF8C5'],
    ['CAUTION', 'Caution', '#CF222E', '#FFEBE9'],
  ])('maps [!%s] to a tinted box with a label', (kind, label, accent, tint) => {
    const blocks = parse(`> [!${kind}]\n> Body **text**.`);
    expect(blocks).toHaveLength(1);
    const cell = blocks[0].tableData!.rows[0].cells[0];
    expect(cell.style.backgroundColor).toBe(tint);
    expect(cell.style.borderLeft).toEqual({
      width: 3,
      color: accent,
      style: 'solid',
    });
    expect(cell.style.borderTop?.style).toBe('none');
    expect(cell.blocks[0].inlines).toEqual([
      { text: label, style: { bold: true, color: accent } },
    ]);
    expect(cell.blocks[1].inlines).toEqual([
      { text: 'Body ', style: {} },
      { text: 'text', style: { bold: true } },
      { text: '.', style: {} },
    ]);
  });

  it('accepts a lowercase marker and a marker in its own paragraph', () => {
    const [box] = parse('> [!tip]\n>\n> First.\n>\n> - a\n> - b');
    const inner = cellBlocks(box);
    expect(inner.map((b) => [b.type, getBlockText(b)])).toEqual([
      ['paragraph', 'Tip'],
      ['paragraph', 'First.'],
      ['list-item', 'a'],
      ['list-item', 'b'],
    ]);
    // List levels and indentation restart inside the box.
    expect(inner[2].listLevel).toBe(0);
    expect(inner[2].style.marginLeft).toBe(0);
  });

  it('keeps an empty callout as its label', () => {
    const [box] = parse('> [!WARNING]');
    expect(cellBlocks(box).map(getBlockText)).toEqual(['Warning']);
  });

  it('nests quotes and code inside a callout', () => {
    const [box] = parse(
      '> [!NOTE]\n> Intro\n> > quoted\n>\n> ```\n> code\n> ```',
    );
    const inner = cellBlocks(box);
    expect(inner.map((b) => b.type)).toEqual([
      'paragraph',
      'paragraph',
      'paragraph',
      'table',
    ]);
    expect(inner[2].style.marginLeft).toBe(LIST_INDENT_PX);
    expect(inner[2].inlines[0].style.italic).toBe(true);
    expect(cellBlocks(inner[3]).map(getBlockText)).toEqual(['code']);
    expect(cellBlocks(inner[3])[0].inlines[0].style.fontFamily).toBe(
      MARKDOWN_CODE_FONT,
    );
  });

  it('continues normally after a callout', () => {
    const blocks = parse('> [!NOTE]\n> n\n\nafter\n\n> plain');
    expect(blocks.map((b) => [b.type, b.style.marginLeft])).toEqual([
      ['table', 0],
      ['paragraph', 0],
      ['paragraph', LIST_INDENT_PX],
    ]);
    expect(blocks[1].inlines).toEqual([{ text: 'after', style: {} }]);
  });

  it('treats unknown kinds and text on the marker line as plain quotes', () => {
    for (const md of [
      '> [!FOO]\n> x',
      '> [!NOTE] inline text',
      '> x\n> [!NOTE]',
    ]) {
      const blocks = parse(md);
      expect(blocks.every((b) => b.type === 'paragraph')).toBe(true);
      expect(blocks[0].style.marginLeft).toBe(LIST_INDENT_PX);
    }
    expect(getBlockText(parse('> [!FOO]\n> x')[0])).toBe('[!FOO] x');
  });
});

describe('extended Markdown: title, subtitle and alignment', () => {
  it('maps {.title} and {.subtitle} to those block types', () => {
    const blocks = parse(
      '# Plan {.title}\n\n## For Q3 {.subtitle}\n\n# Real heading',
    );
    expect(
      blocks.map((b) => [b.type, b.headingLevel, getBlockText(b)]),
    ).toEqual([
      ['title', undefined, 'Plan'],
      ['subtitle', undefined, 'For Q3'],
      ['heading', 1, 'Real heading'],
    ]);
  });

  it('applies {align=…} to paragraphs, headings, list items and cells', () => {
    const blocks = parse(
      'Centered {align=center}\n\n## H {align=right}\n\n- item {align=justify}\n\n' +
        '| a {align=center} | b |\n| - | - |\n| 1 | 2 |',
    );
    expect(blocks[0].style.alignment).toBe('center');
    expect(getBlockText(blocks[0])).toBe('Centered');
    expect(blocks[1].style.alignment).toBe('right');
    expect(blocks[2].style.alignment).toBe('justify');
    const cell = blocks[3].tableData!.rows[0].cells[0].blocks[0];
    expect(cell.style.alignment).toBe('center');
    expect(getBlockText(cell)).toBe('a');
  });

  it('combines a block type with alignment and keeps inline styles', () => {
    const [b] = parse('# **Big** plan {.title align=center}');
    expect(b.type).toBe('title');
    expect(b.style.alignment).toBe('center');
    expect(b.inlines).toEqual([
      { text: 'Big', style: { bold: true } },
      { text: ' plan', style: {} },
    ]);
  });

  it.each([
    ['unknown attribute', 'Text {.fancy}'],
    ['unknown alignment', 'Text {align=middle}'],
    ['unknown key next to a known one', 'Text {align=center id=x}'],
    ['two block types', 'Text {.title .subtitle}'],
    ['repeated alignment', 'Text {align=left align=right}'],
    ['empty braces', 'Text {}'],
    ['no space before the braces', 'Text{align=center}'],
  ])('keeps the braces as literal text for %s', (_name, md) => {
    const [b] = parse(md);
    expect(b.type).toBe('paragraph');
    expect(b.style.alignment).toBe('left');
    expect(getBlockText(b)).toBe(md);
  });

  it('keeps {.title} literal where a title cannot go', () => {
    const [item] = parse('- task {.title}');
    expect(item.type).toBe('list-item');
    expect(getBlockText(item)).toBe('task {.title}');
    const [quote] = parse('> q {.subtitle}');
    expect(quote.type).toBe('paragraph');
    expect(getBlockText(quote)).toBe('q {.subtitle}');
  });

  it('only reads braces at the end of the block', () => {
    const [b] = parse('a {align=center} b');
    expect(getBlockText(b)).toBe('a {align=center} b');
    expect(b.style.alignment).toBe('left');
  });
});

describe('extended Markdown: inline colour spans', () => {
  it('applies color and bg, normalizing hex', () => {
    const [b] = parse(
      'a [red]{color=#A93F48} [hi]{bg=#fff4d6} [both]{color=#fff bg=#000} z',
    );
    expect(b.inlines).toEqual([
      { text: 'a ', style: {} },
      { text: 'red', style: { color: '#A93F48' } },
      { text: ' ', style: {} },
      { text: 'hi', style: { backgroundColor: '#FFF4D6' } },
      { text: ' ', style: {} },
      { text: 'both', style: { color: '#FFFFFF', backgroundColor: '#000000' } },
      { text: ' z', style: {} },
    ]);
  });

  it('spans across inline styles', () => {
    const [b] = parse('[a **b** c]{color=#123456}');
    expect(b.inlines).toEqual([
      { text: 'a ', style: { color: '#123456' } },
      { text: 'b', style: { bold: true, color: '#123456' } },
      { text: ' c', style: { color: '#123456' } },
    ]);
  });

  it('pairs with the nearest open bracket', () => {
    const [b] = parse('[x [y]{color=#111111} z]');
    expect(b.inlines).toEqual([
      { text: '[x ', style: {} },
      { text: 'y', style: { color: '#111111' } },
      { text: ' z]', style: {} },
    ]);
  });

  it('combines a span with a trailing alignment', () => {
    const [b] = parse('[Done]{color=#1A7F37} {align=center}');
    expect(b.style.alignment).toBe('center');
    expect(b.inlines).toEqual([{ text: 'Done', style: { color: '#1A7F37' } }]);
  });

  it('colours text inside a table cell and a heading', () => {
    const [h, t] = parse('## [Red]{color=#f00}\n\n| [x]{bg=#eee} |\n| - |');
    expect(h.inlines).toEqual([{ text: 'Red', style: { color: '#FF0000' } }]);
    expect(t.tableData!.rows[0].cells[0].blocks[0].inlines).toEqual([
      { text: 'x', style: { backgroundColor: '#EEEEEE' } },
    ]);
  });

  it.each([
    ['bad hex', '[t]{color=#12345}'],
    ['named colour', '[t]{color=red}'],
    ['unknown key', '[t]{size=12}'],
    ['repeated key', '[t]{color=#fff color=#000}'],
    ['empty braces', '[t]{}'],
    ['unclosed braces', '[t]{color=#fff'],
    ['no opening bracket', 't]{color=#fff}'],
    ['inside inline code', '`[t]{color=#fff}`'],
  ])('keeps %s as literal text', (_name, md) => {
    const [b] = parse(md);
    expect(b.inlines.every((i) => i.style.color === undefined)).toBe(true);
    expect(b.inlines.every((i) => i.style.backgroundColor === undefined)).toBe(
      true,
    );
    expect(getBlockText(b)).toBe(md.replace(/`/g, ''));
  });

  it('still lets a real link win', () => {
    const [b] = parse('[t](https://x.test){color=#fff}');
    expect(b.inlines[0]).toEqual({
      text: 't',
      style: { href: 'https://x.test' },
    });
    expect(getBlockText(b)).toBe('t{color=#fff}');
  });
});

describe('extended Markdown: images', () => {
  const WS_IMAGE = '/api/v1/workspaces/ws-1/images/abc.png';

  function withImages(
    md: string,
    images: Partial<MarkdownImageOptions> = {},
  ): { blocks: Block[]; warnings: string[] } {
    const warnings: string[] = [];
    const blocks = parseMarkdownToBlocks(md, {
      images: {
        resolveSrc: (src) =>
          src.startsWith('https://') || src.startsWith('/api/')
            ? `stored:${src}`
            : null,
        ...images,
      },
      onWarning: (w) => warnings.push(w),
    });
    return { blocks, warnings };
  }

  it('embeds an image with the title size', () => {
    const { blocks, warnings } = withImages(
      `See ![Chart](${WS_IMAGE} "640x360") here`,
      { contentWidth: 700 },
    );
    expect(warnings).toEqual([]);
    expect(blocks[0].inlines).toEqual([
      { text: 'See ', style: {} },
      {
        text: '\uFFFC',
        style: {
          image: {
            src: `stored:${WS_IMAGE}`,
            width: 640,
            height: 360,
            alt: 'Chart',
          },
        },
      },
      { text: ' here', style: {} },
    ]);
  });

  it('accepts 640X360, 640×360 and spaces in the size', () => {
    for (const title of ['320X200', '320×200', ' 320 x 200 ']) {
      const { blocks } = withImages(`![a](https://x.test/i.png "${title}")`);
      expect(blocks[0].inlines[0].style.image).toMatchObject({
        width: 320,
        height: 200,
      });
    }
  });

  it('scales an oversized title size to the content width, keeping aspect', () => {
    const { blocks } = withImages('![a](https://x.test/i.png "1248x702")');
    expect(blocks[0].inlines[0].style.image).toMatchObject({
      width: 624,
      height: 351,
    });
  });

  it('fits a very tall image to the content height', () => {
    const { blocks } = withImages('![a](https://x.test/i.png "100x4000")', {
      contentHeight: 800,
    });
    expect(blocks[0].inlines[0].style.image).toMatchObject({
      width: 20,
      height: 800,
    });
  });

  it('uses the natural size, scaled down to fit but never up', () => {
    const naturalSize = (src: string) =>
      src.endsWith('big.png')
        ? { width: 2000, height: 1000 }
        : { width: 200, height: 100 };
    const { blocks } = withImages(
      '![](https://x.test/big.png) ![](https://x.test/small.png)',
      { naturalSize, contentWidth: 600 },
    );
    const imgs = blocks[0].inlines.filter((i) => i.style.image);
    expect(imgs[0].style.image).toEqual({
      src: 'stored:https://x.test/big.png',
      width: 600,
      height: 300,
      originalWidth: 2000,
      originalHeight: 1000,
    });
    expect(imgs[1].style.image).toMatchObject({ width: 200, height: 100 });
  });

  it('defaults to the content width at 16:9 when the size is unknown', () => {
    const { blocks, warnings } = withImages('![a](https://x.test/i.png)', {
      contentWidth: 640,
    });
    expect(blocks[0].inlines[0].style.image).toMatchObject({
      width: 640,
      height: 360,
    });
    expect(warnings).toEqual([
      'Image "https://x.test/i.png": its size is unknown, so it was inserted ' +
        'at 640x360. Add a title like "640x360" to set its size.',
    ]);
  });

  it.each(['big', '0x100', '100x0', '99999x10', '10x', '-5x5'])(
    'warns about a malformed size %j and sizes automatically',
    (title) => {
      const { blocks, warnings } = withImages(
        `![a](https://x.test/i.png "${title}")`,
        { contentWidth: 640 },
      );
      expect(blocks[0].inlines[0].style.image).toMatchObject({
        width: 640,
        height: 360,
      });
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('is not a "WIDTHxHEIGHT" size');
    },
  );

  it('degrades a refused src to linked alt text with a warning', () => {
    const { blocks, warnings } = withImages(
      '![logo](http://x.test/a.png) ![d](data:image/png;base64,AA)',
    );
    expect(blocks[0].inlines[0]).toEqual({
      text: 'logo',
      style: { href: 'http://x.test/a.png' },
    });
    expect(blocks[0].inlines.some((i) => i.style.image)).toBe(false);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('http://x.test/a.png');
  });

  it('keeps adjacent identical images as separate inlines', () => {
    const { blocks } = withImages(
      '![a](https://x.test/i.png "10x10")![a](https://x.test/i.png "10x10")',
    );
    expect(blocks[0].inlines).toHaveLength(2);
    expect(blocks[0].inlines.every((i) => i.text === '\uFFFC')).toBe(true);
  });

  it('leaves an image untouched inside a colour span', () => {
    const { blocks } = withImages(
      '[x ![a](https://x.test/i.png "10x10")]{color=#ff0000}',
    );
    expect(blocks[0].inlines[0]).toEqual({
      text: 'x ',
      style: { color: '#FF0000' },
    });
    expect(blocks[0].inlines[1].style).toEqual({
      image: {
        src: 'stored:https://x.test/i.png',
        width: 10,
        height: 10,
        alt: 'a',
      },
    });
  });

  it('embeds images in table cells and callouts', () => {
    const { blocks } = withImages(
      '| ![a](https://x.test/i.png "10x10") |\n| - |\n\n> [!NOTE]\n> ![b](https://x.test/j.png "20x20")',
    );
    expect(
      blocks[0].tableData!.rows[0].cells[0].blocks[0].inlines[0].style.image,
    ).toMatchObject({ width: 10 });
    expect(cellBlocks(blocks[1])[1].inlines[0].style.image).toMatchObject({
      width: 20,
    });
  });

  it('collects image sources once each, as normalized', () => {
    expect(
      collectMarkdownImageSources(
        '![a](https://x.test/a b.png) ![b](https://x.test/a%20b.png)\n\n' +
          '| ![c](/api/v1/workspaces/w/images/i.png) |\n| - |\n\n[not](https://x.test/link)',
      ),
    ).toEqual([
      'https://x.test/a%20b.png',
      '/api/v1/workspaces/w/images/i.png',
    ]);
  });
});

describe('extended Markdown: backwards compatibility', () => {
  it('imports a document without the new syntax exactly as before', () => {
    const blocks = parse(
      '# Title\n\nSome *text* with [a link](https://x.test) and `code`.\n\n- a\n- b\n\n| A | B |\n| - | - |\n| 1 | 2 |',
    );
    expect(blocks.map((b) => b.type)).toEqual([
      'heading',
      'paragraph',
      'list-item',
      'list-item',
      'table',
    ]);
    expect(blocks.every((b) => b.style.alignment === 'left')).toBe(true);
    expect(blocks[1].inlines).toEqual([
      { text: 'Some ', style: {} },
      { text: 'text', style: { italic: true } },
      { text: ' with ', style: {} },
      { text: 'a link', style: { href: 'https://x.test' } },
      { text: ' and ', style: {} },
      { text: 'code', style: { fontFamily: MARKDOWN_CODE_FONT } },
      { text: '.', style: {} },
    ]);
  });

  it('leaves ordinary braces and brackets alone', () => {
    const [b] = parse('Use {curly} and [square] brackets; f(x) = {x | x > 0}');
    expect(b.inlines).toEqual([
      {
        text: 'Use {curly} and [square] brackets; f(x) = {x | x > 0}',
        style: {},
      },
    ]);
  });
});
