import { createContext } from "react";
import { findElementPath, type SlidesEditor } from "@wafflebase/slides";
import type { YorkieSlidesStore } from "./yorkie-slides-store";

/**
 * Where the user stood in the deck, kept by the route shell across a
 * phone ↔ desktop layout swap.
 *
 * `useIsMobile()` flips on a viewport resize — a foldable folding or
 * unfolding crosses the line every time — and the route swaps
 * `MobileSlidesLayout` for `DesktopSlidesLayout` (or back), unmounting one
 * editor and mounting a fresh one that would open on the first slide. The
 * shell owns one above the swap and provides it through
 * `SlidesMemoryContext`; the outgoing view writes into it on teardown
 * and the incoming view reads it on mount.
 *
 * A plain mutable object rather than React state: it is only read at mount
 * and written at teardown, so nothing should re-render when it changes.
 */
export interface SlidesMemory {
  slideId: string | null;
  selection: readonly string[];
}

export function createSlidesMemory(): SlidesMemory {
  return { slideId: null, selection: [] };
}

/** Null outside a shell that provides one: the views then start fresh. */
export const SlidesMemoryContext = createContext<SlidesMemory | null>(
  null,
);

/**
 * Run before `editor.detach()`. Commits an in-progress text-box edit — the
 * text box only flushes on detach while its textarea still holds focus, so
 * an edit parked on a toolbar control would otherwise be dropped — then
 * records the current slide and selection for the next mount.
 */
export function saveEditorView(
  editor: SlidesEditor,
  memory: SlidesMemory | null | undefined,
): void {
  if (editor.isTextEditing()) editor.exitTextEditing();
  if (!memory) return;
  memory.slideId = editor.getCurrentSlideId() ?? null;
  memory.selection = [...editor.getSelection()];
}

/**
 * Put a freshly mounted editor back on the remembered slide and selection.
 * A slide or element deleted since (by a peer, or a history restore) is
 * skipped, leaving the editor where it opened.
 */
export function restoreEditorView(
  editor: SlidesEditor,
  store: YorkieSlidesStore,
  memory: SlidesMemory | null | undefined,
): void {
  if (!memory?.slideId) return;
  const slide = store.read().slides.find((s) => s.id === memory.slideId);
  if (!slide) return;
  editor.setCurrentSlide(slide.id);
  const selection = memory.selection.filter(
    (id) => findElementPath(slide.elements, id) !== null,
  );
  if (selection.length > 0) editor.setSelection(selection);
}
