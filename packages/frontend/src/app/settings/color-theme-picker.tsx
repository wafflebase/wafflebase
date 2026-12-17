import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { CheckIcon } from "lucide-react";
import {
  colorThemes,
  isColorThemeId,
  type ColorThemeId,
  type SidebarTokens,
} from "@wafflebase/core/tokens";
import { settingsMessages } from "./messages";

type ColorThemePickerProps = {
  value: ColorThemeId;
  onValueChange: (id: ColorThemeId) => void;
  /** The resolved mode the swatches preview, so they match the live frame. */
  mode: "light" | "dark";
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
};

/**
 * The 13 color themes as a radio group of swatches. Each swatch is a
 * miniature of the window frame the theme paints: the sidebar rail (a text
 * bar and the active item with its mark) and the gutter wrapping a content
 * pane in the app background.
 */
export function ColorThemePicker({
  value,
  onValueChange,
  mode,
  "aria-labelledby": labelledBy,
  "aria-describedby": describedBy,
}: ColorThemePickerProps) {
  return (
    <div className="@container">
      <RadioGroupPrimitive.Root
        value={value}
        onValueChange={(next) => {
          if (isColorThemeId(next)) onValueChange(next);
        }}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        className="grid grid-cols-3 gap-x-3 gap-y-4 @md:grid-cols-4 @xl:grid-cols-5"
      >
        {colorThemes.map((theme) => (
          <RadioGroupPrimitive.Item
            key={theme.id}
            value={theme.id}
            className="group focus-ring flex min-w-0 cursor-pointer flex-col items-stretch gap-1.5 rounded-lg border border-transparent p-1 text-left"
          >
            <SidebarPreview tokens={theme[mode]} />
            <span className="truncate px-0.5 text-xs font-medium text-foreground">
              {settingsMessages().appearance.themes[theme.id] ?? theme.label}
            </span>
          </RadioGroupPrimitive.Item>
        ))}
      </RadioGroupPrimitive.Root>
    </div>
  );
}

/**
 * Inline styles are deliberate here: each swatch previews another theme's
 * token data, which the live CSS variables (set only for the active theme)
 * cannot express. The content pane uses the real `bg-background` because
 * every theme shares it.
 */
function SidebarPreview({ tokens }: { tokens: SidebarTokens }) {
  return (
    <span
      aria-hidden="true"
      className="relative flex aspect-[4/3] w-full gap-1 rounded-md border p-1 ring-offset-2 ring-offset-background group-data-[state=checked]:ring-2 group-data-[state=checked]:ring-ring"
      style={{ backgroundColor: tokens.sidebar }}
    >
      <span className="flex w-[38%] flex-col gap-1 pt-1.5 pl-0.5">
        <span
          className="h-1 w-3/4 rounded-xs"
          style={{ backgroundColor: tokens.sidebarForeground, opacity: 0.7 }}
        />
        <span
          className="flex items-center gap-0.5 rounded-xs px-0.5 py-0.5"
          style={{ backgroundColor: tokens.sidebarAccent }}
        >
          <span
            className="size-1 shrink-0 rounded-full"
            style={{ backgroundColor: tokens.sidebarMark }}
          />
          <span
            className="h-1 flex-1 rounded-xs"
            style={{ backgroundColor: tokens.sidebarAccentForeground }}
          />
        </span>
        <span
          className="h-1 w-2/3 rounded-xs"
          style={{ backgroundColor: tokens.sidebarForeground, opacity: 0.7 }}
        />
      </span>
      <span className="flex-1 rounded-sm bg-background" />
      <span className="absolute -top-1.5 -right-1.5 hidden size-4 items-center justify-center rounded-full bg-primary text-primary-foreground group-data-[state=checked]:flex">
        <CheckIcon className="size-3" strokeWidth={3} />
      </span>
    </span>
  );
}
