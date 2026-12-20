// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import { ariaShortcutLabel } from "./aria-shortcut-label";

describe("ariaShortcutLabel", () => {
  it("leaves the held ⌘ out on a Mac, in Apple's modifier order", () => {
    expect(ariaShortcutLabel("Meta+B", true)).toBe("B");
    expect(ariaShortcutLabel("Meta+Shift+Z", true)).toBe("⇧Z");
    expect(ariaShortcutLabel("Meta+Shift+Alt+V", true)).toBe("⌥⇧V");
    expect(ariaShortcutLabel("Control+Meta+Space", true)).toBe("⌃Space");
    expect(ariaShortcutLabel("Meta+Enter", true)).toBe("↵");
  });

  it("leaves the held Ctrl out elsewhere", () => {
    expect(ariaShortcutLabel("Control+B", false)).toBe("B");
    expect(ariaShortcutLabel("Control+Shift+Z", false)).toBe("Shift+Z");
    expect(ariaShortcutLabel("Control+Alt+M", false)).toBe("Alt+M");
    expect(ariaShortcutLabel("Control+ArrowUp", false)).toBe("↑");
  });

  it("skips shortcuts without the platform modifier and takes the first match", () => {
    expect(ariaShortcutLabel("Control+B", true)).toBeNull();
    expect(ariaShortcutLabel("Meta+B", false)).toBeNull();
    expect(ariaShortcutLabel("F2", true)).toBeNull();
    expect(ariaShortcutLabel("Shift+Tab Meta+Y Meta+Shift+Z", true)).toBe("Y");
    expect(ariaShortcutLabel("  Meta+Shift+Z   Control+Y ", true)).toBe("⇧Z");
    expect(ariaShortcutLabel("", true)).toBeNull();
  });

  it("reads a `+` key and rejects unknown modifiers", () => {
    expect(ariaShortcutLabel("Meta++", true)).toBe("+");
    expect(ariaShortcutLabel("Control+Shift++", false)).toBe("Shift++");
    expect(ariaShortcutLabel("Meta+Hyper+K", true)).toBeNull();
  });
});
