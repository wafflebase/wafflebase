import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import type { ComponentType } from "react";

import { isTheme, type Theme } from "@/lib/theme-mode";
import { toggleVariants } from "@/components/ui/toggle";
import { cn } from "@/lib/utils";
import { settingsMessages } from "./messages";

const MODES: ReadonlyArray<{
  value: Theme;
  Icon: ComponentType<{ className?: string }>;
}> = [
  { value: "light", Icon: SunIcon },
  { value: "dark", Icon: MoonIcon },
  { value: "system", Icon: MonitorIcon },
];

type ModePickerProps = {
  value: Theme;
  onValueChange: (mode: Theme) => void;
  "aria-labelledby"?: string;
};

/**
 * Three-way Light / Dark / System segmented control. It is a radio group
 * (one value, arrow keys move the choice) drawn with the `Toggle` styles,
 * so the chosen segment wears the same butter `selected` wash as a pressed
 * toolbar toggle.
 */
export function ModePicker({
  value,
  onValueChange,
  "aria-labelledby": labelledBy,
}: ModePickerProps) {
  return (
    <RadioGroupPrimitive.Root
      value={value}
      onValueChange={(next) => {
        if (isTheme(next)) onValueChange(next);
      }}
      orientation="horizontal"
      aria-labelledby={labelledBy}
      className="inline-flex max-w-full flex-wrap gap-0.5 rounded-md border p-0.5"
    >
      {MODES.map(({ value: mode, Icon }) => (
        <RadioGroupPrimitive.Item
          key={mode}
          value={mode}
          className={cn(
            toggleVariants({ size: "sm" }),
            "px-2.5 data-[state=checked]:bg-selected data-[state=checked]:text-selected-foreground data-[state=checked]:hover:bg-selected data-[state=checked]:hover:text-selected-foreground",
          )}
        >
          <Icon aria-hidden="true" />
          {settingsMessages().appearance.modes[mode]}
        </RadioGroupPrimitive.Item>
      ))}
    </RadioGroupPrimitive.Root>
  );
}
