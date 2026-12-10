import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import {
  useDocumentListPath,
  useDocumentsPath,
} from "@/app/files/use-documents-path";
import { fetchWorkspaces } from "@/api/workspaces";

vi.mock("@/api/workspaces", () => ({ fetchWorkspaces: vi.fn() }));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

const workspaces = [
  { id: "w1", name: "First", slug: "first", createdAt: "" },
  { id: "w2", name: "Second", slug: "second", createdAt: "" },
];

describe("useDocumentsPath", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the document's own workspace list", async () => {
    vi.mocked(fetchWorkspaces).mockResolvedValue(workspaces);
    const { result } = renderHook(() => useDocumentsPath("w2"), { wrapper });
    await waitFor(() => expect(result.current).toBe("/w/second/documents"));
  });

  it("falls back to the first workspace for an unknown workspace", async () => {
    vi.mocked(fetchWorkspaces).mockResolvedValue(workspaces);
    const { result } = renderHook(() => useDocumentsPath(undefined), {
      wrapper,
    });
    await waitFor(() => expect(result.current).toBe("/w/first/documents"));
  });

  it("falls back to the workspace-less list when there are none", async () => {
    vi.mocked(fetchWorkspaces).mockResolvedValue([]);
    const { result } = renderHook(() => useDocumentsPath("w1"), { wrapper });
    await waitFor(() => expect(result.current).toBe("/documents"));
  });

  // A folder is a query parameter on the workspace list route, not a path
  // segment (`workspace-documents.tsx` reads `?folder`), so a destination
  // without it always lands at the workspace root — which is what made a
  // file opened from a folder come back to the wrong list.
  it("returns to the folder the document lives in", async () => {
    vi.mocked(fetchWorkspaces).mockResolvedValue(workspaces);
    const { result } = renderHook(() => useDocumentsPath("w2", "f1"), {
      wrapper,
    });
    await waitFor(() => expect(result.current).toBe("/w/second/documents?folder=f1"));
  });

  it("treats a null folder as the workspace root", async () => {
    vi.mocked(fetchWorkspaces).mockResolvedValue(workspaces);
    const { result } = renderHook(() => useDocumentsPath("w2", null), {
      wrapper,
    });
    await waitFor(() => expect(result.current).toBe("/w/second/documents"));
  });

  // Folder ids are scoped to one workspace's tree, so carrying one into the
  // fallback workspace would open a list filtered by a folder that does not
  // exist there.
  it("drops the folder when it falls back to another workspace", async () => {
    vi.mocked(fetchWorkspaces).mockResolvedValue(workspaces);
    const { result } = renderHook(() => useDocumentsPath("gone", "f1"), {
      wrapper,
    });
    await waitFor(() => expect(result.current).toBe("/w/first/documents"));
  });

  // An empty list and a list that has not arrived are otherwise the same
  // shape, and both would resolve to `/documents` — sending a user who acted
  // early to the cross-workspace list.
  it("reports no destination while the workspace query is pending", async () => {
    vi.mocked(fetchWorkspaces).mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useDocumentsPath("w2", "f1"), {
      wrapper,
    });
    expect(result.current).toBeNull();
    // Still null a tick later: this is pending, not a transient first render.
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current).toBeNull();
  });

  it("escapes a folder id that would otherwise alter the query", async () => {
    vi.mocked(fetchWorkspaces).mockResolvedValue(workspaces);
    const { result } = renderHook(() => useDocumentsPath("w2", "a&b=c"), {
      wrapper,
    });
    await waitFor(() =>
      expect(result.current).toBe("/w/second/documents?folder=a%26b%3Dc"),
    );
  });
});

describe("useDocumentListPath", () => {
  beforeEach(() => vi.clearAllMocks());

  // A cold deep link: the workspace list often lands before the document,
  // and resolving then would name the first workspace's root — the wrong
  // list for a document in another workspace or a folder.
  it("names no list until the document itself has loaded", async () => {
    vi.mocked(fetchWorkspaces).mockResolvedValue(workspaces);
    const { result, rerender } = renderHook(
      ({ doc }: { doc?: { workspaceId?: string; folderId?: string | null } }) =>
        useDocumentListPath(doc),
      { wrapper, initialProps: {} },
    );
    await waitFor(() => expect(fetchWorkspaces).toHaveBeenCalled());
    // Give the settled workspace query a render to (wrongly) show through.
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current).toBeNull();

    rerender({ doc: { workspaceId: "w2", folderId: "f1" } });
    await waitFor(() =>
      expect(result.current).toBe("/w/second/documents?folder=f1"),
    );
  });
});
