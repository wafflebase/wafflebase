import { useContext } from "react";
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

  return (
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
  );
}
