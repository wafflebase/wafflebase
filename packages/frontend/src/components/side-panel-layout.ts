import { useEffect, useRef, useState } from "react";
import {
  PANEL_DOCK_MEDIA_QUERY,
  PANEL_DOCK_MIN_WIDTH,
} from "@/lib/breakpoints";

/**
 * The box shared by the editor side panels (comments, version history, chat).
 *
 * At `dock` (768px, `PANEL_DOCK_MIN_WIDTH`) and up it is a 288px column
 * docked beside the editor. Below `dock` a docked column would leave the
 * editor too little room — a 393px phone ~105px, and a 640–767px viewport
 * (an unfolded foldable, which already shows the 256px sidebar from `md`)
 * ~100px — and none at all with two panels open, so it becomes a bottom
 * sheet laid over the editor instead: full width, half of the visible
 * viewport, above the revision-preview overlay (`z-20`) and below dialogs and
 * popovers (`z-50`). The editor, or a version being previewed, keeps its full
 * width in the space above it. `usePanelsDocked` is the same line in JS.
 */
export const SIDE_PANEL_CLASS =
  "flex h-full w-72 flex-col border-l bg-background " +
  "max-dock:fixed max-dock:inset-x-0 max-dock:bottom-0 max-dock:z-40 " +
  "max-dock:h-[50dvh] max-dock:w-full max-dock:rounded-t-xl " +
  "max-dock:border-l-0 max-dock:border-t max-dock:pb-(--safe-bottom) " +
  "max-dock:shadow-[0_-8px_24px_rgb(0_0_0/0.12)]";

function viewportDocksPanels(): boolean {
  return window.innerWidth >= PANEL_DOCK_MIN_WIDTH;
}

/**
 * Whether the viewport is wide enough for `SIDE_PANEL_CLASS` to dock the
 * panels as columns, live. Read from the width on the first render (unlike
 * `useIsMobile`, which starts `false`) so a narrow viewport never briefly
 * counts as docked.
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

/**
 * Below `dock` the two side panels are bottom sheets in the same place, so a
 * second one would only hide the first. Keep one: whichever opened last
 * closes the other. A docking viewport shows them side by side and is left
 * alone. `isMobile` forces the sheet rule on whatever the width says.
 */
export function useOnePanelOnMobile(
  isMobile: boolean,
  [aOpen, setAOpen]: readonly [boolean, (open: boolean) => void],
  [bOpen, setBOpen]: readonly [boolean, (open: boolean) => void],
) {
  const docked = usePanelsDocked();
  const sheets = isMobile || !docked;
  const prev = useRef({ aOpen, bOpen });
  useEffect(() => {
    const was = prev.current;
    prev.current = { aOpen, bOpen };
    if (!sheets || !aOpen || !bOpen) return;
    // `b` just opened: it wins. In every other case — `a` just opened, or
    // both were already open when the viewport narrowed — `a` wins.
    if (was.aOpen && !was.bOpen) setAOpen(false);
    else setBOpen(false);
  }, [sheets, aOpen, bOpen, setAOpen, setBOpen]);
}
