import { isAdminUser, parseAdminIds } from './admin-ids';

describe('parseAdminIds', () => {
  it('is empty when unset, which is what keeps the admin routes shut', () => {
    // Treating "unconfigured" as "anyone" is the one failure direction this
    // cannot take.
    expect(parseAdminIds(undefined).size).toBe(0);
    expect(parseAdminIds('').size).toBe(0);
  });

  it('reads a comma-separated list, trimming space', () => {
    expect([...parseAdminIds('7, 9,11')]).toEqual([7, 9, 11]);
  });

  it('drops anything that is not a positive integer', () => {
    // `0` and `-1` are ids a parser could plausibly produce from junk, and
    // granting admin to one of them is the failure this prevents.
    expect([...parseAdminIds('7,abc,,0,-1,3.5,9')]).toEqual([7, 9]);
  });

  it('de-duplicates', () => {
    expect([...parseAdminIds('7,7,7')]).toEqual([7]);
  });
});

describe('isAdminUser', () => {
  const config = (raw: string | undefined) => ({
    get: (key: string) => (key === 'WAFFLEBASE_ADMIN_IDS' ? raw : undefined),
  });

  it('reads the new variable only', () => {
    // The retired reviewer and moderator lists grant nothing.
    const retired = {
      get: (key: string) =>
        key === 'WAFFLEBASE_TEMPLATE_REVIEWER_IDS' ? '7' : undefined,
    };
    expect(isAdminUser(retired as never, 7)).toBe(false);
    expect(isAdminUser(config('7') as never, 7)).toBe(true);
  });

  it('accepts a string id and refuses a missing or junk one', () => {
    expect(isAdminUser(config('7') as never, '7')).toBe(true);
    expect(isAdminUser(config('7') as never, undefined)).toBe(false);
    expect(isAdminUser(config('7') as never, 'seven')).toBe(false);
  });

  it('refuses strings Number() would loosely coerce to an allowed id', () => {
    for (const loose of [' 7 ', '0x7', '7e0', '+7', '7.0', '']) {
      expect(isAdminUser(config('7') as never, loose)).toBe(false);
    }
  });

  it('refuses non-integer and non-positive numbers', () => {
    expect(isAdminUser(config('7') as never, 7.5)).toBe(false);
    expect(isAdminUser(config('7') as never, NaN)).toBe(false);
    expect(isAdminUser(config('7') as never, 0)).toBe(false);
    expect(isAdminUser(config('7') as never, -7)).toBe(false);
  });
});
