import {
  useCallback,
  useEffect,
  useRef,
  type MouseEvent,
  type TouchEvent,
} from "react";

/** How long a finger must rest before it counts as a press-and-hold. */
export const LONG_PRESS_MS = 500;
/** Travel past this is a scroll, not a hold. */
const MOVE_SLOP_PX = 10;
/**
 * Android can deliver its own `contextmenu` just after the finger lifts.
 * Inside this window after a fired hold it is the same hold, not a right-click.
 */
const LATE_MENU_MS = 800;

/** Where the hold landed, in client coordinates. */
export type LongPressPoint = { x: number; y: number };

/**
 * Press-and-hold on a touch screen, as handlers to spread on the element.
 *
 * iOS Safari fires no `contextmenu` for a held non-link, so the hold is
 * timed here; Android fires one as well, at about the same moment. Both
 * paths share one `fired` flag, so a hold calls `onLongPress` once however
 * many of them arrive. A mouse right-click goes through the same callback
 * (the desktop twin of the hold) without arming the click swallow.
 *
 * Once a hold fires, the click the lifted finger would produce is
 * swallowed, so holding a link or a "3 replies" button opens the menu
 * without also following it. A handled `contextmenu` stops here, so a
 * hold on a nested target (a reaction chip) does not also open the
 * menu of the row around it.
 *
 * The hook does not stop the native selection or the iOS callout: that is
 * CSS (`touch-chrome` in index.css, or `select-none
 * [-webkit-touch-callout:none]`) on the element itself.
 */
export function useLongPress(
  onLongPress: (point?: LongPressPoint) => void,
  enabled: boolean,
) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<LongPressPoint | null>(null);
  const touching = useRef(false);
  const fired = useRef(false);
  const liftedAt = useRef(-Infinity);
  const callback = useRef(onLongPress);
  callback.current = onLongPress;

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  }, []);
  // Disabling drops a pending hold too, not only unmounting: a timer
  // armed while enabled would otherwise open its menu after the owner
  // has turned it off (a chat message's delete confirmation).
  useEffect(() => {
    if (!enabled) cancel();
    return cancel;
  }, [cancel, enabled]);

  if (!enabled) return {};
  // React bubbles events out of portals along the component tree, so a tap
  // inside the sheet this opens would otherwise reach these handlers too.
  const own = (e: { currentTarget: EventTarget; target: EventTarget }) =>
    (e.currentTarget as Node).contains(e.target as Node);
  return {
    onTouchStart: (e: TouchEvent) => {
      cancel();
      if (!own(e)) return;
      touching.current = true;
      fired.current = false;
      const t = e.touches[0];
      if (e.touches.length !== 1 || !t) return;
      const point = { x: t.clientX, y: t.clientY };
      start.current = point;
      timer.current = setTimeout(() => {
        timer.current = null;
        if (fired.current) return;
        fired.current = true;
        callback.current(point);
      }, LONG_PRESS_MS);
    },
    onTouchMove: (e: TouchEvent) => {
      const s = start.current;
      const t = e.touches[0];
      if (!s || !t) return;
      if (Math.hypot(t.clientX - s.x, t.clientY - s.y) > MOVE_SLOP_PX) cancel();
    },
    onTouchEnd: (e: TouchEvent) => {
      cancel();
      touching.current = false;
      if (fired.current) liftedAt.current = performance.now();
      // React attaches touchend non-passively, so this suppresses the
      // compatibility click.
      if (fired.current && own(e)) e.preventDefault();
    },
    onTouchCancel: () => {
      // Android cancels the touch when its own menu takes over the finger.
      cancel();
      touching.current = false;
      if (fired.current) liftedAt.current = performance.now();
    },
    onContextMenu: (e: MouseEvent) => {
      if (!own(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (performance.now() - liftedAt.current < LATE_MENU_MS) return;
      if (!touching.current) {
        // A mouse right-click (or a pen's barrel button).
        callback.current({ x: e.clientX, y: e.clientY });
        return;
      }
      // Android's own long-press: the first of it and the timer wins.
      const point = start.current ?? { x: e.clientX, y: e.clientY };
      cancel();
      if (fired.current) return;
      fired.current = true;
      callback.current(point);
    },
    onClickCapture: (e: MouseEvent) => {
      if (!fired.current || !own(e)) return;
      fired.current = false;
      // Only the lifted finger's own click; a later one (after the menu is
      // dismissed, or when the lift produced none) is a new activation.
      if (performance.now() - liftedAt.current >= LATE_MENU_MS) return;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
