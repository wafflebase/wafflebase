import { isEditableTarget } from "@wafflebase/core/keymap";

/**
 * The desktop app's web view shows WebKit's own context menu on a right
 * click anywhere — Reload, Back, Inspect Element — which no Mac app has.
 * This keeps it only where it earns its place: in text fields (spelling
 * suggestions, Paste), over a link (Copy Link, Open Link in New Window) and
 * over a text selection (Copy, Look Up, Share).
 * Editors with their own menu already `preventDefault()` the event and are
 * left alone.
 */

type SelectionLike = Pick<Selection, "isCollapsed" | "toString">;

/** Whether the native context menu should be kept for this right click. */
export function keepsNativeContextMenu(
  target: EventTarget | null,
  selection: SelectionLike | null,
): boolean {
  if (isEditableTarget(target)) return true;
  if (target instanceof Element && target.closest("a[href]")) return true;
  return !!selection && !selection.isCollapsed && selection.toString() !== "";
}

/**
 * Installs the guard on `doc` for the page's lifetime. Bubble phase, so an
 * editor's own `contextmenu` handler runs first and a menu it already took
 * (`defaultPrevented`) is not second-guessed. Returns the uninstall function.
 */
export function installDesktopContextMenuGuard(doc: Document): () => void {
  const onContextMenu = (event: MouseEvent) => {
    if (event.defaultPrevented) return;
    if (keepsNativeContextMenu(event.target, doc.getSelection())) return;
    event.preventDefault();
  };
  doc.addEventListener("contextmenu", onContextMenu);
  return () => doc.removeEventListener("contextmenu", onContextMenu);
}
