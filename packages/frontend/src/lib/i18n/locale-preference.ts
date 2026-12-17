import { isLocale, resolveLocale, type Locale } from "@wafflebase/core/i18n";

/**
 * The UI language the user picked in Settings, or null to follow the
 * browser. Read once at boot (`boot.ts`); changing it reloads the page, so
 * nothing else needs to subscribe to it.
 */
const STORAGE_KEY = "wafflebase-locale";

/**
 * Stored for an explicit "follow the browser" pick. Distinct from an absent
 * key, which means this browser was never set: only that case adopts the
 * account's language (`account-locale.ts`), so choosing "follow the browser"
 * is not undone by an account value the save has not reached yet.
 */
const FOLLOW_BROWSER = "system";

function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    // Storage can throw outright (Safari private mode, sandboxed iframes);
    // following the browser language is the graceful fallback.
    return null;
  }
}

/** The language picked in Settings, or null to follow the browser. */
export function getLocalePreference(): Locale | null {
  const stored = readStored();
  return isLocale(stored) ? stored : null;
}

/**
 * Whether this browser holds a choice at all — a language, or "follow the
 * browser". False only for a browser that was never set.
 */
export function hasLocaleChoice(): boolean {
  const stored = readStored();
  return stored === FOLLOW_BROWSER || isLocale(stored);
}

/**
 * Stores the preference (null = follow the browser, kept as an explicit
 * choice). Returns false when storage is unavailable, so the caller can skip
 * the reload that would otherwise silently undo the choice.
 */
export function setLocalePreference(locale: Locale | null): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, locale ?? FOLLOW_BROWSER);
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
