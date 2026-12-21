import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Document } from "@/types/documents";

// The thumbnail is its own component with its own tests; here it only has to
// mark where each card's preview goes.
vi.mock("@/app/documents/doc-thumbnail", () => ({
  DocThumbnail: ({ doc, size }: { doc: Document; size: string }) => (
    <div data-testid="thumb" data-doc={doc.id} data-size={size} />
  ),
}));

import { RecentsRow } from "@/app/documents/recents-row";

function doc(id: string, updatedAt?: string): Document {
  return {
    id,
    title: `Title ${id}`,
    type: "sheet",
    description: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt,
    workspaceId: "w1",
  };
}

function day(n: number) {
  return `2026-03-${String(n).padStart(2, "0")}T00:00:00.000Z`;
}

function cardTitles() {
  return screen
    .getAllByRole("button")
    .map((b) => b.getAttribute("aria-label"));
}

describe("RecentsRow", () => {
  it("renders nothing with fewer than three documents", () => {
    const { container } = render(
      <RecentsRow docs={[doc("a", day(1)), doc("b", day(2))]} onOpen={vi.fn()} />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("shows cards sorted by updatedAt with lg thumbnails", () => {
    render(
      <RecentsRow
        docs={[doc("a", day(1)), doc("b", day(3)), doc("c", day(2))]}
        onOpen={vi.fn()}
      />,
    );
    expect(cardTitles()).toEqual(["Open Title b", "Open Title c", "Open Title a"]);
    const thumbs = screen.getAllByTestId("thumb");
    expect(thumbs.every((t) => t.getAttribute("data-size") === "lg")).toBe(true);
  });

  it("falls back to createdAt and leaves the caller's array alone", () => {
    const docs = [doc("old", day(1)), doc("none"), doc("new", day(9)), doc("mid", day(5))];
    render(<RecentsRow docs={docs} onOpen={vi.fn()} />);
    expect(cardTitles()).toEqual([
      "Open Title new",
      "Open Title mid",
      "Open Title old",
      "Open Title none",
    ]);
    expect(docs.map((d) => d.id)).toEqual(["old", "none", "new", "mid"]);
  });

  it("caps at six cards by default and at max when given", () => {
    const docs = Array.from({ length: 10 }, (_, i) => doc(`d${i}`, day(i + 1)));
    const { unmount } = render(<RecentsRow docs={docs} onOpen={vi.fn()} />);
    expect(screen.getAllByRole("button")).toHaveLength(6);
    expect(cardTitles()[0]).toBe("Open Title d9");
    unmount();

    render(<RecentsRow docs={docs} onOpen={vi.fn()} max={4} />);
    expect(screen.getAllByRole("button")).toHaveLength(4);
  });

  it("calls onOpen with the clicked document", () => {
    const docs = [doc("a", day(1)), doc("b", day(2)), doc("c", day(3))];
    const onOpen = vi.fn();
    render(<RecentsRow docs={docs} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Title a" }));
    expect(onOpen).toHaveBeenCalledWith(docs[0]);
  });

  it("fades the hidden edge and pages with arrows kept out of the a11y tree", () => {
    const docs = Array.from({ length: 6 }, (_, i) => doc(`d${i}`, day(i + 1)));
    const { container } = render(<RecentsRow docs={docs} onOpen={vi.fn()} />);
    const list = container.querySelector("ul")!;
    // jsdom lays nothing out, so nothing overflows yet.
    expect(list.style.maskImage).toBe("");
    expect(container.querySelectorAll("button[aria-hidden]")).toHaveLength(0);

    Object.defineProperty(list, "clientWidth", { value: 400, configurable: true });
    Object.defineProperty(list, "scrollWidth", { value: 1000, configurable: true });
    list.scrollBy = vi.fn();
    fireEvent.scroll(list);

    expect(list.style.maskImage).toContain("transparent");
    const arrows = container.querySelectorAll<HTMLButtonElement>("button[aria-hidden]");
    expect(arrows).toHaveLength(1);
    expect(arrows[0].tabIndex).toBe(-1);
    // Only the cards are buttons to assistive tech.
    expect(screen.getAllByRole("button")).toHaveLength(6);

    fireEvent.click(arrows[0]);
    expect(list.scrollBy).toHaveBeenCalledWith({ left: 320, behavior: "smooth" });
  });
});
