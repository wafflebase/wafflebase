import { useSyncExternalStore } from "react";
import { IconArrowsMinimize } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { FIT_ZOOM, type ZoomController } from "@/app/shared/zoom/zoom-controller";
import { slidesMessages } from "./slides.messages";

export interface SlidesFitChipProps {
  controller: ZoomController | null | undefined;
  /** Kept out of the way, e.g. on a mouse, where the toolbar is enough. */
  hidden?: boolean;
  /** Placement override; the parent must be positioned. */
  className?: string;
}

const noop = () => () => {};

/**
 * On-canvas way back to Fit while a touch deck is zoomed. Past Fit a
 * finger cannot reach the toolbar dropdown without first finding it, and
 * on a phone viewer there is no toolbar at all, so the escape sits on the
 * slide itself — bottom-right, clear of the bottom-centre zoom readout.
 * A 44px target on every pointer, since it only ever shows for a finger.
 */
export function SlidesFitChip({ controller, hidden = false, className }: SlidesFitChipProps) {
  const zoom = useSyncExternalStore(
    controller ? controller.subscribe : noop,
    () => controller?.get() ?? FIT_ZOOM,
  );
  if (!controller || hidden || zoom === FIT_ZOOM) return null;
  const t = slidesMessages();
  return (
    <button
      type="button"
      aria-label={t.zoomToFit}
      onClick={() => controller.set(FIT_ZOOM, "menu")}
      className={cn(
        "focus-ring pointer-events-auto absolute right-3 bottom-3 z-20 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1.5 rounded-full border bg-popover px-4 text-sm font-medium text-popover-foreground shadow-md hover:bg-muted",
        className,
      )}
    >
      <IconArrowsMinimize size={16} aria-hidden />
      {t.fit}
    </button>
  );
}
