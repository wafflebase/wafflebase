/**
 * UI language: the active locale and per-feature message tables.
 *
 * The locale is chosen once at boot (`setLocale`) and stays fixed for the
 * page's lifetime; switching language reloads the page. That keeps every
 * consumer — React components, canvas editors, plain modules — free of
 * subscriptions: they read `getLocale()` (or a `defineMessages` getter)
 * whenever they render text.
 *
 * Message tables are plain objects. English is the source of truth; the
 * Korean table must have exactly the same shape, which the type checker
 * enforces. A message that interpolates is a function, so its arguments are
 * typed too:
 *
 * ```ts
 * export const messages = defineMessages({
 *   en: { empty: 'No documents', rows: (n: number) => `${n} rows` },
 *   ko: { empty: '문서가 없습니다', rows: (n: number) => `${n}행` },
 * });
 * const t = messages();
 * t.rows(3);
 * ```
 *
 * See docs/design/i18n.md.
 */

export const LOCALES = ['en', 'ko'] as const;

export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'en';

/** Native names, shown in the language picker regardless of the UI language. */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  ko: '한국어',
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/**
 * Maps a BCP 47 tag (`ko-KR`, `en-GB`, `ko`) to a supported locale by its
 * language subtag, or null when the language is not supported.
 */
export function matchLocale(tag: string | null | undefined): Locale | null {
  if (!tag) return null;
  const language = tag.trim().toLowerCase().split(/[-_]/)[0];
  return isLocale(language) ? language : null;
}

/**
 * The first supported locale among `preferences` (most preferred first),
 * falling back to English.
 */
export function resolveLocale(
  preferences: ReadonlyArray<string | null | undefined>,
): Locale {
  for (const tag of preferences) {
    const locale = matchLocale(tag);
    if (locale) return locale;
  }
  return DEFAULT_LOCALE;
}

let current: Locale = DEFAULT_LOCALE;

/** The UI locale for this page. English until the app sets it at boot. */
export function getLocale(): Locale {
  return current;
}

/**
 * Sets the UI locale. The app calls this once before first render; tests may
 * call it to render another language, and should restore `DEFAULT_LOCALE`.
 */
export function setLocale(locale: Locale): void {
  current = locale;
}

/** A message table getter that also exposes every locale's table. */
export interface MessagesGetter<T> {
  /** The table for the current locale. */
  (): T;
  /** The table for a specific locale, e.g. for server-side rendering. */
  in(locale: Locale): T;
  readonly tables: Readonly<Record<Locale, T>>;
}

/**
 * Declares one feature's messages in every locale. `ko` is checked against
 * the shape of `en`: a missing, extra or differently-typed key fails to
 * compile.
 */
export function defineMessages<T>(tables: {
  en: T;
  ko: NoInfer<T>;
}): MessagesGetter<T> {
  const getter = (() => tables[current]) as MessagesGetter<T>;
  getter.in = (locale: Locale) => tables[locale];
  (getter as { tables: Record<Locale, T> }).tables = tables;
  return getter;
}

/**
 * Walks two tables of the same shape and lists the dotted paths whose Korean
 * string is empty or identical to the English one — the usual trace of a
 * string copied over but never translated. `allow` exempts paths (or exact
 * values, such as brand names) that are legitimately the same.
 */
export function findUntranslated(
  en: unknown,
  ko: unknown,
  allow: ReadonlyArray<string> = [],
  prefix = '',
): string[] {
  if (typeof en === 'string') {
    if (allow.includes(prefix) || allow.includes(en)) return [];
    if (typeof ko !== 'string' || ko.trim() === '') return [prefix];
    // Strings with no letters ("—", "{{n}}", "%") have nothing to translate.
    if (ko === en && /[A-Za-z]/.test(en)) return [prefix];
    return [];
  }
  if (en && typeof en === 'object' && ko && typeof ko === 'object') {
    return Object.keys(en).flatMap((key) =>
      findUntranslated(
        (en as Record<string, unknown>)[key],
        (ko as Record<string, unknown>)[key],
        allow,
        prefix ? `${prefix}.${key}` : key,
      ),
    );
  }
  return [];
}
