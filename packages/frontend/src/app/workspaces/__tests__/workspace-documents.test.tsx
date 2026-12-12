import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("@/api/workspaces", () => ({
  fetchWorkspaces: () =>
    Promise.resolve([
      { id: "ws-1", name: "Acme", slug: "acme", createdAt: "2026-01-01" },
    ]),
  fetchWorkspaceDocuments: () => Promise.resolve([]),
}));
vi.mock("@/api/folders", () => ({
  fetchFolders: () => Promise.resolve([]),
}));
// The page's own logic is the subject; the list is a stand-in that keeps
// the props it was last rendered with.
type ListProps = {
  pageIndex?: number;
  onPageIndexChange?: (pageIndex: number) => void;
  onNavigateFolder?: (id: string | null) => void;
};
const list = vi.hoisted(() => ({ props: null as ListProps | null }));
vi.mock("@/app/documents/document-list", () => ({
  DocumentList: (props: ListProps) => {
    list.props = props;
    return <div data-testid="document-list" />;
  },
}));

import WorkspaceDocuments from "@/app/workspaces/workspace-documents";

function renderAt(url: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route
            path="/w/:workspaceId/documents"
            element={<WorkspaceDocuments />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe("WorkspaceDocuments landing memory", () => {
  it("remembers Documents for the workspace home, by workspace id", async () => {
    renderAt("/w/acme/documents");
    await waitFor(() =>
      expect(
        window.localStorage.getItem("wafflebase:workspace-section:ws-1"),
      ).toBe("documents"),
    );
    expect(
      window.localStorage.getItem("wafflebase:workspace-section:acme"),
    ).toBeNull();
  });
});

describe("WorkspaceDocuments list page", () => {
  it("keeps the page in the URL, and a new folder starts on page 1", async () => {
    renderAt("/w/acme/documents?folder=f1&page=3");
    await waitFor(() => expect(list.props?.pageIndex).toBe(2));

    act(() => list.props!.onPageIndexChange!(0));
    expect(list.props!.pageIndex).toBe(0);
    act(() => list.props!.onPageIndexChange!(4));
    expect(list.props!.pageIndex).toBe(4);

    // The new folder loads behind a skeleton, then the list comes back.
    const { onNavigateFolder } = list.props!;
    list.props = null;
    act(() => onNavigateFolder!("f2"));
    await waitFor(() => expect(list.props?.pageIndex).toBe(0));
  });
});
