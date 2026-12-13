import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QuickLook } from "@/app/documents/quick-look";
import { fileUrl } from "@/api/files";
import { thumbnailUrl } from "@/api/thumbnails";
import type { Document } from "@/types/documents";

function doc(id: string, over: Partial<Document> = {}): Document {
  return {
    id,
    title: `Title ${id}`,
    type: "doc",
    description: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-02-01T00:00:00.000Z",
    workspaceId: "w1",
    ...over,
  };
}

function renderQuickLook(docs: Document[], index: number | null) {
  const onIndexChange = vi.fn();
  const onOpen = vi.fn();
  const utils = render(
    <QuickLook docs={docs} index={index} onIndexChange={onIndexChange} onOpen={onOpen} />,
  );
  return { ...utils, onIndexChange, onOpen };
}

function panel() {
  return screen.getByRole("dialog");
}

describe("QuickLook", () => {
  it("renders nothing while index is null", () => {
    renderQuickLook([doc("a")], null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the document's title, type and owner", () => {
    renderQuickLook(
      [doc("a", { author: { id: 1, username: "alice" } })],
      0,
    );
    expect(screen.getByRole("heading", { name: "Title a" })).toBeTruthy();
    expect(panel().textContent).toContain("Doc · alice");
  });

  it("steps with the arrow keys and clamps at both ends", () => {
    const docs = [doc("a"), doc("b"), doc("c")];

    const middle = renderQuickLook(docs, 1);
    fireEvent.keyDown(panel(), { key: "ArrowRight" });
    expect(middle.onIndexChange).toHaveBeenLastCalledWith(2);
    fireEvent.keyDown(panel(), { key: "ArrowLeft" });
    expect(middle.onIndexChange).toHaveBeenLastCalledWith(0);
    middle.unmount();

    const first = renderQuickLook(docs, 0);
    fireEvent.keyDown(panel(), { key: "ArrowLeft" });
    expect(first.onIndexChange).not.toHaveBeenCalled();
    first.unmount();

    const last = renderQuickLook(docs, 2);
    fireEvent.keyDown(panel(), { key: "ArrowRight" });
    expect(last.onIndexChange).not.toHaveBeenCalled();
  });

  it("hides the previous/next buttons at the ends", () => {
    renderQuickLook([doc("a"), doc("b")], 0);
    expect(screen.queryByRole("button", { name: "Previous document" })).toBeNull();
    expect(screen.getByRole("button", { name: "Next document" })).toBeTruthy();
  });

  it("closes from its own Close button, inside the safe area", () => {
    const { onIndexChange } = renderQuickLook([doc("a"), doc("b")], 0);
    // Exactly one: the dialog's stock corner button is replaced, not joined.
    const close = screen.getAllByRole("button", { name: "Close" });
    expect(close).toHaveLength(1);
    fireEvent.click(close[0]);
    expect(onIndexChange).toHaveBeenCalledWith(null);
  });

  it("closes on Escape via onIndexChange(null)", () => {
    const { onIndexChange } = renderQuickLook([doc("a")], 0);
    fireEvent.keyDown(panel(), { key: "Escape" });
    expect(onIndexChange).toHaveBeenCalledWith(null);
  });

  it("opens the document on Enter and from the Open button", () => {
    const docs = [doc("a"), doc("b")];
    const { onOpen } = renderQuickLook(docs, 1);
    // Focus starts on the panel, not on a button Enter would press.
    expect(document.activeElement).toBe(panel());
    fireEvent.keyDown(panel(), { key: "Enter" });
    expect(onOpen).toHaveBeenCalledWith(docs[1]);

    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it("does not open when Enter presses a navigation button", () => {
    const { onOpen } = renderQuickLook([doc("a"), doc("b")], 0);
    fireEvent.keyDown(screen.getByRole("button", { name: "Next document" }), {
      key: "Enter",
    });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("previews an image document from its original file", () => {
    renderQuickLook([doc("img", { type: "image", title: "Photo" })], 0);
    const img = screen.getByRole("img", { name: "Photo" });
    expect(img.getAttribute("src")).toBe(fileUrl("img"));
  });

  it("falls back from a broken original to the lg thumbnail, then the placeholder", () => {
    renderQuickLook(
      [doc("img", { type: "image", title: "Photo", thumbnailVersion: "v1" })],
      0,
    );
    fireEvent.error(screen.getByRole("img", { name: "Photo" }));
    const img = screen.getByRole("img", { name: "Photo" });
    expect(img.getAttribute("src")).toBe(thumbnailUrl("img", "lg", "v1"));
    fireEvent.error(img);
    expect(screen.queryByRole("img", { name: "Photo" })).toBeNull();
    expect(screen.getByText("No preview yet")).toBeTruthy();
  });

  it("uses the lg thumbnail for a non-image document", () => {
    renderQuickLook([doc("d", { thumbnailVersion: "v2" })], 0);
    const img = screen.getByRole("img", { name: "Title d" });
    expect(img.getAttribute("src")).toBe(thumbnailUrl("d", "lg", "v2"));
  });

  it("shows a placeholder when a document has no thumbnail", () => {
    renderQuickLook([doc("d")], 0);
    expect(screen.getByText("No preview yet")).toBeTruthy();
    expect(screen.queryByRole("img", { name: "Title d" })).toBeNull();
  });
});
