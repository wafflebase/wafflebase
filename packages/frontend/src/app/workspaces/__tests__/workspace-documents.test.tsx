import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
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
// The page's own logic is the subject; the list is a stand-in.
vi.mock("@/app/documents/document-list", () => ({
  DocumentList: () => <div data-testid="document-list" />,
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
