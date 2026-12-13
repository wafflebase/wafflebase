import { useCallback, useState } from "react";

/** How the documents list lays out its rows. */
export type DocumentsView = "list" | "grid";

/** Grid card size preset: small, medium, large. */
export type GridDensity = "s" | "m" | "l";

export const VIEW_STORAGE_KEY = "wafflebase:documents:view";
export const DENSITY_STORAGE_KEY = "wafflebase:documents:density";

/** Minimum card width per density; the grid fills the row with equal cards. */
export const DENSITY_CARD_WIDTH: Record<GridDensity, string> = {
  s: "160px",
  m: "220px",
  l: "300px",
};

// Storage can be missing or throw (a private window, blocked site data); the
// choice is a convenience, so a failure just falls back to the default.
function read<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = window.localStorage.getItem(key);
    return (allowed as readonly string[]).includes(value ?? "")
      ? (value as T)
      : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Not remembered; the current page still switches.
  }
}

/**
 * The person's List/Grid choice and grid density, remembered in this browser
 * across folders, workspaces and reloads.
 */
export function useDocumentsView() {
  const [view, setViewState] = useState<DocumentsView>(() =>
    read(VIEW_STORAGE_KEY, ["list", "grid"] as const, "list"),
  );
  const [density, setDensityState] = useState<GridDensity>(() =>
    read(DENSITY_STORAGE_KEY, ["s", "m", "l"] as const, "m"),
  );
  const setView = useCallback((next: DocumentsView) => {
    setViewState(next);
    write(VIEW_STORAGE_KEY, next);
  }, []);
  const setDensity = useCallback((next: GridDensity) => {
    setDensityState(next);
    write(DENSITY_STORAGE_KEY, next);
  }, []);
  return { view, setView, density, setDensity };
}
