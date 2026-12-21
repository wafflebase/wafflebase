import {
  extractReferences,
  parseRef,
  recalculateGrid,
  type Cell,
  type Grid,
} from '@wafflebase/sheets';
import { TEMPLATE_CATALOG } from './catalog';

/**
 * Every sheet seed's formulas, run through the real `@wafflebase/sheets`
 * calculator.
 *
 * A seed caches a value `v` beside each formula (see `formula()` in
 * `builders.ts`): nothing recalculates until an editor opens the document,
 * and a template is previewed far more often than it is opened. Those values
 * are hand-written, so they drift the moment a sample number changes without
 * the total under it. Rather than re-deriving each total per template, this
 * evaluates every formula with the engine the editor uses and requires the
 * cached value to be exactly what the editor would show on first recalc.
 */

type SheetContent = Extract<
  (typeof TEMPLATE_CATALOG)[number]['content'],
  { kind: 'sheet' }
>;

const SHEET_SEEDS = TEMPLATE_CATALOG.flatMap((seed) =>
  seed.content.kind === 'sheet'
    ? [[seed.slug, seed.content] as [string, SheetContent]]
    : [],
);

/**
 * Error values a formula may evaluate to on purpose, keyed `slug!A1`. Empty:
 * a sample is meant to show a working sheet, so an error in one is a bug
 * unless it is listed here with the reason it is deliberate.
 */
const DELIBERATE_ERRORS: Record<string, string> = {};

/**
 * Sheets that do not freeze exactly one header row, and why. Every other sheet
 * seed is a table whose header row stays put while the rows scroll.
 */
const FROZEN_ROWS_EXCEPTIONS: Record<string, number | undefined> = {
  // Laid out as a printed form (title, parties, then line items part-way
  // down), so there is no single header row to pin.
  invoice: undefined,
  'purchase-order': undefined,
  'expense-report': undefined,
  'employee-timesheet': undefined,
  // The header plus the weights row every weighted average reads.
  'grade-book': 2,
};

const ERROR_VALUE = /^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|ERROR!)$/;
const NUMBER = /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/**
 * Whether a cached value is what the engine evaluated. Numbers compare with a
 * relative tolerance, since a hand-written `0.1` and the engine's
 * `0.30000000000000004 - 0.2` must read as the same cell; everything else —
 * text, booleans, errors — must match the engine's string exactly.
 */
function cachedMatches(cached: string, evaluated: string): boolean {
  if (cached === evaluated) return true;
  if (!NUMBER.test(cached) || !NUMBER.test(evaluated)) return false;
  const a = Number(cached);
  const b = Number(evaluated);
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
}

const toGrid = (cells: Record<string, Cell>): Grid =>
  new Map(Object.entries(cells).map(([a1, cell]) => [a1, cell]));

/** `slug!A1 cached=… evaluated=…` for every formula whose cache is stale. */
async function staleCaches(
  slug: string,
  cells: Record<string, Cell>,
): Promise<string[]> {
  const evaluated = await recalculateGrid(toGrid(cells));
  const stale: string[] = [];
  for (const [a1, cell] of Object.entries(cells)) {
    if (!cell.f) continue;
    const want = evaluated.get(a1)?.v ?? '';
    if (!cachedMatches(cell.v ?? '', want)) {
      stale.push(`${slug}!${a1} ${cell.f} cached=${cell.v} evaluated=${want}`);
    }
  }
  return stale;
}

/** The rectangle holding every populated cell, 1-based and inclusive. */
function populatedBlock(cells: Record<string, Cell>) {
  const refs = Object.entries(cells)
    .filter(([, c]) => (c.v ?? '') !== '' || c.f)
    .map(([a1]) => parseRef(a1));
  return {
    r1: Math.min(...refs.map((r) => r.r)),
    c1: Math.min(...refs.map((r) => r.c)),
    r2: Math.max(...refs.map((r) => r.r)),
    c2: Math.max(...refs.map((r) => r.c)),
  };
}

