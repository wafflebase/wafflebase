import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { BOARD_STICKERS, STICKER_CATEGORIES, stickerPath } from "./catalog";
import { stickersMessages } from "./messages";

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, "../../../../public");
const ids = BOARD_STICKERS.map((s) => s.id);

describe("sticker catalogue", () => {
  it("lists each file exactly once", () => {
    const files = readdirSync(path.join(publicDir, "stickers/trazo"))
      .filter((name) => name !== "LICENSE")
      .sort();
    expect(ids.map((id) => `${id}.svg`).sort()).toEqual(files);
  });

  it.each(BOARD_STICKERS)("$id is a plain SVG of the listed size", ({ id, w, h }) => {
    const svg = readFileSync(path.join(publicDir, stickerPath(id)), "utf8");
    const root = svg.match(
      /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="(\d+)" height="(\d+)" viewBox="-?\d+ -?\d+ (\d+) (\d+)">/,
    );
    const [width, height, boxW, boxH] = (root ?? []).slice(1).map(Number);
    expect([width, height]).toEqual([w, h]);
    expect(Math.max(w, h)).toBe(512);
    // Sizes are whole pixels, so the aspect ratio is only that close.
    expect(Math.abs(w * boxH - h * boxW)).toBeLessThanOrEqual(Math.max(boxW, boxH) / 2);

    // An allowlist, so scripts, handlers and external references cannot pass.
    const tags = new Set([...svg.matchAll(/<\/?([^\s/>]+)/g)].map((m) => m[1]));
    expect([...tags].sort()).toEqual(["g", "path", "svg", "use"]);
    const attrs = new Set([...svg.matchAll(/\s([\w:-]+)\s*=/g)].map((m) => m[1]));
    expect([...attrs].sort()).toEqual(
      [
        "d", "fill", "fill-rule", "height", "href", "id", "opacity", "stroke",
        "stroke-linejoin", "stroke-width", "viewBox", "width", "xmlns", "y",
      ],
    );
    // No `url(…)` paint can point elsewhere.
    for (const [, paint] of svg.matchAll(/\s(?:fill|stroke)="([^"]*)"/g)) {
      expect(paint).toMatch(/^#([\da-f]{3}|[\da-f]{6})$/);
    }
    // The border and its shadow both reuse the drawing in the same file.
    expect([...svg.matchAll(/href="([^"]*)"/g)].map((m) => m[1])).toEqual(["#a", "#a"]);
  });

  it.each(["en", "ko"] as const)("has a %s label for everything", (locale) => {
    const { categories, names } = stickersMessages.in(locale);
    expect(Object.keys(categories)).toEqual([...STICKER_CATEGORIES]);
    expect(Object.keys(names)).toEqual(ids);
    expect([...Object.values(categories), ...Object.values(names)]).not.toContain("");
  });

  it("stores the same English name the tray shows", () => {
    const names = Object.fromEntries(BOARD_STICKERS.map((s) => [s.id, s.name]));
    expect(names).toEqual(stickersMessages.in("en").names);
  });

  it("has a sticker in every category", () => {
    expect(new Set(BOARD_STICKERS.map((s) => s.category))).toEqual(new Set(STICKER_CATEGORIES));
  });

  it("is fetched from the app, not the backend, on export", async () => {
    // Read once at import.
    vi.stubEnv("VITE_BACKEND_API_URL", "https://api.example.com");
    vi.resetModules();
    const { resolveImageUrl } = await import("@/app/docs/export-utils");
    expect(resolveImageUrl("/images/x")).toBe("https://api.example.com/images/x");
    expect(resolveImageUrl(stickerPath("dolphin"))).toBe("/stickers/trazo/dolphin.svg");
    vi.unstubAllEnvs();
  });
});
