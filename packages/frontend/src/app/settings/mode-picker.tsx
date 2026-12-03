import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import type { ComponentType } from "react";

import { toggleVariants } from "@/components/ui/toggle";
import { cn } from "@/lib/utils";

export type ThemeMode = "light" | "dark" | "system";

const MODES: ReadonlyArray<{
  value: ThemeMode;
  label: string;
  Icon: ComponentType<{ className?: string }>;
}> = [
  { value: "light", label: "Light", Icon: SunIcon },
  { value: "dark", label: "Dark", Icon: MoonIcon },
  { value: "system", label: "System", Icon: MonitorIcon },
];

function isThemeMode(value: string): value is ThemeMode {
  return value === "light" || value === "dark" || value === "system";
}

type ModePickerProps = {
  value: ThemeMode;
  onValueChange: (mode: ThemeMode) => void;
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
        if (isThemeMode(next)) onValueChange(next);
      }}
      orientation="horizontal"
      aria-labelledby={labelledBy}
      className="inline-flex shrink-0 gap-0.5 rounded-md border p-0.5"
    >
      {MODES.map(({ value: mode, label, Icon }) => (
        <RadioGroupPrimitive.Item
          key={mode}
          value={mode}
          className={cn(
            toggleVariants({ size: "sm" }),
            "px-2.5 data-[state=checked]:bg-selected data-[state=checked]:text-selected-foreground data-[state=checked]:hover:bg-selected data-[state=checked]:hover:text-selected-foreground",
          )}
        >
          <Icon aria-hidden="true" />
          {label}
        </RadioGroupPrimitive.Item>
      ))}
    </RadioGroupPrimitive.Root>
  );
}
