import type { CSSProperties } from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

import { useTheme } from "@/components/theme-provider";

/**
 * On a phone a toast stands clear of the bottom edge's occupants, the tab bar
 * (`MobileTabBar`) or the keyboard: an Undo lasts long enough to be in the
 * way of the navigation under it. Sonner's own 16px otherwise.
 */
const MOBILE_OFFSET = {
  bottom:
    "calc(16px + var(--safe-bottom) + max(var(--keyboard-inset), var(--tab-bar-height, 0px)))",
};

/**
 * Sonner's own palette is a stock white/near-black pair keyed on its `theme`
 * prop, which defaults to `light` — so without this wrapper every toast was a
 * white card in dark mode. Two things fix it: the app's *resolved* theme (never
 * `system`, which Sonner would re-resolve against the OS and disagree with an
 * explicit light/dark choice), and its CSS variables pointed at the popover
 * tokens, so a toast is the same surface as every other thing that floats.
 */
const toastTokens = {
  "--normal-bg": "var(--popover)",
  "--normal-text": "var(--popover-foreground)",
  "--normal-border": "var(--border)",
  "--border-radius": "var(--radius)",
} as CSSProperties;

function Toaster({ style, ...props }: ToasterProps) {
  const { resolvedTheme } = useTheme();

  return (
    <Sonner
      theme={resolvedTheme}
      className="toaster group"
      mobileOffset={MOBILE_OFFSET}
      style={{ ...toastTokens, ...style }}
      {...props}
    />
  );
}

export { Toaster };
