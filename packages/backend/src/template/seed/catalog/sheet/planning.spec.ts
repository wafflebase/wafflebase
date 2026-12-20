import {
  parseRef,
  resolveConditionalFormatStyleAt,
  type Cell,
  type ConditionalFormatStyle,
} from '@wafflebase/sheets';
import { sheetFormatProblems } from '../../builders';
import { seeds } from './planning';

/**
 * The cached values in `planning.ts` are hand-written (see `formula()` in
 * builders), so each test here re-derives them from the template's own
 * sample data: a sample number edited without its total fails here rather
 * than shipping a wrong preview. Same approach as the "cached totals" block
 * in `catalog.spec.ts`: check the arithmetic, not a second evaluator.
 */
const cellsOf = (slug: string): Record<string, Cell> => {
  const seed = seeds.find((s) => s.slug === slug);
  if (!seed || seed.content.kind !== 'sheet') {
    throw new Error(`${slug} is not a sheet seed in planning.ts`);
  }
  return seed.content.cells;
};
const num = (c: Record<string, Cell>, ref: string) => Number(c[ref]?.v ?? NaN);
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const col = (c: Record<string, Cell>, letter: string, rows: number[]) =>
  rows.map((r) => num(c, `${letter}${r}`));

/** What a seed's conditional formats paint on the cell at `a1`, if any. */
const cfStyle = (
  slug: string,
  a1: string,
): ConditionalFormatStyle | undefined => {
  const seed = seeds.find((s) => s.slug === slug);
  if (!seed || seed.content.kind !== 'sheet') throw new Error(slug);
  const { r, c } = parseRef(a1);
  return resolveConditionalFormatStyleAt(
    seed.content.conditionalFormats ?? [],
    r,
    c,
    seed.content.cells[a1],
  );
};

