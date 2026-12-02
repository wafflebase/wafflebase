import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessageDto } from "@/api/chat";
import { chatKeys } from "@/components/chat/chat-cache";
import {
  setOpenChatChannel,
  useChatStream,
} from "@/components/chat/use-chat-stream";

/**
 * The stream while a conversation is detached (docs/design/
 * chat-message-links.md § Live updates while detached): the tail keeps
 * growing as before, and the window is patched beside it but never grows.
 */

const fetchMessagesSpy = vi.fn<
  (
    workspaceId: string,
    channelId: string,
    opts: { before?: number; after?: number; thread?: string },
  ) => Promise<ChatMessageDto[]>
>();
const fetchMessageSpy =
  vi.fn<
    (workspaceId: string, messageId: string) => Promise<ChatMessageDto | null>
  >();

vi.mock("@/api/chat", () => ({
  fetchMessage: (w: string, id: string) => fetchMessageSpy(w, id),
  CHAT_PAGE_SIZE: 50,
  chatStreamUrl: () => "http://api.test/chat/stream",
  fetchMessages: (
    w: string,
    c: string,
    o: { before?: number; after?: number; thread?: string },
  ) => fetchMessagesSpy(w, c, o),
  fetchChannels: () => Promise.resolve([]),
}));
vi.mock("@/api/auth", () => ({
  fetchWithAuth: () => Promise.resolve(new Response("{}", { status: 200 })),
  isAuthExpiredError: () => false,
}));

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  static readonly CLOSED = 2;
  readyState = 1;
  private listeners = new Map<string, Set<(e: MessageEvent) => void>>();
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, fn: (e: MessageEvent) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: (e: MessageEvent) => void) {
    this.listeners.get(type)?.delete(fn);
  }
  close() {
    this.readyState = 2;
  }
  emit(type: string, data: unknown) {
    const e = new MessageEvent(type, { data: JSON.stringify(data) });
    for (const fn of this.listeners.get(type) ?? []) fn(e);
  }
}

const msg = (seq: number, over: Partial<ChatMessageDto> = {}) =>
  ({
    id: `m${seq}`,
    channelId: "c1",
    seq,
    author: { id: 2, username: "minji", photo: null },
    body: `message ${seq}`,
    threadRootId: null,
    alsoInChannel: false,
    replyCount: 0,
    lastReplyAt: null,
    editedAt: null,
    deleted: false,
    createdAt: "2026-11-20T10:00:00.000Z",
    ...over,
  }) satisfies ChatMessageDto;

function harness() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  queryClient.setQueryData(["me"], { id: 1, username: "me" });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
  renderHook(() => useChatStream(true), { wrapper });
  const source = FakeEventSource.instances.at(-1)!;
  // Detached: the tail is 200..202, the window 10..12.
  queryClient.setQueryData(chatKeys.messages("c1"), [200, 201, 202].map((s) => msg(s)));
  queryClient.setQueryData(chatKeys.window("c1"), [10, 11, 12].map((s) => msg(s)));
  setOpenChatChannel({ workspaceId: "w1", channelId: "c1" });
  const rows = (key: readonly unknown[]) =>
    queryClient.getQueryData<ChatMessageDto[]>(key)?.map((m) => m.seq);
  return { queryClient, source, rows };
}

beforeEach(() => {
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
});
afterEach(() => {
  setOpenChatChannel(null);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("stream while detached", () => {
  it("a new message grows the tail, not the window", async () => {
    fetchMessagesSpy.mockResolvedValue([msg(203)]);
    const { source, rows } = harness();
    act(() =>
      source.emit("message", {
        workspaceId: "w1",
        channelId: "c1",
        seq: 203,
        threadRootId: null,
        authorId: 2,
        alsoInChannel: false,
      }),
    );
    await waitFor(() =>
      expect(rows(chatKeys.messages("c1"))).toEqual([200, 201, 202, 203]),
    );
    expect(rows(chatKeys.window("c1"))).toEqual([10, 11, 12]);
  });

  it("an update blanks a window row", async () => {
    fetchMessageSpy.mockResolvedValue(null);
    const { queryClient, source } = harness();
    act(() =>
      source.emit("update", {
        workspaceId: "w1",
        channelId: "c1",
        messageId: "m11",
        threadRootId: null,
      }),
    );
    await waitFor(() =>
      expect(
        queryClient
          .getQueryData<ChatMessageDto[]>(chatKeys.window("c1"))
          ?.find((m) => m.id === "m11")?.deleted,
      ).toBe(true),
    );
  });

  it("a reply refreshes its root's count when the root is in the window", async () => {
    fetchMessagesSpy.mockResolvedValue([]);
    fetchMessageSpy.mockResolvedValue(msg(11, { replyCount: 4 }));
    const { queryClient, source } = harness();
    act(() =>
      source.emit("message", {
        workspaceId: "w1",
        channelId: "c1",
        seq: 204,
        threadRootId: "m11",
        authorId: 2,
        alsoInChannel: false,
      }),
    );
    await waitFor(() =>
      expect(
        queryClient
          .getQueryData<ChatMessageDto[]>(chatKeys.window("c1"))
          ?.find((m) => m.id === "m11")?.replyCount,
      ).toBe(4),
    );
  });

  it("ready re-reads the window over its own range without growing it", async () => {
    fetchMessagesSpy.mockImplementation(async (_w, _c, o) =>
      o.after === 9
        ? [
            msg(10),
            msg(11, { body: "edited" }),
            msg(12),
            msg(13),
            msg(14),
          ]
        : [],
    );
    const { queryClient, source, rows } = harness();
    act(() => source.emit("ready", {}));
    await waitFor(() =>
      expect(
        queryClient
          .getQueryData<ChatMessageDto[]>(chatKeys.window("c1"))
          ?.find((m) => m.id === "m11")?.body,
      ).toBe("edited"),
    );
    expect(rows(chatKeys.window("c1"))).toEqual([10, 11, 12]);
    expect(fetchMessagesSpy).toHaveBeenCalledWith("w1", "c1", { after: 9 });
  });
});
