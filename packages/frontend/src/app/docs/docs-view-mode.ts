import { useCallback, useSyncExternalStore } from "react";
import type { DocViewMode, EditorAPI } from "@wafflebase/docs";
import { MOBILE_BREAKPOINT } from "@/lib/breakpoints";
import { isCoarsePointer } from "@/hooks/use-coarse-pointer";

/**
 * How a phone shows a document (docs/design/document-zoom.md, "Docs on a
 * phone"): reflowed into the screen's width unless the reader prefers its
 * pages, and opened for reading.
 */

/** Per device, for every document: it is how one person likes to read here. */
const STORAGE_KEY = "wafflebase:docs-view-mode";

/**
 * A phone held either way: turned sideways its viewport passes the width
 * breakpoint, but its screen's short side does not.
 */
export function isTouchPhone(): boolean {
  if (!isCoarsePointer()) return false;
  const { width, height } = window.screen;
  return window.innerWidth < MOBILE_BREAKPOINT || Math.min(width, height) < MOBILE_BREAKPOINT;
}

const listeners = new Set<() => void>();
/** What was chosen this session, for when storage is blocked. */
let chosen: DocViewMode | null = null;

function preferredMode(): DocViewMode {
  if (chosen) return chosen;
  try {
    return localStorage.getItem(STORAGE_KEY) === "pages" ? "pages" : "reflow";
  } catch {
    return "reflow";
  }
}

export function getDocsViewMode(): DocViewMode {
  return isTouchPhone() ? preferredMode() : "pages";
}

export function setDocsViewMode(mode: DocViewMode): void {
  chosen = mode;
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Private mode or blocked storage: kept for this session only.
  }
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDocsViewMode(): DocViewMode {
  return useSyncExternalStore(subscribe, getDocsViewMode, () => "pages");
}

/** Whether `editor` is in reading mode, where a tap never opens the keyboard. */
export function useDocsReading(editor: EditorAPI | null): boolean {
  const watch = useCallback(
    // Optional calls: editor test doubles leave out what they do not use.
    (listener: () => void) => editor?.onReadingChange?.(listener) ?? (() => {}),
    [editor],
  );
  return useSyncExternalStore(watch, () => editor?.isReading?.() === true);
}

/** Whether there is nothing to read, so a phone opens straight into editing. */
export function isBlankDocument(editor: EditorAPI): boolean {
  return editor
    .getDoc()
    .document.blocks.every(
      (block) =>
        block.type !== "table" &&
        block.type !== "horizontal-rule" &&
        block.inlines.every((inline) => !inline.text),
    );
}
