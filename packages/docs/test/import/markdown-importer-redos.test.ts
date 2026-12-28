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
 * must import the content intact.
 *
 * Each case is timed at a quarter of its size and at full size, and the
 * growth between them is what is asserted: linear work grows about 4x, a
 * quadratic pass about 16x. A fixed millisecond budget, or one relative to
 * markdown-it, flakes on a coverage-instrumented CI runner, which slows our
 * code (instrumented) and markdown-it (not) by different factors; the growth
 * ratio is measured on one machine under one instrumentation, so both cancel.
 * The clock is this thread's CPU time. Elapsed time also counts the turns a
 * busy machine gives to other processes, and the process's CPU time the GC and
 * JIT threads; either can land on one size only.
 */
const N = 100_000;
/** Allowed growth from n/4 to n: linear is ~4, quadratic ~16. */
const MAX_GROWTH = 9;
/** Below this a full-size run is fast whatever its growth: timer noise. */
const FLOOR_MS = 15;

type Build = (n: number) => string;

function parse(md: string, images: boolean): Block[] {
  return parseMarkdownToBlocks(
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
}

/** Node before 22.19 has only the process-wide clock, the next best one. */
function cpuMs(): number {
  const { user, system } = process.threadCpuUsage?.() ?? process.cpuUsage();
  return (user + system) / 1000;
}

/** Best of two runs, so one GC pause does not decide the case. */
function bestMs(work: () => void): number {
  let best = Infinity;
  for (let i = 0; i < 2; i++) {
    const start = cpuMs();
    work();
    best = Math.min(best, cpuMs() - start);
  }
  return best;
}

/** `full` is the time of the same work as `small` on four times the input. */
function expectLinear(small: number, full: number): void {
  if (full >= FLOOR_MS) {
    expect(full / Math.max(small, 1)).toBeLessThan(MAX_GROWTH);
  }
}

function timed(build: Build, images = false, n = N): Block[] {
  const quarter = build(n / 4);
  const full = build(n);
  expectLinear(
    bestMs(() => parse(quarter, images)),
    bestMs(() => parse(full, images)),
  );
  return parse(full, images);
}

/** Warm the parser and the JIT so the first case is not charged for it. */
function warmUp(): void {
  parseMarkdownToBlocks('warm up '.repeat(1000));
}

describe('markdown importer: pathological inputs stay linear', () => {
  warmUp();

  // Fixed times: real quadratic work is slow enough to time out under coverage.
  it('the growth check itself rejects quadratic times', () => {
    expect(() => expectLinear(20, 320)).toThrow();
    expect(() => expectLinear(20, 80)).not.toThrow();
  });

  it('the clock counts work done on this thread', () => {
    const until = performance.now() + 20;
    const spent = bestMs(() => {
      do parse('some *text*', false);
      while (performance.now() < until);
    });
    expect(spent).toBeGreaterThan(0);
  });

  describe('trailing block attributes ({.title} / {align=})', () => {
    it.each([
      ['spaces with no brace', (n: number) => `a${' '.repeat(n)}b`],
      ['many " {"', (n: number) => `a${' {'.repeat(n / 2)}`],
      ['unclosed brace then "="', (n: number) => `a {${'='.repeat(n)}`],
      ['unclosed brace then spaces', (n: number) => `a {${' '.repeat(n)}x`],
      ['long body of dots', (n: number) => `a {${'.'.repeat(n)}}`],
      ['long body of spaces', (n: number) => `a {${' '.repeat(n)}.title}`],
      ['many "{}"', (n: number) => `a ${'{}'.repeat(n / 2)}`],
    ])('%s', (_name, build) => {
      const blocks = timed(build);
      expect(blocks[0].type).toBe('paragraph');
      expect(blocks[0].style.alignment).toBe(DEFAULT_BLOCK_STYLE.alignment);
    });

    it('a long run before a valid attribute block still applies it', () => {
      const [b] = timed((n) => `${'x '.repeat(n / 2)}end {align=center}`);
      expect(b.style.alignment).toBe('center');
      expect(getBlockText(b).endsWith('end')).toBe(true);
    });

    it('many "#" in a heading line', () => {
      const [b] = timed((n) => `# x ${'#'.repeat(n)} {.title}`);
      expect(b.type).toBe('title');
    });
  });

  describe('inline colour spans ([text]{color= bg=})', () => {
    it.each([
      ['many "]{"', (n: number) => `x${']{'.repeat(n / 2)}`],
      // markdown-it's own link scan dominates this one, so a quarter of N
      // keeps the run short; a quadratic span pairing would still show.
      [
        'many "[" then "]{"',
        (n: number) => `${'['.repeat(n / 4)}]{${'='.repeat(n / 4)}`,
      ],
      ['open span with long body', (n: number) => `[x]{${' '.repeat(n)}`],
      ['long invalid hex', (n: number) => `[x]{color=#${'a'.repeat(n)}}`],
      ['many "="', (n: number) => `[x]{${'='.repeat(n)}}`],
      ['many "#"', (n: number) => `[x]{color=${'#'.repeat(n)}}`],
    ])('%s', (_name, build) => {
      const blocks = timed(build);
      expect(
        blocks[0].inlines.every((i) => i.style.color === undefined),
      ).toBe(true);
    });

    it('many nested valid spans', () => {
      const k = 10_000;
      const [b] = timed(
        (n) => `${'['.repeat(n)}${'x]{bg=#fff}'.repeat(n)}`,
        false,
        k,
      );
      expect(getBlockText(b)).toBe('x'.repeat(k));
      expect(b.inlines.every((i) => i.style.backgroundColor === '#FFFFFF')).toBe(
        true,
      );
    });

    it('many sibling valid spans', () => {
      const k = 10_000;
      const [b] = timed((n) => '[x]{color=#123} '.repeat(n), false, k);
      expect(b.inlines[0]).toEqual({ text: 'x', style: { color: '#112233' } });
    });
  });

  describe('callout marker ([!NOTE])', () => {
    it('marker followed by a long run of spaces and text', () => {
      const blocks = timed((n) => `> [!NOTE]${' \t'.repeat(n / 2)}x`);
      // Text on the marker line: a plain quote, as GitHub renders it.
      expect(blocks[0].type).toBe('paragraph');
    });

    it('marker then spaces then a body line', () => {
      const [box] = timed((n) => `> [!NOTE]${' '.repeat(n)}\n> body`);
      expect(box.type).toBe('table');
    });

    it('many markers', () => {
      const blocks = timed((n) => `> ${'[!NOTE]'.repeat(Math.floor(n / 7))}`);
      expect(blocks[0].type).toBe('paragraph');
    });
  });

  describe('image size title ("WxH")', () => {
    it.each([
      ['spaces around digits', (n: number) => `![a](/x.png "1${' '.repeat(n)}x")`],
      ['many digits', (n: number) => `![a](/x.png "${'1'.repeat(n)}x1")`],
      ['many x', (n: number) => `![a](/x.png "1${'x'.repeat(n)}1")`],
      ['digits then spaces', (n: number) => `![a](/x.png "1x1${' '.repeat(n)}a")`],
    ])('%s', (_name, build) => {
      const [b] = timed(build, true);
      expect(b.inlines[0].style.image).toBeDefined();
    });
  });
});
