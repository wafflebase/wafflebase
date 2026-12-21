import {
  parseRef,
  resolveConditionalFormatStyleAt,
  type Cell,
} from '@wafflebase/sheets';
import { sheetFormatProblems } from '../../builders';
import { seeds } from './trackers';

/**
 * The template list, widths and conditional formats of `trackers.ts`. Every
 * cached formula value — what a preview shows until somebody opens the sheet —
 * is checked against the real calculator in `sheet-formulas.spec.ts`.
 */
const sheet = (slug: string): Record<string, Cell> => {
  const seed = seeds.find((s) => s.slug === slug);
  if (!seed || seed.content.kind !== 'sheet') {
    throw new Error(`${slug} is not a sheet seed in trackers.ts`);
  }
  return seed.content.cells;
};
const num = (c: Record<string, Cell>, ref: string) => Number(c[ref]?.v ?? NaN);
const str = (c: Record<string, Cell>, ref: string) => c[ref]?.v ?? '';
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** The fill a seed's conditional formats give the cell at `a1`, if any. */
const cfFill = (slug: string, a1: string): string | undefined => {
  const seed = seeds.find((s) => s.slug === slug);
  if (!seed || seed.content.kind !== 'sheet') throw new Error(slug);
  const { r, c } = parseRef(a1);
  return resolveConditionalFormatStyleAt(
    seed.content.conditionalFormats ?? [],
    r,
    c,
    seed.content.cells[a1],
  )?.bg;
};

describe('sheet/trackers', () => {
  it('lists seven sheet templates', () => {
    expect(seeds.map((s) => s.slug)).toEqual([
      'expense-report',
      'inventory-tracker',
      'attendance-sheet',
      'employee-timesheet',
      'okr-tracker',
      'habit-tracker',
      'lead-pipeline',
    ]);
    for (const s of seeds) expect(s.content.kind).toBe('sheet');
  });

  it('sizes columns and writes conditional formats the store would keep', () => {
    for (const s of seeds) {
      if (s.content.kind !== 'sheet') continue;
      expect([s.slug, sheetFormatProblems(s.content)]).toEqual([s.slug, []]);
    }
  });

  it('colours each status by its value, and leaves the rest plain', () => {
    const fills = (slug: string, refs: string[]) =>
      refs.map((ref) => [str(sheet(slug), ref), cfFill(slug, ref)]);
    // Inventory: only Reorder is flagged.
    expect(fills('inventory-tracker', ['H2', 'H3', 'H5'])).toEqual([
      ['OK', undefined],
      ['Reorder', '#F4C2C5'],
      ['Reorder', '#F4C2C5'],
    ]);
    // OKRs: a traffic light, never one word taking another's colour.
    const okr = sheet('okr-tracker');
    const okrFill: Record<string, string> = {
      'On track': '#E0EAD0',
      'At risk': '#FBE8A8',
      'Off track': '#F4C2C5',
    };
    for (const r of range(2, 9)) {
      const status = str(okr, `G${r}`);
      expect(cfFill('okr-tracker', `G${r}`)).toBe(okrFill[status]);
    }
    // Attendance: absent and late marks, not present ones.
    expect(fills('attendance-sheet', ['B2', 'C3', 'D4', 'B5'])).toEqual([
      ['P', undefined],
      ['L', '#FBE8A8'],
      ['A', '#F4C2C5'],
      ['A', '#F4C2C5'],
    ]);
    // Timesheet: only the days with overtime.
    const ts = sheet('employee-timesheet');
    for (const r of range(7, 11)) {
      expect(cfFill('employee-timesheet', `F${r}`)).toBe(
        num(ts, `F${r}`) > 0 ? '#FBE8A8' : undefined,
      );
    }
    // Habits: every kept day, and no empty one.
    for (const r of range(2, 6)) {
      for (const col of ['B', 'C', 'D', 'E', 'F', 'G', 'H']) {
        expect(cfFill('habit-tracker', `${col}${r}`)).toBe(
          str(sheet('habit-tracker'), `${col}${r}`) === 'x'
            ? '#E0EAD0'
            : undefined,
        );
      }
    }
    expect(fills('expense-report', ['E8', 'E11'])).toEqual([
      ['Yes', undefined],
      ['No', '#F4C2C5'],
    ]);
    expect(fills('lead-pipeline', ['C3', 'C6'])).toEqual([
      ['Qualified', undefined],
      ['Won', '#E0EAD0'],
    ]);
  });
});
