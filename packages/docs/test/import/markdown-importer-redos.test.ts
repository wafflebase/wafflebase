import { describe, it, expect } from 'vitest';
import MarkdownIt from 'markdown-it';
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
 * must import the content intact in time proportional to markdown-it's own
 * parse of the same input.
 *
 * The budget is relative, not a fixed number of milliseconds: markdown-it
 * dominates these inputs and its cost swings several-fold between a laptop
 * and a coverage-instrumented CI runner, while a quadratic pass of our own at
 * this size would take seconds and still trip the ratio.
 */
const N = 100_000;
/** Our walk may cost this many times markdown-it's parse of the same input. */
const RATIO = 4;
/** Absorbs timer noise when markdown-it finishes in a few milliseconds. */
const SLACK_MS = 50;

const reference = new MarkdownIt('default', {
  html: false,
  linkify: false,
  breaks: false,
});

function elapsedMs(run: () => void): number {
  const start = performance.now();
  run();
  return performance.now() - start;
}

function timed(md: string, images = false): Block[] {
  const markdownItMs = elapsedMs(() => reference.parse(md, {}));
  let blocks: Block[] = [];
  const importerMs = elapsedMs(() => {
    blocks = parseMarkdownToBlocks(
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
  });
  expect(importerMs).toBeLessThan(RATIO * markdownItMs + SLACK_MS);
  return blocks;
}

/** Warm both parsers and the JIT so the first case is not charged for it. */
function warmUp(): void {
  const text = 'warm up '.repeat(1000);
  reference.parse(text, {});
  parseMarkdownToBlocks(text);
}

describe('markdown importer: pathological inputs stay linear', () => {
  warmUp();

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
      // markdown-it's own link scan dominates this one, so a quarter of N
      // keeps the run short; a quadratic span pairing would still show.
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
