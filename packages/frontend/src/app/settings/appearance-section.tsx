import { useContext, useId } from "react";
import { ThemeProviderContext } from "@/components/theme-provider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  setTextSize,
  TEXT_SIZES,
  useTextSize,
  type TextSize,
} from "@/lib/text-size";
import { ColorThemePicker } from "./color-theme-picker";
import { settingsMessages } from "./messages";
import { ModePicker } from "./mode-picker";

/**
 * Mode (light / dark / system), the text size, and the color theme of the
 * sidebar and window frame.
 */
export function AppearanceSection() {
  const { theme, resolvedTheme, setTheme, colorTheme, setColorTheme } =
    useContext(ThemeProviderContext);
  // Generated, not literal: the dialog can open over the `/settings` page,
  // and two copies of a literal id would break both labels.
  const t = settingsMessages();
  const id = useId();
  const textSize = useTextSize();
  const textSizeId = `${id}-text-size`;
  const modeLabel = `${id}-mode-label`;
  const themeLabel = `${id}-theme-label`;
  const themeHint = `${id}-theme-hint`;

  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{t.sections.appearance}</h2>
      <div className="divide-y rounded-md border">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p id={modeLabel} className="text-sm font-medium">
              {t.appearance.mode}
            </p>
            <p className="text-xs text-muted-foreground">
              {t.appearance.modeHint}
            </p>
          </div>
          <ModePicker
            value={theme}
            onValueChange={setTheme}
            aria-labelledby={modeLabel}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <label htmlFor={textSizeId} className="text-sm font-medium">
              {t.appearance.textSize}
            </label>
            <p className="text-xs text-muted-foreground">
              {t.appearance.textSizeHint}
            </p>
          </div>
          <Select
            value={String(textSize)}
            onValueChange={(value) => setTextSize(Number(value) as TextSize)}
          >
            <SelectTrigger id={textSizeId} className="w-28 shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TEXT_SIZES.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {`${size}%`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-3 p-4">
          <div>
            <p id={themeLabel} className="text-sm font-medium">
              {t.appearance.theme}
            </p>
            <p id={themeHint} className="text-xs text-muted-foreground">
              {t.appearance.themeHint}
            </p>
          </div>
          <ColorThemePicker
            value={colorTheme}
            onValueChange={setColorTheme}
            mode={resolvedTheme}
            aria-labelledby={themeLabel}
            aria-describedby={themeHint}
          />
        </div>
      </div>
    </section>
  );
}
