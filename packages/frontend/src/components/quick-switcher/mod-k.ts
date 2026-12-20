import {
  isImeKeyEvent,
  isMac,
  matchesCombo,
} from "@wafflebase/core/keymap";

/**
 * The one Mod+K binding in the workspace shell (docs/design/quick-switcher.md).
 * Editors live outside the shell and keep Mod+K for "insert link".
 */
export const QUICK_SWITCHER_SHORTCUT = "Mod+K";

/**
 * Whether the event is Mod+K — strictly ⌘ on a Mac, where Ctrl+K is the
 * text fields' kill-line. The physical key decides on a non-Latin layout,
 * which types something else for K. An event something else already
 * handled, or one inside an IME composition, is left alone.
 */
export function isModK(e: KeyboardEvent, mac: boolean = isMac): boolean {
  if (e.defaultPrevented || isImeKeyEvent(e)) return false;
  return matchesCombo(e, { key: "k", mod: true }, mac);
}

/**
 * Whether a modal surface (dialog, alert, menu, sheet) is open, in which case
 * page keys must not act under it. Radix unmounts closed content, so
 * presence in the DOM is the signal.
 */
export function modalSurfaceOpen(doc: Document = document): boolean {
  return !!doc.querySelector(
    '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
  );
}
