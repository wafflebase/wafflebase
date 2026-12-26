import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TEXT_SIZE_STORAGE_KEY, TEXT_SIZES } from "@/lib/text-size";

/**
 * The pre-paint viewport script in index.html: the iOS app locks the page's
 * scale, every browser keeps pinch zoom (WCAG 1.4.4), and the stored text
 * size is on the root before the first layout.
 */
const html = readFileSync(resolve(__dirname, "../index.html"), "utf-8");
const script = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)]
  .map((m) => m[1])
  .find((s) => s.includes("maximum-scale"))!;
const viewport = html.match(/<meta name="viewport" content="([^"]*)"/)![1];

function run(platform?: string): string {
  document.head.innerHTML = `<meta name="viewport" content="${viewport}">`;
  if (platform) {
    (window as { __WAFFLEBASE_DESKTOP__?: unknown }).__WAFFLEBASE_DESKTOP__ = {
      platform,
    };
  }
  new Function(script)();
  return document.querySelector<HTMLMetaElement>('meta[name="viewport"]')!
    .content;
}

describe("index.html viewport script", () => {
  afterEach(() => {
    delete (window as { __WAFFLEBASE_DESKTOP__?: unknown })
      .__WAFFLEBASE_DESKTOP__;
    localStorage.clear();
    document.documentElement.style.fontSize = "";
  });

  it("locks the scale inside the iOS app", () => {
    const content = run("ios");
    expect(content).toContain("maximum-scale=1");
    expect(content).toContain("viewport-fit=cover");
  });

  it("leaves pinch zoom on in browsers and the desktop app", () => {
    for (const platform of [undefined, "macos"]) {
      const content = run(platform);
      expect(content).not.toMatch(/maximum-scale|user-scalable/);
    }
  });

  it("applies every stored text size and ignores junk", () => {
    for (const size of TEXT_SIZES) {
      document.documentElement.style.fontSize = "";
      localStorage.setItem(TEXT_SIZE_STORAGE_KEY, String(size));
      run();
      expect(document.documentElement.style.fontSize).toBe(
        size === 100 ? "" : `${size}%`,
      );
    }
    document.documentElement.style.fontSize = "";
    localStorage.setItem(TEXT_SIZE_STORAGE_KEY, "900");
    run();
    expect(document.documentElement.style.fontSize).toBe("");
  });
});
