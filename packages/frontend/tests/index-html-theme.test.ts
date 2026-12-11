// @vitest-environment dom-free
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { COLOR_THEME_IDS } from "@wafflebase/core/tokens";
import { describe, expect, it } from "vitest";

/**
 * The pre-paint script in index.html runs before any module loads, so it
 * cannot import `COLOR_THEME_IDS` and carries its own copy. A theme added to
 * core but not here would flash Maple on every load; one removed from core
 * but left here would set an attribute no CSS block answers.
 */
describe("index.html pre-paint theme script", () => {
  const html = readFileSync(resolve(__dirname, "../index.html"), "utf-8");

  it("hardcodes the same color theme ids as core, in order", () => {
    const match = html.match(/var colorThemeIds = (\[[^\]]*\]);/);
    expect(match).not.toBeNull();
    expect(JSON.parse(match![1])).toEqual([...COLOR_THEME_IDS]);
  });

  it("reads the same storage keys as the theme provider", () => {
    expect(html).toContain('read("vite-ui-theme")');
    expect(html).toContain('read("wb-color-theme")');
  });
});
