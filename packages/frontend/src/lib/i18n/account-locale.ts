import { getLocale, isLocale, type Locale } from "@wafflebase/core/i18n";
import { saveUserLocale } from "@/api/user-locale";
import { getLocalePreference, setLocalePreference } from "./locale-preference";

/**
 * Keeps the browser's language setting and the account's (`User.locale`) in
 * step. The browser's copy (`locale-preference.ts`) is what boot reads; the
 * account's travels to new browsers and decides the language of pushes.
 */

/**
 * Applies a pick from Settings → Language: stores it in this browser, saves
 * it on the account without waiting (a signed-out visitor simply has no
 * account to save it on), and reloads into it.
 *
 * Returns false, without reloading, when this browser cannot store it — a
 * reload would silently undo the choice.
 */
export function applyLocaleChoice(
  locale: Locale | null,
  reload: () => void,
): boolean {
  if (!setLocalePreference(locale)) return false;
  void saveUserLocale(locale);
  reload();
  return true;
}

/**
 * Adopts the account's language in a browser that has no setting of its
 * own — the first sign-in on a new device. Called with the signed-in user's
 * `locale` whenever the app fetches it.
 *
 * Reloads at most once: the locale is stored before the reload, so the next
 * page load has a setting of its own and never adopts again. When storage is
 * unavailable nothing is stored and nothing reloads, since a reload would
 * find no setting and adopt — and reload — forever. A browser already showing
 * that language stores it without reloading.
 *
 * Returns whether it reloaded.
 */
export function adoptAccountLocale(
  accountLocale: unknown,
  reload: () => void = () => window.location.reload(),
): boolean {
  if (!isLocale(accountLocale)) return false;
  if (getLocalePreference() !== null) return false;
  if (!setLocalePreference(accountLocale)) return false;
  if (accountLocale === getLocale()) return false;
  reload();
  return true;
}
