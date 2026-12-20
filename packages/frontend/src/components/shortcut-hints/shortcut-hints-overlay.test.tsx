import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { setShortcutHintsEnabled } from "@/lib/shortcut-hints-preference";
import { ShortcutHintsOverlay } from "./shortcut-hints-overlay";
import { placeBadges } from "./place-badges";

function rect(left: number, top: number, width = 28, height = 28): DOMRect {
  return {
    left, top, width, height, right: left + width, bottom: top + height, x: left, y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

function button(label: string, shortcut: string, at: DOMRect, attrs: Record<string, string> = {}) {
  const el = document.createElement("button");
  el.textContent = label;
  el.setAttribute("aria-keyshortcuts", shortcut);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.getBoundingClientRect = () => at;
  document.body.appendChild(el);
  return el;
}

function holdMeta() {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Meta", metaKey: true }));
  });
  act(() => {
    vi.advanceTimersByTime(500);
  });
}

function badges() {
  return [...document.querySelectorAll("[data-shortcut-hint]")].map((b) => b.textContent);
}

describe("ShortcutHintsOverlay", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    document.body.innerHTML = "";
    setShortcutHintsEnabled(true);
    localStorage.clear();
  });

  it("badges enabled, visible controls after holding ⌘", () => {
    button("Bold", "Meta+B", rect(10, 10));
    button("Redo", "Meta+Shift+Z Control+Y", rect(50, 10));
    button("Italic", "Meta+I", rect(90, 10), { disabled: "" });
    button("Underline", "Meta+U", rect(130, 10), { "aria-disabled": "true" });
    button("Strike", "Control+S", rect(170, 10));
    button("Hidden", "Meta+H", rect(0, 0, 0, 0));
    render(<ShortcutHintsOverlay mac />);

    expect(badges()).toEqual([]);
    holdMeta();
    expect(badges()).toEqual(["B", "⇧Z"]);
    const overlay = document.querySelector('[data-testid="shortcut-hints-overlay"]')!;
    expect(overlay.getAttribute("aria-hidden")).toBe("true");
    expect(overlay.textContent).toContain("⌘/");
    expect(overlay.textContent).toContain("All shortcuts");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Meta" }));
    });
    expect(badges()).toEqual([]);
  });

  it("shows nothing when a chord follows or the hold is too short", () => {
    button("Bold", "Meta+B", rect(10, 10));
    render(<ShortcutHintsOverlay mac />);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Meta", metaKey: true }));
      vi.advanceTimersByTime(200);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "b", metaKey: true }));
      vi.advanceTimersByTime(500);
    });
    expect(badges()).toEqual([]);
  });

  it("shows no chip on a screen with nothing to badge", () => {
    button("Back", "Escape", rect(10, 10));
    render(<ShortcutHintsOverlay mac />);
    holdMeta();
    expect(document.querySelector('[data-testid="shortcut-hints-overlay"]')).toBeNull();
  });

  it("skips controls covered by something else", () => {
    button("Bold", "Meta+B", rect(10, 10));
    const cover = document.createElement("div");
    document.body.appendChild(cover);
    const original = document.elementFromPoint;
    document.elementFromPoint = () => cover;
    try {
      render(<ShortcutHintsOverlay mac />);
      holdMeta();
      expect(badges()).toEqual([]);
    } finally {
      document.elementFromPoint = original;
    }
  });

  it("does not watch while the preference is off", () => {
    button("Bold", "Meta+B", rect(10, 10));
    setShortcutHintsEnabled(false);
    render(<ShortcutHintsOverlay mac />);
    holdMeta();
    expect(badges()).toEqual([]);

    act(() => setShortcutHintsEnabled(true));
    holdMeta();
    expect(badges()).toEqual(["B"]);
  });

  it("hides on scroll", () => {
    button("Bold", "Meta+B", rect(10, 10));
    render(<ShortcutHintsOverlay mac />);
    holdMeta();
    expect(badges()).toEqual(["B"]);
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(badges()).toEqual([]);
  });
});

describe("placeBadges", () => {
  const viewport = { width: 400, height: 300 };
  const target = (label: string, r: DOMRect) => ({ label, rect: r });

  it("centres a badge under its element and clamps it to the viewport", () => {
    const [a, b] = placeBadges(
      [target("B", rect(100, 10)), target("⇧Z", rect(390, 290))],
      viewport,
    );
    expect(a).toEqual({ label: "B", left: 104, top: 32 });
    expect(b.left).toBeLessThanOrEqual(400 - 4 - 26);
    expect(b.top).toBe(300 - 20 - 4);
  });

  it("moves a colliding badge above its element", () => {
    const [, second] = placeBadges(
      [target("Shift+Alt+Z", rect(100, 100)), target("Shift+Alt+X", rect(110, 100))],
      viewport,
    );
    expect(second.top).toBe(100 - 20 + 6);
  });
});
