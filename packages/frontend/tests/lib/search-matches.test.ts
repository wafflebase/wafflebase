// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import { splitMatches } from "@/lib/search-matches";

describe("splitMatches", () => {
  it("puts each case-insensitive match at an odd index", () => {
    expect(splitMatches("Plan the plan", "plan")).toEqual([
      "",
      "Plan",
      " the ",
      "plan",
      "",
    ]);
  });

  it("takes the query literally", () => {
    expect(splitMatches("is it 50% (off)?", "(off)?")).toEqual([
      "is it 50% ",
      "(off)?",
      "",
    ]);
  });

  it("leaves a snippet with no match whole", () => {
    expect(splitMatches("@minji said hi", "4242")).toEqual(["@minji said hi"]);
    expect(splitMatches("anything", "  ")).toEqual(["anything"]);
  });
});
