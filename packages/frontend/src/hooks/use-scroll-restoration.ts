import { useLayoutEffect, useRef, type RefObject } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

const STORAGE_KEY = "wafflebase:scroll";
/** History entries remembered; the oldest go first. */
const MAX_ENTRIES = 50;
/** How long a restore waits for the content to be tall enough. */
const RESTORE_MS = 3000;

/**
 * Offsets by history entry (`location.key`). In `sessionStorage` too, which
 * lives as long as the window's history: a full page load (a reload, a link
 * the iOS app turned into one) still comes back to the place left.
 */
let offsets: Map<string, number> | null = null;

function read(): Map<string, number> {
  if (offsets) return offsets;
  try {
    offsets = new Map(JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "[]"));
  } catch {
    offsets = new Map();
  }
  return offsets;
}

function remember(key: string, top: number): void {
  const map = read();
  map.delete(key);
  map.set(key, top);
  if (map.size > MAX_ENTRIES) map.delete(map.keys().next().value!);
}

function persist(): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...read()]));
  } catch {
    // Without storage the offsets last until the next page load.
  }
}

/** Test-only: read the offsets from storage again, as a page load does. */
export function resetScrollOffsets(): void {
  offsets = null;
}

/**
 * Back returns an inner scroller to where it was left; a new page starts at
 * the top. The browser does this for the document's own scroll, which an
 * app-shaped screen never has.
 *
 * A replaced entry is a URL fix-up (search text, a filter) and keeps the
 * offset. A URL with a hash is left to the page that scrolls to it.
 */
export function useScrollRestoration(ref: RefObject<HTMLElement | null>): void {
  const { key, hash } = useLocation();
  const navigationType = useNavigationType();
  const mounted = useRef(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const first = !mounted.current;
    mounted.current = true;

    let frame = 0;
    let restoring = false;
    const stop = () => {
      restoring = false;
      cancelAnimationFrame(frame);
    };

    const saved = navigationType === "POP" ? read().get(key) : undefined;
    if (saved) {
      restoring = true;
      const deadline = performance.now() + RESTORE_MS;
      const attempt = () => {
        el.scrollTop = saved;
        if (
          Math.abs(el.scrollTop - saved) <= 1 ||
          performance.now() > deadline
        ) {
          stop();
        } else {
          frame = requestAnimationFrame(attempt);
        }
      };
      attempt();
    } else if (!hash && !first && navigationType !== "REPLACE") {
      el.scrollTop = 0;
    }

    // Not while restoring: a list that is still short clamps the offset, and
    // recording that would lose the place.
    const onScroll = () => {
      if (!restoring) remember(key, el.scrollTop);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    // The user has taken over; do not pull the page from under them.
    const takeOver = ["touchstart", "wheel", "keydown", "mousedown"] as const;
    for (const type of takeOver) {
      el.addEventListener(type, stop, { passive: true });
    }
    window.addEventListener("pagehide", persist);
    // A replaced entry starts where the one before it was.
    if (navigationType === "REPLACE") remember(key, el.scrollTop);
    return () => {
      stop();
      persist();
      el.removeEventListener("scroll", onScroll);
      for (const type of takeOver) el.removeEventListener(type, stop);
      window.removeEventListener("pagehide", persist);
    };
  }, [ref, key, hash, navigationType]);
}
