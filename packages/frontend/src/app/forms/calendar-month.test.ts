// @vitest-environment dom-free
import { describe, expect, it } from 'vitest';
import {
  WEEK_ORDER,
  arrowDayDelta,
  monthCells,
  monthOf,
  shiftMonth,
} from './calendar-month';

describe('calendar-month', () => {
  it('orders the week Sunday first', () => {
    expect(WEEK_ORDER).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('pads a month to its first weekday, Sunday first', () => {
    // 1 Aug 2026 is a Saturday: six blanks, then 31 days.
    const cells = monthCells('2026-08');
    expect(cells.slice(0, 7)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      '2026-08-01',
    ]);
    expect(cells).toHaveLength(6 + 31);
    expect(cells.at(-1)).toBe('2026-08-31');
    // 1 Nov 2026 is a Sunday: no blanks.
    expect(monthCells('2026-11')[0]).toBe('2026-11-01');
    // February of a leap year.
    expect(monthCells('2028-02').filter(Boolean)).toHaveLength(29);
  });

  it('reads and shifts months across a year boundary', () => {
    expect(monthOf('2026-12-31')).toBe('2026-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2027-01', -1)).toBe('2026-12');
    expect(shiftMonth('2026-03', -15)).toBe('2024-12');
  });

  it('maps arrow keys to day steps', () => {
    expect(arrowDayDelta('ArrowLeft')).toBe(-1);
    expect(arrowDayDelta('ArrowRight')).toBe(1);
    expect(arrowDayDelta('ArrowUp')).toBe(-7);
    expect(arrowDayDelta('ArrowDown')).toBe(7);
    expect(arrowDayDelta('Enter')).toBeUndefined();
    expect(arrowDayDelta('toString')).toBeUndefined();
  });

  it('stays inside the years a form date can name', () => {
    expect(shiftMonth('9999-12', 1)).toBe('9999-12');
    expect(shiftMonth('0001-01', -1)).toBe('0001-01');
    expect(shiftMonth('0099-12', 1)).toBe('0100-01');
    const cells = monthCells('9999-12').filter(Boolean);
    expect(cells).toHaveLength(31);
    expect(cells.at(-1)).toBe('9999-12-31');
  });
});
