import { describe, it, expect } from 'vitest';
import { parseMarkdownToBlocks } from '../../src/import/markdown-importer.js';
import {
  DEFAULT_BLOCK_STYLE,
  getBlockText,
  type Block,
} from '../../src/model/types.js';

/**
 * The importer runs on the server for every `docs_insert_markdown` call, on
 * the shared event loop, so every pattern the extended syntax adds must stay
 * linear in the input. Each case below is crafted against one of them (the
 * shape a backtracking engine would retry from every start position) and
 * must still finish well inside the budget and import the content intact.
 */
const N = 100_000;
const BUDGET_MS = 200;

function timed(md: string, images = false): Block[] {
  const start = performance.now();
  const blocks = parseMarkdownToBlocks(
    md,
    images
      ? {
          images: {
            resolveSrc: (src) => src,
            naturalSize: () => ({ width: 10, height: 10 }),
          },
        }
      : {},
  );
  const elapsed = performance.now() - start;
  expect(elapsed).toBeLessThan(BUDGET_MS);
  return blocks;
}

/** markdown-it's own cost on input of this size, measured on plain text. */
function baselineSafe(): void {
  // Warm the parser and JIT so the first case is not charged for it.
  parseMarkdownToBlocks('warm up '.repeat(1000));
}

describe('markdown importer: pathological inputs stay linear', () => {
  baselineSafe();

  describe('trailing block attributes ({.title} / {align=})', () => {
    it.each([
      ['spaces with no brace', `a${' '.repeat(N)}b`],
      ['many " {"', `a${' {'.repeat(N / 2)}`],
      ['unclosed brace then "="', `a {${'='.repeat(N)}`],
      ['unclosed brace then spaces', `a {${' '.repeat(N)}x`],
      ['long body of dots', `a {${'.'.repeat(N)}}`],
      ['long body of spaces', `a {${' '.repeat(N)}.title}`],
      ['many "{}"', `a ${'{}'.repeat(N / 2)}`],
    ])('%s', (_name, md) => {
      const blocks = timed(md);
      expect(blocks[0].type).toBe('paragraph');
      expect(blocks[0].style.alignment).toBe(DEFAULT_BLOCK_STYLE.alignment);
    });

    it('a long run before a valid attribute block still applies it', () => {
      const [b] = timed(`${'x '.repeat(N / 2)}end {align=center}`);
      expect(b.style.alignment).toBe('center');
      expect(getBlockText(b).endsWith('end')).toBe(true);
    });

    it('many "#" in a heading line', () => {
      const [b] = timed(`# x ${'#'.repeat(N)} {.title}`);
      expect(b.type).toBe('title');
    });
  });

  describe('inline colour spans ([text]{color= bg=})', () => {
    it.each([
      ['many "]{"', `x${']{'.repeat(N / 2)}`],
      // markdown-it's own link scan dominates this one; a quarter of N still
      // shows a quadratic pass in the span pairing.
      ['many "[" then "]{"', `${'['.repeat(N / 4)}]{${'='.repeat(N / 4)}`],
      ['open span with long body', `[x]{${' '.repeat(N)}`],
      ['long invalid hex', `[x]{color=#${'a'.repeat(N)}}`],
      ['many "="', `[x]{${'='.repeat(N)}}`],
      ['many "#"', `[x]{color=${'#'.repeat(N)}}`],
    ])('%s', (_name, md) => {
      const blocks = timed(md);
      expect(
        blocks[0].inlines.every((i) => i.style.color === undefined),
      ).toBe(true);
    });

    it('many nested valid spans', () => {
      const k = 10_000;
      const md = `${'['.repeat(k)}${'x]{bg=#fff}'.repeat(k)}`;
      const [b] = timed(md);
      expect(getBlockText(b)).toBe('x'.repeat(k));
      expect(b.inlines.every((i) => i.style.backgroundColor === '#FFFFFF')).toBe(
        true,
      );
    });

    it('many sibling valid spans', () => {
      const k = 10_000;
      const [b] = timed('[x]{color=#123} '.repeat(k));
      expect(b.inlines[0]).toEqual({ text: 'x', style: { color: '#112233' } });
    });
  });

  describe('callout marker ([!NOTE])', () => {
    it('marker followed by a long run of spaces and text', () => {
      const blocks = timed(`> [!NOTE]${' \t'.repeat(N / 2)}x`);
      // Text on the marker line: a plain quote, as GitHub renders it.
      expect(blocks[0].type).toBe('paragraph');
    });

    it('marker then spaces then a body line', () => {
      const [box] = timed(`> [!NOTE]${' '.repeat(N)}\n> body`);
      expect(box.type).toBe('table');
    });

    it('many markers', () => {
      const blocks = timed(`> ${'[!NOTE]'.repeat(N / 7)}`);
      expect(blocks[0].type).toBe('paragraph');
    });
  });

  describe('image size title ("WxH")', () => {
    it.each([
      ['spaces around digits', `![a](/x.png "1${' '.repeat(N)}x")`],
      ['many digits', `![a](/x.png "${'1'.repeat(N)}x1")`],
      ['many x', `![a](/x.png "1${'x'.repeat(N)}1")`],
      ['digits then spaces', `![a](/x.png "1x1${' '.repeat(N)}a")`],
    ])('%s', (_name, md) => {
      const [b] = timed(md, true);
      expect(b.inlines[0].style.image).toBeDefined();
    });
  });
});
