import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Launch = typeof import("./launch-overlay");

/**
 * The module keeps its count and its latches at module level (one launch
 * per page load), so each test imports a fresh copy.
 */
async function load(): Promise<Launch> {
  vi.resetModules();
  return import("./launch-overlay");
}

const html = document.documentElement;

/** The DOM index.html's inline script leaves on iOS. */
function mountLaunch({ inset = true } = {}) {
  document.body.innerHTML = `
    <div id="root" aria-hidden="true"></div>
    <div id="launch-backdrop" class="launch-backdrop"></div>
    <div id="launch-status" class="launch-status" role="status">Loading Wafflebase</div>`;
  html.classList.add("launch-ios");
  const backdrop = document.getElementById("launch-backdrop")!;
  setInset(inset);
  return { backdrop, root: document.getElementById("root")! };
}

/** What `env(safe-area-inset-top)` resolves to on the backdrop. */
function setInset(on: boolean) {
  document.getElementById("launch-backdrop")!.style.paddingTop = on
    ? "62px"
    : "0px";
}

const leaving = () => html.classList.contains("launch-leaving");

/** A loader's root with the box it has on screen (jsdom has no layout). */
function loaderEl(width = window.innerWidth, height = window.innerHeight) {
  const el = document.createElement("div");
  el.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
  return el;
}
const frame = () => vi.advanceTimersByTime(16);

/** Starts the module with resolved insets (two frames with an inset). */
async function started(): Promise<Launch> {
  const m = await load();
  m.startLaunchOverlay();
  frame();
  frame();
  frame();
  return m;
}

