import { afterEach, describe, expect, it } from "vitest";
import {
  setPageTitle,
  setTitleCount,
  titleWithCount,
} from "@/lib/page-title";

describe("titleWithCount", () => {
  it("prefixes a count and leaves a zero alone", () => {
    expect(titleWithCount("Budget — Wafflebase", 3)).toBe(
      "(3) Budget — Wafflebase",
    );
    expect(titleWithCount("Budget — Wafflebase", 0)).toBe(
      "Budget — Wafflebase",
    );
    expect(titleWithCount("Chat — Wafflebase", 120)).toBe(
      "(99+) Chat — Wafflebase",
    );
  });
});

describe("the tab title's two owners", () => {
  afterEach(() => setTitleCount(0));

  it("keeps the count when the page renames itself, and the page when the count moves", () => {
    setPageTitle("Budget — Wafflebase");
    setTitleCount(2);
    expect(document.title).toBe("(2) Budget — Wafflebase");

    // An editor's own effect, after the count arrived.
    setPageTitle("Q4 plan — Wafflebase");
    expect(document.title).toBe("(2) Q4 plan — Wafflebase");

    setTitleCount(0);
    expect(document.title).toBe("Q4 plan — Wafflebase");
  });
});
