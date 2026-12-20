import {
  parseRef,
  resolveConditionalFormatStyleAt,
  type Cell,
} from '@wafflebase/sheets';
import { sheetFormatProblems } from '../../builders';
import { seeds } from './trackers';

/**
 * The cached values in `trackers.ts` are what a preview shows until somebody
 * opens the sheet, so each one is re-derived here from the sample rows it
 * summarises — read back out of the cells, not from the arrays that built
 * them — and an edited sample number without its total fails CI.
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

  it('caches a value on every formula cell', () => {
    for (const s of seeds) {
      if (s.content.kind !== 'sheet') continue;
      for (const [ref, c] of Object.entries(s.content.cells)) {
        if (c.f) expect(`${s.slug}!${ref} v=${c.v ?? ''}`).toMatch(/v=.+$/);
      }
    }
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

  it('expense-report', () => {
    const c = sheet('expense-report');
    const items = range(8, 13).filter((r) => str(c, `D${r}`) !== '');
    const sumOf = (pred: (r: number) => boolean) =>
      items.filter(pred).reduce((acc, r) => acc + num(c, `D${r}`), 0);
    const total = sumOf(() => true);
    expect(num(c, 'D15')).toBe(total);
    expect(num(c, 'D17')).toBe(total - num(c, 'D16'));
    for (const r of range(8, 11)) {
      expect(num(c, `H${r}`)).toBe(
        sumOf((row) => str(c, `C${row}`) === str(c, `G${r}`)),
      );
    }
    expect(num(c, 'H12')).toBe(total);
    expect(num(c, 'H14')).toBe(
      items.filter((r) => str(c, `E${r}`) === 'No').length,
    );
  });

  it('inventory-tracker', () => {
    const c = sheet('inventory-tracker');
    const items = range(2, 200).filter((r) => str(c, `B${r}`) !== '');
    let value = 0;
    for (const r of items) {
      const v = num(c, `D${r}`) * num(c, `F${r}`);
      expect(num(c, `G${r}`)).toBe(v);
      expect(str(c, `H${r}`)).toBe(
        num(c, `D${r}`) <= num(c, `E${r}`) ? 'Reorder' : 'OK',
      );
      value += v;
    }
    expect(num(c, 'K2')).toBe(items.length);
    expect(num(c, 'K3')).toBe(
      items.filter((r) => str(c, `H${r}`) === 'Reorder').length,
    );
    expect(num(c, 'K4')).toBe(value);
  });

  it('attendance-sheet', () => {
    const c = sheet('attendance-sheet');
    const days = ['B', 'C', 'D', 'E', 'F'];
    const marks = (r: number) => days.map((col) => str(c, `${col}${r}`));
    let p = 0;
    let a = 0;
    let l = 0;
    for (const r of range(2, 7)) {
      const m = marks(r);
      const count = (x: string) => m.filter((v) => v === x).length;
      expect(num(c, `G${r}`)).toBe(count('P'));
      expect(num(c, `H${r}`)).toBe(count('A'));
      expect(num(c, `I${r}`)).toBe(count('L'));
      expect(num(c, `J${r}`)).toBeCloseTo(
        (count('P') + count('L')) / m.length,
        12,
      );
      p += count('P');
      a += count('A');
      l += count('L');
    }
    for (const col of days) {
      const inClass = range(2, 7).filter((r) =>
        ['P', 'L'].includes(str(c, `${col}${r}`)),
      ).length;
      expect(num(c, `${col}9`)).toBe(inClass);
    }
    expect(num(c, 'G9')).toBe(p);
    expect(num(c, 'H9')).toBe(a);
    expect(num(c, 'I9')).toBe(l);
    expect(num(c, 'J9')).toBeCloseTo((p + l) / (p + a + l), 12);
  });

  it('employee-timesheet', () => {
    const c = sheet('employee-timesheet');
    let hours = 0;
    let regular = 0;
    let overtime = 0;
    for (const r of range(7, 11)) {
      const h = num(c, `D${r}`);
      expect(num(c, `E${r}`)).toBe(Math.min(h, 8));
      expect(num(c, `F${r}`)).toBe(Math.max(h - 8, 0));
      hours += h;
      regular += Math.min(h, 8);
      overtime += Math.max(h - 8, 0);
    }
    expect(num(c, 'D12')).toBe(hours);
    expect(num(c, 'E12')).toBe(regular);
    expect(num(c, 'F12')).toBe(overtime);
    const rate = num(c, 'E4');
    expect(num(c, 'F14')).toBe(regular * rate);
    expect(num(c, 'F15')).toBe(overtime * rate * 1.5);
    expect(num(c, 'F16')).toBe(regular * rate + overtime * rate * 1.5);
  });

  it('okr-tracker', () => {
    const c = sheet('okr-tracker');
    const krs = range(2, 100).filter((r) => str(c, `C${r}`) !== '');
    const progress: number[] = [];
    for (const r of krs) {
      const start = num(c, `C${r}`);
      const p = Math.min(
        1,
        Math.max(0, (num(c, `E${r}`) - start) / (num(c, `D${r}`) - start)),
      );
      expect(num(c, `F${r}`)).toBeCloseTo(p, 12);
      expect(str(c, `G${r}`)).toBe(
        p >= 0.7 ? 'On track' : p >= 0.4 ? 'At risk' : 'Off track',
      );
      progress.push(p);
    }
    const statuses = krs.map((r) => str(c, `G${r}`));
    for (const [ref, status] of [
      ['J2', 'On track'],
      ['J3', 'At risk'],
      ['J4', 'Off track'],
    ]) {
      expect(num(c, ref)).toBe(statuses.filter((s) => s === status).length);
    }
    expect(num(c, 'J5')).toBeCloseTo(
      progress.reduce((x, y) => x + y, 0) / progress.length,
      12,
    );
  });

  it('habit-tracker', () => {
    const c = sheet('habit-tracker');
    const days = ['B', 'C', 'D', 'E', 'F', 'G', 'H'];
    let done = 0;
    let goal = 0;
    for (const r of range(2, 6)) {
      const d = days.filter((col) => str(c, `${col}${r}`) === 'x').length;
      expect(num(c, `I${r}`)).toBe(d);
      expect(num(c, `K${r}`)).toBeCloseTo(Math.min(1, d / num(c, `J${r}`)), 12);
      done += d;
      goal += num(c, `J${r}`);
    }
    for (const col of days) {
      expect(num(c, `${col}8`)).toBe(
        range(2, 6).filter((r) => str(c, `${col}${r}`) === 'x').length,
      );
    }
    expect(num(c, 'I8')).toBe(done);
    expect(num(c, 'J8')).toBe(goal);
    expect(num(c, 'K8')).toBeCloseTo(Math.min(1, done / goal), 12);
  });

  it('lead-pipeline', () => {
    const c = sheet('lead-pipeline');
    const deals = range(2, 200).filter((r) => str(c, `A${r}`) !== '');
    const chance = new Map(
      range(2, 6).map((r) => [str(c, `I${r}`), num(c, `J${r}`)]),
    );
    let weighted = 0;
    for (const r of deals) {
      const w = num(c, `D${r}`) * (chance.get(str(c, `C${r}`)) ?? 0);
      expect(num(c, `E${r}`)).toBe(w);
      weighted += w;
    }
    let count = 0;
    let value = 0;
    for (const r of range(2, 6)) {
      const inStage = deals.filter((d) => str(c, `C${d}`) === str(c, `I${r}`));
      const v = inStage.reduce((acc, d) => acc + num(c, `D${d}`), 0);
      expect(num(c, `K${r}`)).toBe(inStage.length);
      expect(num(c, `L${r}`)).toBe(v);
      count += inStage.length;
      value += v;
    }
    expect(num(c, 'K7')).toBe(count);
    expect(num(c, 'L7')).toBe(value);
    expect(num(c, 'L8')).toBe(weighted);
  });
});
