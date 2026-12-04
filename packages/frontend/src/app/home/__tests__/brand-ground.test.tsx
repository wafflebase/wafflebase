import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { useBrandGround } from "../brand-ground";

function Brand() {
  useBrandGround();
  return null;
}

function addThemeColor(media: string, content: string) {
  const meta = document.createElement("meta");
  meta.name = "theme-color";
  meta.media = media;
  meta.content = content;
  document.head.appendChild(meta);
  return meta;
}

afterEach(() => {
  cleanup();
  document.head
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((m) => m.remove());
  document.documentElement.style.removeProperty("--wb-bg");
  document.documentElement.classList.remove("dark");
});

/**
 * The ground behind a brand page: the body (safe-area insets, overscroll)
 * and the browser chrome take the brand surface while one is mounted, and
 * give it back after.
 */
describe("useBrandGround", () => {
  it("paints the body and theme-color with the brand ground, then restores", () => {
    const light = addThemeColor("(prefers-color-scheme: light)", "#ffffff");
    const dark = addThemeColor("(prefers-color-scheme: dark)", "#09090b");
    document.documentElement.style.setProperty("--wb-bg", "#FAF9F6");

    const { unmount } = render(<Brand />);
    expect(document.body.style.backgroundColor).toBe("var(--wb-bg)");
    expect(light.content).toBe("#FAF9F6");
    expect(dark.content).toBe("#FAF9F6");

    unmount();
    expect(document.body.style.backgroundColor).toBe("");
    expect(light.content).toBe("#ffffff");
    expect(dark.content).toBe("#09090b");
  });

  it("follows a mode switch while mounted", async () => {
    const meta = addThemeColor("(prefers-color-scheme: light)", "#ffffff");
    const root = document.documentElement;
    root.style.setProperty("--wb-bg", "#FAF9F6");
    render(<Brand />);

    // The token flips with the class in the real stylesheet; here the test
    // flips both.
    root.style.setProperty("--wb-bg", "#161615");
    root.classList.add("dark");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(meta.content).toBe("#161615");
  });
});
