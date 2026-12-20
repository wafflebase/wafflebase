/**
 * The strings the zoom chrome shows, apart from the components so the
 * dropdown, the readout and a host's own labels cannot drift.
 */

import { formatCombo, isMac } from "@wafflebase/core/keymap";
import { FIT_ZOOM, type ZoomController } from "./zoom-controller";
import { formatZoomPercent } from "./zoom-ladder";
import { sharedMessages } from "../messages";

/**
 * The zoom chords as the shared keymap writes them. `Mod++` is what people
 * read (the key wears a `+`); `useZoomShortcuts` also takes `Mod+=`.
 */
export const ZOOM_SHORTCUTS = { in: "Mod++", out: "Mod+-" } as const;

/** The chords `aria-keyshortcuts` announces: the unshifted keys. */
export const ZOOM_ARIA_SHORTCUTS = { in: "Mod+=", out: "Mod+-" } as const;

/** The shortcut a Zoom in / Zoom out item shows, e.g. `⌘+` or `Ctrl+-`. */
export function zoomShortcutHint(dir: "in" | "out", isApple: boolean = isMac): string {
  return formatCombo(ZOOM_SHORTCUTS[dir], isApple);
}

/** The trigger's tooltip, naming the platform's shortcuts. */
export function zoomTooltip(isApple: boolean = isMac): string {
  return sharedMessages().zoom.tooltip(
    zoomShortcutHint("in", isApple),
    zoomShortcutHint("out", isApple),
  );
}

/** `N%`, or `Fit` / `Fit · N%` (with the host's label) while at Fit. */
export function zoomReadout(
  controller: ZoomController,
  fitLabel = sharedMessages().zoom.fit,
): string {
  if (controller.get() !== FIT_ZOOM) return formatZoomPercent(controller.get());
  const fit = controller.getFitScale();
  return fit === null ? fitLabel : `${fitLabel} · ${formatZoomPercent(fit)}`;
}
