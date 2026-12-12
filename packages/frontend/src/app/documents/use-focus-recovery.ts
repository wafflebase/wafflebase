import { useCallback, useEffect, useRef, type FocusEvent } from "react";

/** Marks a row's primary control (title link or folder button). */
export const ROW_FOCUS_ATTR = "data-row-focus";

/**
 * Keeps keyboard focus inside the list when the focused control disappears.
 *
 * Trashing a row from its menu, opening a folder, clearing the selection or
 * finishing a bulk action all unmount the element that had focus, which drops
 * focus to `<body>`: a keyboard or screen-reader user is sent back to the top
 * of the page. After each render this checks whether the last focused element
 * inside `container` is gone while nothing else took focus, and if so focuses
 * the row now at the same index (or the last row), else the first element
 * matching `fallbackSelector` (the search box).
 *
 * Only a vanished element triggers it, so a click on blank space (which also
 * leaves focus on `<body>`) never pulls focus back.
 */
export function useFocusRecovery(fallbackSelector: string) {
  const containerRef = useRef<HTMLDivElement>(null);
  const last = useRef<{ el: HTMLElement; rowIndex: number | null } | null>(
    null,
  );

  // React bubbles focus from portals (menus, dialogs) through the component
  // tree; only elements actually inside the list count, so a menu closing
  // leaves the record on the trigger Radix hands focus back to.
  const onFocus = useCallback((e: FocusEvent<HTMLElement>) => {
    const container = containerRef.current;
    const el = e.target as HTMLElement;
    if (!container?.contains(el)) return;
    const row = el.closest("tbody tr");
    const rows = row ? Array.from(row.parentElement!.children) : [];
    last.current = { el, rowIndex: row ? rows.indexOf(row) : null };
  }, []);

  // Leaving on purpose — a click on blank space, Tab out of the list, a
  // menu or dialog taking focus — forgets the record, so a row the poll
  // removes later can't pull focus back into the list. An element removed
  // while focused fires no blur, which is how a removal is told apart. A
  // menu or dialog that closes hands focus back, and `onFocus` records it.
  const onBlur = useCallback((e: FocusEvent<HTMLElement>) => {
    const next = e.relatedTarget as Node | null;
    if (!next || !containerRef.current?.contains(next)) last.current = null;
  }, []);

  useEffect(() => {
    const record = last.current;
    if (!record || record.el.isConnected) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    last.current = null;
    const container = containerRef.current;
    if (!container) return;
    const targets = container.querySelectorAll<HTMLElement>(
      `[${ROW_FOCUS_ATTR}]`,
    );
    const target =
      record.rowIndex !== null && targets.length > 0
        ? targets[Math.min(record.rowIndex, targets.length - 1)]
        : container.querySelector<HTMLElement>(fallbackSelector);
    target?.focus();
  });

  return { containerRef, onFocus, onBlur };
}
