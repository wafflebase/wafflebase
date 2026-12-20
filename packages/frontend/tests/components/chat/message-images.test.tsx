import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { ChatDocumentRefDto } from "@/api/chat";
import { fileUrl } from "@/api/files";
import { thumbnailUrl } from "@/api/thumbnails";
import { MessageImages } from "@/components/chat/message-images";

const ref = (
  id: string,
  over: Partial<ChatDocumentRefDto> = {},
): ChatDocumentRefDto => ({
  documentId: id,
  type: "image",
  title: `${id}.png`,
  anchor: null,
  thumbnailVersion: "v1",
  thumbnailHash: null,
  ...over,
});

function renderImages(refs: ChatDocumentRefDto[], tabbable = true) {
  return render(
    <MemoryRouter>
      <MessageImages refs={refs} tabbable={tabbable} channelId="c1" />
    </MemoryRouter>,
  );
}

describe("MessageImages", () => {
  it("draws only image refs that have a thumbnail", () => {
    renderImages([
      ref("a"),
      ref("b", { thumbnailVersion: null }),
      ref("c", { type: "pdf" }),
      ref("d", { type: "sheet", thumbnailVersion: undefined }),
      ref("e"),
    ]);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("data-message-image"))).toEqual([
      "a",
      "e",
    ]);
    const img = within(buttons[0]).getByRole("img", { name: "a.png" });
    expect(img).toHaveAttribute("src", thumbnailUrl("a", "lg", "v1"));
  });

  it("renders nothing without a picture", () => {
    const { container } = renderImages([ref("b", { thumbnailVersion: null })]);
    expect(container.innerHTML).toBe("");
  });

  it("falls back to the original when the thumbnail fails", () => {
    renderImages([ref("a")]);
    const img = screen.getByRole("img", { name: "a.png" });
    fireEvent.error(img);
    expect(screen.getByRole("img", { name: "a.png" })).toHaveAttribute(
      "src",
      fileUrl("a"),
    );
  });

  it("is out of the tab order unless the row is active", () => {
    renderImages([ref("a")], false);
    expect(screen.getByRole("button")).toHaveAttribute("tabindex", "-1");
  });

  it("sizes the box from the ThumbHash before the image loads", () => {
    // Made by rgbaToThumbHash from a 100×50 image (approximate ratio 1.75).
    renderImages([ref("a", { thumbnailHash: "4fQJLJSAh4d3iIiIiHdwiAiIiA==" })]);
    const button = screen.getByRole("button");
    expect(button.style.aspectRatio).not.toBe("");
    expect(Number(button.style.aspectRatio)).toBeCloseTo(1.75);
    // A lone picture: 320px tall at most, 360px wide at most.
    expect(button.style.width).toBe("360px");
    expect(button.style.backgroundImage).toMatch(/^url\("?data:image\/png/);
  });

  it("opens the lightbox over the message's pictures at the one clicked", () => {
    renderImages([ref("a"), ref("e")]);
    fireEvent.click(screen.getAllByRole("button")[1]);
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { name: "e.png" }),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("img", { name: "e.png" })).toHaveAttribute(
      "src",
      fileUrl("e"),
    );
    expect(within(dialog).getByRole("link", { name: "Open" })).toHaveAttribute(
      "href",
      "/f/e?chat=c1",
    );
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    expect(
      within(screen.getByRole("dialog")).getByRole("heading", { name: "a.png" }),
    ).toBeInTheDocument();
  });
});
