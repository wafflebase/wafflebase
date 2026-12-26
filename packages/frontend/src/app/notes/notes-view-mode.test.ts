// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import { isEmptyNote, openingPhoneMode } from "./notes-view-mode";

describe("openingPhoneMode", () => {
  it("opens a written note for reading and an empty one for writing", () => {
    expect(openingPhoneMode("both", false)).toBe("view");
    expect(openingPhoneMode("both", true)).toBe("edit");
  });

  it("keeps a stored mode a phone can show", () => {
    expect(openingPhoneMode("edit", false)).toBe("edit");
    expect(openingPhoneMode("view", true)).toBe("view");
  });
});

describe("isEmptyNote", () => {
  it("reads the text of the document's content", () => {
    expect(isEmptyNote(undefined)).toBe(true);
    expect(isEmptyNote({})).toBe(true);
    expect(isEmptyNote({ content: { toString: () => " \n" } })).toBe(true);
    expect(isEmptyNote({ content: { toString: () => "# Plan" } })).toBe(false);
  });
});
