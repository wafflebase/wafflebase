import { isLocale, resolveLocale, type Locale } from "@wafflebase/core/i18n";

/**
 * The UI language the user picked in Settings, or null to follow the
 * browser. Read once at boot (`boot.ts`); changing it reloads the page, so
 * nothing else needs to subscribe to it.
 */
const STORAGE_KEY = "wafflebase-locale";

export function getLocalePreference(): Locale | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return isLocale(stored) ? stored : null;
  } catch {
    // Storage can throw outright (Safari private mode, sandboxed iframes);
    // following the browser language is the graceful fallback.
    return null;
  }
}

/**
 * Stores the preference (null clears it back to "follow the browser").
 * Returns false when storage is unavailable, so the caller can skip the
 * reload that would otherwise silently undo the choice.
 */
export function setLocalePreference(locale: Locale | null): boolean {
  try {
    if (locale) localStorage.setItem(STORAGE_KEY, locale);
    else localStorage.removeItem(STORAGE_KEY);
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

/** The locale this page should render in: the setting, else the browser. */
export function preferredLocale(): Locale {
  return resolveLocale([getLocalePreference(), ...browserLanguages()]);
}
