// @vitest-environment dom-free
import { describe, it, expect } from "vitest";
import type { Folder } from "@/types/documents";
import { folderLabel } from "./folder-label";

const folder = (id: string, name: string, parentId: string | null) =>
  ({ id, name, parentId }) as Folder;

describe("folderLabel", () => {
  it("names the root Home and walks parents into a path", () => {
    const folders = [folder("f1", "Design", null), folder("f2", "Specs", "f1")];
    expect(folderLabel(folders, null)).toBe("Home");
    expect(folderLabel(folders, "f2")).toBe("Home / Design / Specs");
  });

  it("reads an unknown folder as a dash", () => {
    expect(folderLabel([folder("f1", "Design", "gone")], "f1")).toBe("—");
    expect(folderLabel(undefined, "f1")).toBe("—");
  });

  it("stops at a parentId cycle instead of looping forever", () => {
    const folders = [folder("a", "A", "b"), folder("b", "B", "a")];
    // The walk ends when it reaches a folder it has already named.
    expect(folderLabel(folders, "a")).toBe("Home / B / A");
    expect(folderLabel([folder("s", "Self", "s")], "s")).toBe("Home / Self");
  });
});