describe('sheet seed formulas', () => {
  it('covers every sheet seed in the catalogue', () => {
    // Guards the filter above: an empty list would pass every check below.
    expect(SHEET_SEEDS.length).toBeGreaterThanOrEqual(21);
  });

  describe.each(SHEET_SEEDS)('%s', (slug, sheet) => {
    it('caches, on every formula cell, the value the engine evaluates', async () => {
      for (const [a1, c] of Object.entries(sheet.cells)) {
        if (c.f) expect(`${a1} v=${c.v ?? ''}`).toMatch(/v=.+$/);
      }
      expect(await staleCaches(slug, sheet.cells)).toEqual([]);
    });

    it('evaluates no formula to an error', async () => {
      const evaluated = await recalculateGrid(toGrid(sheet.cells));
      const errors = Object.entries(sheet.cells)
        .filter(([, c]) => c.f)
        .map(([a1]) => [a1, evaluated.get(a1)?.v ?? ''] as const)
        .filter(
          ([a1, v]) =>
            ERROR_VALUE.test(v) && !DELIBERATE_ERRORS[`${slug}!${a1}`],
        )
        .map(([a1, v]) => `${a1}=${v}`);
      expect(errors).toEqual([]);
    });

    it('references only cells inside its populated block', () => {
      // A range may run past the sample rows on purpose (room for the user's
      // own), but it must start inside the block: one that lies wholly
      // outside it reads nothing and is a typo, not headroom.
      const block = populatedBlock(sheet.cells);
      const outside: string[] = [];
      for (const [a1, c] of Object.entries(sheet.cells)) {
        if (!c.f) continue;
        for (const ref of extractReferences(c.f)) {
          const [from] = ref.replace(/\$/g, '').split(':');
          if (!/^[A-Z]+[0-9]+$/.test(from)) {
            outside.push(`${a1} ${ref} (not a bounded A1 reference)`);
            continue;
          }
          const { r, c: col } = parseRef(from);
          if (
            r < block.r1 ||
            r > block.r2 ||
            col < block.c1 ||
            col > block.c2
          ) {
            outside.push(`${a1} ${ref}`);
          }
        }
      }
      expect(outside).toEqual([]);
    });

    it('has a header row, frozen', () => {
      const frozen =
        slug in FROZEN_ROWS_EXCEPTIONS ? FROZEN_ROWS_EXCEPTIONS[slug] : 1;
      expect(sheet.frozenRows).toBe(frozen);
      // Row 1 always says what the sheet is; each frozen row carries a label,
      // or freezing it pins an empty band over the data.
      for (let row = 1; row <= Math.max(1, frozen ?? 0); row++) {
        const labels = Object.entries(sheet.cells).filter(
          ([a1, c]) => parseRef(a1).r === row && (c.v ?? '').trim() !== '',
        );
        expect([row, labels.length > 0]).toEqual([row, true]);
      }
    });
  });

  it('fails a seed whose cached value is stale', async () => {
    // The check above passing is only meaningful if it can fail: corrupt one
    // cached total in a copy and require it to be reported.
    const [slug, sheet] = SHEET_SEEDS[0];
    const [a1, cell] = Object.entries(sheet.cells).find(([, c]) => c.f)!;
    const corrupted = { ...sheet.cells, [a1]: { ...cell, v: '123456789' } };
    const stale = await staleCaches(slug, corrupted);
    expect(stale).toHaveLength(1);
    expect(stale[0]).toContain(`${slug}!${a1}`);
    expect(stale[0]).toContain('cached=123456789');
  });

  it('fails a seed whose sample number changed without its totals', async () => {
    // The drift this exists for: an input edited, the totals under it not.
    const [slug, sheet] = SHEET_SEEDS.find(
      ([s]) => s === 'monthly-budget-tracker',
    )!;
    const edited = { ...sheet.cells, B2: { ...sheet.cells.B2, v: '1' } };
    const stale = await staleCaches(slug, edited);
    // B2's own difference, the planned total and the overall difference.
    expect(stale.map((line) => line.split(' ')[0])).toEqual(
      expect.arrayContaining([`${slug}!D2`, `${slug}!B10`, `${slug}!D10`]),
    );
  });

  it('compares numbers with a tolerance and everything else exactly', () => {
    expect(cachedMatches('0.1', '0.10000000000000003')).toBe(true);
    expect(cachedMatches('1500', '1500')).toBe(true);
    expect(cachedMatches('1500', '1501')).toBe(false);
    expect(cachedMatches('0.25', '0.2500001')).toBe(false);
    expect(cachedMatches('On track', 'On Track')).toBe(false);
    expect(cachedMatches('TRUE', 'TRUE')).toBe(true);
  });
});
