import { useSyncExternalStore } from "react";

/**
 * Whether holding the platform modifier shows shortcut badges
 * (docs/design/keyboard-shortcuts.md, "Hold-modifier hints"). Per browser,
 * on by default; the switch lives in every shortcut sheet. Subscribers
 * hear changes from this tab and, through the `storage` event, from others.
 */
const STORAGE_KEY = "wafflebase-shortcut-hints";

const listeners = new Set<() => void>();

/** The pick when storage threw on write; null when storage holds it. */
let fallback: boolean | null = null;

/** Whether hold-Mod hints are on in this browser. Defaults to on. */
export function getShortcutHintsEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    // Storage can throw outright (Safari private mode, sandboxed iframes).
    return true;
  }
}

/**
 * Turns hold-Mod hints on or off. Listeners in this tab hear the change
 * even when storage is unavailable, so the switch still works for the
 * rest of the page's life.
 */
export function setShortcutHintsEnabled(enabled: boolean): void {
  try {
    if (enabled) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, "off");
    fallback = null;
  } catch {
    fallback = enabled;
  }
  for (const listener of listeners) listener();
}

function snapshot(): boolean {
  return fallback ?? getShortcutHintsEnabled();
}

function onStorage(e: StorageEvent) {
  if (e.key === STORAGE_KEY || e.key === null) {
    for (const listener of listeners) listener();
  }
}

/** Calls `listener` whenever the preference changes. Returns a disposer. */
export function subscribeShortcutHints(listener: () => void): () => void {
  if (listeners.size === 0 && typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

/** The preference as React state; toggling re-renders every reader. */
export function useShortcutHintsEnabled(): boolean {
  return useSyncExternalStore(subscribeShortcutHints, snapshot, () => true);
}
