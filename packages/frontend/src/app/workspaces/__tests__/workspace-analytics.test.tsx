import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import WorkspaceAnalytics from "@/app/workspaces/workspace-analytics";
import { OverviewTab } from "@/app/analytics/overview-tab";
import { fetchMe } from "@/api/auth";
import { HttpError } from "@/api/http-error";
import {
  fetchWorkspace,
  fetchWorkspaces,
  getWorkspaceAnalytics,
  type WorkspaceAnalytics as WorkspaceAnalyticsData,
  type WorkspaceDetail,
} from "@/api/workspaces";
import { fetchFolders } from "@/api/folders";
import {
  getWorkspaceContent,
  getWorkspaceRealtime,
  getWorkspaceSharing,
  RECENTLY_EDITED_LIMIT,
  workspaceRealtimeKey,
  type WorkspaceRealtime,
} from "@/api/workspace-insights";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("@/api/workspaces", () => ({
  getWorkspaceAnalytics: vi.fn(),
  fetchWorkspaces: vi.fn(),
  fetchWorkspace: vi.fn(),
}));
vi.mock("@/api/workspace-insights", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workspace-insights")>()),
  getWorkspaceRealtime: vi.fn(),
  getWorkspaceContent: vi.fn(),
  getWorkspaceSharing: vi.fn(),
}));
vi.mock("@/api/folders", () => ({ fetchFolders: vi.fn() }));
vi.mock("@/api/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/auth")>()),
  fetchMe: vi.fn(),
}));

const ME = 1;

const OVERVIEW: WorkspaceAnalyticsData = {
  enabled: true,
  totalViews: 9,
  uniqueVisitors: 4,
  viewsByDay: [],
  byDocument: [
    {
      documentId: "d1",
      title: "Mine",
      views: 7,
      uniqueVisitors: 3,
      canManage: true,
    },
    {
      documentId: "d2",
      title: "Theirs",
      views: 2,
      uniqueVisitors: 1,
      canManage: false,
    },
  ],
  bySource: {
    members: { views: 6, uniqueVisitors: 2 },
    shareLinks: { views: 3, uniqueVisitors: 2 },
  },
  viewsByDayBySource: [
    { date: "2026-12-01", members: 2, shareLinks: 1 },
    { date: "2026-12-03", members: 4, shareLinks: 2 },
  ],
  audience: {
    signedIn: 1,
    anonymous: 2,
    byBrowser: [{ key: "Firefox", views: 3 }],
  },
  byDocType: [{ key: "doc", views: 9 }],
};

const REALTIME: WorkspaceRealtime = {
  generatedAt: "2026-12-10T00:00:00Z",
  othersOnline: 5,
  documents: [
    {
      id: "d1",
      type: "doc",
      title: "Roadmap",
      folderId: "f2",
      userIds: [2, 3, 4, 5],
    },
    { id: "d2", type: "sheet", title: "Budget", folderId: null, userIds: [2] },
    {
      id: "d3",
      type: "slides",
      title: "Pitch",
      folderId: "gone",
      userIds: [3],
    },
  ],
  othersElsewhere: 1,
  recentlyEdited: [
    {
      id: "d4",
      type: "note",
      title: "Minutes",
      folderId: null,
      updatedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    },
  ],
  shareViewersNow: null,
};

function workspaceDetail(myRole: string): WorkspaceDetail {
  const member = (id: number, username: string, role = "member") => ({
    id: `m${id}`,
    role,
    joinedAt: "2026-01-01",
    user: { id, username, email: `${username}@example.com` },
  });
  return {
    id: "ws-1",
    name: "Acme",
    slug: "acme",
    createdAt: "2026-01-01",
    chatEnabled: false,
    members: [
      member(ME, "me", myRole),
      member(2, "Alice"),
      member(3, "Bob"),
      member(4, "Carol"),
      member(5, "Dan"),
    ],
  };
}

/** The current URL's search string, so tab switches can be asserted. */
function LocationProbe() {
  const { search } = useLocation();
  return <output data-testid="search">{search}</output>;
}

