// @vitest-environment node
import { describe, expect, it } from "vitest";
import { placeClearOf } from "@/app/docs/visible-height";

describe("placeClearOf", () => {
  it("goes under the selection's handles, then over them", () => {
    expect(placeClearOf({ y: 100, height: 20 }, 200, 650, 8)?.top).toBe(164);
    expect(placeClearOf({ y: 500, height: 20 }, 200, 650, 8)?.top).toBe(256);
  });

  it("scrolls in the roomier side when it fits neither", () => {
    expect(placeClearOf({ y: 100, height: 20 }, 600, 650, 8)).toEqual({ top: 164, maxHeight: 478 });
    expect(placeClearOf({ y: 400, height: 20 }, 600, 650, 8)).toEqual({ top: 8, maxHeight: 348 });
  });

  it("gives up when the selection fills the screen", () => {
    expect(placeClearOf({ y: -50, height: 700 }, 200, 650, 8)).toBeNull();
  });
});
