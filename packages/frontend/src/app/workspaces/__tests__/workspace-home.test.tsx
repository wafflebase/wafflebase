import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";

vi.mock("@/api/workspaces", () => ({
  fetchWorkspaces: vi.fn(),
}));

import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import WorkspaceHome from "@/app/workspaces/workspace-home";
import { writeLastSection } from "@/app/workspaces/last-section";

const ACME: Workspace = {
  id: "ws-1",
  name: "Acme",
  slug: "acme",
  createdAt: "2026-01-01T00:00:00.000Z",
  chatEnabled: true,
};

/** Shows where the redirect landed, with a Back button. */
function Landed() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <p data-testid="landed">{location.pathname + location.search}</p>
      <button onClick={() => navigate(-1)}>Back</button>
    </>
  );
}

function renderAt(url: string, cached?: Workspace[]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  if (cached) client.setQueryData(["workspaces"], cached);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/before", url]} initialIndex={1}>
        <Routes>
          <Route path="/w/:workspaceId" element={<WorkspaceHome />} />
          <Route path="/w/:workspaceId/documents" element={<Landed />} />
          <Route path="/w/:workspaceId/chat/:channelId?" element={<Landed />} />
          <Route path="/before" element={<p>before</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(fetchWorkspaces).mockResolvedValue([ACME]);
});

afterEach(() => {
  cleanup();
  vi.mocked(fetchWorkspaces).mockReset();
});

describe("WorkspaceHome", () => {
  it("opens Documents in a workspace that has not turned chat on", async () => {
    vi.mocked(fetchWorkspaces).mockResolvedValue([
      { ...ACME, chatEnabled: false },
    ]);
    writeLastSection("ws-1", "chat");
    renderAt("/w/acme");
    expect((await screen.findByTestId("landed")).textContent).toBe(
      "/w/acme/documents",
    );
  });

  it("opens Chat for someone new to the workspace", async () => {
    renderAt("/w/acme");
    expect((await screen.findByTestId("landed")).textContent).toBe(
      "/w/acme/chat",
    );
  });

  it("returns to Documents when that is where the person last worked", async () => {
    writeLastSection("ws-1", "documents");
    renderAt("/w/acme");
    expect((await screen.findByTestId("landed")).textContent).toBe(
      "/w/acme/documents",
    );
  });

  it("reads the memory by workspace id and keeps the id the URL used", async () => {
    writeLastSection("ws-1", "documents");
    renderAt("/w/ws-1");
    expect((await screen.findByTestId("landed")).textContent).toBe(
      "/w/ws-1/documents",
    );
  });

  it("forwards an old folder link to the documents list, query kept", async () => {
    renderAt("/w/acme?folder=f1&sort=name");
    expect((await screen.findByTestId("landed")).textContent).toBe(
      "/w/acme/documents?folder=f1&sort=name",
    );
  });

  it("replaces itself, so Back skips the home", async () => {
    renderAt("/w/acme");
    await screen.findByTestId("landed");
    fireEvent.click(screen.getByText("Back"));
    expect(await screen.findByText("before")).toBeTruthy();
  });

  // Creating a workspace (or accepting an invite) navigates to its home
  // while the cached list still predates it; the refetch is what knows it.
  it("waits for the refetch before deciding a new workspace is unknown", async () => {
    const fresh: Workspace = { ...ACME, id: "ws-2", name: "New", slug: "new" };
    vi.mocked(fetchWorkspaces).mockResolvedValue([ACME, fresh]);
    renderAt("/w/new", [ACME]);
    expect((await screen.findByTestId("landed")).textContent).toBe(
      "/w/new/chat",
    );
  });

  it("sends a workspace it cannot resolve to the documents list", async () => {
    renderAt("/w/gone");
    // The list is where a missing workspace says so.
    expect((await screen.findByTestId("landed")).textContent).toBe(
      "/w/gone/documents",
    );
  });
});
