import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import {
  BRAND_FONTS_HREF,
  KOREAN_FONTS_HREF,
  brandFontsReady,
  isBrandPath,
  loadBrandFonts,
  loadBrandFontsForPath,
} from "./brand-fonts";

function fontLinks() {
  return [...document.head.querySelectorAll<HTMLLinkElement>("link")].filter(
    (link) => link.href.includes("fonts.g") || link.href.includes("pretendard"),
  );
}

afterEach(() => {
  for (const link of fontLinks()) link.remove();
  setLocale(DEFAULT_LOCALE);
});

describe("brand fonts", () => {
  it("are not requested by index.html, so no route waits on them", () => {
    const html = readFileSync(
      path.resolve(__dirname, "../../index.html"),
      "utf8",
    );
    expect(html).not.toContain("fonts.googleapis.com");
    expect(html).not.toContain("fonts.gstatic.com");
  });

  it("classifies only the marketing surfaces as brand routes", () => {
    for (const p of ["/", "/login", "/templates", "/t/abc"]) {
      expect(isBrandPath(p)).toBe(true);
    }
    for (const p of ["/w/acme", "/w/acme/templates", "/d/1", "/s/token", "/tx"]) {
      expect(isBrandPath(p)).toBe(false);
    }
  });

  it("injects preconnects and the stylesheet once", () => {
    loadBrandFonts();
    loadBrandFonts();

    const sheets = fontLinks().filter((l) => l.rel === "stylesheet");
    expect(sheets).toHaveLength(1);
    expect(sheets[0].href).toBe(BRAND_FONTS_HREF);
    expect(BRAND_FONTS_HREF).toContain("display=swap");

    const preconnects = fontLinks().filter((l) => l.rel === "preconnect");
    expect(preconnects.map((l) => l.href)).toEqual([
      "https://fonts.googleapis.com/",
      "https://fonts.gstatic.com/",
    ]);
    // The font files are fetched in CORS mode, so the gstatic connection
    // must be anonymous-CORS or the preconnect is wasted.
    expect(preconnects[1].crossOrigin).toBe("");
  });

  it("leaves app routes without any font request", () => {
    loadBrandFontsForPath("/w/acme/d/123");
    expect(fontLinks()).toHaveLength(0);

    loadBrandFontsForPath("/login");
    expect(fontLinks().filter((l) => l.rel === "stylesheet")).toHaveLength(1);
  });

  it("resolves brandFontsReady once the stylesheet loads", async () => {
    let settled = false;
    const ready = brandFontsReady(document, 60_000).then(() => {
      settled = true;
    });
    const sheet = fontLinks().find((l) => l.rel === "stylesheet")!;
    await Promise.resolve();
    expect(settled).toBe(false);

    sheet.dispatchEvent(new Event("load"));
    await ready;
    expect(settled).toBe(true);
  });

  it("resolves brandFontsReady on a timeout when the stylesheet hangs", async () => {
    vi.useFakeTimers();
    try {
      const ready = brandFontsReady(document, 1000);
      vi.advanceTimersByTime(1000);
      await expect(ready).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("adds Pretendard on a Korean page only", () => {
    loadBrandFonts();
    expect(fontLinks().some((l) => l.href === KOREAN_FONTS_HREF)).toBe(false);
    for (const link of fontLinks()) link.remove();

    setLocale("ko");
    loadBrandFonts();
    expect(fontLinks().some((l) => l.href === KOREAN_FONTS_HREF)).toBe(true);
  });
});
