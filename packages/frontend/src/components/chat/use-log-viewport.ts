import { useEffect, type RefObject } from "react";

/** How far a finger travels toward older messages before the keyboard goes. */
const DISMISS_PX = 48;

/**
 * What a message log does as its own box changes, shared by the channel and
 * the thread.
 *
 * The box shrinks when the software keyboard opens or the composer grows, and
 * neither moves `scrollTop`: a reader at the end would lose the newest
 * messages behind the composer. They are kept at the end; anyone reading
 * further up keeps the same rows at the top. `atBottomRef` holds the last
 * scroll's verdict, so `onScroll` re-reads it after a resize that did not
 * scroll.
 *
 * Dragging the log toward older messages puts the keyboard away, as in the
 * platform's own Messages. Only the box in `composerRef` gives up focus, so an
 * edit open inside the log keeps it; a blurred textarea keeps its text and
 * caret.
 */
export function useLogViewport({
  scrollRef,
  composerRef,
  atBottomRef,
  onScroll,
}: {
  scrollRef: RefObject<HTMLElement | null>;
  composerRef: RefObject<HTMLElement | null>;
  atBottomRef: RefObject<boolean>;
  onScroll: () => void;
}): void {
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let height = el.clientHeight;
    const observer = new ResizeObserver(() => {
      if (el.clientHeight === height) return;
      height = el.clientHeight;
      if (atBottomRef.current) el.scrollTop = el.scrollHeight;
      onScroll();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [scrollRef, atBottomRef, onScroll]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let from: { x: number; y: number } | null = null;
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      from = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!from || !t) return;
      // Measured from the drag's highest point, so turning back counts.
      if (t.clientY < from.y) from = { x: t.clientX, y: t.clientY };
      const dy = t.clientY - from.y;
      if (dy < DISMISS_PX || dy < Math.abs(t.clientX - from.x)) return;
      from = null;
      const focused = document.activeElement;
      if (
        focused instanceof HTMLTextAreaElement &&
        composerRef.current?.contains(focused)
      ) {
        focused.blur();
      }
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: true });
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
    };
  }, [scrollRef, composerRef]);
}
