/**
 * Where the desktop app's Back and Forward can go, kept for its header
 * buttons (`DesktopHistoryButtons`) by the one tracker mounted inside the
 * router (`DesktopNavigation`). A module store rather than state: the header
 * remounts with every editor, and what it shows must not reset with it.
 */

export interface HistoryAvailability {
  canGoBack: boolean;
  canGoForward: boolean;
}

export const NOWHERE: HistoryAvailability = {
  canGoBack: false,
  canGoForward: false,
};

let availability = NOWHERE;
const listeners = new Set<() => void>();

export function getHistoryAvailability(): HistoryAvailability {
  return availability;
}

export function publishHistoryAvailability(next: HistoryAvailability): void {
  if (
    next.canGoBack === availability.canGoBack &&
    next.canGoForward === availability.canGoForward
  ) {
    return;
  }
  availability = next;
  for (const listener of listeners) listener();
}

export function subscribeHistoryAvailability(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Test-only: forget what an earlier test published. */
export function resetHistoryAvailability(): void {
  availability = NOWHERE;
}

/**
 * The part of the Navigation API read here. Chromium (WebView2) and recent
 * WebKit have it; an engine without it (older WebKitGTK) falls back to
 * `routerIndex`.
 */
export interface NavigationLike extends EventTarget {
  canGoBack: boolean;
  canGoForward: boolean;
}

export function navigationApi(): NavigationLike | null {
  const nav = (window as { navigation?: Partial<NavigationLike> }).navigation;
  return nav && typeof nav.canGoBack === "boolean"
    ? (nav as NavigationLike)
    : null;
}

/**
 * The router's own index into the session history: `BrowserRouter` stores
 * `idx` in `history.state` on every entry it creates, and an entry from
 * before the app loaded has none.
 */
export function routerIndex(): number {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof idx === "number" ? idx : 0;
}

const FURTHEST_KEY = "wafflebase:desktop-history-furthest";

/**
 * The furthest router index this window's history is known to reach, for the
 * fallback without the Navigation API. Kept in `sessionStorage`, which lives
 * as long as the window's history does, so a reload still knows the entries
 * after the current one. Storage that throws or is empty reads as 0.
 */
export function readFurthestIndex(): number {
  try {
    const value = Number(window.sessionStorage.getItem(FURTHEST_KEY));
    return Number.isInteger(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

export function writeFurthestIndex(index: number): void {
  try {
    window.sessionStorage.setItem(FURTHEST_KEY, String(index));
  } catch {
    // Without storage, Forward forgets later entries on a reload.
  }
}

/**
 * A mouse's side buttons: `button` 3 is Back and 4 is Forward, moved through
 * `traverse` so unsent edits are asked about first. Handled on `mouseup`
 * because that is where Chromium performs its own back/forward, and
 * cancelling it there keeps a webview that already does (WebView2) from
 * going two entries at once, or past the guard.
 */
export function handleHistoryMouseButton(
  event: MouseEvent,
  traverse: (delta: number) => void,
): void {
  if (event.button !== 3 && event.button !== 4) return;
  event.preventDefault();
  traverse(event.button === 3 ? -1 : 1);
}
