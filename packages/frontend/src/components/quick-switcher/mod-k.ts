/**
 * The one Mod+K binding in the workspace shell (docs/design/quick-switcher.md).
 * Editors live outside the shell and keep Mod+K for "insert link".
 */

/**
 * Whether the event is Mod+K. `code`, not `key`: a non-Latin layout types
 * something else for K. An event something else already handled, or one
 * inside an IME composition, is left alone.
 */
export function isModK(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return false;
  return (
    (e.metaKey || e.ctrlKey) &&
    !e.altKey &&
    !e.shiftKey &&
    (e.code === "KeyK" || e.key.toLowerCase() === "k")
  );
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
