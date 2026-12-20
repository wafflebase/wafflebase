import { isEditableTarget as isTextEntry } from "@wafflebase/core/keymap";

/**
 * True when `target` is a regular editable DOM control — an
 * `<input>`/`<textarea>`/`<select>` or a `contenteditable` region (the
 * shared keymap's `isEditableTarget`) — or a focused interactive widget
 * (a `<button>` or `role="button"` element) — i.e. somewhere a
 * document-level keyboard shortcut must not intercept a plain keystroke
 * like Space. Used by `BoardView`'s pan-mode Space shortcut so typing a
 * space in, e.g., the SiteHeader rename input or the Share dialog isn't
 * swallowed, and so Space on a focused `BoardToolbar` toggle still
 * activates the button instead of entering pan mode (a
 * `preventDefault()`'d Space would otherwise suppress the button's own
 * space-activates-click behavior).
 *
 * Pulled into its own module (rather than living inline in
 * `board-view.tsx`) so it can be unit-tested directly — `BoardView`'s
 * mount effect imperatively builds a canvas + Yorkie doc, too heavy to
 * mount in a unit test just to exercise this pure predicate — and so
 * `board-view.tsx` keeps exporting only the `BoardView` component
 * (react-refresh/only-export-components).
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (isTextEntry(target)) return true;
  if (!(target instanceof Element)) return false;
  // Any `<input>`, not only a text one: Space toggles a checkbox or
  // radio, so it must not enter pan mode there either.
  const tag = target.tagName;
  return tag === "BUTTON" || tag === "INPUT" || target.getAttribute("role") === "button";
}
