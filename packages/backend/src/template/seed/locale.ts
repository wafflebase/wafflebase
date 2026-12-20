import type { SeedLocale, TemplateSeed } from './types';

/**
 * A seed's locale and locale family
 * (docs/design/template-catalog-scaling.md §1, "Locale policy").
 *
 * The slug is the source of truth: en slugs never change and a ko variant
 * appends `.ko` (`meeting-notes.ko`). `TemplateSeed.locale` may restate it but
 * never contradict it — `locale.spec.ts` enforces that over the catalogue —
 * so a listing's locale can always be read off its seed's identity.
 */

/** The slug suffix that marks a Korean seed. */
export const KO_SLUG_SUFFIX = '.ko';

/** The locale the slug implies: `.ko` ⇒ `ko`, anything else `en`. */
export function slugLocale(slug: string): SeedLocale {
  return slug.endsWith(KO_SLUG_SUFFIX) ? 'ko' : 'en';
}

/** The seed's effective locale: the explicit field, else the slug's. */
export function seedLocale(seed: Pick<TemplateSeed, 'slug' | 'locale'>): SeedLocale {
  return seed.locale ?? slugLocale(seed.slug);
}

/**
 * The family key written onto the listing: the en slug the seed's locale
 * variants share. An explicit `familyKey` wins; otherwise it is the slug minus
 * any `.ko` suffix, so an en seed is its own family and `x.ko` joins `x`'s. A
 * ko-only structure (품의서) gets the en slug it *would* have, which no en
 * seed holds — a family of one.
 */
export function seedFamilyKey(
  seed: Pick<TemplateSeed, 'slug' | 'familyKey'>,
): string {
  if (seed.familyKey) return seed.familyKey;
  return seed.slug.endsWith(KO_SLUG_SUFFIX)
    ? seed.slug.slice(0, -KO_SLUG_SUFFIX.length)
    : seed.slug;
}

/**
 * Every way a catalogue's locale metadata can be inconsistent, one message
 * each; empty when it is sound.
 *
 * - an explicit `locale` must agree with the slug;
 * - an en seed's family is itself, so an explicit `familyKey` on one must be
 *   its own slug;
 * - a ko seed's explicit `familyKey` must name an en seed in the catalogue;
 * - a family holds at most one seed per locale, or browse could not pick
 *   which variant represents it.
 */
export function localeProblems(
  catalog: readonly Pick<TemplateSeed, 'slug' | 'locale' | 'familyKey'>[],
): string[] {
  const problems: string[] = [];
  const enSlugs = new Set(
    catalog.filter((s) => slugLocale(s.slug) === 'en').map((s) => s.slug),
  );
  const seen = new Map<string, string>();
  for (const seed of catalog) {
    const implied = slugLocale(seed.slug);
    if (seed.locale !== undefined && seed.locale !== implied) {
      problems.push(
        `${seed.slug}: locale '${seed.locale}' contradicts its slug ('${implied}')`,
      );
    }
    if (seed.familyKey !== undefined) {
      if (implied === 'en' && seed.familyKey !== seed.slug) {
        problems.push(
          `${seed.slug}: an en seed is its own family; familyKey '${seed.familyKey}' must be omitted`,
        );
      }
      if (implied === 'ko' && !enSlugs.has(seed.familyKey)) {
        problems.push(
          `${seed.slug}: familyKey '${seed.familyKey}' names no en seed`,
        );
      }
    }
    const key = `${seedFamilyKey(seed)}|${seedLocale(seed)}`;
    const other = seen.get(key);
    if (other) {
      problems.push(
        `${seed.slug}: shares family '${seedFamilyKey(seed)}' and locale with ${other}`,
      );
    } else {
      seen.set(key, seed.slug);
    }
  }
  return problems;
}
