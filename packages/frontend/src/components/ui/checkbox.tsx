import * as React from "react"
import * as CheckboxPrimitive from "@radix-ui/react-checkbox"
import { CheckIcon, MinusIcon } from "lucide-react"

import { cn } from "@/lib/utils"

// Alignment: an unchecked box has no in-flow content (Radix unmounts the
// Indicator), so its baseline is its bottom edge, and WebKit drops it 5.5px
// below the line once an absolutely positioned `::after` is present; a
// checked box takes the icon's baseline instead. `align-text-bottom` ignores
// the box's own baseline, so every state sits at one height (within 0.5px of
// 14px text's centre in WebKit and Chromium), and `inline-grid` centres the
// icon. Table cells make it a block instead (see table.tsx).
//
// No widened hit area here: a 44px `::after` would overlap the next option
// in a dense list (data validation, filters), so a tap could pick the wrong
// one. A caller with room around the box, such as a table row, widens it.
function Checkbox({
  className,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "peer group/checkbox border-input-border dark:bg-input/30 data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground dark:data-[state=checked]:bg-primary data-[state=checked]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground dark:data-[state=indeterminate]:bg-primary data-[state=indeterminate]:border-primary focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive relative inline-grid size-4 shrink-0 place-content-center rounded-[4px] border align-text-bottom shadow-xs transition-shadow outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="flex items-center justify-center text-current transition-none"
      >
        {/* Indeterminate (some, not all, chosen) shows a dash, not a check. */}
        <CheckIcon className="size-3.5 group-data-[state=indeterminate]/checkbox:hidden" />
        <MinusIcon className="hidden size-3.5 group-data-[state=indeterminate]/checkbox:block" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

export { Checkbox }
