import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessageDto } from "@/api/chat";
import { THREAD_TARGET_PAGES, useThreadMessages } from "@/components/chat/use-chat";

/**
 * Opening a thread at a linked reply reads back to the reply's `seq` (the
 * context read's `targetSeq`) rather than stopping at ten pages, up to
 * `THREAD_TARGET_PAGES` (docs/design/chat-message-links.md § Thread replies).
 */

const PAGE = 50;
/** A thread of 2,500 replies (seq 2..2501) under a root at seq 1. */
const all: ChatMessageDto[] = [
  { seq: 1, id: "root", threadRootId: null },
  ...Array.from({ length: 2500 }, (_, i) => ({
    seq: i + 2,
    id: `r${i + 2}`,
    threadRootId: "root",
  })),
].map(
  (m) =>
    ({
      ...m,
      channelId: "c1",
      author: null,
      body: "",
      alsoInChannel: false,
      replyCount: 0,
      lastReplyAt: null,
      editedAt: null,
      deleted: false,
      createdAt: "2026-11-20T10:00:00.000Z",
    }) as ChatMessageDto,
);

const fetchMessages = vi.fn(
  async (_w: string, _c: string, o: { before?: number }) => {
    const below = all.filter((m) => o.before === undefined || m.seq < o.before);
    return below.slice(-PAGE);
  },
);
vi.mock("@/api/chat", () => ({
  CHAT_PAGE_SIZE: 50,
  fetchMessages: (w: string, c: string, o: { before?: number }) =>
    fetchMessages(w, c, o),
}));
vi.mock("@/components/chat/use-chat-stream", () => ({
  catchUpChannel: vi.fn(),
  takePendingCatchUp: () => false,
}));

function open(targetSeq?: number | null) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return renderHook(
    () => useThreadMessages("w1", "c1", "root", targetSeq),
    { wrapper },
  );
}

describe("useThreadMessages with a target reply", () => {
  beforeEach(() => {
    fetchMessages.mockClear();
  });

  it("without a target reads ten pages", async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(fetchMessages).toHaveBeenCalledTimes(10);
  });

  it("reads past ten pages until the target is loaded", async () => {
    const { result } = open(1000);
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data!.some((m) => m.seq === 1000)).toBe(true);
    expect(fetchMessages.mock.calls.length).toBeGreaterThan(10);
    expect(fetchMessages.mock.calls.length).toBeLessThanOrEqual(
      THREAD_TARGET_PAGES,
    );
  });

  it("stops at the cap when the target is further back", async () => {
    const { result } = open(10);
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(fetchMessages).toHaveBeenCalledTimes(THREAD_TARGET_PAGES);
    expect(result.current.data!.some((m) => m.seq === 10)).toBe(false);
    expect(result.current.hasOlder).toBe(true);
  });
});
