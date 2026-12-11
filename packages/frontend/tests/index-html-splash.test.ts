import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  WAFFLE_POCKETS,
  WAFFLE_POUR_PERIOD_MS,
} from "@/components/waffle-mark";

/**
 * The boot splash in index.html paints before any module loads, so it
 * cannot render `WaffleLogo` and carries a hand-written copy of the mark
 * and of the pour's timing. The in-app `Loader` takes over from it in the
 * same spot; a drifted pocket or period would show as a jump at hand-off.
 */
describe("index.html boot splash", () => {
  const html = readFileSync(resolve(__dirname, "../index.html"), "utf-8");

  it("draws the same pockets as WaffleLogo, with the same rows", () => {
    const splash = html.slice(html.indexOf('class="boot-splash"'));
    const rects = [
      ...splash.matchAll(
        /<rect x="([\d.]+)" y="([\d.]+)"[^>]*rotate\(45 ([\d.]+) ([\d.]+)\)"[^>]*--waffle-row: (\d)/g,
      ),
    ].map(([, x, y, cx, cy, row]) => ({
      x: Number(x),
      y: Number(y),
      cx: Number(cx),
      cy: Number(cy),
      row: Number(row),
    }));

    expect(rects).toHaveLength(WAFFLE_POCKETS.length);
    WAFFLE_POCKETS.forEach((p, i) => {
      expect(rects[i].cx).toBeCloseTo(p.cx, 2);
      expect(rects[i].cy).toBeCloseTo(p.cy, 2);
      expect(rects[i].x).toBeCloseTo(p.cx - 2.8, 2);
      expect(rects[i].y).toBeCloseTo(p.cy - 2.8, 2);
      expect(rects[i].row).toBe(p.row);
    });
  });

  it("runs the pour on WaffleLogo's period, and phases by it", () => {
    expect(html).toContain(
      `animation: waffle-pour ${WAFFLE_POUR_PERIOD_MS}ms ease-in-out infinite;`,
    );
    expect(html).toContain(`performance.now() % ${WAFFLE_POUR_PERIOD_MS}`);
  });
});

/**
 * In the iOS app the shell draws the launch screen natively behind a clear
 * webview, so the page draws no logo: the inline script after `#root`
 * removes the splash and keeps the page see-through until
 * src/lib/launch-overlay.ts crossfades the first screen in
 * (docs/tasks: ios-launch-logo, "Decision"). Run that script against
 * index.html's own body to pin both branches.
 */