describe("iOS launch", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "performance",
      ],
    });
    window.history.replaceState(null, "");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = "";
    html.classList.remove("launch-ios", "launch-leaving");
  });

  it("is a no-op outside the iOS app (browsers, desktop, PWA)", async () => {
    document.body.innerHTML = `<div id="root"></div>`;
    const m = await load();
    m.startLaunchOverlay();
    const release = m.holdLaunchOverlay(loaderEl());
    m.launchOverlayRendered("default");
    release?.();
    m.dismissLaunchOverlay();
    vi.runAllTimers();
    expect(document.body.innerHTML).toBe(`<div id="root"></div>`);
    expect(html.className).toBe("");
  });

  describe("when the first screen is ready", () => {
    it("waits for React to render", async () => {
      mountLaunch();
      const m = await started();
      // A loader came and went, but nothing has reported a rendered screen.
      m.holdLaunchOverlay(loaderEl())!();
      frame();
      expect(leaving()).toBe(false);
    });

    it("crossfades two frames after the last loader unmounts", async () => {
      mountLaunch();
      const m = await started();
      const release = m.holdLaunchOverlay(loaderEl())!;
      m.launchOverlayRendered("default");
      frame();
      frame();
      expect(leaving()).toBe(false);

      release();
      expect(leaving()).toBe(false);
      frame();
      expect(leaving()).toBe(false);
      frame();
      expect(leaving()).toBe(true);
    });

    it("crossfades promptly on a screen that never mounts a loader", async () => {
      mountLaunch();
      const m = await started();
      m.launchOverlayRendered("default");
      frame();
      frame();
      expect(leaving()).toBe(true);
    });

    // The order a real redirect runs in: the loader's cleanup is in React's
    // layout phase, but `<Navigate>` moves the address bar from a passive
    // effect, which a frame can beat. For that frame the screen is blank
    // and the rendered location still matches the address bar.
    it("holds when a redirect moves the address bar after a frame", async () => {
      mountLaunch();
      const m = await started();
      const release = m.holdLaunchOverlay(loaderEl())!;
      m.launchOverlayRendered("default");
      release();
      frame();
      // Navigate's passive effect: history moves, the target is loading.
      window.history.replaceState({ key: "next", idx: 0 }, "");
      frame();
      frame();
      expect(leaving()).toBe(false);

      m.launchOverlayRendered("next");
      frame();
      frame();
      expect(leaving()).toBe(true);
    });

    // Route Suspense → the route's query → the editor's attach: each hands
    // over to the next, and the chain must not read as a finished load.
    it("holds while one loader hands over to the next", async () => {
      mountLaunch();
      const m = await started();
      const first = m.holdLaunchOverlay(loaderEl())!;
      m.launchOverlayRendered("default");
      first();
      const second = m.holdLaunchOverlay(loaderEl())!;
      frame();
      frame();
      expect(leaving()).toBe(false);
      second();
      frame();
      frame();
      expect(leaving()).toBe(true);
    });

    // Only a loader that is the screen's content holds: at least half the
    // viewport on both axes.
    it.each([
      ["a side panel", 320, 768],
      ["a short band", 1024, 300],
    ])("does not hold for a loader in %s", async (_, w, h) => {
      mountLaunch();
      const m = await started();
      expect(m.holdLaunchOverlay(loaderEl(w, h))).toBeUndefined();
      m.launchOverlayRendered("default");
      frame();
      frame();
      expect(leaving()).toBe(true);
    });

    it("does not measure outside the launch", async () => {
      document.body.innerHTML = `<div id="root"></div>`;
      const m = await load();
      const el = loaderEl();
      const measure = vi.spyOn(el, "getBoundingClientRect");
      expect(m.holdLaunchOverlay(el)).toBeUndefined();
      expect(measure).not.toHaveBeenCalled();
    });

    // A `<Navigate>` renders nothing while the router's transition loads the
    // next route; the address bar has already moved on.
    it("holds while the rendered location is behind the address bar", async () => {
      mountLaunch();
      const m = await started();
      m.launchOverlayRendered("default");
      window.history.replaceState({ key: "next", idx: 0 }, "");
      frame();
      frame();
      expect(leaving()).toBe(false);

      m.launchOverlayRendered("next");
      frame();
      frame();
      expect(leaving()).toBe(true);
    });

    // WebKit stops frames in a background app; the bound must not need one.
    it("ends at the timeout without frames or resolved insets", async () => {
      mountLaunch({ inset: false });
      const m = await load();
      vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 0);
      m.startLaunchOverlay();
      vi.advanceTimersByTime(m.LAUNCH_OVERLAY_TIMEOUT_MS);
      expect(leaving()).toBe(true);
      vi.advanceTimersByTime(m.LAUNCH_OVERLAY_EXIT_MS);
      expect(html.classList.contains("launch-ios")).toBe(false);
    });

    it("ends at the timeout whatever the app is doing", async () => {
      mountLaunch();
      const m = await started();
      m.holdLaunchOverlay(loaderEl());
      vi.advanceTimersByTime(m.LAUNCH_OVERLAY_TIMEOUT_MS - 3 * 16 - 1);
      expect(leaving()).toBe(false);
      vi.advanceTimersByTime(1);
      expect(leaving()).toBe(true);
    });
  });

  // Right after the shell's cross-origin navigation WebKit can read every
  // safe-area inset as 0 for a few frames; a screen faded in then would
  // show its header under the status bar.
  describe("waiting for the safe-area insets", () => {
    it("does not crossfade before two frames in a row read an inset", async () => {
      mountLaunch({ inset: false });
      const m = await load();
      m.startLaunchOverlay();
      m.dismissLaunchOverlay();
      frame();
      expect(leaving()).toBe(false);

      // One frame with an inset, then 0 again: not resolved.
      setInset(true);
      frame();
      setInset(false);
      frame();
      expect(leaving()).toBe(false);

      setInset(true);
      frame();
      expect(leaving()).toBe(false);
      frame();
      expect(leaving()).toBe(true);
    });

    // No probe element: nothing to wait for.
    it("does not wait without a backdrop to read", async () => {
      mountLaunch();
      document.getElementById("launch-backdrop")!.remove();
      const m = await load();
      m.startLaunchOverlay();
      m.dismissLaunchOverlay();
      frame();
      expect(leaving()).toBe(false);
      frame();
      expect(leaving()).toBe(true);
    });

    it("lets a screen without insets through at the cap", async () => {
      mountLaunch({ inset: false });
      const m = await load();
      m.startLaunchOverlay();
      m.dismissLaunchOverlay();
      vi.advanceTimersByTime(m.LAUNCH_INSETS_CAP_MS);
      expect(leaving()).toBe(false);
      vi.advanceTimersByTime(32);
      expect(leaving()).toBe(true);
    });
  });

  // index.html's watchdog restores the boot splash if the bundle never runs;
  // once the module runs, it bounds the launch instead.
  it("cancels index.html's watchdog when it takes over", async () => {
    mountLaunch();
    const watchdog = vi.fn();
    const w = window as unknown as Record<string, unknown>;
    w.__WAFFLEBASE_LAUNCH_WATCHDOG__ = setTimeout(watchdog, 10_000);
    const m = await load();
    m.startLaunchOverlay();
    expect(w.__WAFFLEBASE_LAUNCH_WATCHDOG__).toBeUndefined();
    vi.advanceTimersByTime(10_000);
    expect(watchdog).not.toHaveBeenCalled();
  });

  describe("the crossfade", () => {
    it("hands the status to the app at once", async () => {
      const { root } = mountLaunch();
      const m = await started();
      m.dismissLaunchOverlay();
      expect(document.getElementById("launch-status")).toBeNull();
      expect(root.hasAttribute("aria-hidden")).toBe(false);
      // Still fading: body stays clear, the backdrop fades in with #root.
      expect(html.classList.contains("launch-ios")).toBe(true);
      expect(document.getElementById("launch-backdrop")).not.toBeNull();
    });

    it("drops the launch classes and the backdrop once it has run", async () => {
      mountLaunch();
      const m = await started();
      m.dismissLaunchOverlay();
      vi.advanceTimersByTime(m.LAUNCH_OVERLAY_EXIT_MS - 1);
      expect(leaving()).toBe(true);
      vi.advanceTimersByTime(1);
      expect(html.classList.contains("launch-ios")).toBe(false);
      expect(leaving()).toBe(false);
      expect(document.getElementById("launch-backdrop")).toBeNull();
    });

    it("runs once", async () => {
      mountLaunch();
      const m = await started();
      m.dismissLaunchOverlay();
      vi.advanceTimersByTime(m.LAUNCH_OVERLAY_EXIT_MS);
      // Even if the class came back (it never does), a later trigger is ignored.
      html.classList.add("launch-ios");
      m.dismissLaunchOverlay();
      m.launchOverlayRendered("default");
      vi.runAllTimers();
      expect(leaving()).toBe(false);
    });
  });
});
