/** The app's mode choice: an explicit light or dark, or follow the OS. */
export type Theme = "dark" | "light" | "system";

/**
 * Validates a mode read from storage or a form control before it reaches
 * `classList.add` (see `theme-provider.tsx`).
 */
export function isTheme(value: unknown): value is Theme {
  return value === "dark" || value === "light" || value === "system";
}
