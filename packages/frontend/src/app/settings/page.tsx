import { useContext } from "react";
import { ThemeProviderContext } from "@/components/theme-provider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  formatExactDate,
  formatRelativeTime,
} from "@/app/documents/document-list-utils";
import {
  setDateFormat,
  useDateFormat,
  type DateDisplayFormat,
} from "@/lib/date-format-preference";
import { BlockedUsersSection } from "./blocked-users-section";
import { ColorThemePicker } from "./color-theme-picker";
import { DeleteAccountSection } from "./delete-account-section";
import { ModePicker } from "./mode-picker";

/**
 * Renders the application settings page.
 */
export default function Settings() {
  const { theme, resolvedTheme, setTheme, colorTheme, setColorTheme } =
    useContext(ThemeProviderContext);
  const dateFormat = useDateFormat();

  // Shown as the option's example so the choice is concrete: a week-old date
  // reads relatively as "7 days ago" and exactly as a same-year "Jul 25".
  const sample = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  return (
    <div className="p-4 lg:p-6 max-w-2xl space-y-8">
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Appearance</h2>
        <div className="divide-y rounded-md border">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <p id="mode-label" className="text-sm font-medium">
                Mode
              </p>
              <p className="text-xs text-muted-foreground">
                Light, dark, or match your system.
              </p>
            </div>
            <ModePicker
              value={theme}
              onValueChange={setTheme}
              aria-labelledby="mode-label"
            />
          </div>
          <div className="space-y-3 p-4">
            <div>
              <p id="color-theme-label" className="text-sm font-medium">
                Theme
              </p>
              <p id="color-theme-hint" className="text-xs text-muted-foreground">
                Colors the sidebar and window frame. Editors follow the mode.
              </p>
            </div>
            <ColorThemePicker
              value={colorTheme}
              onValueChange={setColorTheme}
              mode={resolvedTheme}
              aria-labelledby="color-theme-label"
              aria-describedby="color-theme-hint"
            />
          </div>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Dates</h2>
        <div className="flex items-center justify-between gap-4 rounded-md border p-4">
          <div>
            <label htmlFor="date-format" className="text-sm font-medium">
              Date display format
            </label>
            <p className="text-xs text-muted-foreground">
              How the Modified and Created columns are shown in document lists.
              Hovering a date always reveals the full date and time.
            </p>
          </div>
          <Select
            value={dateFormat}
            onValueChange={(value) => setDateFormat(value as DateDisplayFormat)}
          >
            <SelectTrigger id="date-format" className="w-[220px] shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="relative">
                Relative ({formatRelativeTime(sample)})
              </SelectItem>
              <SelectItem value="exact">
                Exact date ({formatExactDate(sample)})
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </section>

      <BlockedUsersSection />

      <DeleteAccountSection />
    </div>
  );
}
