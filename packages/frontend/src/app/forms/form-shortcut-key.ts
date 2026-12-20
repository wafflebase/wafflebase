import { isImeKeyEvent, matchesCombo } from "@wafflebase/core/keymap";

/** The sheet's keys: Mod+/ as on every surface, and ? as Google Forms has it. */
export const FORM_SHORTCUT_SHEET_KEYS = ["Mod+/", "?"] as const;

/**
 * Whether a keydown should open the shortcut sheet: Mod+/ from anywhere on
 * the page, or a plain ? outside a text field (where it types a character) —
 * but neither inside a dialog or menu that has the keyboard, nor during an
 * IME composition or once something else handled the key.
 */
export function isShortcutSheetKey(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || isImeKeyEvent(event)) return false;
  const target = event.target instanceof HTMLElement ? event.target : null;
  const inLayer = !!target?.closest("[role='dialog'], [role='menu']");
  if (matchesCombo(event, { key: "/", mod: true })) return !inLayer;
  if (event.key !== "?" || event.metaKey || event.ctrlKey || event.altKey) return false;
  if (!target) return true;
  if (target.isContentEditable) return false;
  return !inLayer && !target.closest("input, textarea, select");
}
