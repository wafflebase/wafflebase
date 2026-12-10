import { resolveWindow } from './analytics-window';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('resolveWindow', () => {
  it('defaults to the last 30 days', () => {
    const before = Date.now();
    const [lo, hi] = resolveWindow();
    expect(hi.getTime()).toBeGreaterThanOrEqual(before);
    expect(hi.getTime() - lo.getTime()).toBe(30 * DAY_MS);
  });

  it('keeps an in-range window as given', () => {
    const [lo, hi] = resolveWindow('2026-01-01', '2026-02-01');
    expect(lo.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(hi.toISOString()).toBe('2026-02-01T00:00:00.000Z');
  });

  it('falls back to defaults on unparsable bounds', () => {
    const [lo, hi] = resolveWindow('nope', 'nope');
    expect(hi.getTime() - lo.getTime()).toBe(30 * DAY_MS);
  });

  it('swaps a reversed range', () => {
    const [lo, hi] = resolveWindow('2026-02-01', '2026-01-01');
    expect(lo < hi).toBe(true);
  });

  it('clamps extreme dates so downstream day math stays valid', () => {
    const before = Date.now();
    const [lo, hi] = resolveWindow('-271821-04-20', '+275760-09-13');
    expect(lo.toISOString()).toBe('2000-01-01T00:00:00.000Z');
    expect(hi.getTime()).toBeLessThanOrEqual(Date.now() + DAY_MS);
    expect(hi.getTime()).toBeGreaterThanOrEqual(before + DAY_MS);
    // The warehouse queries up to `to + 1 day`; that must be a valid Date.
    expect(() => new Date(hi.getTime() + DAY_MS).toISOString()).not.toThrow();
  });
});
