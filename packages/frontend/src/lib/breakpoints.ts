import { useEffect, useState } from "react";

/**
 * The phone/desktop line, in CSS px: below it the app takes its phone
 * layout. 640 keeps a foldable's unfolded inner display (iPhone Duo, 669pt
 * portrait) on the desktop layout while every phone in portrait stays below.
 * Tailwind's `md` breakpoint (`--breakpoint-md` in `src/index.css`) is the
 * same line; a test pins the two together.
 *
 * Its own module, not `@/hooks/use-mobile`: editor tests mock that hook's
 * module with only `useIsMobile`, and a missing export on a mock throws.
 */
export const MOBILE_BREAKPOINT = 640;

/** Matches a viewport below `MOBILE_BREAKPOINT`. */
export const PHONE_MEDIA_QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`;

/**
 * The width from which the editor side panels (comments, history, chat) dock
 * as a column beside the editor; below it they are bottom sheets. Wider than
 * `MOBILE_BREAKPOINT`: the sidebar (256px) plus a docked panel (288px) would
 * leave an unfolded foldable's 640–767px viewport a ~100px editor. Tailwind's
 * `dock` breakpoint (`--breakpoint-dock` in `src/index.css`) is the same
 * line; a test pins the two together.
 */
export const PANEL_DOCK_MIN_WIDTH = 768;

/** Matches a viewport wide enough to dock the side panels. */
export const PANEL_DOCK_MEDIA_QUERY = `(min-width: ${PANEL_DOCK_MIN_WIDTH}px)`;

function viewportDocksPanels(): boolean {
  return window.innerWidth >= PANEL_DOCK_MIN_WIDTH;
}

/**
 * Whether the viewport is wide enough for `SIDE_PANEL_CLASS` to dock the
 * panels as columns, live. Read from the width on the first render (unlike
 * `useIsMobile`, which starts `false`) so a narrow viewport never briefly
 * counts as docked. It lives here, not beside `SIDE_PANEL_CLASS`, so the
 * chat page and notes reach it from the shared chunk this module is in
 * rather than splitting the side-panel module into a chunk of its own.
 */
export function usePanelsDocked(): boolean {
  const [docked, setDocked] = useState(viewportDocksPanels);
  useEffect(() => {
    const update = () => setDocked(viewportDocksPanels());
    update();
    if (typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(PANEL_DOCK_MEDIA_QUERY);
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, []);
  return docked;
}