function renderPage(
  path = "/w/acme/analytics",
  {
    myRole = "owner",
    overview = OVERVIEW,
    realtime = REALTIME,
    failing = [],
    overviewError,
  }: {
    myRole?: string;
    overview?: WorkspaceAnalyticsData;
    overviewError?: Error;
    realtime?: WorkspaceRealtime;
    failing?: ("workspaces" | "me")[];
  } = {},
) {
  if (overviewError) {
    vi.mocked(getWorkspaceAnalytics).mockRejectedValue(overviewError);
  } else {
    vi.mocked(getWorkspaceAnalytics).mockResolvedValue(overview);
  }
  vi.mocked(fetchWorkspaces).mockResolvedValue([
    { id: "ws-1", name: "Acme", slug: "acme", createdAt: "2026-01-01", chatEnabled: false },
  ]);
  vi.mocked(fetchWorkspace).mockResolvedValue(workspaceDetail(myRole));
  vi.mocked(fetchMe).mockResolvedValue({ id: ME } as Awaited<
    ReturnType<typeof fetchMe>
  >);
  vi.mocked(fetchFolders).mockResolvedValue([
    { id: "f1", name: "Design", parentId: null },
    { id: "f2", name: "Specs", parentId: "f1" },
  ] as Awaited<ReturnType<typeof fetchFolders>>);
  vi.mocked(getWorkspaceRealtime).mockResolvedValue(realtime);
  vi.mocked(getWorkspaceContent).mockResolvedValue({
    totalDocuments: 12,
    storageBytes: 2048,
    byType: [{ type: "sheet", count: 12 }],
    createdByDay: [],
    createdInRange: 3,
    editedInRange: 5,
    stale: [],
    mostDiscussed: [],
  });
  vi.mocked(getWorkspaceSharing).mockResolvedValue({
    totalLinks: 0,
    byRole: [],
    neverExpiring: 0,
    expiringSoon: 0,
    links: [],
  });
  if (failing.includes("workspaces")) {
    vi.mocked(fetchWorkspaces).mockRejectedValue(new Error("down"));
  }
  if (failing.includes("me")) {
    vi.mocked(fetchMe).mockRejectedValue(new Error("down"));
  }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route
              path="/w/:workspaceId/analytics"
              element={
                <>
                  <WorkspaceAnalytics />
                  <LocationProbe />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

/** The `<tr>` / `<li>` holding the given document, anchored by its title. */
function row(title: string, tag = "tr"): HTMLElement {
  const el = screen.getByText(title).closest(tag);
  if (!el) throw new Error(`No row for ${title}`);
  return el as HTMLElement;
}

describe("WorkspaceAnalytics tabs", () => {
  beforeEach(() => vi.clearAllMocks());

  it("opens Overview by default and the tab named in ?tab", async () => {
    renderPage("/w/acme/analytics?tab=content");
    expect(
      await screen.findByText("All documents", undefined, { timeout: 3000 }),
    ).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Content" }).dataset.state).toBe(
      "active",
    );
    expect(getWorkspaceAnalytics).not.toHaveBeenCalled();
  });

  it("writes the chosen tab into the URL", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Mine");

    await user.click(screen.getByRole("tab", { name: "Realtime" }));
    expect(await screen.findByText("Roadmap")).toBeTruthy();
    expect(screen.getByTestId("search").textContent).toBe("?tab=realtime");

    await user.click(screen.getByRole("tab", { name: "Overview" }));
    await screen.findByText("Mine");
    expect(screen.getByTestId("search").textContent).toBe("");
  });

  it("shows Sharing to an owner", async () => {
    renderPage("/w/acme/analytics?tab=sharing");
    expect(await screen.findByText("No share links yet.")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Sharing" })).toBeTruthy();
  });

  it("hides Sharing from a member, and a Sharing link opens Overview", async () => {
    renderPage("/w/acme/analytics?tab=sharing", { myRole: "member" });
    expect(await screen.findByText("Mine")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Sharing" })).toBeNull();
    expect(getWorkspaceSharing).not.toHaveBeenCalled();
  });

  // react-query leaves `data` undefined on error as well as while pending,
  // so keying on it would spin forever.
  it("shows an error with a retry, not a spinner, when the workspace list fails", async () => {
    renderPage("/w/acme/analytics?tab=realtime", {
      failing: ["workspaces", "me"],
    });
    expect(
      await screen.findByText("Couldn't find this workspace."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(getWorkspaceRealtime).not.toHaveBeenCalled();
  });

  it("says the workspace is gone when the slug matches none of the caller's", async () => {
    renderPage("/w/elsewhere/analytics?tab=realtime");
    expect(
      await screen.findByText(
        "This workspace doesn't exist, or you no longer have access to it.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("drops a Sharing link to Overview when the caller can't be loaded", async () => {
    renderPage("/w/acme/analytics?tab=sharing", { failing: ["me"] });
    expect(await screen.findByText("Mine")).toBeTruthy();
    expect(getWorkspaceSharing).not.toHaveBeenCalled();
  });
});

describe("WorkspaceAnalytics Overview", () => {
  beforeEach(() => vi.clearAllMocks());

  // The detail dashboard is manager-gated while this ranking is
  // member-gated, so linking a row the caller cannot manage sends them into
  // a 403 (issue #732).
  it("links only the rows the caller can manage", async () => {
    renderPage();
    await screen.findByText("Mine");

    const mine = within(row("Mine")).getByRole("link", {
      name: "View analytics for Mine",
    });
    expect(mine.getAttribute("href")).toBe("/w/acme/analytics/d1");
    expect(within(row("Theirs")).queryByRole("link")).toBeNull();
  });

  it("names an untitled document Untitled, not by its id", async () => {
    renderPage("/w/acme/analytics", {
      overview: {
        ...OVERVIEW,
        byDocument: [{ ...OVERVIEW.byDocument[0], title: "" }],
      },
    });
    expect(await screen.findByText("Untitled")).toBeTruthy();
    expect(screen.queryByText("d1")).toBeNull();
    expect(
      screen.getByRole("link", { name: "View analytics for Untitled" }),
    ).toBeTruthy();
  });

  it("splits views by source, type and audience", async () => {
    renderPage();
    await screen.findByText("Mine");

    expect(screen.getByText("Member views").previousSibling?.textContent).toBe(
      "6",
    );
    expect(
      screen.getByText("Share link views").previousSibling?.textContent,
    ).toBe("3");
    expect(within(row("Docs")).getByText("9")).toBeTruthy();
    expect(screen.getByText("Signed in").nextSibling?.textContent).toBe("1");
    expect(screen.getByText("Anonymous").nextSibling?.textContent).toBe("2");
    expect(within(row("Firefox", "li")).getByText("3")).toBeTruthy();
  });

  it("keeps the not-enabled message for Overview only", async () => {
    const user = userEvent.setup();
    renderPage("/w/acme/analytics", {
      overview: { ...OVERVIEW, enabled: false },
    });
    expect(await screen.findByText(/aren't set up on this server/)).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Content" }));
    expect(await screen.findByText("All documents")).toBeTruthy();
    expect(screen.queryByText(/aren't set up on this server/)).toBeNull();
  });

  it("keeps the last data with a retry when a refresh fails", async () => {
    const user = userEvent.setup();
    const { client } = renderPage();
    await screen.findByText("Mine");

    vi.mocked(getWorkspaceAnalytics).mockRejectedValue(new Error("down"));
    await act(async () => {
      await client.refetchQueries({
        queryKey: ["workspaces", "acme", "analytics"],
      });
    });

    expect(
      await screen.findByText(
        "Couldn't refresh. Showing the last loaded data.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Mine")).toBeTruthy();
    expect(screen.queryByText("Couldn't load view analytics.")).toBeNull();

    // A successful retry clears the note.
    vi.mocked(getWorkspaceAnalytics).mockResolvedValue(OVERVIEW);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(
        screen.queryByText("Couldn't refresh. Showing the last loaded data."),
      ).toBeNull(),
    );
    expect(screen.getByText("Mine")).toBeTruthy();
  });

  it("marks the old range busy while a new range loads", async () => {
    vi.mocked(getWorkspaceAnalytics).mockResolvedValue(OVERVIEW);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const tree = (preset: "30" | "90") => (
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <OverviewTab
            workspaceParam="acme"
            preset={preset}
            onPresetChange={() => {}}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const view = render(tree("30"));
    await screen.findByText("Mine");
    const busy = () =>
      screen
        .getByText("Mine")
        .closest("[aria-busy]")
        ?.getAttribute("aria-busy");
    expect(busy()).toBe("false");

    // The next range never answers, so the previous one stays on screen.
    vi.mocked(getWorkspaceAnalytics).mockReturnValue(new Promise(() => {}));
    view.rerender(tree("90"));

    await waitFor(() => expect(busy()).toBe("true"));
    expect(
      screen
        .getByRole("combobox", { name: "Date range" })
        .closest("[aria-busy]"),
    ).toBeNull();
  });

  it("says the workspace is gone when Overview answers 404", async () => {
    renderPage("/w/acme/analytics", {
      overviewError: new HttpError("Not found", 404),
    });
    expect(
      await screen.findByText(
        "This workspace doesn't exist, or you no longer have access to it.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});

describe("WorkspaceAnalytics Realtime", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists documents with a link, folder path and the people in them", async () => {
    renderPage("/w/acme/analytics?tab=realtime");
    await screen.findByText("Roadmap");

    const roadmap = row("Roadmap", "li");
    expect(
      within(roadmap)
        .getByRole("link", { name: "Roadmap" })
        .getAttribute("href"),
    ).toBe("/d/d1");
    // The folder list may answer after the realtime snapshot.
    await waitFor(() =>
      expect(within(roadmap).getByText("Home / Design / Specs")).toBeTruthy(),
    );
    expect(
      within(roadmap).getByRole("group", { name: "Alice, Bob, Carol, Dan" })
        .textContent,
    ).toContain("+1");

    const budget = row("Budget", "li");
    expect(
      within(budget).getByRole("link", { name: "Budget" }).getAttribute("href"),
    ).toBe("/s/d2");
    expect(within(budget).getByText("Home")).toBeTruthy();

    // A folder this list does not know reads as a dash, not a wrong path.
    expect(within(row("Pitch", "li")).getByText("—")).toBeTruthy();

    expect(row("Minutes", "li").textContent).toMatch(/minutes ago/);
    expect(screen.getByText("In a document").previousSibling?.textContent).toBe(
      "4",
    );
    // People on another workspace's document, or hiding theirs.
    expect(
      screen.getByText("Elsewhere or hidden").previousSibling?.textContent,
    ).toBe("1");
    // No warehouse: no share-viewer tile rather than a zero.
    expect(screen.queryByText("Share link viewers")).toBeNull();
    // The server leaves the viewer out; nothing here adds them back.
    expect(screen.queryByText("me")).toBeNull();
  });

  it("queries by the resolved workspace id, not the URL slug", async () => {
    renderPage("/w/acme/analytics?tab=realtime");
    await screen.findByText("Roadmap");
    expect(getWorkspaceRealtime).toHaveBeenCalledWith("ws-1");
  });

  it("says when no one else is in a document", async () => {
    renderPage("/w/acme/analytics?tab=realtime", {
      realtime: {
        ...REALTIME,
        documents: [],
        recentlyEdited: [],
        shareViewersNow: 2,
      },
    });
    expect(
      await screen.findByText(
        "No one has a document in this workspace open right now.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("Share link viewers").previousSibling?.textContent,
    ).toBe("2");
  });

  it("keeps the last snapshot on screen when a refresh fails", async () => {
    const { client } = renderPage("/w/acme/analytics?tab=realtime", {
      realtime: {
        ...REALTIME,
        generatedAt: new Date(Date.now() - 2 * 60_000).toISOString(),
      },
    });
    await screen.findByText("Roadmap");

    vi.mocked(getWorkspaceRealtime).mockRejectedValue(new Error("down"));
    await act(async () => {
      await client.refetchQueries({ queryKey: workspaceRealtimeKey("ws-1") });
    });

    expect(
      await screen.findByText("Couldn't refresh. Showing data from 2 minutes ago."),
    ).toBeTruthy();
    expect(screen.getByText("Roadmap")).toBeTruthy();
    expect(screen.queryByText("Couldn't load who's online.")).toBeNull();
  });

  it("replaces the tab with a retry when the first load fails", async () => {
    renderPage("/w/acme/analytics?tab=realtime");
    vi.mocked(getWorkspaceRealtime).mockRejectedValue(new Error("down"));
    expect(
      await screen.findByText("Couldn't load who's online."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("says when the recently edited list is at the server's cap", async () => {
    renderPage("/w/acme/analytics?tab=realtime", {
      realtime: {
        ...REALTIME,
        recentlyEdited: Array.from({ length: RECENTLY_EDITED_LIMIT }, (_, i) => ({
          id: `e${i}`,
          type: "doc",
          title: `Edited ${i}`,
          folderId: null,
          updatedAt: new Date(Date.now() - i * 60_000).toISOString(),
        })),
      },
    });
    expect(
      await screen.findByText("Showing the 20 most recent."),
    ).toBeTruthy();
  });
});
