import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MOBILE_BREAKPOINT, PHONE_MEDIA_QUERY } from "./breakpoints";

describe("phone/desktop breakpoint", () => {
  it("is 640px, so an unfolded iPhone Duo (669pt) takes the desktop layout", () => {
    expect(MOBILE_BREAKPOINT).toBe(640);
    expect(PHONE_MEDIA_QUERY).toBe("(max-width: 639px)");
  });

  it("is the same line as Tailwind's `md` in index.css", () => {
    const css = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../index.css"), "utf8");
    const md = css.match(/--breakpoint-md:\s*([\d.]+)rem;/);
    expect(md).not.toBeNull();
    expect(Number(md![1]) * 16).toBe(MOBILE_BREAKPOINT);
  });
});
