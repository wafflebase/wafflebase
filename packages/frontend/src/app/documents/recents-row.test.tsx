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

  it("snaps its first card to scroll 0, so the start edge is not faded on load", () => {
    const docs = Array.from({ length: 6 }, (_, i) => doc(`d${i}`, day(i + 1)));
    const { container } = render(<RecentsRow docs={docs} onOpen={vi.fn()} />);
    const list = container.querySelector("ul")!;
    // jsdom lays nothing out, so pin the CSS contract: the snap padding has
    // to match the inline padding. Without it mandatory snap pulled the
    // first card to the edge (scrollLeft 4), which read as "scrolled" and
    // faded the start edge beside a first card with nothing before it.
    const inline = [...list.classList].find((c) => /^px-/.test(c));
    expect(inline).toBeDefined();
    expect(list.classList).toContain(`scroll-${inline}`);
  });

  it("marks overflowing edges and pages both ways with hidden arrows", () => {
    const docs = Array.from({ length: 6 }, (_, i) => doc(`d${i}`, day(i + 1)));
    const { container } = render(<RecentsRow docs={docs} onOpen={vi.fn()} />);
    const list = container.querySelector("ul")!;
    // jsdom lays nothing out, so nothing overflows yet.
    expect(list.dataset.overflow).toBeUndefined();

    Object.defineProperty(list, "clientWidth", { value: 400, configurable: true });
    Object.defineProperty(list, "scrollWidth", { value: 1000, configurable: true });
    list.scrollBy = vi.fn();

    // The arrows are pointer shortcuts: out of the tab order, and only the
    // cards are buttons to assistive tech.
    const start = container.querySelector<HTMLButtonElement>('button[data-side="start"]')!;
    const end = container.querySelector<HTMLButtonElement>('button[data-side="end"]')!;
    expect(start.getAttribute("aria-hidden")).toBe("true");
    expect(end.tabIndex).toBe(-1);
    expect(screen.getAllByRole("button")).toHaveLength(6);

    // jsdom applies no Tailwind, so pin the CSS contract instead: each arrow
    // is hidden by default and shown on a fine pointer only for the
    // data-overflow states where its own edge hides cards.
    const shownFor = (arrow: HTMLElement) =>
      [...arrow.classList]
        .map((c) => /^pointer-fine:peer-data-\[overflow=(\w+)\]\/recents:flex$/.exec(c)?.[1])
        .filter(Boolean)
        .sort();
    expect(start.classList).toContain("hidden");
    expect(end.classList).toContain("hidden");
    expect(shownFor(start)).toEqual(["both", "start"]);
    expect(shownFor(end)).toEqual(["both", "end"]);
    // Inert until the strip is hovered, so an unseen arrow never eats a tap.
    for (const arrow of [start, end]) {
      expect(arrow.classList).toContain("pointer-events-none");
      expect(arrow.classList).toContain("group-hover/recents:pointer-events-auto");
    }

    // Page each way only from a state where that arrow is showing.
    fireEvent.scroll(list);
    expect(list.dataset.overflow).toBe("end");
    fireEvent.click(end);
    expect(list.scrollBy).toHaveBeenLastCalledWith({ left: 320, behavior: "smooth" });

    list.scrollLeft = 300;
    fireEvent.scroll(list);
    expect(list.dataset.overflow).toBe("both");

    list.scrollLeft = 600;
    fireEvent.scroll(list);
    expect(list.dataset.overflow).toBe("start");
    fireEvent.click(start);
    expect(list.scrollBy).toHaveBeenLastCalledWith({ left: -320, behavior: "smooth" });
  });
});
