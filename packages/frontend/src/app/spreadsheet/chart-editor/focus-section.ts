import type { MouseEvent } from "react";

/**
 * Keeps the keyboard in the section when the button it is on goes away with
 * what it removes. A click has a `detail`; Enter and Space have none.
 */
export function focusSection(event: MouseEvent<HTMLElement>): void {
  if (event.detail !== 0) return;
  event.currentTarget
    .closest("[data-chart-section]")
    ?.querySelector("button")
    ?.focus();
}
