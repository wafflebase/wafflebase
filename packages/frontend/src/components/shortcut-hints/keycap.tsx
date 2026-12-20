import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/**
 * A key combo drawn as a keycap: a neutral chip with a hairline rule, the
 * one look shortcuts take in the sheet, the hold-Mod badges and the chip.
 */
export function Keycap({ className, ...props }: ComponentProps<"kbd">) {
  return (
    <kbd
      className={cn(
        "inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded border border-border bg-muted text-foreground font-mono text-[11px] leading-none whitespace-nowrap",
        className,
      )}
      {...props}
    />
  );
}
