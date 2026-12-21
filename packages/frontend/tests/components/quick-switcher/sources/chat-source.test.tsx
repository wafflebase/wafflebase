import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelSummary } from "@/api/chat";
import { useChatSource } from "@/components/quick-switcher/sources/chat-source";
import type { SwitcherContext } from "@/components/quick-switcher/types";

const fetchChannelsSpy = vi.fn<(w: string) => Promise<ChannelSummary[]>>();
const openDmSpy = vi.fn<(w: string, ids: number[]) => Promise<ChannelSummary>>();
const toastError = vi.fn();

vi.mock("@/api/chat", () => ({
  CHAT_SEARCH_MIN: 2,
  fetchChannels: (w: string) => fetchChannelsSpy(w),
  openDm: (w: string, ids: number[]) => openDmSpy(w, ids),
}));
vi.mock("@/api/auth", () => ({
  fetchMe: () => Promise.resolve({ id: 1, username: "me" }),
}));
vi.mock("@/api/workspaces", () => ({
  fetchWorkspace: () =>
    Promise.resolve({
      id: "w1",
      members: [
        { role: "owner", user: { id: 1, username: "me", photo: null } },
        { role: "member", user: { id: 2, username: "minji", photo: null } },
        { role: "member", user: { id: 3, username: "mina", photo: null } },
      ],
    }),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    error: (...args: unknown[]) => toastError(...args),
  }),
}));
// Presence has its own tests; here it only has to show where it goes.
vi.mock("@/components/chat/presence-mark", () => ({
  PresenceMark: ({ userId }: { userId: number }) => (
    <span data-testid={`presence-${userId}`} />
  ),
  PresenceText: () => null,
}));

const channel = (id: string, over: Partial<ChannelSummary> = {}) =>
  ({
    id,
    kind: "public",
    name: id,
    topic: null,
    archived: false,
    isDefault: false,
    isMember: true,
    canManage: false,
    members: [],
    lastSeq: 0,
    lastReadSeq: 0,
    unreadCount: 0,
    mentionCount: 0,
    lastMessageAt: null,
    ...over,
  }) satisfies ChannelSummary;

const ctx = (over: Partial<SwitcherContext> = {}): SwitcherContext => ({
  workspaceId: "w1",
  workspaceRef: "team",
  query: "",
  open: true,
  activeChannelId: null,
  chatEnabled: true,
  ...over,
});

function setup(initial: SwitcherContext, path = "/w/team/home") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const location = { current: path };
  function Probe() {
    const l = useLocation();
    location.current = l.pathname + l.search;
    return null;
  }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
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
  const hook = renderHook((props: SwitcherContext) => useChatSource(props), {
    wrapper,
    initialProps: initial,
  });
  return { ...hook, location };
}

