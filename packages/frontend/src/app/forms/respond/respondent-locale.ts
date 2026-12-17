import { useEffect, useState } from "react";
import { getLocale, resolveLocale, setLocale, type Locale } from "@wafflebase/core/i18n";
import { browserLanguages, getLocalePreference } from "@/lib/i18n/locale-preference";

/**
 * The language a respondent reads the form chrome in: a language picked in
 * this browser (Settings, the footer picker, or adopted from a signed-in
 * account) wins; otherwise the browser's own languages, as Google Forms does.
 * The app elsewhere defaults to English and ignores the browser language
 * (`locale-preference.ts`), but a respondent never chose Wafflebase and should
 * not have to find a language switch to fill in a form.
 */
export function respondentLocale(
  picked: Locale | null,
  languages: readonly string[],
): Locale {
  return picked ?? resolveLocale(languages);
}

function apply(locale: Locale): void {
  setLocale(locale);
  document.documentElement.lang = locale;
}

/**
 * Switches the UI locale to {@link respondentLocale} for as long as the
 * respondent page is mounted, and restores the boot locale when it unmounts
 * (e.g. on the way to sign-in), so no other route changes language.
 *
 * Applied in a state initializer, before the page's first render reads any
 * message table; the effect re-applies after a Strict Mode remount.
 */
export function useRespondentLocale(): Locale {
  const [locales] = useState(() => {
    const boot = getLocale();
    const next = respondentLocale(getLocalePreference(), browserLanguages());
    if (next !== boot) apply(next);
    return { boot, next };
  });
  useEffect(() => {
    if (locales.next === locales.boot) return;
    apply(locales.next);
    return () => apply(locales.boot);
  }, [locales]);
  return locales.next;
}
