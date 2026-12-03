import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelSummary } from "@/api/chat";
import { chatKeys } from "@/components/chat/chat-cache";
import {
  useMarkChannelsRead,
  useMarkUnread,
} from "@/components/chat/use-read-controls";

const api = vi.hoisted(() => ({
  markRead: vi.fn<(w: string, c: string, seq: number) => Promise<void>>(),
  markUnread:
    vi.fn<(w: string, c: string, seq: number) => Promise<ChannelSummary>>(),
}));
const toastError = vi.hoisted(() => vi.fn());

vi.mock("@/api/chat", () => ({
  markRead: api.markRead,
  markUnread: api.markUnread,
}));
vi.mock("sonner", () => ({ toast: { error: toastError } }));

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

function setup(channels: ChannelSummary[]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClient.setQueryData(chatKeys.channels("w1"), channels);
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
  const list = () =>
    queryClient.getQueryData<ChannelSummary[]>(chatKeys.channels("w1"));
  return { queryClient, wrapper, list };
}

beforeEach(() => {
  api.markRead.mockReset().mockResolvedValue(undefined);
  api.markUnread.mockReset();
  toastError.mockReset();
});

describe("useMarkUnread", () => {
  it("holds the channel unread and takes the server's recount", async () => {
    const recounted = channel("c1", { lastReadSeq: 3, unreadCount: 6 });
    api.markUnread.mockResolvedValue(recounted);
    const { wrapper, list } = setup([channel("c1"), channel("c2")]);
    const { result } = renderHook(() => useMarkUnread("w1", "c1"), {
      wrapper,
    });
    expect(result.current.held).toBe(false);

    act(() => result.current.markUnread(4));

    expect(result.current.held).toBe(true);
    expect(api.markUnread).toHaveBeenCalledWith("w1", "c1", 4);
    await waitFor(() =>
      expect(list()?.find((c) => c.id === "c1")).toEqual(recounted),
    );
    expect(list()?.find((c) => c.id === "c2")).toEqual(channel("c2"));
  });

  it("lets go when the reader leaves the channel or asks", () => {
    api.markUnread.mockResolvedValue(channel("c1"));
    const { wrapper } = setup([channel("c1")]);
    const { result, rerender } = renderHook(
      ({ channelId }) => useMarkUnread("w1", channelId),
      { wrapper, initialProps: { channelId: "c1" } },
    );

    act(() => result.current.markUnread(4));
    rerender({ channelId: "c2" });
    expect(result.current.held).toBe(false);

    rerender({ channelId: "c1" });
    act(() => result.current.markUnread(4));
    act(() => result.current.release());
    expect(result.current.held).toBe(false);
  });

  it("lets go and says so when the server refuses", async () => {
    api.markUnread.mockRejectedValue(new Error("offline"));
    const { wrapper } = setup([channel("c1")]);
    const { result } = renderHook(() => useMarkUnread("w1", "c1"), {
      wrapper,
    });

    act(() => result.current.markUnread(4));

    await waitFor(() => expect(result.current.held).toBe(false));
    expect(toastError).toHaveBeenCalled();
  });
});

describe("useMarkChannelsRead", () => {
  it("reads each channel to its end and clears its counts at once", async () => {
    const { wrapper, list } = setup([
      channel("c1", { lastSeq: 9, lastReadSeq: 4, unreadCount: 5 }),
      channel("c2", { lastSeq: 7, lastReadSeq: 6, mentionCount: 1 }),
      channel("c3", { unreadCount: 2 }),
    ]);
    const { result } = renderHook(() => useMarkChannelsRead("w1"), {
      wrapper,
    });

    await act(() => result.current([list()![0], list()![1]]));

    expect(api.markRead.mock.calls).toEqual([
      ["w1", "c1", 9],
      ["w1", "c2", 7],
    ]);
    expect(list()?.map((c) => [c.id, c.unreadCount, c.mentionCount])).toEqual([
      ["c1", 0, 0],
      ["c2", 0, 0],
      ["c3", 2, 0],
    ]);
  });

  it("refetches the list and rejects when a read fails", async () => {
    api.markRead.mockRejectedValueOnce(new Error("offline"));
    const { queryClient, wrapper, list } = setup([
      channel("c1", { unreadCount: 5 }),
    ]);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useMarkChannelsRead("w1"), {
      wrapper,
    });

    await expect(
      act(() => result.current([list()![0]])),
    ).rejects.toThrow("offline");
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: chatKeys.channels("w1"),
    });
  });
});
