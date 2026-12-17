import { DEFAULT_LOCALE, isLocale, type Locale } from "@wafflebase/core/i18n";

/**
 * The UI language the user picked (Settings, the homepage footer), or null
 * for the default, English. Read once at boot (`boot.ts`); changing it reloads the page, so
 * nothing else needs to subscribe to it.
 */
const STORAGE_KEY = "wafflebase-locale";

/** The language picked in this browser, or null when none was picked. */
export function getLocalePreference(): Locale | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return isLocale(stored) ? stored : null;
  } catch {
    // Storage can throw outright (Safari private mode, sandboxed iframes);
    // the default language is the graceful fallback.
    return null;
  }
}

/**
 * Stores the pick. Returns false when storage is unavailable, so the caller
 * can skip the reload that would otherwise silently undo the choice.
 */
export function setLocalePreference(locale: Locale): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, locale);
    return true;
  } catch {
    return false;
  }
}

/** The browser's language preferences, most preferred first. */
export function browserLanguages(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  return navigator.languages?.length
    ? navigator.languages
    : [navigator.language];
}

/**
 * The locale this page should render in: the setting, else English. The
 * browser's language is deliberately not consulted — Korean is something a
 * reader picks (Settings, the homepage footer) or brings from their account.
 */
export function preferredLocale(): Locale {
  return getLocalePreference() ?? DEFAULT_LOCALE;
}
