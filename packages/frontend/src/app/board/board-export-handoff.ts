import { useEffect } from "react";
import type { SlidesEditor, SlidesStore } from "@wafflebase/slides";

/** The live store and editor an export reads, as `BoardView` hands it up. */
export type BoardExportTarget = {
  store: SlidesStore;
  editor: SlidesEditor | null;
} | null;

/**
 * Hands the view's store and editor to a host that renders the export menu
 * in its `SiteHeader`, and clears it on unmount so the header never exports
 * a board that is gone. Returns whether the host took the menu, in which
 * case the view draws no floating one of its own.
 */
export function useBoardExportHandoff(
  onChange: ((target: BoardExportTarget) => void) | undefined,
  store: SlidesStore | null,
  editor: SlidesEditor | null,
): boolean {
  useEffect(() => {
    if (!onChange) return;
    onChange(store ? { store, editor } : null);
    return () => onChange(null);
  }, [onChange, store, editor]);
  return !!onChange;
}
