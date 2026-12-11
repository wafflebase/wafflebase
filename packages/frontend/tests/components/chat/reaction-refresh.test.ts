// @vitest-environment dom-free
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessageDto, ChatReactionDto } from "@/api/chat";
import { chatKeys } from "@/components/chat/chat-cache";
import {
  beginReactionToggle,
  COALESCE_MS,
  endReactionToggle,
  refreshReactions,
  resetReactionRefresh,
} from "@/components/chat/reaction-refresh";

const fetchReactions =
  vi.fn<(w: string, m: string) => Promise<ChatReactionDto[] | null>>();

vi.mock("@/api/chat-reactions", () => ({
  fetchReactions: (w: string, m: string) => fetchReactions(w, m),
}));

const e = {
  workspaceId: "w1",
  channelId: "c1",
  messageId: "m1",
  threadRootId: null,
};
const msg: ChatMessageDto = {
  id: "m1",
  channelId: "c1",
  seq: 1,
  author: null,
  body: "hi",
  threadRootId: null,
  alsoInChannel: false,
  replyCount: 0,
  lastReplyAt: null,
  editedAt: null,
  deleted: false,
  createdAt: "2026-12-01T00:00:00.000Z",
  reactions: [],
};
const thumbs = (count: number): ChatReactionDto[] => [
  { emoji: "👍", count, me: false, users: [] },
];

function seeded() {
  const qc = new QueryClient();
  qc.setQueryData(chatKeys.messages("c1"), [msg]);
  return qc;
}
const reactionsIn = (qc: QueryClient) =>
  qc.getQueryData<ChatMessageDto[]>(chatKeys.messages("c1"))?.[0].reactions;

beforeEach(() => {
  vi.useFakeTimers();
  fetchReactions.mockReset();
});
afterEach(() => {
  resetReactionRefresh();
  vi.useRealTimers();
});

describe("refreshReactions", () => {
  it("skips the request when nothing holds the message", async () => {
    refreshReactions(new QueryClient(), e);
    await vi.advanceTimersByTimeAsync(COALESCE_MS * 2);
    expect(fetchReactions).not.toHaveBeenCalled();
  });

  it("coalesces a burst into one fetch and patches the field", async () => {
    const qc = seeded();
    fetchReactions.mockResolvedValue(thumbs(10));
    for (let i = 0; i < 10; i++) refreshReactions(qc, e);

    await vi.advanceTimersByTimeAsync(COALESCE_MS);

    expect(fetchReactions).toHaveBeenCalledTimes(1);
    expect(reactionsIn(qc)).toEqual(thumbs(10));
  });

  it("holds while the reader's own toggle is in flight, then runs once", async () => {
    const qc = seeded();
    fetchReactions.mockResolvedValue(thumbs(2));
    beginReactionToggle(qc, e);
    refreshReactions(qc, e);
    await vi.advanceTimersByTimeAsync(COALESCE_MS);
    expect(fetchReactions).not.toHaveBeenCalled();

    endReactionToggle("m1");
    await vi.advanceTimersByTimeAsync(COALESCE_MS);

    expect(fetchReactions).toHaveBeenCalledTimes(1);
    expect(reactionsIn(qc)).toEqual(thumbs(2));
  });

  it("drops an answer a newer refresh overtook", async () => {
    const qc = seeded();
    let answerFirst!: (r: ChatReactionDto[]) => void;
    fetchReactions
      .mockImplementationOnce(
        () => new Promise((resolve) => (answerFirst = resolve)),
      )
      .mockResolvedValueOnce(thumbs(3));
    refreshReactions(qc, e);
    await vi.advanceTimersByTimeAsync(COALESCE_MS);
    refreshReactions(qc, e);
    await vi.advanceTimersByTimeAsync(COALESCE_MS);
    expect(reactionsIn(qc)).toEqual(thumbs(3));

    answerFirst(thumbs(1));
    await vi.advanceTimersByTimeAsync(0);

    expect(reactionsIn(qc)).toEqual(thumbs(3));
  });

  it("ignores a 404: the delete's own update marks the row", async () => {
    const qc = seeded();
    fetchReactions.mockResolvedValue(null);
    refreshReactions(qc, e);
    await vi.advanceTimersByTimeAsync(COALESCE_MS);
    expect(reactionsIn(qc)).toEqual([]);
  });
});
