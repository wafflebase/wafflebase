import { getLocale } from "@wafflebase/core/i18n";
import type { Locale as DateFnsLocale } from "date-fns";
import { enUS } from "date-fns/locale/en-US";
import { ko } from "date-fns/locale/ko";
import { browserLanguages } from "./locale-preference";

/**
 * The locale tag to hand `Intl` / `toLocale*String` so dates and numbers read
 * in the UI language. The browser's own tag wins when its language matches
 * (an `en-GB` browser keeps day-month order in English); otherwise the bare
 * UI language, so a Korean browser with an English UI does not mix
 * "2026. 12. 17." into English text.
 */
export function intlLocale(): string {
  const locale = getLocale();
  const match = browserLanguages().find(
    (tag) => tag.toLowerCase().split(/[-_]/)[0] === locale,
  );
  return match ?? locale;
}

/** The date-fns locale for the UI language. */
export function dateFnsLocale(): DateFnsLocale {
  return getLocale() === "ko" ? ko : enUS;
}
