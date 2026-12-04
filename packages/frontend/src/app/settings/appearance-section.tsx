import { useContext, useId } from "react";
import { ThemeProviderContext } from "@/components/theme-provider";
import { ColorThemePicker } from "./color-theme-picker";
import { ModePicker } from "./mode-picker";

/**
 * Mode (light / dark / system) and the color theme of the sidebar and
 * window frame.
 */
export function AppearanceSection() {
  const { theme, resolvedTheme, setTheme, colorTheme, setColorTheme } =
    useContext(ThemeProviderContext);
  // Generated, not literal: the dialog can open over the `/settings` page,
  // and two copies of a literal id would break both labels.
  const id = useId();
  const modeLabel = `${id}-mode-label`;
  const themeLabel = `${id}-theme-label`;
  const themeHint = `${id}-theme-hint`;

  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">Appearance</h2>
      <div className="divide-y rounded-md border">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p id={modeLabel} className="text-sm font-medium">
              Mode
            </p>
            <p className="text-xs text-muted-foreground">
              Light, dark, or match your system.
            </p>
          </div>
          <ModePicker
            value={theme}
            onValueChange={setTheme}
            aria-labelledby={modeLabel}
          />
        </div>
        <div className="space-y-3 p-4">
          <div>
            <p id={themeLabel} className="text-sm font-medium">
              Theme
            </p>
            <p id={themeHint} className="text-xs text-muted-foreground">
              Colors the sidebar and window frame. Editors follow the mode.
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
