import { getLocale, matchLocale } from "@wafflebase/core/i18n";
import type { TemplateLocale } from "@/api/templates";
import { browserLanguages } from "@/lib/i18n/locale-preference";

/**
 * The language public templates are filtered to until the reader picks one,
 * or undefined for every language.
 *
 * Korean templates include official forms that exist only in Korean, so
 * someone who does not read Korean starts on English. A Korean reader starts
 * on everything: most templates are in English only, and filtering to Korean
 * would hide them.
 *
 * Unlike the UI language (`preferredLocale`), this does consult the browser.
 * The app stays in English until Korean is picked, so the UI language alone
 * would miss most Korean readers.
 */
export function defaultTemplateLocale(): TemplateLocale | undefined {
  const readsKorean =
    getLocale() === "ko" ||
    browserLanguages().some((tag) => matchLocale(tag) === "ko");
  return readsKorean ? undefined : "en";
}
