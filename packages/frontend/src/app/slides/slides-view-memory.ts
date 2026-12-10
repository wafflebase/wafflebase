import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { findElementPath, type SlidesEditor } from "@wafflebase/slides";
import type { SlidesAnchor } from "@/components/chat/document-link";
import { useAnchorParam } from "@/components/chat/use-anchor-param";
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
   * restored deck. Only set while the restored view is still mounted,
   * consumed by the next teardown, and cleared once the remount has run,
   * so it never reaches a later editor.
   */
  discardTextEdit: boolean;
  /**
   * The shell's latest permission. A share link downgraded to viewer in the
   * same render that crosses the breakpoint unmounts the outgoing layout
   * without re-rendering it, so that view's own read-only ref is stale;
   * the shell keeps this one current (`useSlidesMemory`) before any
   * teardown runs.
   */
  readOnly: boolean;
  /**
   * The `?at=` navigation (location key + value) an earlier mount already
   * applied, so a remount (layout swap, history restore) reopens where the
   * user went next instead of jumping back to the anchored slide.
   */
  anchorEntry: string | null;
}

export function createSlidesMemory(): SlidesMemory {
  return {
    slideId: null,
    selection: [],
    discardTextEdit: false,
    readOnly: false,
    anchorEntry: null,
  };
}

/**
 * The route shell's memory, owned above the phone ↔ desktop swap. Its
 * `readOnly` is synced in a layout effect: those run after the commit's
 * DOM mutations but before any passive cleanup, so an editor teardown in
 * the same commit already reads the new permission.
 */
export function useSlidesMemory(readOnly = false): SlidesMemory {
  const [memory] = useState(createSlidesMemory);
  useLayoutEffect(() => {
    memory.readOnly = readOnly;
  }, [memory, readOnly]);
  return memory;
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
 * The edit is cancelled instead when committing would write where it must
 * not: after a history restore (`memory.discardTextEdit`) the root it was
 * typed against has been replaced, and when the mount is turning
 * read-only (`readOnlyNow` or `memory.readOnly` — a share link downgraded
 * to viewer rebuilds the editor through this teardown) the Yorkie auth
 * webhook refuses the write and takes the visitor's sync down with it.
 * Cancelling, not just skipping the commit: `detach()` would otherwise
 * flush a focused text box into the store.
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
  const discard =
    readOnlyNow || memory?.readOnly === true || memory?.discardTextEdit === true;
  if (memory) memory.discardTextEdit = false;
  try {
    if (editor.isTextEditing()) {
      if (discard) editor.cancelTextEditing();
      else editor.exitTextEditing();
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
 * outgoing view drop (not commit) an open text edit. That teardown
 * consumes the flag, and this hook's effect clears it too (a view whose
 * editor never mounted leaves it unread), so the next phone ↔ desktop
 * swap commits again.
 *
 * A restore that completes after this layout unmounted (a fold mid-restore)
 * flags nothing: the editor it would apply to is gone, and the one mounted
 * now typed its edits against the restored root.
 */
export function useRestoreRemount(): [token: number, remount: () => void] {
  const memory = useContext(SlidesMemoryContext);
  const [token, setToken] = useState(0);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const remount = useCallback(() => {
    if (!mounted.current) return;
    if (memory) memory.discardTextEdit = true;
    setToken((t) => t + 1);
  }, [memory]);
  useEffect(() => {
    if (memory) memory.discardTextEdit = false;
  }, [token, memory]);
  return [token, remount];
}

/**
 * `useAnchorParam` for a slides view: `apply(slideId)` moves to the
 * anchored slide. A navigation the shell's memory says an earlier mount
 * already applied settles without moving, so remounting the view (a
 * layout swap, a history restore) keeps the slide the user went to since;
 * a new navigation — another card, or the same one followed again — still
 * applies.
 */
export function useSlidesAnchor(
  ready: boolean,
  apply: (slideId: string) => boolean,
): void {
  const memory = useContext(SlidesMemoryContext);
  const [params] = useSearchParams();
  const { key } = useLocation();
  const entry = `${key}\n${params.get("at") ?? ""}`;
  useAnchorParam<SlidesAnchor>("slides", ready, (anchor) => {
    if (memory?.anchorEntry === entry) return true;
    if (!apply(anchor.slideId)) return false;
    if (memory) memory.anchorEntry = entry;
    return true;
  });
}
