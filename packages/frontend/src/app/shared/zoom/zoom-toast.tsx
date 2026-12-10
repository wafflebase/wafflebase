import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { ZoomController, ZoomSource } from "./zoom-controller";
import { zoomReadout } from "./zoom-labels";

/** How long the readout stays after the last zoom change. */
export const ZOOM_TOAST_MS = 1000;

/**
 * The inputs that change the level with no other visible feedback. A menu
 * pick is already on the trigger; a restore or a host write-back is not
 * something the viewer just did.
 */
const TOAST_SOURCES: ReadonlySet<ZoomSource> = new Set(["shortcut", "wheel", "pinch"]);

export interface ZoomToastProps {
  controller: ZoomController | null | undefined;
  /** Fit's name in this host, e.g. `Fit width`. */
  fitLabel?: string;
  /** Placement override; the parent must be positioned. */
  className?: string;
}

/**
 * Transient zoom readout, centred near the bottom of its positioned
 * parent, for a second after a shortcut / wheel / pinch zoom.
 *
 * The status region is always mounted and only its text changes, so
 * assistive tech announces keyboard zooms (a live region inserted with
 * its content is often not read). Pointer-transparent, and the fade is
 * `motion-safe` only.
 */
export function ZoomToast({ controller, fitLabel = "Fit", className }: ZoomToastProps) {
  const [text, setText] = useState("");

  useEffect(() => {
    if (!controller) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = controller.subscribe(() => {
      if (!TOAST_SOURCES.has(controller.getSource())) return;
      setText(zoomReadout(controller, fitLabel));
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        setText("");
      }, ZOOM_TOAST_MS);
    });
    return () => {
      off();
      if (timer !== null) clearTimeout(timer);
      setText("");
    };
  }, [controller, fitLabel]);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={cn(
        "pointer-events-none absolute bottom-6 left-1/2 z-20 -translate-x-1/2 rounded-full border bg-popover px-3 py-1 text-xs tabular-nums text-popover-foreground shadow-md motion-safe:transition-opacity motion-safe:duration-150",
        text ? "opacity-100" : "opacity-0",
        className,
      )}
    >
      {text}
    </div>
  );
}
