import { TEMPLATE_CATALOG } from './catalog';
import {
  localeProblems,
  seedFamilyKey,
  seedLocale,
  slugLocale,
} from './locale';

describe('seed locale', () => {
  it('derives the locale from the slug', () => {
    expect(slugLocale('meeting-notes')).toBe('en');
    expect(slugLocale('meeting-notes.ko')).toBe('ko');
    expect(seedLocale({ slug: 'meeting-notes.ko' })).toBe('ko');
    expect(seedLocale({ slug: 'meeting-notes', locale: 'en' })).toBe('en');
  });

  it('defaults the family key to the en slug', () => {
    expect(seedFamilyKey({ slug: 'meeting-notes' })).toBe('meeting-notes');
    expect(seedFamilyKey({ slug: 'meeting-notes.ko' })).toBe('meeting-notes');
    expect(
      seedFamilyKey({ slug: 'weekly-report.ko', familyKey: 'status-report' }),
    ).toBe('status-report');
  });

  it('accepts a consistent catalogue', () => {
    expect(
      localeProblems([
        { slug: 'a' },
        { slug: 'a.ko', locale: 'ko' },
        { slug: 'b' },
        { slug: 'b-local.ko', familyKey: 'b' },
        { slug: 'ko-only.ko' },
      ]),
    ).toEqual([]);
  });

  it('refuses a locale that contradicts the slug', () => {
    expect(localeProblems([{ slug: 'a', locale: 'ko' }])).toEqual([
      expect.stringMatching(/contradicts its slug/),
    ]);
    expect(localeProblems([{ slug: 'a.ko', locale: 'en' }])).toEqual([
      expect.stringMatching(/contradicts its slug/),
    ]);
  });

  it('refuses a ko familyKey that names no en seed', () => {
    expect(
      localeProblems([{ slug: 'x.ko', familyKey: 'missing' }]),
    ).toEqual([expect.stringMatching(/names no en seed/)]);
    // A ko slug is not an en seed either.
    expect(
      localeProblems([{ slug: 'y.ko' }, { slug: 'x.ko', familyKey: 'y.ko' }]),
    ).toEqual([expect.stringMatching(/names no en seed/)]);
  });

  it('refuses an en seed that claims another family', () => {
    expect(
      localeProblems([{ slug: 'a' }, { slug: 'b', familyKey: 'a' }]),
    ).toEqual(expect.arrayContaining([expect.stringMatching(/own family/)]));
  });

  it('refuses two variants of one family in the same locale', () => {
    expect(
      localeProblems([
        { slug: 'a' },
        { slug: 'a.ko' },
        { slug: 'other.ko', familyKey: 'a' },
      ]),
    ).toEqual([expect.stringMatching(/shares family 'a'/)]);
  });

  it('holds over the catalogue', () => {
    expect(localeProblems(TEMPLATE_CATALOG)).toEqual([]);
  });
});
