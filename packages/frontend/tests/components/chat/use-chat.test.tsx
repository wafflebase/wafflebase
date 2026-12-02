import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ChatMessageDto } from "@/api/chat";
import {
  useChannelMessages,
  useThreadMessages,
} from "@/components/chat/use-chat";
import {
  useConversationWindow,
  type LandingRequest,
} from "@/components/chat/use-conversation-window";

const PAGE = 50;

const msg = (seq: number): ChatMessageDto => ({
  id: `m${seq}`,
  channelId: "c1",
  seq,
  author: { id: 2, username: "minji", photo: null },
  body: `message ${seq}`,
  threadRootId: seq === 1 ? null : "m1",
  alsoInChannel: false,
  replyCount: 0,
  lastReplyAt: null,
  editedAt: null,
  deleted: false,
  createdAt: "2026-11-20T10:00:00.000Z",
});

/** A root and its replies: seq 1..n. */
const threadOf = (n: number) => Array.from({ length: n }, (_, i) => msg(i + 1));
let thread = threadOf(61);

/**
 * Pages exactly like `ChatMessageService.page`: with `after`, the oldest
 * `PAGE` above it ascending; without, the newest `PAGE` (below `before`).
 */
const fetchMessagesSpy = vi.fn(
  async (
    _w: string,
    _c: string,
    // A channel's first page passes no options.
    opts: { before?: number; after?: number; thread?: string } = {},
  ): Promise<ChatMessageDto[]> => {
    const rows = thread.filter(
      (m) =>
        (opts.after === undefined || m.seq > opts.after) &&
        (opts.before === undefined || m.seq < opts.before),
    );
    return opts.after !== undefined ? rows.slice(0, PAGE) : rows.slice(-PAGE);
  },
);

const fetchContextSpy = vi.fn();

vi.mock("@/api/chat", () => ({
  CHAT_PAGE_SIZE: 50,
  fetchContext: (...args: unknown[]) => fetchContextSpy(...args),
  fetchMessages: (
    w: string,
    c: string,
    o: { before?: number; after?: number; thread?: string },
  ) => fetchMessagesSpy(w, c, o),
}));

vi.mock("@/components/chat/use-chat-stream", () => ({
  catchUpChannel: vi.fn(),
  takePendingCatchUp: vi.fn(),
}));

function renderThread() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
  const hook = renderHook(() => useThreadMessages("w1", "c1", "m1"), {
    wrapper,
  });
  return { ...hook, queryClient };
}

describe("useThreadMessages", () => {
  it("loads every reply of a thread longer than one page", async () => {
    thread = threadOf(61);
    const { result } = renderThread();

    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data?.map((m) => m.seq)).toEqual(
      thread.map((m) => m.seq),
    );
    expect(result.current.hasOlder).toBe(false);
  });

  it("opens a very long thread at its newest replies and reads back on demand", async () => {
    // 600 replies: more than opening reads, which used to keep the oldest
    // 500 and silently drop the newest 100.
    thread = threadOf(601);
    const { result } = renderThread();

    await waitFor(() => expect(result.current.data).toBeDefined());
    const seqs = result.current.data!.map((m) => m.seq);
    expect(seqs.at(-1)).toBe(601);
    expect(seqs).toHaveLength(500);
    expect(result.current.hasOlder).toBe(true);

    // 101 older rows: two full pages and the one holding the root.
    for (let i = 0; i < 3; i++) await act(() => result.current.loadOlder());
    expect(result.current.data!.map((m) => m.seq)).toEqual(
      thread.map((m) => m.seq),
    );
    expect(result.current.hasOlder).toBe(false);
  });

  it("keeps the replies read back through when the thread is refetched", async () => {
    thread = threadOf(601);
    const { result, queryClient } = renderThread();
    await waitFor(() => expect(result.current.data).toBeDefined());
    await act(() => result.current.loadOlder());
    const before = result.current.data!.length;

    thread = threadOf(602);
    await act(() =>
      queryClient.invalidateQueries({ queryKey: ["chat", "thread", "m1"] }),
    );
    await waitFor(() =>
      expect(result.current.data!.at(-1)?.seq).toBe(602),
    );
    expect(result.current.data!.length).toBeGreaterThanOrEqual(before + 1);
  });

  it("keeps a thread read back to its root complete when it is refetched", async () => {
    thread = threadOf(601);
    const { result, queryClient } = renderThread();
    await waitFor(() => expect(result.current.data).toBeDefined());
    for (let i = 0; i < 3; i++) await act(() => result.current.loadOlder());
    expect(result.current.hasOlder).toBe(false);

    thread = threadOf(602);
    await act(() =>
      queryClient.invalidateQueries({ queryKey: ["chat", "thread", "m1"] }),
    );
    await waitFor(() =>
      expect(result.current.data!.at(-1)?.seq).toBe(602),
    );
    expect(result.current.data!.map((m) => m.seq)).toEqual(
      thread.map((m) => m.seq),
    );
    expect(result.current.hasOlder).toBe(false);
  });
});

describe("folding a window into the channel tail", () => {
  /** A channel of 200 top-level messages; its tail is the newest page. */
  const channelOf = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ ...msg(i + 1), threadRootId: null }));

  function renderChannel(request: LandingRequest) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    return renderHook(
      () => {
        const tail = useChannelMessages("w1", "c1");
        const view = useConversationWindow({
          workspaceId: "w1",
          channelId: "c1",
          tail: tail.messages,
          tailLoaded: !tail.isLoading,
          request,
        });
        return { tail, view };
      },
      { wrapper },
    );
  }
  const request: LandingRequest = {
    kind: "message",
    key: "k",
    messageId: "m140",
    focus: false,
  };

  it("keeps Load older when the folded window has more before it", async () => {
    thread = channelOf(200);
    fetchContextSpy.mockResolvedValue({
      messages: thread.slice(129, 160),
      anchor: { messageId: "m140", threadRootId: null, targetSeq: 140 },
      hasOlder: true,
      hasNewer: true,
    });
    const { result } = renderChannel(request);
    await waitFor(() => expect(result.current.view.settledKey).toBe("k"));
    expect(result.current.view.detached).toBe(false);
    expect(result.current.tail.messages[0].seq).toBe(130);
    expect(result.current.tail.hasOlder).toBe(true);
  });

  it("ends Load older when the folded window reaches the first message", async () => {
    thread = channelOf(200);
    fetchContextSpy.mockResolvedValue({
      messages: thread.slice(0, 160),
      anchor: { messageId: "m140", threadRootId: null, targetSeq: 140 },
      hasOlder: false,
      hasNewer: true,
    });
    const { result } = renderChannel(request);
    await waitFor(() => expect(result.current.view.settledKey).toBe("k"));
    expect(result.current.tail.messages[0].seq).toBe(1);
    expect(result.current.tail.hasOlder).toBe(false);
  });
});
