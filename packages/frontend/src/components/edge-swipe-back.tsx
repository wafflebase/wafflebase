import { useContext, useEffect, useRef } from "react";
import { IconChevronLeft } from "@tabler/icons-react";
import { screenBackAction } from "@/components/back-action";
import { installEdgeSwipe, overlayOpen } from "@/components/edge-swipe-gesture";
import { GuardRegistryContext } from "@/components/navigation-guard/use-navigation-guard";
import { routerIndex } from "@/lib/desktop-history";
import { isIosShell } from "@/lib/ios-shell";

/** The cue's circle, which starts just past the edge it comes in from. */
const CUE_PX = 40;

/**
 * Swipe from the left edge to go back, in the iOS app only: a browser has
 * its own (docs/design/mobile-experience.md, "Navigation"). It does what the
 * screen's Back button does, navigation guards included.
 */
export function EdgeSwipeBack() {
  return isIosShell() ? <EdgeSwipeBackHost /> : null;
}

function EdgeSwipeBackHost() {
  const { traverse } = useContext(GuardRegistryContext);
  const cue = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const getAction = () => {
      const action = screenBackAction();
      if (action !== undefined) return action;
      return routerIndex() > 0 ? () => traverse(-1) : null;
    };
    return installEdgeSwipe({
      canStart: () => !overlayOpen() && getAction() !== null,
      // Written straight to the element: a finger's moves are not worth a
      // render each.
      onMove: (dx, y, armed) => {
        const el = cue.current;
        if (!el) return;
        const x = Math.min(dx * 0.6, CUE_PX + 12) - CUE_PX;
        el.style.transform = `translate(${x}px, ${y - CUE_PX / 2}px)`;
        el.style.opacity = String(Math.min(1, dx / CUE_PX));
        el.dataset.armed = String(armed);
      },
      onEnd: (back) => {
        if (cue.current) cue.current.style.opacity = "0";
        if (back) getAction()?.();
      },
    });
  }, [traverse]);

  return (
    <div
      ref={cue}
      aria-hidden
      data-slot="edge-swipe-cue"
      style={{ width: CUE_PX, height: CUE_PX, opacity: 0 }}
      className="pointer-events-none fixed top-0 left-0 z-50 flex items-center justify-center rounded-full border bg-background text-muted-foreground shadow-md transition-colors data-[armed=true]:border-primary data-[armed=true]:bg-primary data-[armed=true]:text-primary-foreground"
    >
      <IconChevronLeft size={22} />
    </div>
  );
}
