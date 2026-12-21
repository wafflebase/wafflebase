import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  type NavigateFunction,
} from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentSearchResult } from "@/api/workspaces";
import {
  searchOpenedOverPage,
  useActionsSource,
} from "@/components/quick-switcher/sources/actions-source";
import type { SwitcherContext } from "@/components/quick-switcher/types";
import type { Document } from "@/types/documents";

const searchSpy = vi.fn<(w: string, params: { q: string }) => Promise<DocumentSearchResult>>();

vi.mock("@/api/chat", () => ({ CHAT_SEARCH_MIN: 2 }));
vi.mock("@/api/workspaces", () => ({
  fetchRecentWorkspaceDocuments: () => Promise.resolve([]),
  searchWorkspaceDocuments: (w: string, params: { q: string }) =>
    searchSpy(w, params),
}));

const docs = (n: number) =>
  Array.from(
    { length: n },
    (_, i) =>
      ({
        id: `d${i}`,
        title: `Plan ${i}`,
        type: "doc",
        description: "",
        createdAt: "2026-12-01T00:00:00Z",
        workspaceId: "w1",
      }) satisfies Document,
  );

const ctx = (over: Partial<SwitcherContext> = {}): SwitcherContext => ({
  workspaceId: "w1",
  workspaceRef: "team",
  query: "",
  open: true,
  activeChannelId: null,
  chatEnabled: true,
  ...over,
});

function setup(initial: SwitcherContext, url = "/w/team/home") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const location = {
    current: "/w/team/home",
    entries: 0,
    state: undefined as unknown,
    navigate: undefined as NavigateFunction | undefined,
  };
  function Probe() {
    const l = useLocation();
    location.navigate = useNavigate();
    location.current = l.pathname + l.search;
    location.state = l.state;
    return null;
  }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route
            path="*"
            element={
              <>
                <Probe />
                {children}
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const hook = renderHook((props: SwitcherContext) => useActionsSource(props), {
    wrapper,
    initialProps: initial,
  });
  return { ...hook, location };
}

const keys = (rows: { key: string }[]) => rows.map((r) => r.key);

describe("useActionsSource", () => {
  beforeEach(() => {
    searchSpy.mockReset();
    searchSpy.mockResolvedValue({ documents: docs(3), hasMore: false });
  });

  it("offers nothing with nothing typed", () => {
    const { result } = setup(ctx());
    expect(result.current.id).toBe("actions");
    expect(result.current.heading).toBeUndefined();
    expect(result.current.rows).toEqual([]);
  });

  it("offers message search from the chat search minimum", async () => {
    const { result, rerender } = setup(ctx({ query: "a" }));
    expect(result.current.rows).toEqual([]);
    rerender(ctx({ query: " ab " }));
    expect(keys(result.current.rows)).toEqual(["action-search-messages"]);
    expect(result.current.rows[0]).toMatchObject({
      label: "Search messages for “ab”",
      muted: true,
    });
  });

  it("offers no message search where the workspace has chat off", () => {
    const { result } = setup(ctx({ query: "ab", chatEnabled: false }));
    expect(keys(result.current.rows)).not.toContain("action-search-messages");
  });

  it("offers all documents only when the section holds hits back", async () => {
    const { result } = setup(ctx({ query: "plan" }));
    await waitFor(() => expect(searchSpy).toHaveBeenCalled());
    // Three hits all fit in the section.
    await new Promise((r) => setTimeout(r, 50));
    expect(keys(result.current.rows)).toEqual(["action-search-messages"]);
  });

  it("puts all documents first when more than six matched", async () => {
    searchSpy.mockResolvedValue({ documents: docs(7), hasMore: false });
    const { result } = setup(ctx({ query: "plan" }));
    await waitFor(() =>
      expect(keys(result.current.rows)).toEqual([
        "action-all-documents",
        "action-search-messages",
      ]),
    );
    expect(result.current.rows[0]).toMatchObject({
      label: "Show all matching documents",
      muted: true,
    });
  });

  it("offers all documents when the server has more", async () => {
    searchSpy.mockResolvedValue({ documents: docs(2), hasMore: true });
    const { result } = setup(ctx({ query: "p" }));
    await waitFor(() =>
      expect(keys(result.current.rows)).toEqual(["action-all-documents"]),
    );
  });

  it("opens the documents list searching for the query", async () => {
    searchSpy.mockResolvedValue({ documents: docs(2), hasMore: true });
    const { result, location } = setup(ctx({ query: "q&a plan" }));
    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    act(() => result.current.rows[0].onPick());
    expect(location.current).toBe("/w/team/documents?q=q%26a+plan");
  });

  it("searches messages behind the open channel", () => {
    const { result, location } = setup(
      ctx({ query: "hi there", activeChannelId: "c1" }),
    );
    act(() => result.current.rows.at(-1)!.onPick());
    expect(location.current).toBe("/w/team/chat/c1?search=hi%20there");
  });

  it("searches messages from the chat landing off a chat route", () => {
    const { result, location } = setup(ctx({ query: "hi" }));
    act(() => result.current.rows.at(-1)!.onPick());
    expect(location.current).toBe("/w/team/chat?search=hi");
    // Not over the page it left, so closing must not step Back out of chat.
    expect(searchOpenedOverPage(location.state)).toBe(false);
  });

  it("marks a search pushed over its own channel, for closing by Back", () => {
    const { result, location } = setup(
      ctx({ query: "hi", activeChannelId: "c1" }),
      "/w/team/chat/c1",
    );
    act(() => result.current.rows.at(-1)!.onPick());
    expect(location.current).toBe("/w/team/chat/c1?search=hi");
    expect(searchOpenedOverPage(location.state)).toBe(true);
  });

  it("replaces results already up over the channel, keeping close by Back", () => {
    const { result, rerender, location } = setup(
      ctx({ query: "plan", activeChannelId: "c1" }),
      "/w/team/chat/c1",
    );
    act(() => result.current.rows.at(-1)!.onPick());
    expect(location.current).toBe("/w/team/chat/c1?search=plan");

    rerender(ctx({ query: "budget", activeChannelId: "c1" }));
    act(() => result.current.rows.at(-1)!.onPick());
    expect(location.current).toBe("/w/team/chat/c1?search=budget");
    // Still over the channel: closing steps Back to it, past no old search.
    expect(searchOpenedOverPage(location.state)).toBe(true);
    act(() => location.navigate!(-1));
    expect(location.current).toBe("/w/team/chat/c1");
  });

  it("replaces results opened by a link, which close in place", () => {
    const { result, location } = setup(
      ctx({ query: "budget", activeChannelId: "c1" }),
      "/w/team/chat/c1?search=plan",
    );
    act(() => result.current.rows.at(-1)!.onPick());
    expect(location.current).toBe("/w/team/chat/c1?search=budget");
    expect(searchOpenedOverPage(location.state)).toBe(false);
  });
});
