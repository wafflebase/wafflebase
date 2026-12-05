/**
 * The iOS app's launch: the shell draws the launch screen (the Facet mark
 * over the "Wafflebase" wordmark) natively behind a clear webview, and the
 * page stays see-through over it until its first real screen is up, which
 * then crossfades in (docs/tasks: ios-launch-logo, "Decision").
 *
 * On iOS the inline script after `#root` in index.html removes the boot
 * splash, sets `.launch-ios` on `<html>` (clear background, `#root`
 * invisible and hidden from assistive tech) and adds a backdrop in the
 * page's background plus a visually hidden status. It does so only when the
 * shell's marker says the launch screen is behind the webview
 * (`launchScreen: true`): an older iOS app has nothing to show through, and
 * the frontend deploys apart from it. Everywhere else none of that exists,
 * the `.launch-ios` class this module keys on is never set, and every
 * function here is a no-op, so browsers, the desktop app, the PWA and older
 * iOS apps keep the boot splash and the `Loader`s as they are.
 *
 * The page is ready when it shows a screen that is not a loader:
 *
 * - a `Loader` that is the screen's content holds the launch while mounted
 *   (`holdLaunchOverlay`). "The screen's content" is measured, not declared:
 *   its box covers at least half the viewport on both axes. Route-level
 *   loaders (Suspense fallbacks, a route's query, an editor's attach) fill
 *   `#root` or the editor surface; a spinner in a side panel or a dialog
 *   section is narrower or shorter, so the screen around it comes up. A
 *   measure rather than a prop, so `Loader` stays one primitive rendered
 *   bare and a new route-level loader holds without anyone marking it.
 *   Layout runs at `opacity: 0`, so the box is real while `#root` is hidden;
 * - `LaunchOverlayRelease` reports the location React has rendered, since a
 *   redirect (`<Navigate>`) renders nothing while the router's transition
 *   loads the next route: no loader is mounted, but no screen is either;
 * - once no loader is held and the rendered location is the current one,
 *   and both still hold on the next two frames, it dismisses. Two frames,
 *   not the same tick: a loader's cleanup runs in React's layout phase, but
 *   a `<Navigate>` that replaces it moves the address bar from a passive
 *   effect, which can run after the next frame; for that frame the screen
 *   is blank and the locations still agree.
 *
 * A crash screen dismisses it directly, and a timeout bounds it, so a page
 * that never settles still comes into view; the timeout does not wait for
 * the insets or for frames (WebKit stops frames in a background app). There
 * is no minimum display time.
 *
 * index.html arms a watchdog of its own, for a bundle that never runs: it
 * puts the boot splash back if the launch is still on after
 * `LAUNCH_OVERLAY_TIMEOUT_MS`. `startLaunchOverlay` cancels it, since from
 * then on this module bounds the launch.
 *
 * The crossfade also waits for the safe-area insets. Right after the shell's
 * cross-origin navigation WebKit can lay the page out with every
 * `env(safe-area-inset-*)` at 0 for a few frames, and a screen faded in then
 * shows its header under the status bar. Nothing else announces the change
 * (the viewport size is right from the first frame, so no resize fires), so
 * the backdrop's padding, which is the insets, is read each frame: two
 * frames in a row with an inset count as resolved, and a screen with none
 * at all is let through at a cap.
 */

/** The longest the launch holds, whatever the app is doing. */
export const LAUNCH_OVERLAY_TIMEOUT_MS = 10_000;

/** How long to wait for a safe-area inset before deciding there is none. */
export const LAUNCH_INSETS_CAP_MS = 2_000;

/**
 * How long the crossfade runs before the launch classes and elements go.
 * It covers index.html's 250ms fade (100ms under reduced motion). A timer,
 * not `transitionend`, which never fires when the transition is skipped (a
 * hidden page).
 */
export const LAUNCH_OVERLAY_EXIT_MS = 300;

/** index.html's watchdog timer, on `window` (see the inline script). */
const WATCHDOG = "__WAFFLEBASE_LAUNCH_WATCHDOG__";

let loaders = 0;
// `undefined` until React has rendered a location.
let renderedKey: string | undefined;
let frame = 0;
let insetsReady = false;
let requested = false;
let done = false;