describe("index.html iOS launch", () => {
  const html = readFileSync(resolve(__dirname, "../index.html"), "utf-8");
  const body = html.slice(html.indexOf("<body>") + 6, html.indexOf("</body>"));
  const style = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
  const script = [...body.matchAll(/<script type="text\/javascript">([\s\S]*?)<\/script>/g)]
    .map(([, code]) => code)
    .find((code) => code.includes("boot-splash"))!;
  const classes = document.documentElement.classList;

  /** Loads the body as the page would, with the shell's marker if any. */
  function boot(platform?: string, launchScreen?: boolean) {
    document.body.innerHTML = body.replace(/<script[\s\S]*?<\/script>/g, "");
    const w = window as { __WAFFLEBASE_DESKTOP__?: unknown };
    if (platform) w.__WAFFLEBASE_DESKTOP__ = { version: "0", platform, launchScreen };
    else delete w.__WAFFLEBASE_DESKTOP__;
    new Function(script)();
    return { root: document.getElementById("root")! };
  }

  /** One rule's declarations, by its exact selector list. */
  function rule(selector: string): string {
    const at = style.indexOf(`${selector} {`);
    expect(at, selector).toBeGreaterThan(-1);
    return style.slice(at, style.indexOf("}", at));
  }

  afterEach(() => {
    vi.useRealTimers();
    const w = window as { __WAFFLEBASE_DESKTOP__?: unknown; __WAFFLEBASE_LAUNCH_WATCHDOG__?: number };
    clearTimeout(w.__WAFFLEBASE_LAUNCH_WATCHDOG__);
    delete w.__WAFFLEBASE_LAUNCH_WATCHDOG__;
    delete w.__WAFFLEBASE_DESKTOP__;
    document.body.innerHTML = "";
    classes.remove("launch-ios", "launch-leaving");
  });

  // An iOS shell from before the launch screen sat behind the webview has
  // nothing to show through a see-through page; the frontend deploys apart
  // from the app, so it keeps the boot splash there.
  it.each([
    [undefined, undefined],
    ["macos", undefined],
    ["windows", undefined],
    ["linux", undefined],
    ["ios", undefined],
    ["ios", false],
    ["macos", true],
  ])(
    "leaves the boot splash as it is on %s (launchScreen: %s)",
    (platform, launchScreen) => {
      const { root } = boot(platform, launchScreen);
      const splash = root.querySelector(".boot-splash")!;
      expect(splash).not.toBeNull();
      expect(splash.querySelector("svg")!.getAttribute("width")).toBe("40");
      expect(splash.querySelector("svg")!.getAttribute("class")).toBe("waffle-pour");
      expect(root.hasAttribute("aria-hidden")).toBe(false);
      expect(classes.contains("launch-ios")).toBe(false);
      expect(document.getElementById("launch-backdrop")).toBeNull();
      expect(document.getElementById("launch-status")).toBeNull();
    },
  );

  it("draws no logo on iOS: the splash goes and the page is see-through", () => {
    const { root } = boot("ios", true);
    expect(root.children).toHaveLength(0);
    expect(document.querySelector("svg")).toBeNull();
    expect(classes.contains("launch-ios")).toBe(true);
    expect(style).toMatch(
      /\.launch-ios,\s*\.launch-ios body \{\s*background: transparent;\s*\}/,
    );
    const hidden = rule(".launch-ios #root");
    expect(hidden).toContain("opacity: 0;");
    expect(hidden).toContain("pointer-events: none;");
  });

  it("leaves one status for a screen reader, with #root hidden from it", () => {
    const { root } = boot("ios", true);
    expect(root.getAttribute("aria-hidden")).toBe("true");
    const statuses = document.querySelectorAll('[role="status"]');
    expect(statuses).toHaveLength(1);
    expect(statuses[0].id).toBe("launch-status");
    expect(statuses[0].textContent).toBe("Loading Wafflebase");
    expect(rule(".launch-status")).toContain("clip-path: inset(50%);");
  });

  it("adds the crossfade's backdrop, which is also the insets probe", () => {
    boot("ios", true);
    const backdrop = document.getElementById("launch-backdrop")!;
    expect(backdrop.classList.contains("launch-backdrop")).toBe(true);
    const css = rule(".launch-backdrop");
    expect(css).toContain("position: fixed;");
    expect(css).toContain("z-index: -1;");
    expect(css).toContain("opacity: 0;");
    expect(css).toContain("background: var(--background, #ffffff);");
    expect(css).toMatch(
      /padding: env\(safe-area-inset-top, 0px\) env\(safe-area-inset-right, 0px\)\s+env\(safe-area-inset-bottom, 0px\) env\(safe-area-inset-left, 0px\);/,
    );
    expect(rule(".dark .launch-backdrop")).toContain(
      "background: var(--background, #09090b);",
    );
  });

  // #root and the backdrop fade in together over 250ms while body stays
  // clear, so no frame shows the background without the screen on it.
  it("fades #root and the backdrop in together", () => {
    expect(rule(".launch-ios #root")).toContain("transition: opacity 250ms ease-out;");
    expect(rule(".launch-backdrop")).toContain("transition: opacity 250ms ease-out;");
    expect(style).toMatch(
      /\.launch-leaving #root,\s*\.launch-leaving \.launch-backdrop \{\s*opacity: 1;\s*\}/,
    );
    expect(rule(".launch-leaving #root")).toContain("pointer-events: auto;");
    const reduced = style.slice(
      style.lastIndexOf("@media (prefers-reduced-motion: reduce)"),
    );
    expect(reduced).toMatch(
      /\.launch-ios #root,\s*\.launch-backdrop \{\s*transition-duration: 100ms;/,
    );
  });

  // Only the bundle ends the launch; if it never runs (a chunk gone after a
  // deploy, a throw before main.tsx starts the launch) the page's own
  // watchdog puts the boot splash back rather than hold the launch screen.
  describe("watchdog", () => {
    it("restores the boot splash when the bundle never takes over", () => {
      vi.useFakeTimers();
      const { root } = boot("ios", true);
      vi.advanceTimersByTime(9_999);
      expect(classes.contains("launch-ios")).toBe(true);
      vi.advanceTimersByTime(1);
      expect(classes.contains("launch-ios")).toBe(false);
      expect(root.hasAttribute("aria-hidden")).toBe(false);
      expect(document.getElementById("launch-backdrop")).toBeNull();
      expect(document.getElementById("launch-status")).toBeNull();
      const splash = root.querySelector(".boot-splash")!;
      expect(splash.getAttribute("role")).toBe("status");
      expect(splash.querySelector("svg")!.style.getPropertyValue("--waffle-phase")).toMatch(/^-?\d+ms$/);
    });

    it("leaves a rendered #root as it is", () => {
      vi.useFakeTimers();
      const { root } = boot("ios", true);
      root.innerHTML = "<main>App</main>";
      vi.advanceTimersByTime(10_000);
      expect(classes.contains("launch-ios")).toBe(false);
      expect(root.innerHTML).toBe("<main>App</main>");
    });

    it("does not fight a crossfade already under way", () => {
      vi.useFakeTimers();
      const { root } = boot("ios", true);
      classes.add("launch-leaving");
      vi.advanceTimersByTime(10_000);
      expect(classes.contains("launch-ios")).toBe(true);
      expect(root.children).toHaveLength(0);
    });

    it("is armed on iOS only", () => {
      boot("macos");
      expect(
        (window as { __WAFFLEBASE_LAUNCH_WATCHDOG__?: unknown }).__WAFFLEBASE_LAUNCH_WATCHDOG__,
      ).toBeUndefined();
    });
  });
});
