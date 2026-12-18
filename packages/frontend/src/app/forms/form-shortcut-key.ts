/**
 * Whether a plain ? typed at `target` should open the sheet rather than
 * type a character: not in a text field, and not inside a dialog or menu
 * that has the keyboard.
 */
export function isShortcutSheetKey(event: KeyboardEvent): boolean {
  if (event.key !== "?" || event.metaKey || event.ctrlKey || event.altKey) return false;
  if (event.defaultPrevented || event.isComposing) return false;
  const target = event.target;
  if (!(target instanceof HTMLElement)) return true;
  if (target.isContentEditable) return false;
  if (target.closest("input, textarea, select, [role='dialog'], [role='menu']")) {
    return false;
  }
  return true;
}
