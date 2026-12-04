import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readLastSection,
  writeLastSection,
} from "@/app/workspaces/last-section";

describe("last section", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("starts in Chat", () => {
    expect(readLastSection("w1")).toBe("chat");
  });

  it("remembers the section per workspace id", () => {
    writeLastSection("w1", "documents");
    expect(readLastSection("w1")).toBe("documents");
    expect(readLastSection("w2")).toBe("chat");
    expect(
      window.localStorage.getItem("wafflebase:workspace-section:w1"),
    ).toBe("documents");
    writeLastSection("w1", "chat");
    expect(readLastSection("w1")).toBe("chat");
  });

  it("reads an unknown value as Chat", () => {
    window.localStorage.setItem("wafflebase:workspace-section:w1", "trash");
    expect(readLastSection("w1")).toBe("chat");
  });

  it("survives storage that throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(() => writeLastSection("w1", "documents")).not.toThrow();
    expect(readLastSection("w1")).toBe("chat");
  });
});
