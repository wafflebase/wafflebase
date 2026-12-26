/**
 * The software keyboard as part of the layout.
 *
 * iOS does not resize the page for its keyboard: `svh`, `dvh` and `fixed`
 * edges keep their full-height values, and WebKit scrolls the whole page up
 * to reveal the focused field, header included. This module publishes the
 * keyboard's height as `--keyboard-inset` on `:root` (0px while it is down),
 * which `h-app`, dialogs, sheets and side panels subtract (index.css), and
 * undoes the page scroll that is then no longer needed.
 *
 * `innerHeight - visualViewport.height` is not the height: once WebKit has
 * scrolled the page, `innerHeight` shrinks with the visual viewport and the
 * difference is 0. The reference is the layout viewport, which does not move.
 */

/** Below this a height difference is browser chrome or rounding. */
const MIN_KEYBOARD_PX = 120;

export interface KeyboardGeometry {
  layoutHeight: number;
  visualHeight: number;
  scale: number;
}

/** The keyboard's height in CSS px of the unzoomed page, 0 when down. */
export function keyboardInset({
  layoutHeight,
  visualHeight,
  scale,
}: KeyboardGeometry): number {
  const inset = Math.round(layoutHeight - visualHeight * scale);
  return inset >= MIN_KEYBOARD_PX ? inset : 0;
}

let current = 0;
const listeners = new Set<() => void>();

/** The published inset, in CSS px. */
export function getKeyboardInset(): number {
  return current;
}

/** Calls `listener` after each change of the inset; returns the undo. */
export function subscribeKeyboardInset(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function publish(inset: number): void {
  if (inset === current) return;
  current = inset;
  const root = document.documentElement;
  if (inset > 0) {
    root.style.setProperty("--keyboard-inset", `${inset}px`);
    root.dataset.keyboard = "open";
  } else {
    root.style.removeProperty("--keyboard-inset");
    delete root.dataset.keyboard;
  }
  for (const listener of [...listeners]) listener();
}

/**
 * Starts tracking. Coarse pointers only: elsewhere a shorter visual viewport
 * is a pinch or a docked tool, never a keyboard. Returns the undo.
 */
export function installKeyboardViewport(): () => void {
  const vv = window.visualViewport;
  if (!vv || !window.matchMedia?.("(pointer: coarse)").matches) return () => {};

  const root = document.documentElement;
  let frame = 0;

  const measure = () =>
    keyboardInset({
      layoutHeight: root.clientHeight,
      visualHeight: vv.height,
      scale: vv.scale,
    });

  // The page itself has nothing to scroll in an app-shaped screen, so any
  // offset is WebKit's reveal. A page that does scroll (sign-in, a public
  // form) keeps it, as does one the reader has zoomed.
  const settlePage = () => {
    if (current === 0 || vv.scale > 1.01) return;
    if (root.scrollHeight > root.clientHeight + 1) return;
    if (window.scrollY !== 0 || vv.offsetTop !== 0) window.scrollTo(0, 0);
  };

  const update = () => {
    publish(measure());
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(settlePage);
  };

  vv.addEventListener("resize", update);
  vv.addEventListener("scroll", update);
  update();

  return () => {
    vv.removeEventListener("resize", update);
    vv.removeEventListener("scroll", update);
    cancelAnimationFrame(frame);
    publish(0);
  };
}
