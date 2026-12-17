import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { ZoomController, ZoomSource } from "./zoom-controller";
import { zoomReadout } from "./zoom-labels";
import { sharedMessages } from "../messages";

/** How long the readout stays after the last zoom change. */
export const ZOOM_TOAST_MS = 1000;

/**
 * The inputs that change the level with no other visible feedback. A menu
 * pick is already on the trigger; a restore or a host write-back is not
 * something the viewer just did.
 */
const TOAST_SOURCES: ReadonlySet<ZoomSource> = new Set([
  "shortcut",
  "wheel",
  "pinch",
  "tap",
]);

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
    let level = controller.get();
    const clear = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      setText("");
    };
    const show = (readout: string) => {
      setText(readout);
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        setText("");
      }, ZOOM_TOAST_MS);
    };
    const off = controller.subscribe(() => {
      const next = controller.get();
      const moved = next !== level;
      level = next;
      // A step stopped by the range end moves nothing but did something:
      // say why. A fit-scale report (a relayout) keeps the last change's
      // source but is nothing the viewer did: refresh a showing readout,
      // never start one.
      if (!moved) {
        const end = controller.getLimit();
        if (end && TOAST_SOURCES.has(controller.getSource())) {
          show(`${zoomReadout(controller, fitLabel)} · ${end}`);
          return;
        }
        setText((shown) => (shown ? zoomReadout(controller, fitLabel) : shown));
        return;
      }
      // The trigger already shows a menu pick; a stale gesture readout would
      // contradict it for the rest of its second.
      if (!TOAST_SOURCES.has(controller.getSource())) {
        clear();
        return;
      }
      show(zoomReadout(controller, fitLabel));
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
      {/* Spoken "Zoom 125%": a bare percentage reads as data in a sheet. */}
      {text && (
        <span className="sr-only">{sharedMessages().zoom.readoutPrefix}</span>
      )}
      {text}
    </div>
  );
}
