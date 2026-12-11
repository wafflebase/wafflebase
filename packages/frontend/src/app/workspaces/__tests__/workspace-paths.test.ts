// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import {
  workspaceDocumentsPath,
  workspaceHomePath,
} from "@/app/workspaces/workspace-paths";

describe("workspace paths", () => {
  it("enters a workspace at its home", () => {
    expect(workspaceHomePath("acme")).toBe("/w/acme");
  });

  it("returns to the documents list, in a folder when given one", () => {
    expect(workspaceDocumentsPath("acme")).toBe("/w/acme/documents");
    expect(workspaceDocumentsPath("acme", null)).toBe("/w/acme/documents");
    expect(workspaceDocumentsPath("acme", "f 1")).toBe(
      "/w/acme/documents?folder=f%201",
    );
  });
});
