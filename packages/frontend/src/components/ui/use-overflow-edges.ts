import * as React from "react";

/**
 * How far a horizontal scroller sits from its start and from its end,
 * each clamped to the scroll range. In an RTL scroller `scrollLeft` runs
 * negative; in an LTR one a negative (or past-the-end) value is only the
 * rubber-band overscroll of a pull past the edge, which hides nothing.
 * Taking `Math.abs` there flashed the start fade on for the bounce of
 * every pull-and-release at the start of the strip.
 */
export function scrollDistances(
  el: { scrollLeft: number; scrollWidth: number; clientWidth: number },
  rtl = false,
): { start: number; end: number } {
  const range = Math.max(0, el.scrollWidth - el.clientWidth);
  const raw = rtl ? -el.scrollLeft : el.scrollLeft;
  const start = Math.min(range, Math.max(0, raw));
  return { start, end: range - start };
}

/**
 * Which edges of a horizontal scroller have content beyond them. The 1px
 * slack absorbs the sub-pixel `scrollLeft` a zoomed or high-DPR page
 * reports at the very end of the scroll.
 */
export function overflowEdges(
  el: { scrollLeft: number; scrollWidth: number; clientWidth: number },
  rtl = false,
): "start" | "end" | "both" | null {
  const d = scrollDistances(el, rtl);
  const start = d.start > 1;
  const end = d.end > 1;
  if (start && end) return "both";
  if (start) return "start";
  if (end) return "end";
  return null;
}

/**
 * Keeps `data-overflow` on the element in step with `overflowEdges`, and
 * `--overflow-start` / `--overflow-end` at the distance content runs past
 * each edge.
 * Written straight to the DOM rather than through state: it changes on
 * every scroll frame, and re-rendering a whole toolbar for an attribute
 * the CSS alone reads would be the expensive way to do it. Re-measured
 * on scroll, on the strip's own resize, and when its children change —
 * the Slides toolbar morphs between idle, object and text-edit sets
 * without the strip itself changing size.
 */
export function useOverflowEdges<T extends HTMLElement>() {
  const ref = React.useRef<T | null>(null);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const rtl = getComputedStyle(el).direction === "rtl";
      const edges = overflowEdges(el, rtl);
      if (edges) el.dataset.overflow = edges;
      else delete el.dataset.overflow;
      // How far content runs past each edge, for a fade that grows with
      // the scroll (`min(var(--overflow-start), 2.5rem)`) instead of
      // snapping to full width the moment the strip leaves its start.
      const d = scrollDistances(el, rtl);
      el.style.setProperty("--overflow-start", `${Math.round(d.start)}px`);
      el.style.setProperty("--overflow-end", `${Math.round(d.end)}px`);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const resize =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    resize?.observe(el);
    const mutation =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(update);
    mutation?.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      el.removeEventListener("scroll", update);
      resize?.disconnect();
      mutation?.disconnect();
    };
  }, []);
  return ref;
}
