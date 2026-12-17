import { useId } from "react";
import { toast } from "sonner";
import {
  LOCALES,
  LOCALE_NAMES,
  resolveLocale,
  type Locale,
} from "@wafflebase/core/i18n";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  browserLanguages,
  getLocalePreference,
  setLocalePreference,
} from "@/lib/i18n/locale-preference";
import { settingsMessages } from "./messages";

/** The select's value for "no explicit choice — follow the browser". */
const SYSTEM = "system";

/**
 * The UI language. The locale is fixed for a page's lifetime (see
 * `lib/i18n/boot.ts`), so a change is stored and the page reloads into it.
 */
export function LanguageSection({
  reload = () => window.location.reload(),
}: {
  /** Injected by tests; jsdom cannot reload. */
  reload?: () => void;
}) {
  const t = settingsMessages();
  const selectId = `${useId()}-language`;
  const value = getLocalePreference() ?? SYSTEM;
  const browserLocale = resolveLocale(browserLanguages());

  const change = (next: string) => {
    if (next === value) return;
    const locale = next === SYSTEM ? null : (next as Locale);
    if (!setLocalePreference(locale)) {
      toast.error(t.language.saveFailed);
      return;
    }
    reload();
  };

  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{t.sections.language}</h2>
      <div className="flex flex-col gap-3 rounded-md border p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div>
          <label htmlFor={selectId} className="text-sm font-medium">
            {t.language.label}
          </label>
          <p className="text-xs text-muted-foreground">{t.language.hint}</p>
        </div>
        <Select value={value} onValueChange={change}>
          <SelectTrigger id={selectId} className="w-full shrink-0 sm:w-[220px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={SYSTEM}>
              {t.language.system(LOCALE_NAMES[browserLocale])}
            </SelectItem>
            {LOCALES.map((locale) => (
              // Each language in its own name, so a reader who landed in the
              // wrong one can still find theirs.
              <SelectItem key={locale} value={locale} lang={locale}>
                {LOCALE_NAMES[locale]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </section>
  );
}
