import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { WaffleLogo } from "@/components/waffle-logo";
import { overlayOpen } from "@/components/edge-swipe-gesture";
import { mobileShellMessages } from "@/components/mobile-shell.messages";
import { useCoarsePointer } from "@/hooks/use-coarse-pointer";

/** Pull, after damping, that refreshes on release; also the resting height. */
const TRIGGER_PX = 56;
const MAX_PX = 88;
/** Travel after which a downward drag is a pull. */
const DECIDE_PX = 8;
/** The shortest time it stays, so a fast answer still reads as one. */
const MIN_SHOWN_MS = 500;

/**
 * Pull down at the top of the list to refresh it, on touch screens. Put it
 * first in the page: it opens a gap above the content and finds the shell's
 * scroller around it (`data-app-scroller`, app/Layout.tsx). The list also
 * polls, so this is reassurance and has no button of its own. `onRefresh`
 * rejects when the list could not be refreshed, which a toast then says.
 *
 * The drag is taken over (`preventDefault`) only once it is a pull: a
 * sideways or upward one scrolls as before, and a hold that has opened a row
 * menu keeps it.
 */
export function PullToRefresh({
  onRefresh,
}: {
  onRefresh: () => Promise<unknown>;
}) {
  const coarse = useCoarsePointer();
  const gap = useRef<HTMLDivElement>(null);
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(onRefresh);
  useEffect(() => {
    latest.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    const el = gap.current;
    const scroller = el?.closest<HTMLElement>("[data-app-scroller]");
    if (!coarse || !el || !scroller) return;

    let start: { x: number; y: number } | null = null;
    let pulling = false;
    let busy = false;
    let alive = true;
    let height = 0;
    const setHeight = (px: number, animate: boolean) => {
      height = px;
      el.style.transition = animate ? "height 200ms ease-out" : "none";
      el.style.height = `${px}px`;
      el.dataset.armed = String(px >= TRIGGER_PX);
    };

    const onStart = (e: TouchEvent) => {
      start = null;
      if (busy) return;
      if (e.touches.length !== 1) {
        if (pulling) setHeight(0, true);
        pulling = false;
        return;
      }
      if (scroller.scrollTop > 0) return;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    };
    const onMove = (e: TouchEvent) => {
      if (!start) return;
      const dx = e.touches[0].clientX - start.x;
      const dy = e.touches[0].clientY - start.y;
      if (!pulling) {
        if (Math.hypot(dx, dy) < DECIDE_PX) return;
        if (dy <= Math.abs(dx) || scroller.scrollTop > 0 || overlayOpen()) {
          start = null;
          return;
        }
        pulling = true;
      }
      // Not cancelable once the browser is scrolling: leave it to that.
      if (!e.cancelable) {
        start = null;
        pulling = false;
        setHeight(0, true);
        return;
      }
      e.preventDefault();
      setHeight(Math.min(MAX_PX, Math.max(0, dy - DECIDE_PX) * 0.5), false);
    };
    const onEnd = (e: TouchEvent) => {
      start = null;
      if (!pulling) return;
      pulling = false;
      if (e.type === "touchcancel" || height < TRIGGER_PX) {
        setHeight(0, true);
        return;
      }
      const failed = () => toast.error(mobileShellMessages().refreshFailed);
      // Offline the query client holds the request back instead of failing it.
      if (!navigator.onLine) {
        setHeight(0, true);
        failed();
        return;
      }
      busy = true;
      setHeight(TRIGGER_PX, true);
      setRefreshing(true);
      void Promise.allSettled([
        latest.current(),
        new Promise((resolve) => setTimeout(resolve, MIN_SHOWN_MS)),
      ]).then(([refresh]) => {
        busy = false;
        if (!alive) return;
        setRefreshing(false);
        setHeight(0, true);
        if (refresh.status === "rejected") failed();
      });
    };

    scroller.addEventListener("touchstart", onStart, { passive: true });
    scroller.addEventListener("touchmove", onMove, { passive: false });
    scroller.addEventListener("touchend", onEnd);
    scroller.addEventListener("touchcancel", onEnd);
    return () => {
      alive = false;
      scroller.removeEventListener("touchstart", onStart);
      scroller.removeEventListener("touchmove", onMove);
      scroller.removeEventListener("touchend", onEnd);
      scroller.removeEventListener("touchcancel", onEnd);
    };
  }, [coarse]);

  return (
    <div
      ref={gap}
      data-slot="pull-to-refresh"
      className="group/pull flex h-0 shrink-0 items-end justify-center overflow-hidden motion-reduce:transition-none!"
    >
      <span className="flex h-[56px] shrink-0 items-center opacity-50 transition-opacity group-data-[armed=true]/pull:opacity-100">
        <WaffleLogo size={28} motion={refreshing ? "pour" : undefined} />
      </span>
      <span role="status" className="sr-only">
        {refreshing ? mobileShellMessages().refreshing : ""}
      </span>
    </div>
  );
}
