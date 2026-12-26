import { useEffect, useRef } from "react";
import { usePanelsDocked } from "@/lib/breakpoints";

/** Below `dock`, a panel's form as a bottom sheet (see `SIDE_PANEL_CLASS`). */
export const BOTTOM_SHEET_CLASS =
  "max-dock:fixed max-dock:inset-x-0 max-dock:bottom-(--keyboard-inset) max-dock:z-40 " +
  "max-dock:h-[50dvh] max-dock:in-data-keyboard:h-[calc(100dvh-var(--safe-top)-var(--keyboard-inset)-3rem)] " +
  "max-dock:w-full max-dock:rounded-t-xl " +
  "max-dock:border-l-0 max-dock:border-t max-dock:pb-(--safe-bottom) " +
  "max-dock:shadow-[0_-8px_24px_rgb(0_0_0/0.12)]";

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
 * width in the space above it. While the software keyboard is up the sheet
 * stands on it and takes the height that is left, so the field being typed in
 * keeps some of its thread in view. `usePanelsDocked` is the same line in JS.
 */
export { usePanelsDocked };

export const SIDE_PANEL_CLASS =
  "flex h-full w-72 flex-col border-l bg-background " +
  BOTTOM_SHEET_CLASS;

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
