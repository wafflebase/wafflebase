import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/document-thumbnail", () => ({
  backfillBlobThumbnail: vi.fn(() => Promise.resolve(null)),
  bindThumbnailQueryClient: vi.fn(),
}));
vi.mock("@/api/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/auth")>()),
  fetchWithAuth: vi.fn(() => Promise.reject(new Error("no network"))),
}));

import { fetchWithAuth } from "@/api/auth";
import { DocumentList } from "@/app/documents/document-list";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Document } from "@/types/documents";

function image(id: string, title: string): Document {
  return {
    id,
    title,
    type: "image",
    workspaceId: "ws-1",
    canManage: true,
    description: "",
    fileSize: 1024,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    thumbnailVersion: "2026-11-01T00:00:00.000Z",
    thumbnailHash: null,
  };
}

function tree(data: Document[], client: QueryClient) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <DocumentList data={data} />
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

/**
 * The production flicker: the 5 s presence poll re-rendered the list, the
 * column definitions were rebuilt each render, and `flexRender` mounts each
 * `cell` function as a component type — so every cell remounted, and the
 * image thumbnail fell back to its icon and downloaded the original again.
 */
describe("DocumentList re-render on poll", () => {
  it("keeps every cell mounted when the poll hands over equal data", () => {
    const client = new QueryClient();
    const { rerender } = render(tree([image("a", "Photo")], client));
    const link = screen.getByRole("link", { name: "Photo" });
    const thumb = screen.getByTestId("doc-thumbnail-img");
    const menu = screen.getByRole("button", { name: "Actions for Photo" });

    // A new array of equal documents, as a refetch delivers it.
    rerender(tree([image("a", "Photo")], client));
    rerender(tree([image("a", "Photo")], client));

    expect(screen.getByRole("link", { name: "Photo" })).toBe(link);
    expect(screen.getByTestId("doc-thumbnail-img")).toBe(thumb);
    expect(
      screen.getByRole("button", { name: "Actions for Photo" }),
    ).toBe(menu);
    // A thumbnail is a plain <img> on its versioned URL: no blob fetch.
    expect(thumb.getAttribute("src")).toContain("/documents/a/thumbnail?");
    expect(vi.mocked(fetchWithAuth)).not.toHaveBeenCalled();
  });

  it("still shows changed data in the same cells", () => {
    const client = new QueryClient();
    const { rerender } = render(tree([image("a", "Photo")], client));
    const thumb = screen.getByTestId("doc-thumbnail-img");

    rerender(tree([{ ...image("a", "Renamed") }], client));

    expect(screen.getByRole("link", { name: "Renamed" })).toBeTruthy();
    expect(screen.getByTestId("doc-thumbnail-img")).toBe(thumb);
  });
});
