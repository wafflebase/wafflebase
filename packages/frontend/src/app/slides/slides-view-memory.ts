import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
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
  /**
   * Set by a history restore just before it remounts the view: the root
   * the open text edit was typed against has been replaced, so the
   * outgoing view drops the edit instead of committing it into the
   * restored deck. Cleared once the remount has run.
   */
  discardTextEdit: boolean;
}

export function createSlidesMemory(): SlidesMemory {
  return { slideId: null, selection: [], discardTextEdit: false };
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
 *
 * The edit is left for detach to drop instead when committing would write
 * where it must not: after a history restore (`memory.discardTextEdit`) the
 * root it was typed against has been replaced, and when the mount is
 * turning read-only (`readOnlyNow` — a share link downgraded to viewer
 * rebuilds the editor through this teardown) the Yorkie auth webhook
 * refuses the write and takes the visitor's sync down with it.
 *
 * Best-effort: it runs first in the editor teardown, so a throw here
 * would skip `detach()` and every unsubscribe after it. Errors are
 * logged and swallowed.
 */
export function saveEditorView(
  editor: SlidesEditor,
  memory: SlidesMemory | null | undefined,
  readOnlyNow = false,
): void {
  try {
    if (editor.isTextEditing() && !readOnlyNow && !memory?.discardTextEdit) {
      editor.exitTextEditing();
    }
  } catch (err) {
    console.error("Failed to commit the open text edit on teardown", err);
  }
  if (!memory) return;
  try {
    memory.slideId = editor.getCurrentSlideId() ?? null;
    memory.selection = [...editor.getSelection()];
  } catch (err) {
    console.error("Failed to remember the slides view on teardown", err);
  }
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

/**
 * The key that remounts the view after a history restore, and the
 * callback that bumps it. By the time the callback runs the restore has
 * already replaced the root, so it flags the shell's memory to make the
 * outgoing view drop (not commit) an open text edit. React runs that
 * teardown before this hook's effect in the same commit, which clears
 * the flag so the next phone ↔ desktop swap commits again.
 */
export function useRestoreRemount(): [token: number, remount: () => void] {
  const memory = useContext(SlidesMemoryContext);
  const [token, setToken] = useState(0);
  const remount = useCallback(() => {
    if (memory) memory.discardTextEdit = true;
    setToken((t) => t + 1);
  }, [memory]);
  useEffect(() => {
    if (memory) memory.discardTextEdit = false;
  }, [token, memory]);
  return [token, remount];
}
