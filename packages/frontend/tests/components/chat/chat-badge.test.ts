import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChannelSummary } from "@/api/chat";
import { chatKeys } from "@/components/chat/chat-cache";
import { ChatStreamHost } from "@/components/chat/chat-stream-host";
import { useChatBadge } from "@/components/chat/use-chat-badge";
import { setPageTitle, setTitleCount } from "@/lib/page-title";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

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
    lastSeq: 9,
    lastReadSeq: 9,
    unreadCount: 0,
    mentionCount: 0,
    lastMessageAt: null,
    ...over,
  }) satisfies ChannelSummary;

const lists: Record<string, ChannelSummary[]> = {
  w1: [
    channel("c1", { mentionCount: 2, unreadCount: 4 }),
    channel("d1", { kind: "dm", unreadCount: 1 }),
  ],
  w2: [channel("d2", { kind: "dm", unreadCount: 3 })],
};

vi.mock("@/api/chat", () => ({
  fetchChannels: (workspaceId: string) => Promise.resolve(lists[workspaceId]),
}));
// Whether w2 has chat on, per test.
let w2Chat = true;
vi.mock("@/api/workspaces", () => ({
  fetchWorkspaces: () =>
    Promise.resolve([
      { id: "w1", name: "One", slug: "one", createdAt: "", chatEnabled: true },
      { id: "w2", name: "Two", slug: "two", createdAt: "", chatEnabled: w2Chat },
    ]),
}));
// The stream and presence are `ChatStreamHost`'s other jobs, not this one's.
vi.mock("@/components/chat/use-chat-stream", () => ({
  useChatStream: () => {},
}));
vi.mock("@/components/chat/use-presence-reporter", () => ({
  usePresenceReporter: () => {},
}));

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

afterEach(() => {
  setTitleCount(0);
  w2Chat = true;
});

describe("useChatBadge", () => {
  it("counts one workspace the way the sidebar badge does", async () => {
    const queryClient = client();
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const { result } = renderHook(() => useChatBadge("w1"), { wrapper });

    await waitFor(() => expect(result.current).toBe(3));
  });

  it("counts nothing without a workspace", () => {
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: client() }, children);
    const { result } = renderHook(() => useChatBadge(undefined), { wrapper });
    expect(result.current).toBe(0);
  });
});

describe("ChatStreamHost's tab count", () => {
  it("puts what needs you in every workspace before any route's title", async () => {
    setPageTitle("Budget — Wafflebase");
    const queryClient = client();
    const { unmount } = render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(ChatStreamHost),
      ),
    );

    await waitFor(() =>
      expect(document.title).toBe("(6) Budget — Wafflebase"),
    );

    // Read elsewhere — the stream patches the cached list.
    act(() => {
      queryClient.setQueryData(chatKeys.channels("w2"), [channel("d2")]);
    });
    await waitFor(() =>
      expect(document.title).toBe("(3) Budget — Wafflebase"),
    );

    // Signed out: no count is left behind.
    unmount();
    expect(document.title).toBe("Budget — Wafflebase");
  });

  it("leaves out workspaces with chat off", async () => {
    w2Chat = false;
    setPageTitle("Budget — Wafflebase");
    const { unmount } = render(
      createElement(
        QueryClientProvider,
        { client: client() },
        createElement(ChatStreamHost),
      ),
    );
    // w1's three alone; w2's three would make it six.
    await waitFor(() =>
      expect(document.title).toBe("(3) Budget — Wafflebase"),
    );
    unmount();
  });
});
