import { useId, useState } from "react";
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
import { applyLocaleChoice } from "@/lib/i18n/account-locale";
import {
  browserLanguages,
  getLocalePreference,
} from "@/lib/i18n/locale-preference";
import { settingsMessages } from "./messages";

/** The select's value for "no explicit choice — follow the browser". */
const SYSTEM = "system";

/**
 * The UI language. The locale is fixed for a page's lifetime (see
 * `lib/i18n/boot.ts`), so a change is stored (in this browser and on the
 * account) and the page reloads into it.
 */
export function LanguageSection({
  reload = () => window.location.reload(),
}: {
  /** Injected by tests; jsdom cannot reload. */
  reload?: () => void;
}) {
  const t = settingsMessages();
  const selectId = `${useId()}-language`;
  // Set once a pick is stored, while the page waits to reload into it; a
  // second pick in that window would race the first one's account save.
  const [pending, setPending] = useState<string | null>(null);
  const value = pending ?? getLocalePreference() ?? SYSTEM;
  const browserLocale = resolveLocale(browserLanguages());

  const change = (next: string) => {
    if (next === value) return;
    const locale = next === SYSTEM ? null : (next as Locale);
    // Stored here and saved on the account, so other browsers and pushes
    // follow it; the account save is best-effort.
    if (applyLocaleChoice(locale, reload)) {
      setPending(next);
    } else {
      toast.error(t.language.saveFailed);
    }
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
        <Select value={value} onValueChange={change} disabled={pending !== null}>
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
