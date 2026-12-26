import { afterEach, describe, expect, it, vi } from "vitest";
import type { EditorAPI } from "@wafflebase/docs";

const capture = vi.hoisted(() => vi.fn());
vi.mock("@/lib/thumbnail-capture", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/thumbnail-capture")>()),
  captureFromContainer: capture,
}));

import { captureDocThumbnail } from "./docs-thumbnail";

function fakeEditor(viewMode: "pages" | "reflow") {
  const state = { viewMode, zoom: 1.5 as number | "fit" };
  const editor = {
    getViewMode: () => state.viewMode,
    setViewMode: vi.fn((next: "pages" | "reflow") => void (state.viewMode = next)),
    getZoom: () => state.zoom,
    setZoom: vi.fn((next: number | "fit") => void (state.zoom = next)),
    setSpellCheckEnabled: vi.fn(),
    setTheme: vi.fn(),
  };
  return { state, editor: editor as unknown as EditorAPI };
}

afterEach(() => capture.mockReset());

describe("captureDocThumbnail", () => {
  it("captures pages from a reflowed editor, then puts the view back", () => {
    const { state, editor } = fakeEditor("reflow");
    const container = document.createElement("div");
    container.scrollTop = 240;
    const canvas = document.createElement("canvas");
    capture.mockImplementation(() => {
      expect(state).toEqual({ viewMode: "pages", zoom: "fit" });
      container.scrollTop = 0;
      return canvas;
    });
    expect(captureDocThumbnail(editor, container, "light")).toBe(canvas);
    expect(capture).toHaveBeenCalledOnce();
    expect(state).toEqual({ viewMode: "reflow", zoom: 1.5 });
    expect(container.scrollTop).toBe(240);
  });

  it("puts the view back when the capture throws", () => {
    const { state, editor } = fakeEditor("reflow");
    capture.mockImplementation(() => {
      throw new Error("tainted");
    });
    expect(() =>
      captureDocThumbnail(editor, document.createElement("div"), "light"),
    ).toThrow("tainted");
    expect(state).toEqual({ viewMode: "reflow", zoom: 1.5 });
  });

  it("leaves a paged editor's view alone", () => {
    const { editor } = fakeEditor("pages");
    captureDocThumbnail(editor, document.createElement("div"), "light");
    expect(editor.setViewMode).not.toHaveBeenCalled();
    expect(editor.setZoom).not.toHaveBeenCalled();
  });
});
