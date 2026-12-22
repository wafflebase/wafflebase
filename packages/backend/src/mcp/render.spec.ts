import { parseMarkdownToBlocks } from '@wafflebase/docs';
import { docsToMarkdown } from './render';

/**
 * `read_document` hands docs back through `docsToMarkdown`; what
 * `docs_insert_markdown` wrote must read back as the Markdown it came from,
 * not as a one-line table (code boxes and callouts are one-cell tables in
 * the model).
 */
describe('docsToMarkdown', () => {
  const readBack = (md: string): string =>
    docsToMarkdown({ blocks: parseMarkdownToBlocks(md) });

  it('reads a code box back as a fenced block with its lines', () => {
    const md = '```\nconst a = 1;\n\nreturn a;\n```';
    expect(readBack(md)).toBe(md);
  });

  it('reads a callout back as a GitHub alert', () => {
    const md = '> [!WARNING]\n> Check **this**.\n>\n> - a\n> - b';
    expect(readBack(md)).toBe(md);
  });

  it('reads a quote back as a quote', () => {
    expect(readBack('> quoted')).toBe('> quoted');
  });
});