describe('planning sheet seeds', () => {
  it('has seven templates', () => {
    expect(seeds).toHaveLength(7);
  });

  it('caches a value on every formula cell', () => {
    for (const seed of seeds) {
      if (seed.content.kind !== 'sheet') continue;
      for (const [ref, c] of Object.entries(seed.content.cells)) {
        if (c.f) expect(`${seed.slug}!${ref} v=${c.v ?? ''}`).toMatch(/v=.+$/);
      }
    }
  });

  it('sizes columns and writes conditional formats the store would keep', () => {
    for (const seed of seeds) {
      if (seed.content.kind !== 'sheet') continue;
      expect([seed.slug, sheetFormatProblems(seed.content)]).toEqual([
        seed.slug,
        [],
      ]);
    }
  });

  it('project-timeline: end weeks, span and bars match start + length', () => {
    const c = cellsOf('project-timeline');
    const weekCols = ['E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
    // The headers are the week numbers every bar cell compares against.
    weekCols.forEach((letter, i) => expect(num(c, `${letter}1`)).toBe(i + 1));
    const tasks = range(2, 7);
    for (const r of tasks) {
      const start = num(c, `B${r}`);
      const end = start + num(c, `C${r}`) - 1;
      expect(num(c, `D${r}`)).toBe(end);
      weekCols.forEach((letter, i) => {
        const ref = `${letter}${r}`;
        const inSpan = i + 1 >= start && i + 1 <= end;
        // The formula reads its own column's week against this row's span …
        expect(c[ref]?.f).toBe(
          `=IF(AND(${letter}$1>=$B${r},${letter}$1<=$D${r}),"■","·")`,
        );
        // … its cached value is what that evaluates to …
        expect(`${ref} ${c[ref]?.v}`).toBe(`${ref} ${inSpan ? '■' : '·'}`);
        // … and the bar is the conditional format, not a static fill.
        expect(c[ref]?.s?.bg).toBeUndefined();
        expect(`${ref} ${cfStyle('project-timeline', ref)?.bg}`).toBe(
          `${ref} ${inSpan ? '#FAD7B0' : undefined}`,
        );
      });
    }
    // The marker vanishes into the bar: same colour as the fill.
    const bar = cfStyle('project-timeline', 'E2');
    expect(bar?.tc).toBe(bar?.bg);
    // Nothing outside the spans is filled: the Project line and the notes
    // sit inside the rule's range but carry no marker.
    for (const ref of [...weekCols.map((l) => `${l}8`), 'A11', 'A12']) {
      expect(`${ref} ${cfStyle('project-timeline', ref)?.bg}`).toBe(
        `${ref} undefined`,
      );
    }
    // Copying cells doesn't carry the rule, so it already covers weeks up to
    // 28 (AF) and rows up to 60: a marker written there gets its bar, and
    // one just past either edge doesn't.
    const marker: Cell = { v: '■' };
    const fillAt = (a1: string) => {
      const { r, c: col } = parseRef(a1);
      const seed = seeds.find((s) => s.slug === 'project-timeline');
      if (seed?.content.kind !== 'sheet') throw new Error('project-timeline');
      return resolveConditionalFormatStyleAt(
        seed.content.conditionalFormats ?? [],
        r,
        col,
        marker,
      )?.bg;
    };
    expect(['M2', 'AF2', 'E60', 'AF60'].map(fillAt)).toEqual(
      Array(4).fill('#FAD7B0'),
    );
    expect(['AG2', 'E61', 'E1'].map(fillAt)).toEqual(Array(3).fill(undefined));
    const first = Math.min(...col(c, 'B', tasks));
    const last = Math.max(...col(c, 'D', tasks));
    expect(num(c, 'B8')).toBe(first);
    expect(num(c, 'D8')).toBe(last);
    expect(num(c, 'C8')).toBe(last - first + 1);
  });

  it('event-budget and grade-book: statuses colour by value', () => {
    const event = cellsOf('event-budget');
    const eventFill: Record<string, string | undefined> = {
      Paid: '#E0EAD0',
      Deposit: '#FBE8A8',
      Quoted: undefined,
      '—': undefined,
    };
    for (const r of range(2, 9)) {
      const status = String(event[`B${r}`]?.v);
      expect([status, cfStyle('event-budget', `B${r}`)?.bg]).toEqual([
        status,
        eventFill[status],
      ]);
    }
    const grades = cellsOf('grade-book');
    const gradeFill: Record<string, string | undefined> = {
      A: '#E0EAD0',
      B: undefined,
      C: undefined,
      D: '#FBE8A8',
      F: '#F4C2C5',
    };
    for (const r of range(3, 8)) {
      const g = String(grades[`H${r}`]?.v);
      expect([g, cfStyle('grade-book', `H${r}`)?.bg]).toEqual([
        g,
        gradeFill[g],
      ]);
    }
    // The summary's letters are the legend.
    for (const r of range(2, 6)) {
      const g = String(grades[`J${r}`]?.v);
      expect(cfStyle('grade-book', `J${r}`)?.bg).toBe(gradeFill[g]);
    }
  });

  it('purchase-order: amounts, subtotal, tax and total', () => {
    const c = cellsOf('purchase-order');
    let subtotal = 0;
    for (const r of range(12, 15)) {
      const amount = num(c, `C${r}`) * num(c, `D${r}`);
      expect(num(c, `E${r}`)).toBe(amount);
      subtotal += amount;
    }
    expect(num(c, 'E18')).toBe(subtotal);
    expect(num(c, 'E20')).toBeCloseTo(subtotal * 0.08, 9);
    expect(num(c, 'E21')).toBeCloseTo(
      subtotal + num(c, 'E19') + subtotal * 0.08,
      9,
    );
  });

  it('profit-and-loss-statement: every derived line and the year', () => {
    const c = cellsOf('profit-and-loss-statement');
    const year = (r: number) =>
      sum(['B', 'C', 'D', 'E'].map((q) => num(c, `${q}${r}`)));
    for (const q of ['B', 'C', 'D', 'E']) {
      const v = (r: number) => num(c, `${q}${r}`);
      expect(v(4)).toBe(v(2) + v(3));
      expect(v(6)).toBe(v(4) - v(5));
      expect(v(14)).toBe(sum(range(9, 13).map(v)));
      expect(v(16)).toBe(v(6) - v(14));
      expect(v(17)).toBe(v(16) > 0 ? v(16) * 0.25 : 0);
      expect(v(18)).toBe(v(16) - v(17));
    }
    // Input lines and the tax line sum their quarters.
    for (const r of [2, 3, 5, 9, 10, 11, 12, 13, 17]) {
      expect(num(c, `F${r}`)).toBe(year(r));
    }
    // Derived lines apply the same formula to the year column.
    const f = (r: number) => num(c, `F${r}`);
    expect(f(4)).toBe(f(2) + f(3));
    expect(f(6)).toBe(f(4) - f(5));
    expect(f(14)).toBe(sum(range(9, 13).map(f)));
    expect(f(16)).toBe(f(6) - f(14));
    expect(f(18)).toBe(f(16) - f(17));
    for (const q of ['B', 'C', 'D', 'E', 'F']) {
      expect(num(c, `${q}7`)).toBeCloseTo(
        num(c, `${q}6`) / num(c, `${q}4`),
        12,
      );
      expect(num(c, `${q}19`)).toBeCloseTo(
        num(c, `${q}18`) / num(c, `${q}4`),
        12,
      );
    }
  });

  it('decision-matrix: weighted scores, ranks and the winner', () => {
    const c = cellsOf('decision-matrix');
    const criteria = range(2, 6);
    const weights = col(c, 'B', criteria);
    expect(num(c, 'B7')).toBeCloseTo(sum(weights), 12);
    const options = ['C', 'D', 'E'];
    const scores = options.map((o) =>
      sum(criteria.map((r, i) => weights[i] * num(c, `${o}${r}`))),
    );
    options.forEach((o, i) => {
      expect(num(c, `${o}7`)).toBeCloseTo(scores[i], 12);
      expect(num(c, `${o}8`)).toBe(
        1 + scores.filter((s) => s > scores[i]).length,
      );
    });
    const best = scores.indexOf(Math.max(...scores));
    expect(c.H2?.v).toBe(c[`${options[best]}1`]?.v);
    const sorted = [...scores].sort((a, b) => b - a);
    expect(num(c, 'H3')).toBeCloseTo(sorted[0] - sorted[1], 12);
  });

  it('event-budget: differences, totals and the summary', () => {
    const c = cellsOf('event-budget');
    const items = range(2, 9);
    for (const r of items) {
      expect(num(c, `E${r}`)).toBe(num(c, `C${r}`) - num(c, `D${r}`));
    }
    for (const letter of ['C', 'D', 'E']) {
      expect(num(c, `${letter}10`)).toBe(sum(col(c, letter, items)));
    }
    expect(num(c, 'H3')).toBe(num(c, 'D10'));
    expect(num(c, 'H4')).toBe(num(c, 'H2') - num(c, 'H3'));
    expect(num(c, 'H6')).toBeCloseTo(num(c, 'H3') / num(c, 'H5'), 12);
  });

  it('savings-goal-tracker: remaining, monthly, progress and bars', () => {
    const c = cellsOf('savings-goal-tracker');
    const bar = (p: number) => {
      const filled = Math.round(p * 10);
      return '█'.repeat(filled) + '░'.repeat(10 - filled);
    };
    const goals = range(2, 5);
    for (const r of goals) {
      const target = num(c, `B${r}`);
      const saved = num(c, `C${r}`);
      const left = Math.max(0, target - saved);
      const months = num(c, `E${r}`);
      const progress = Math.min(1, saved / target);
      expect(num(c, `D${r}`)).toBe(left);
      expect(num(c, `F${r}`)).toBeCloseTo(months > 0 ? left / months : 0, 12);
      expect(num(c, `G${r}`)).toBeCloseTo(progress, 12);
      expect(c[`H${r}`]?.v).toBe(bar(progress));
    }
    for (const letter of ['B', 'C', 'D', 'F']) {
      expect(num(c, `${letter}6`)).toBeCloseTo(sum(col(c, letter, goals)), 9);
    }
    expect(num(c, 'G6')).toBeCloseTo(num(c, 'C6') / num(c, 'B6'), 12);
    expect(c.H6?.v).toBe(bar(num(c, 'G6')));
    // Savings past the targets must not ask REPT for a negative repeat.
    for (const r of [...goals, 6]) {
      expect(c[`H${r}`]?.f).toContain(`MIN(1,MAX(0,G${r}))`);
    }
  });

  it('grade-book: weighted averages, grades, class averages and counts', () => {
    const c = cellsOf('grade-book');
    const marks = ['B', 'C', 'D', 'E', 'F'];
    const weights = marks.map((m) => num(c, `${m}2`));
    expect(num(c, 'G2')).toBeCloseTo(sum(weights), 12);
    const students = range(3, 8);
    const letter = (avg: number) =>
      avg >= 90
        ? 'A'
        : avg >= 80
          ? 'B'
          : avg >= 70
            ? 'C'
            : avg >= 60
              ? 'D'
              : 'F';
    for (const r of students) {
      const avg = sum(marks.map((m, i) => weights[i] * num(c, `${m}${r}`)));
      expect(num(c, `G${r}`)).toBeCloseTo(avg, 9);
      expect(c[`H${r}`]?.v).toBe(letter(avg));
    }
    for (const m of [...marks, 'G']) {
      expect(num(c, `${m}9`)).toBeCloseTo(
        sum(col(c, m, students)) / students.length,
        9,
      );
    }
    const grades = students.map((r) => c[`H${r}`]?.v);
    for (const r of range(2, 6)) {
      const g = c[`J${r}`]?.v;
      expect(num(c, `K${r}`)).toBe(grades.filter((x) => x === g).length);
    }
  });
});
