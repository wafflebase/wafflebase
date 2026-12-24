import { describe, expect, it } from "vitest";
import { sizeSvg } from "./svg-rasterizer";

const root = (attrs: string) => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}><rect/></svg>`;
const attrsOf = (text: string) => {
  const el = new DOMParser().parseFromString(text, "image/svg+xml").documentElement;
  return ["width", "height", "viewBox"].map((n) => el.getAttribute(n));
};

describe("sizeSvg", () => {
  it("sizes an SVG that only has a viewBox, keeping its aspect ratio", () => {
    const out = sizeSvg(root('viewBox="0 0 10 20"'), 100, 100)!;
    expect([out.width, out.height]).toEqual([100, 200]);
    expect(attrsOf(out.text)).toEqual(["100", "200", "0 0 10 20"]);
  });

  it("adds a viewBox so a fixed-size SVG scales instead of being cropped", () => {
    const out = sizeSvg(root('width="75pt" height="100px"'), 200, 200)!;
    expect(attrsOf(out.text)).toEqual(["200", "200", "0 0 100 100"]);
  });

  it("caps the longest side", () => {
    const out = sizeSvg(root('viewBox="0 0 1 10"'), 4096, 4096)!;
    expect([out.width, out.height]).toEqual([410, 4096]);
  });

  it.each([
    ["no size", root("")],
    ["relative size only", root('width="100%" height="100%"')],
    ["another root", '<html xmlns="http://www.w3.org/1999/xhtml"/>'],
    ["broken XML", "<svg"],
  ])("refuses %s", (_, text) => {
    expect(sizeSvg(text, 10, 10)).toBeUndefined();
  });
});