function active(): boolean {
  return (
    !done &&
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("launch-ios")
  );
}

/**
 * The router location the address bar holds now. react-router's browser
 * history keeps the location key in `history.state` and reads it back as
 * `"default"` when there is none, which is what `useLocation().key` reports.
 */
function currentKey(): string {
  const state = window.history.state as { key?: unknown } | null;
  return typeof state?.key === "string" ? state.key : "default";
}

function settled(): boolean {
  return loaders === 0 && renderedKey === currentKey();
}

function settle(): void {
  if (frame || loaders > 0 || renderedKey === undefined || !active()) return;
  let frames = 0;
  const check = () => {
    frame = 0;
    // Not settled after all: the next release or render settles again.
    if (!settled()) return;
    if (++frames >= 2) dismissLaunchOverlay();
    else frame = requestAnimationFrame(check);
  };
  frame = requestAnimationFrame(check);
}

/** Whether the backdrop's `env(safe-area-inset-*)` padding reads non-zero. */
function hasInset(): boolean {
  const backdrop = document.getElementById("launch-backdrop");
  if (!backdrop) return true;
  const pad = getComputedStyle(backdrop);
  return [pad.paddingTop, pad.paddingRight, pad.paddingBottom, pad.paddingLeft]
    .some((v) => parseFloat(v) > 0);
}

/** Reads the insets each frame until two in a row agree, or the cap. */
function awaitInsets(): void {
  let first: number | undefined;
  let streak = 0;
  const check = (now: number) => {
    if (!active()) return;
    first ??= now;
    streak = hasInset() ? streak + 1 : 0;
    if (streak >= 2 || now - first >= LAUNCH_INSETS_CAP_MS) {
      insetsReady = true;
      if (requested) leave();
      return;
    }
    requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
}

/**
 * Arms the timeout and starts reading the insets. Called once from
 * main.tsx, before React renders; does nothing outside the iOS app.
 */
export function startLaunchOverlay(): void {
  if (!active()) return;
  cancelWatchdog();
  awaitInsets();
  // Past the gate: at this point any screen beats the launch.
  setTimeout(() => {
    if (active()) leave();
  }, LAUNCH_OVERLAY_TIMEOUT_MS);
}

function cancelWatchdog(): void {
  const w = window as unknown as Record<string, unknown>;
  clearTimeout(w[WATCHDOG] as number | undefined);
  delete w[WATCHDOG];
}

/** The share of the viewport, on each axis, a loader must cover to hold. */
const SCREEN_SHARE = 0.5;

/**
 * Holds the launch while a `Loader` that is the screen's content is
 * mounted; returns the release, or nothing if this loader does not hold.
 * Called from the loader's layout effect with its root element, which is
 * measured only during the launch.
 */
export function holdLaunchOverlay(el: Element): (() => void) | undefined {
  if (!active()) return undefined;
  const box = el.getBoundingClientRect();
  if (
    box.width < window.innerWidth * SCREEN_SHARE ||
    box.height < window.innerHeight * SCREEN_SHARE
  ) {
    return undefined;
  }
  loaders++;
  return () => {
    loaders--;
    settle();
  };
}

/** Reports the location key React has just rendered (`LaunchOverlayRelease`). */
export function launchOverlayRendered(key: string): void {
  renderedKey = key;
  settle();
}

/**
 * Ends the launch: crossfades the first screen in once the insets have
 * resolved (at once if they already have).
 */
export function dismissLaunchOverlay(): void {
  if (!active() || requested) return;
  requested = true;
  if (insetsReady) leave();
}

function leave(): void {
  done = true;
  cancelWatchdog();
  const html = document.documentElement;
  // One status at a time: the launch's goes, and the app becomes readable.
  document.getElementById("launch-status")?.remove();
  document.getElementById("root")?.removeAttribute("aria-hidden");
  // #root and the backdrop fade in together (index.html), body still clear.
  html.classList.add("launch-leaving");
  setTimeout(() => {
    // Both opaque now: the body's own background takes over unseen.
    html.classList.remove("launch-ios", "launch-leaving");
    document.getElementById("launch-backdrop")?.remove();
  }, LAUNCH_OVERLAY_EXIT_MS);
}
