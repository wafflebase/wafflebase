import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import { ROW_FOCUS_ATTR } from "./use-focus-recovery";

/** What the list does for each key; ids are the page's row ids. */
export type ListKeyboardActions = {
  /** Row ids on the current page, in the order the rows render. */
  rowIds: string[];
  /** Shift+Space on any row, or Space on a row `preview` declines: flip that
   *  row's selection. */
  toggle: (id: string) => void;
  /**
   * Space on a row: open its quick look. Returns false when the row has
   * none (a folder), so Space selects it instead.
   */
  preview?: (id: string) => boolean;
  /** Shift+Arrow: add these rows (origin, then destination) to the selection. */
  extend: (ids: string[]) => void;
  /** Delete / Backspace on a row. */
  remove: (id: string) => void;
  /** F2 on a row. */
  rename: (id: string) => void;
  /** `/` while selecting: leave selection mode so the search box renders. */
  clearSelection: () => void;
};

/** The search box `/` jumps to, scoped to the list container. */
const SEARCH_SELECTOR = 'input[type="search"]';

/** Fields where a key is text, not a command. */
function isEditable(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return (
    el.isContentEditable ||
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT"
  );
}

/**
 * A file-list keyboard model for the documents table, in the shape of Google
 * Drive or Finder: one Tab stop reaches the rows, then arrows move between
 * them instead of tabbing through every row's checkbox, title and menu.
 *
 * Keys act only when focus is on a row's primary control (the title link or
 * folder button marked with `ROW_FOCUS_ATTR`), so the search box, checkboxes
 * and menus keep their own keys. Rows are found by position among those
 * controls, which is one per rendered row, so `rowIds` must be the page's
 * rows in render order.
 *
 * `/` focuses the search box from anywhere on the page. That listener lives
 * on `document` only while the list is mounted, so it never reaches an editor
 * on another route, and it skips editable targets and open dialogs/menus.
 *
 * Returns the `onKeyDown` handler for the list container.
 */
export function useListKeyboard(
  containerRef: RefObject<HTMLElement | null>,
  actions: ListKeyboardActions,
) {
  // The `/` listener outlives a render; it reads this render's actions.
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  useEffect(() => {
    const onSlash = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "/" || e.defaultPrevented) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditable(e.target)) return;
      // A modal or menu owns the keyboard while open; moving focus behind
      // it would fight its focus trap.
      if (
        e.target instanceof Element &&
        e.target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')
      ) {
        return;
      }
      const find = () =>
        containerRef.current?.querySelector<HTMLInputElement>(SEARCH_SELECTOR);
      let search = find();
      if (!search && containerRef.current) {
        // Selection mode swaps the box for the bulk bar: leave it, and
        // render the box now so focus has somewhere to go.
        flushSync(() => actionsRef.current.clearSelection());
        search = find();
      }
      if (!search) return;
      e.preventDefault(); // or the `/` lands in the box
      search.focus();
    };
    document.addEventListener("keydown", onSlash);
    return () => document.removeEventListener("keydown", onSlash);
  }, [containerRef]);

  return (e: KeyboardEvent<HTMLElement>) => {
    const container = containerRef.current;
    const el = e.target as HTMLElement;
    if (!container || !el.hasAttribute?.(ROW_FOCUS_ATTR)) return;
    // Modified keys belong to the browser (⌘+Enter opens a new tab, ⌘+← goes
    // back); only Shift is ours.
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const targets = Array.from(
      container.querySelectorAll<HTMLElement>(`[${ROW_FOCUS_ATTR}]`),
    );
    const index = targets.indexOf(el);
    const id = actions.rowIds[index];
    if (index === -1 || id === undefined) return;

    const moveTo = (next: number) => {
      // preventDefault even at an edge, so the scroll container stays put.
      e.preventDefault();
      const clamped = Math.max(0, Math.min(next, targets.length - 1));
      if (clamped === index) return;
      targets[clamped].focus();
      if (e.shiftKey) {
        const dest = actions.rowIds[clamped];
        if (dest !== undefined) actions.extend([id, dest]);
      }
    };

    switch (e.key) {
      case "ArrowDown":
        return moveTo(index + 1);
      case "ArrowUp":
        return moveTo(index - 1);
      case "Home":
        if (e.shiftKey) return;
        return moveTo(0);
      case "End":
        if (e.shiftKey) return;
        return moveTo(targets.length - 1);
      case " ":
        // Space would scroll the page on a link and click (navigate into)
        // a folder button. On a document it opens quick look, as in Finder;
        // Shift+Space (and Space on a folder) selects, as in a file list.
        e.preventDefault();
        if (e.repeat) return;
        if (!e.shiftKey && actions.preview?.(id)) return;
        actions.toggle(id);
        return;
      case "Delete":
      case "Backspace":
        if (e.shiftKey || e.repeat) return;
        e.preventDefault();
        actions.remove(id);
        return;
      case "F2":
        if (e.shiftKey || e.repeat) return;
        e.preventDefault();
        actions.rename(id);
        return;
    }
  };
}
