import { getKeyboardInset } from "@/lib/keyboard-viewport";

/**
 * The client height a `fixed` surface has above the software keyboard. From
 * the layout viewport, which WebKit leaves alone when it scrolls a focused
 * field into view; `innerHeight` shrinks then, and the keyboard would be
 * subtracted twice.
 */
export function visibleHeight(): number {
  return (document.documentElement.clientHeight || window.innerHeight) - getKeyboardInset();
}

/** A selection handle's reach past the selection it belongs to. */
const HANDLE_REACH = 44;
/** Three rows: less than this is not worth calling a menu. */
const MIN_MENU = 132;

/**
 * Where a menu of `height` opened by a touch goes so that `selection` and its
 * drag handles stay in reach: under it, else over it, else in the roomier of
 * the two, scrolling. `null` when neither has room for a menu.
 */
export function placeClearOf(
  selection: { y: number; height: number },
  height: number,
  viewportHeight: number,
  pad: number,
): { top: number; maxHeight: number } | null {
  const below = Math.max(pad, selection.y + selection.height + HANDLE_REACH);
  const roomBelow = viewportHeight - pad - below;
  if (height <= roomBelow) return { top: below, maxHeight: roomBelow };
  const bottom = Math.min(viewportHeight - pad, selection.y - HANDLE_REACH);
  const roomAbove = bottom - pad;
  if (height <= roomAbove) return { top: bottom - height, maxHeight: roomAbove };
  if (Math.max(roomBelow, roomAbove) < MIN_MENU) return null;
  return roomBelow >= roomAbove
    ? { top: below, maxHeight: roomBelow }
    : { top: pad, maxHeight: roomAbove };
}
