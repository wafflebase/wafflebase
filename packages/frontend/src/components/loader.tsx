import { useContext, useLayoutEffect, useRef } from "react";

import { LoaderFrameContext } from "@/components/loader-frame";
import { WaffleLogo } from "@/components/waffle-logo";
import { holdLaunchOverlay } from "@/lib/launch-overlay";
import { shellMessages } from "@/components/shell.messages";

/**
 * Renders a loading indicator, centred in whatever box it is given.
 *
 * Render it bare — `if (loading) return <Loader />` — and do **not** wrap it
 * in a centring box. It sizes itself so that one primitive is correct in
 * every parent shape the app has:
 *
 * - `flex-1` (`flex: 1 1 0%`) is what does the work. It fills the **main**
 *   axis of a flex parent in either orientation: the width of the row-flex
 *   `PreviewSurface` every editor's canvas sits in, and the height of a
 *   column-flex page body. Without it the loader is shrink-to-fit on that
 *   axis — measured at 63px inside a 1016px surface, with
 *   `justify-content: flex-start` pinning it to the left edge and its own
 *   `items-center` centring the spinner inside that collapsed box, which is
 *   how a loading note came to show its spinner against the left margin.
 * - `w-full` is redundant in every parent that exists today: a column-flex
 *   parent already stretches it, and in a row-flex one `flex-basis: 0%`
 *   decides the width before `width` is consulted. It is kept so that a
 *   parent which opts out of the stretch — `flex-col items-center` — cannot
 *   silently reintroduce the same shrink-to-fit one axis over.
 * - Both are inert in a block parent, where `min-h` carries the height.
 *   `#root` is a flex column (index.css), so a loader a route returns
 *   directly fills the viewport and sits where the boot splash sat.
 *
 * The mark runs the pour loop, phase-locked to the document clock, so the
 * chain of loaders one page load mounts (boot splash, route Suspense, the
 * route's query, the editor's attach) reads as one uninterrupted wave.
 *
 * In the iOS app the page stays see-through over the native launch screen
 * while it loads, and a loader that is the screen's content (at least half
 * the viewport each way) holds it so; one inside a rendered screen, in a
 * panel or a dialog, does not. The first screen that is not a loader
 * crossfades in (`lib/launch-overlay.ts`). A layout effect, so a loader handing
 * over to the next in one commit never reads as a gap.
 *
 * On an editor's route it draws the editor's header frame above itself until
 * the real one is there (`EditorRoute`).
 *
 * The contract is pinned by `__tests__/loader.test.tsx`, because jsdom has no
 * layout engine and nothing else would catch the class going missing.
 */
export const Loader = () => {
  const ref = useRef<HTMLDivElement>(null);
  const Frame = useContext(LoaderFrameContext);
  useLayoutEffect(() => holdLaunchOverlay(ref.current!), []);
  const body = (
    <div
      ref={ref}
      className="flex flex-1 w-full flex-col items-center justify-center min-h-[300px]"
      role="status"
      aria-live="polite"
    >
      <WaffleLogo size={40} motion="pour" />
      <p className="mt-4 text-sm text-muted-foreground">
        {shellMessages().common.loading}
      </p>
    </div>
  );
  return Frame ? <Frame>{body}</Frame> : body;
};
