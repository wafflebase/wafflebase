import { afterEach, describe, expect, it, vi } from "vitest";

const { uploadFile, createWorkspaceDocument } = vi.hoisted(() => ({
  uploadFile: vi.fn(),
  createWorkspaceDocument: vi.fn(),
}));
vi.mock("@/api/files", () => ({ uploadFile }));
vi.mock("@/api/workspaces", () => ({ createWorkspaceDocument }));

import { HttpError } from "@/api/http-error";
import {
  insertUrl,
  shareFailureMessage,
  shareFile,
} from "@/components/chat/share-file";
import { linkSelection } from "@/components/chat/markdown-keys";

afterEach(() => vi.resetAllMocks());

describe("shareFile", () => {
  it("uploads the blob, files it as a document, and returns its URL", async () => {
    uploadFile.mockResolvedValue({ id: "blob-1", size: 3, mimeType: "image/png" });
    createWorkspaceDocument.mockResolvedValue({ id: "doc-1", type: "image" });
    const url = await shareFile("ws", new File(["abc"], "shot.png"));
    expect(createWorkspaceDocument).toHaveBeenCalledWith("ws", {
      title: "shot.png",
      type: "image",
      fileId: "blob-1",
      fileSize: 3,
      mimeType: "image/png",
    });
    expect(url).toBe(`${window.location.origin}/f/doc-1`);
  });

  it("keeps a convertible file as the file it is", async () => {
    uploadFile.mockResolvedValue({ id: "b", size: 1, mimeType: "" });
    createWorkspaceDocument.mockResolvedValue({ id: "d", type: "file" });
    await shareFile("ws", new File(["x"], "budget.xlsx"));
    expect(createWorkspaceDocument.mock.calls[0][1].type).toBe("file");
  });

  it("refuses a file over the cap before sending it", async () => {
    const big = new File(["x"], "huge.png");
    Object.defineProperty(big, "size", { value: 26 * 1024 * 1024 });
    await expect(shareFile("ws", big)).rejects.toThrow(/25 MB limit/);
    expect(uploadFile).not.toHaveBeenCalled();
  });
});

describe("shareFailureMessage", () => {
  const file = new File(["x"], "a.png");

  it("shows the server's words for a client error, never developer text", () => {
    expect(shareFailureMessage(file, new HttpError("Quota exceeded", 413))).toBe(
      "Quota exceeded",
    );
    expect(shareFailureMessage(file, new TypeError("Failed to fetch"))).toBe(
      "Couldn't upload a.png. Check your connection and retry.",
    );
  });
});

describe("insertUrl", () => {
  it("sets the URL off by spaces", () => {
    expect(insertUrl("look", 4, "U")).toEqual({ value: "look U ", caret: 7 });
    expect(insertUrl("", 0, "U")).toEqual({ value: "U ", caret: 2 });
    expect(insertUrl("a b", 2, "U")).toEqual({ value: "a U b", caret: 4 });
  });
});

describe("linkSelection", () => {
  const url = "https://example.com/x";

  it("wraps the selection", () => {
    expect(linkSelection("see plan", 4, 8, url)).toEqual({
      value: `see [plan](${url})`,
      caret: 4 + `[plan](${url})`.length,
    });
  });

  it("refuses what the renderer would not read as a named link", () => {
    expect(linkSelection("see plan", 4, 4, url)).toBeNull();
    expect(linkSelection("see plan", 4, 8, "example.com")).toBeNull();
    expect(linkSelection("see plan", 4, 8, "https://a.test/(x)")).toBeNull();
    expect(linkSelection("see pl\nan", 4, 10, url)).toBeNull();
    expect(linkSelection("see [p]", 4, 7, url)).toBeNull();
    expect(linkSelection("see `plan`", 5, 9, url)).toBeNull();
  });
});
