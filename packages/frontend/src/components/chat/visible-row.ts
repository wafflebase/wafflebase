import { ROW_ATTR } from "./use-roving-messages";

/** A row's top edge measured from the scroller's top edge, in pixels. */
export function rowTopIn(scroller: HTMLElement, row: Element): number {
  return row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
}

/**
 * The first message row at least partly in view in a log, and how far its
 * top sits from the log's top — to keep the reader's place across a change
 * above it, or to say where a detached view is ("Open in Chat").
 */
export function topVisibleRow(
  scroller: HTMLElement | null,
): { id: string; top: number } | null {
  if (!scroller) return null;
  const rows = scroller.querySelectorAll<HTMLElement>(`[${ROW_ATTR}]`);
  for (const row of rows) {
    const top = rowTopIn(scroller, row);
    if (top + row.getBoundingClientRect().height > 0) {
      const id = row.getAttribute(ROW_ATTR);
      if (id) return { id, top };
    }
  }
  return null;
}
