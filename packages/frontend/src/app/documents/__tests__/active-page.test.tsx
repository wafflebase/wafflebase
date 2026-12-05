/**
 * Active now (#1220): one workspace-wide list of the documents teammates
 * have open, so finding them does not mean opening folders one by one. The
 * server does the "not just me" filtering; these pin what the page renders
 * for what it gets back — the folder path, the avatars, and a title link
 * that a modifier-click can take to a new tab.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("@/api/auth", () => ({
  isAuthExpiredError: () => false,
  fetchWithAuth: vi.fn(),
}));
// Only the network call is stubbed: `activeDocumentsKey` and
// `ACTIVE_REFRESH_MS` are the real ones, so the key and cadence this page
// shares with the sidebar badge are the ones under test.
vi.mock("@/api/workspaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workspaces")>()),
  fetchActiveDocuments: vi.fn(),
}));
vi.mock("@/api/folders", () => ({ fetchFolders: vi.fn() }));

import { fetchActiveDocuments } from "@/api/workspaces";
import { fetchFolders } from "@/api/folders";
import type { Document, Folder } from "@/types/documents";
import ActivePage from "@/app/documents/active-page";

function doc(over: Partial<Document>): Document {
  return {
    id: "d1",
    title: "Roadmap",
    type: "doc",
    workspaceId: "ws-1",
    createdAt: "2026-12-01T00:00:00.000Z",
    editors: [{ username: "Ada", email: "ada@acme.test" }],
    ...over,
  } as Document;
}

const FOLDERS: Folder[] = [
  { id: "f1", name: "Team", parentId: null, authorID: 1, createdAt: "" },
  { id: "f2", name: "Q4", parentId: "f1", authorID: 1, createdAt: "" },
];

function renderPage() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <TooltipProvider>
        <MemoryRouter initialEntries={["/w/team/active"]}>
          <Routes>
            <Route path="/w/:workspaceId/active" element={<ActivePage />} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("ActivePage", () => {
  beforeEach(() => {
    vi.mocked(fetchActiveDocuments).mockReset();
    vi.mocked(fetchFolders).mockResolvedValue(FOLDERS);
  });

  it("says nobody else is in a document when the list is empty", async () => {
    vi.mocked(fetchActiveDocuments).mockResolvedValue([]);
    renderPage();
    expect(
      await screen.findByText("No one else is in a document right now."),
    ).toBeTruthy();
    expect(fetchActiveDocuments).toHaveBeenCalledWith("team");
    // Nothing to label, so no lone header row over the empty state.
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("links each document and says which folder it lives in", async () => {
    vi.mocked(fetchActiveDocuments).mockResolvedValue([
      doc({ id: "d1", title: "Roadmap", folderId: "f2" }),
      doc({ id: "d2", title: "Budget", type: "sheet", folderId: null }),
    ]);
    renderPage();

    const roadmap = await screen.findByRole("link", { name: "Roadmap" });
    expect(roadmap.getAttribute("href")).toBe("/d/d1");
    expect(
      screen.getByRole("link", { name: "Budget" }).getAttribute("href"),
    ).toBe("/s/d2");

    const rows = screen.getAllByRole("row");
    // The nested folder reads as its whole chain, so two folders sharing a
    // leaf name stay apart; the root says "Documents".
    expect(within(rows[1]).getByText("Team / Q4")).toBeTruthy();
    expect(within(rows[2]).getByText("Documents")).toBeTruthy();
  });

  it("does not claim the root for a folder it cannot resolve", async () => {
    vi.mocked(fetchActiveDocuments).mockResolvedValue([
      doc({ id: "d1", title: "Roadmap", folderId: "gone" }),
    ]);
    renderPage();
    const rows = await screen.findAllByRole("row");
    expect(within(rows[1]).getByText("—")).toBeTruthy();
    expect(within(rows[1]).queryByText("Documents")).toBeNull();
  });

  it("shows who is in each document", async () => {
    vi.mocked(fetchActiveDocuments).mockResolvedValue([
      doc({
        editors: [
          { username: "Ada", email: "ada@acme.test" },
          { username: "Grace", email: "grace@acme.test" },
        ],
      }),
    ]);
    renderPage();
    await screen.findByRole("link", { name: "Roadmap" });
    // The stack is the documents list's own `DocumentPresenceAvatars`: no
    // photos in a test, so each editor shows as their initial, and the full
    // name waits in a tooltip until hover.
    expect(screen.getByText("A")).toBeTruthy();
    expect(screen.getByText("G")).toBeTruthy();
  });
});
