// @vitest-environment dom-free
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  MOBILE_BREAKPOINT,
  PANEL_DOCK_MEDIA_QUERY,
  PANEL_DOCK_MIN_WIDTH,
  PHONE_MEDIA_QUERY,
  SHORT_TOUCH_MEDIA_QUERY,
} from "@/lib/breakpoints";

function readIndexCss(): string {
  return readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src/index.css"), "utf8");
}

describe("phone/desktop breakpoint", () => {
  it("is 640px, so an unfolded iPhone Duo (669pt) takes the desktop layout", () => {
    expect(MOBILE_BREAKPOINT).toBe(640);
    expect(PHONE_MEDIA_QUERY).toBe("(max-width: 639px)");
  });

  it("is the same line as Tailwind's `md` in index.css", () => {
    const css = readIndexCss();
    const md = css.match(/--breakpoint-md:\s*([\d.]+)rem;/);
    expect(md).not.toBeNull();
    expect(Number(md![1]) * 16).toBe(MOBILE_BREAKPOINT);
  });

  it("knows a phone on its side by its height, and only under a finger", () => {
    expect(SHORT_TOUCH_MEDIA_QUERY).toBe("(max-height: 500px) and (pointer: coarse)");
  });
});

describe("side-panel dock breakpoint", () => {
  it("is 768px, wide enough for the sidebar plus a docked panel", () => {
    expect(PANEL_DOCK_MIN_WIDTH).toBe(768);
    expect(PANEL_DOCK_MIN_WIDTH).toBeGreaterThan(MOBILE_BREAKPOINT);
    expect(PANEL_DOCK_MEDIA_QUERY).toBe("(min-width: 768px)");
  });

  it("is the same line as Tailwind's `dock` in index.css", () => {
    const dock = readIndexCss().match(/--breakpoint-dock:\s*([\d.]+)rem;/);
    expect(dock).not.toBeNull();
    expect(Number(dock![1]) * 16).toBe(PANEL_DOCK_MIN_WIDTH);
  });
});
