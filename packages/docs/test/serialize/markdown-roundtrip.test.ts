import { describe, it, expect } from 'vitest';
import { parseMarkdownToBlocks } from '../../src/import/markdown-importer.js';
import { serializeMarkdown } from '../../src/serialize/markdown.js';
import {
  DEFAULT_BLOCK_STYLE,
  DEFAULT_CELL_STYLE,
  type Block,
} from '../../src/model/types.js';

/**
 * The Markdown importer turns fenced code and GitHub alerts into one-cell
 * tables and quotes into styled indented paragraphs; the serializer (and so
 * MCP `read_document`) must hand them back as the Markdown they came from,
 * not as a one-line table or italic text.
 */
function roundTrip(md: string): string {
  return serializeMarkdown({ blocks: parseMarkdownToBlocks(md) });
}

/** Blocks with ids blanked, for comparing two imports. */
function shape(blocks: Block[]): unknown {
  return JSON.parse(
    JSON.stringify(blocks, (k, v) => (k === 'id' ? undefined : v)),
  );
}

function expectStable(md: string): void {
  const out = roundTrip(md);
  expect(out).toBe(md);
  expect(shape(parseMarkdownToBlocks(out))).toEqual(
    shape(parseMarkdownToBlocks(md)),
  );
}

describe('Markdown round trip: code', () => {
  it.each([
    ['one line', '```\nx = 1\n```'],
    ['several lines with a blank one', '```\nconst a = 1;\n\nreturn a;\n```'],
    ['markdown-looking text kept verbatim', '```\n# not a heading\n- *x* | y\n```'],
    ['an empty fence', '```\n\n```'],
  ])('%s', (_name, md) => {
    expectStable(md);
  });

  it('lengthens the fence past backtick runs in the code', () => {
    const md = '````\n```\nstill code\n```\n````';
    expectStable(md);
  });

  it('keeps a hostile line from closing the fence', () => {
    const out = roundTrip('`````\n````\n<script>x</script>\n`````');
    expect(out.startsWith('`````\n')).toBe(true);
    const [box] = parseMarkdownToBlocks(out);
    expect(box.type).toBe('table');
  });

  it('normalizes an indented code block to a fence', () => {
    expect(roundTrip('    a\n    b')).toBe('```\na\nb\n```');
  });
});

describe('Markdown round trip: callouts', () => {
  it.each(['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'])(
    '[!%s]',
    (kind) => {
      expectStable(`> [!${kind}]\n> Body **text**.`);
    },
  );

  it('keeps paragraphs and lists inside the callout', () => {
    expectStable('> [!TIP]\n> First.\n>\n> - a\n> - b');
  });

  it('keeps an empty callout', () => {
    expectStable('> [!WARNING]');
  });

  it('keeps quotes and code nested inside a callout', () => {
    expectStable('> [!NOTE]\n> Intro\n>\n> > quoted\n>\n> ```\n> code\n> ```');
  });

  it('normalizes a lowercase marker', () => {
    expect(roundTrip('> [!tip]\n> x')).toBe('> [!TIP]\n> x');
  });

  it('keeps the body when the label paragraph was deleted', () => {
    const [box] = parseMarkdownToBlocks('> [!NOTE]\n> body');
    box.tableData!.rows[0].cells[0].blocks.shift();
    expect(serializeMarkdown({ blocks: [box] })).toBe('> [!NOTE]\n> body');
  });

  it('flows on after a callout', () => {
    expectStable('> [!NOTE]\n> n\n\nafter\n\n> plain');
  });
});

describe('Markdown round trip: quotes', () => {
  it.each([
    ['a quote', '> quoted'],
    ['nested quotes', '> quoted\n\n> > deeper'],
    ['a quote with inline styles', '> a **b** [link](https://x.test)'],
  ])('%s', (_name, md) => {
    expectStable(md);
  });

  it('does not quote an ordinary indented italic paragraph', () => {
    const b: Block = {
      id: 'p',
      type: 'paragraph',
      inlines: [{ text: 'x', style: { italic: true } }],
      style: { ...DEFAULT_BLOCK_STYLE, marginLeft: 36 },
    };
    expect(serializeMarkdown({ blocks: [b] })).toBe('*x*');
  });
});

describe('Markdown export: generic one-cell tables', () => {
  function cellTable(texts: string[], backgroundColor?: string): Block {
    return {
      id: 't',
      type: 'table',
      inlines: [],
      style: { ...DEFAULT_BLOCK_STYLE },
      tableData: {
        columnWidths: [1],
        rows: [
          {
            cells: [
              {
                style: { ...DEFAULT_CELL_STYLE, backgroundColor },
                blocks: texts.map((text, i) => ({
                  id: `p${i}`,
                  type: 'paragraph' as const,
                  inlines: [{ text, style: {} }],
                  style: { ...DEFAULT_BLOCK_STYLE },
                })),
              },
            ],
          },
        ],
      },
    };
  }

  it('keeps line breaks between a cell’s paragraphs', () => {
    expect(serializeMarkdown({ blocks: [cellTable(['one', 'two'])] })).toBe(
      '| one<br>two |\n| --- |',
    );
  });

  it('does not treat a non-monospace box on the code grey as code', () => {
    expect(
      serializeMarkdown({ blocks: [cellTable(['a', 'b'], '#F6F8FA')] }),
    ).toBe('| a<br>b |\n| --- |');
  });
});