describe("useChatSource", () => {
  beforeEach(() => {
    fetchChannelsSpy.mockReset();
    openDmSpy.mockReset();
    toastError.mockReset();
    window.localStorage.clear();
  });

  it("fetches nothing while closed", () => {
    const { result } = setup(ctx({ open: false }));
    expect(fetchChannelsSpy).not.toHaveBeenCalled();
    expect(result.current.rows).toEqual([]);
    expect(result.current.loading).toBe(false);
  });

  it("fetches nothing where the workspace has chat off", () => {
    const { result } = setup(ctx({ chatEnabled: false }));
    expect(fetchChannelsSpy).not.toHaveBeenCalled();
    expect(result.current.rows).toEqual([]);
    expect(result.current.loading).toBe(false);
  });

  it("is loading until the channels arrive, then lists every one", async () => {
    // More than any cap a section might have: the chat section has none.
    const many = Array.from({ length: 12 }, (_, i) =>
      channel(`c${String(i).padStart(2, "0")}`),
    );
    fetchChannelsSpy.mockResolvedValue(many);
    const { result } = setup(ctx());
    expect(result.current.id).toBe("chat");
    expect(result.current.heading).toBe("Channels & people");
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.rows).toHaveLength(12));
    expect(result.current.loading).toBe(false);
    expect(result.current.rows[0].key).toBe("chat-c00");
  });

  it("reports failed channels with a retry, loading while it asks again", async () => {
    fetchChannelsSpy.mockRejectedValueOnce(new Error("502"));
    let finish: (c: ChannelSummary[]) => void = () => {};
    fetchChannelsSpy.mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve)),
    );
    const { result } = setup(ctx());
    await waitFor(() =>
      expect(result.current.error).toBe("Couldn't load channels."),
    );
    expect(result.current.loading).toBe(false);
    expect(result.current.rows).toEqual([]);
    expect(result.current.onRetry).toBeTypeOf("function");

    act(() => result.current.onRetry!());
    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.error).toBeUndefined();
    expect(fetchChannelsSpy).toHaveBeenCalledTimes(2);

    act(() => finish([channel("general")]));
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeUndefined();
    expect(result.current.onRetry).toBeUndefined();
  });

  it("puts unread first, then recent channels, leaving out the open one", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("alpha"),
      channel("beta"),
      channel("gamma", { unreadCount: 3, lastSeq: 3 }),
    ]);
    window.localStorage.setItem(
      "wafflebase:chat-recent:w1",
      JSON.stringify(["beta"]),
    );
    const { result } = setup(ctx({ activeChannelId: "alpha" }));
    await waitFor(() => expect(result.current.rows).toHaveLength(3));
    expect(result.current.rows.map((r) => r.label)).toEqual([
      "gamma",
      "beta",
      "alpha",
    ]);
  });

  it("offers people without a DM once something is typed", async () => {
    fetchChannelsSpy.mockResolvedValue([channel("minutes")]);
    const { result, rerender } = setup(ctx());
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    rerender(ctx({ query: "min" }));
    await waitFor(() =>
      expect(result.current.rows.map((r) => r.key)).toEqual([
        "chat-minutes",
        "chat-person-2",
        "chat-person-3",
      ]),
    );
  });

  it("opens a channel by navigating to it", async () => {
    fetchChannelsSpy.mockResolvedValue([channel("general")]);
    const { result, location } = setup(ctx());
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    act(() => result.current.rows[0].onPick());
    expect(location.current).toBe("/w/team/chat/general");
  });

  it("keeps an open message search when picked on a chat route", async () => {
    fetchChannelsSpy.mockResolvedValue([channel("general")]);
    const { result, location } = setup(
      ctx({ activeChannelId: "random" }),
      "/w/team/chat/random?search=hello+world&message=m1",
    );
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    act(() => result.current.rows[0].onPick());
    expect(location.current).toBe("/w/team/chat/general?search=hello+world");
  });

  it("ignores a ?search= that is not chat's", async () => {
    fetchChannelsSpy.mockResolvedValue([channel("general")]);
    const { result, location } = setup(ctx(), "/w/team/documents?search=x");
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    act(() => result.current.rows[0].onPick());
    expect(location.current).toBe("/w/team/chat/general");
  });

  it("opens a DM with a person, then goes there", async () => {
    fetchChannelsSpy.mockResolvedValue([]);
    openDmSpy.mockResolvedValue(channel("dm-9", { kind: "dm" }));
    const { result, rerender, location } = setup(ctx());
    rerender(ctx({ query: "minji" }));
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    act(() => result.current.rows[0].onPick());
    await waitFor(() => expect(location.current).toBe("/w/team/chat/dm-9"));
    expect(openDmSpy).toHaveBeenCalledWith("w1", [2]);
  });

  it("says so when the DM cannot be opened", async () => {
    fetchChannelsSpy.mockResolvedValue([]);
    openDmSpy.mockRejectedValue(new Error("boom"));
    const { result, rerender, location } = setup(ctx({ query: "minji" }));
    rerender(ctx({ query: "minji" }));
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    act(() => result.current.rows[0].onPick());
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(location.current).toBe("/w/team/home");
  });

  it("renders a row's unread badge, its description and 'Not joined'", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("loud", { unreadCount: 4, mentionCount: 2, lastSeq: 4 }),
      channel("quiet", { unreadCount: 1, lastSeq: 1 }),
      channel("outside", { isMember: false }),
    ]);
    const { result } = setup(ctx());
    await waitFor(() => expect(result.current.rows).toHaveLength(3));
    const [loud, quiet, outside] = result.current.rows;

    const { unmount } = render(<div data-testid="row">{loud.render()}</div>);
    expect(screen.getByTestId("row")).toHaveTextContent("loud");
    expect(screen.getByText("2")).toHaveAttribute("aria-hidden");
    expect(screen.getByText(/2 unread mentions/)).toHaveClass("sr-only");
    unmount();

    const second = render(<div data-testid="row">{quiet.render()}</div>);
    expect(screen.getByTestId("row").querySelector(".rounded-full")).not.toBeNull();
    second.unmount();

    render(<div data-testid="row">{outside.render()}</div>);
    expect(screen.getByText("Not joined")).toBeInTheDocument();
  });

  it("marks a DM peer's presence on the channel row", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("dm-2", {
        kind: "dm",
        name: null,
        members: [
          { id: 1, username: "me", photo: null },
          { id: 2, username: "minji", photo: null },
        ],
      }),
    ]);
    const { result } = setup(ctx());
    await waitFor(() => expect(result.current.rows[0]?.label).toBe("minji"));
    render(<div>{result.current.rows[0].render()}</div>);
    expect(screen.getByTestId("presence-2")).toBeInTheDocument();
  });
});
