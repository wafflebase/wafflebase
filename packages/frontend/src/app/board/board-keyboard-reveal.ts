import type { Viewport } from "@wafflebase/board";
import type { FitInsets, HostRect } from "./fit-insets";

/** Clear space kept around the edited box, in screen px. */
export const REVEAL_MARGIN = 16;

/**
 * The shift that brings `box` inside the part of an axis `lo`..`hi`, 0 when
 * it is already there. A box longer than that part shows the end `overflow`
 * names: text grows downwards, so the caret is usually at its end, while a
 * sticky's or shape's text sits in the middle.
 */
function shiftInto(
  start: number,
  size: number,
  lo: number,
  hi: number,
  overflow: "center" | "end",
): number {
  const room = hi - lo;
  if (size > room) {
    return overflow === "end" ? hi - (start + size) : (lo + hi) / 2 - (start + size / 2);
  }
  if (start < lo) return lo - start;
  if (start + size > hi) return hi - (start + size);
  return 0;
}

/**
 * The viewport that shows `box` (host CSS px, as painted under `viewport`)
 * clear of the chrome in `insets`, or null when nothing has to move. Pans
 * only: a zoom would re-wrap the reader's sense of place for a keystroke.
 */
export function revealViewport(
  viewport: Viewport,
  box: HostRect,
  host: { w: number; h: number },
  insets: FitInsets,
  overflow: "center" | "end",
): Viewport | null {
  const m = REVEAL_MARGIN;
  const dx = shiftInto(box.x, box.w, insets.left + m, host.w - insets.right - m, "center");
  const dy = shiftInto(box.y, box.h, insets.top + m, host.h - insets.bottom - m, overflow);
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return null;
  return { ...viewport, panX: viewport.panX + dx, panY: viewport.panY + dy };
}

export interface KeyboardRevealDeps {
  isTextEditing(): boolean;
  /** The open text box in host CSS px, null while none is mounted. */
  readBox(): { rect: HostRect; overflow: "center" | "end" } | null;
  keyboardOpen(): boolean;
  getViewport(): Viewport;
  getHost(): { w: number; h: number };
  getInsets(): FitInsets;
  commit(next: Viewport): void;
}

/**
 * Keeps the text being edited above the software keyboard. The host shrinks
 * by the keyboard's height, which can leave the edited sticky below its new
 * bottom edge: the plane pans just enough to show it, and pans back when the
 * edit ends — unless the user moved the plane meanwhile, whose view it then
 * is.
 *
 * `sync()` runs whenever the edit starts or ends, the host resizes or the
 * text box grows.
 */
export function createKeyboardReveal(deps: KeyboardRevealDeps): { sync(): void } {
  /** The view to go back to, and the one this put on screen instead. */
  let moved: { before: Viewport; shown: Viewport } | null = null;
  let released = false;

  const sync = (): void => {
    if (!deps.isTextEditing()) {
      if (moved && deps.getViewport() === moved.shown) deps.commit(moved.before);
      moved = null;
      released = false;
      return;
    }
    if (released || !deps.keyboardOpen()) return;
    const current = deps.getViewport();
    if (moved && current !== moved.shown) {
      released = true;
      moved = null;
      return;
    }
    const box = deps.readBox();
    if (!box) return;
    const next = revealViewport(current, box.rect, deps.getHost(), deps.getInsets(), box.overflow);
    if (!next) return;
    moved = { before: moved?.before ?? current, shown: next };
    deps.commit(next);
  };
  return { sync };
}
