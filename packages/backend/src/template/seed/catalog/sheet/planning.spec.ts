import {
  parseRef,
  resolveConditionalFormatStyleAt,
  type Cell,
  type ConditionalFormatStyle,
} from '@wafflebase/sheets';
import { sheetFormatProblems } from '../../builders';
import { seeds } from './planning';

/**
 * What the calculator cannot tell about `planning.ts`: widths, conditional
 * formats, and formulas whose shape matters beyond the sample. Every cached
 * formula value is checked against the real calculator in
 * `sheet-formulas.spec.ts`.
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

  it('sizes columns and writes conditional formats the store would keep', () => {
    for (const seed of seeds) {
      if (seed.content.kind !== 'sheet') continue;
      expect([seed.slug, sheetFormatProblems(seed.content)]).toEqual([
        seed.slug,
        [],
      ]);
    }
  });

  it('project-timeline: each week cell draws its own bar', () => {
    const c = cellsOf('project-timeline');
    const weekCols = ['E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
    // The headers are the week numbers every bar cell compares against.
    weekCols.forEach((letter, i) => expect(num(c, `${letter}1`)).toBe(i + 1));
    const tasks = range(2, 7);
    for (const r of tasks) {
      const start = num(c, `B${r}`);
      const end = start + num(c, `C${r}`) - 1;
      weekCols.forEach((letter, i) => {
        const ref = `${letter}${r}`;
        const inSpan = i + 1 >= start && i + 1 <= end;
        // The formula reads its own column's week against this row's span …
        expect(c[ref]?.f).toBe(
          `=IF(AND(${letter}$1>=$B${r},${letter}$1<=$D${r}),"■","·")`,
        );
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

  it('savings-goal-tracker: a goal saved past its target still draws a bar', () => {
    const c = cellsOf('savings-goal-tracker');
    // Savings past the targets must not ask REPT for a negative repeat.
    for (const r of [...range(2, 5), 6]) {
      expect(c[`H${r}`]?.f).toContain(`MIN(1,MAX(0,G${r}))`);
    }
  });
});
