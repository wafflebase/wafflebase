import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/document-thumbnail", () => ({
  backfillBlobThumbnail: vi.fn(() => Promise.resolve(null)),
  bindThumbnailQueryClient: vi.fn(),
}));

import { DocumentList } from "@/app/documents/document-list";
import {
  DENSITY_STORAGE_KEY,
  VIEW_STORAGE_KEY,
} from "@/app/documents/use-documents-view";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Document, Folder } from "@/types/documents";

function doc(id: string, title: string, over: Partial<Document> = {}): Document {
  return {
    id,
    title,
    type: "doc",
    description: "",
    workspaceId: "ws-1",
    canManage: true,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...over,
  };
}

const folder: Folder = {
  id: "f1",
  name: "Reports",
  parentId: null,
  authorID: 1,
  createdAt: "2026-10-01T00:00:00.000Z",
};

let client: QueryClient;

function tree(props: Parameters<typeof DocumentList>[0]) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <DocumentList {...props} />
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const DOCS = [
  doc("a", "Alpha", {
    type: "image",
    thumbnailVersion: "v1",
    updatedAt: "2026-11-03T00:00:00.000Z",
  }),
  doc("b", "Beta", { updatedAt: "2026-11-02T00:00:00.000Z" }),
];

beforeEach(() => {
  window.localStorage.clear();
  client = new QueryClient();
});

describe("DocumentList grid view", () => {
  it("toggles between list and grid with pressed-state buttons", () => {
    render(tree({ data: DOCS }));
    const list = screen.getByRole("button", { name: "List view" });
    const grid = screen.getByRole("button", { name: "Grid view" });
    expect(list.getAttribute("aria-pressed")).toBe("true");
    expect(grid.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("table")).toBeTruthy();

    fireEvent.click(grid);
    expect(grid.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("table")).toBeNull();
    const cards = within(screen.getByRole("list", { name: "Documents" }));
    // Cards are labelled by their title and keep the row's controls.
    const alpha = cards.getByRole("group", { name: "Alpha" });
    expect(within(alpha).getByRole("link", { name: "Alpha" })).toBeTruthy();
    expect(
      within(alpha).getByRole("checkbox", { name: "Select Alpha" }),
    ).toBeTruthy();
    expect(
      within(alpha).getByRole("button", { name: "Actions for Alpha" }),
    ).toBeTruthy();
    expect(
      within(alpha).getByTestId("doc-thumbnail-img").getAttribute("src"),
    ).toContain("size=lg");
    expect(window.localStorage.getItem(VIEW_STORAGE_KEY)).toBe("grid");
  });

  it("restores the remembered view and density", () => {
    window.localStorage.setItem(VIEW_STORAGE_KEY, "grid");
    window.localStorage.setItem(DENSITY_STORAGE_KEY, "l");
    render(tree({ data: DOCS }));
    const grid = screen.getByRole("list", { name: "Documents" });
    expect(grid.parentElement!.style.getPropertyValue("--card")).toBe("300px");
  });

  it("falls back to the list for an unknown stored value", () => {
    window.localStorage.setItem(VIEW_STORAGE_KEY, "carousel");
    render(tree({ data: DOCS }));
    expect(screen.getByRole("table")).toBeTruthy();
  });

  it("puts folders on top as compact cards", () => {
    window.localStorage.setItem(VIEW_STORAGE_KEY, "grid");
    render(
      tree({
        data: DOCS,
        workspaceId: "ws-1",
        folders: [folder],
        onNavigateFolder: () => {},
      }),
    );
    const folders = screen.getByRole("list", { name: "Folders" });
    const docs = screen.getByRole("list", { name: "Documents" });
    expect(
      folders.compareDocumentPosition(docs) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      within(folders).getByRole("button", { name: "Reports" }),
    ).toBeTruthy();
  });

  it("selects from a card's checkbox and shows the selection bar", () => {
    window.localStorage.setItem(VIEW_STORAGE_KEY, "grid");
    render(tree({ data: DOCS }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Beta" }));
    expect(
      screen.getByRole("group", { name: "Beta" }).getAttribute("data-state"),
    ).toBe("selected");
    expect(screen.getByRole("button", { name: "Move to Trash" })).toBeTruthy();
  });

  it("moves between cards with the arrow keys, like rows", () => {
    window.localStorage.setItem(VIEW_STORAGE_KEY, "grid");
    render(tree({ data: DOCS }));
    const alpha = screen.getByRole("link", { name: "Alpha" });
    alpha.focus();
    fireEvent.keyDown(alpha, { key: "ArrowDown" });
    expect(document.activeElement).toBe(
      screen.getByRole("link", { name: "Beta" }),
    );
  });

  it("keeps the empty state's table when there is nothing to show", () => {
    window.localStorage.setItem(VIEW_STORAGE_KEY, "grid");
    render(tree({ data: [], folderId: "f-1" }));
    expect(screen.getByText("This folder is empty")).toBeTruthy();
  });

  it("keeps cards mounted when the poll hands over equal data", () => {
    window.localStorage.setItem(VIEW_STORAGE_KEY, "grid");
    const { rerender } = render(tree({ data: DOCS }));
    const img = screen.getByTestId("doc-thumbnail-img");
    rerender(tree({ data: DOCS.map((d) => ({ ...d })) }));
    expect(screen.getByTestId("doc-thumbnail-img")).toBe(img);
  });
});
