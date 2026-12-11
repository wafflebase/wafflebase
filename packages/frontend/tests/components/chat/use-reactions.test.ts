// @vitest-environment dom-free
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessageDto, ChatReactionDto } from "@/api/chat";
import { chatKeys } from "@/components/chat/chat-cache";
import { resetReactionRefresh } from "@/components/chat/reaction-refresh";
import { toggleMessageReaction } from "@/components/chat/use-reactions";

type Write = (w: string, m: string, e: string) => Promise<ChatReactionDto[]>;
const addReaction = vi.fn<Write>();
const removeReaction = vi.fn<Write>();
const fetchReactions =
  vi.fn<(w: string, m: string) => Promise<ChatReactionDto[] | null>>();
const toastError = vi.fn();

vi.mock("@/api/chat-reactions", () => ({
  addReaction: (w: string, m: string, e: string) => addReaction(w, m, e),
  removeReaction: (w: string, m: string, e: string) => removeReaction(w, m, e),
  fetchReactions: (w: string, m: string) => fetchReactions(w, m),
}));
vi.mock("sonner", () => ({ toast: { error: (m: string) => toastError(m) } }));

const ME = { id: 1, username: "me", photo: "" };
const root: ChatMessageDto = {
  id: "m1",
  channelId: "c1",
  seq: 1,
  author: null,
  body: "hi",
  threadRootId: null,
  alsoInChannel: false,
  replyCount: 1,
  lastReplyAt: null,
  editedAt: null,
  deleted: false,
  createdAt: "2026-12-01T00:00:00.000Z",
  reactions: [],
};
const mine = (count = 1): ChatReactionDto[] => [
  { emoji: "👍", count, me: true, users: [{ ...ME, photo: null }] },
];

function seeded() {
  const qc = new QueryClient();
  qc.setQueryData(["me"], ME);
  qc.setQueryData(chatKeys.messages("c1"), [root]);
  // A root heads its thread, so both caches hold it.
  qc.setQueryData(chatKeys.thread("m1"), [root]);
  return qc;
}
const shown = (qc: QueryClient, key: readonly string[]) =>
  qc.getQueryData<ChatMessageDto[]>(key)?.[0].reactions;
const toggle = (qc: QueryClient, add: boolean, emoji = "👍") =>
  toggleMessageReaction(qc, "w1", { message: root, emoji, add });

beforeEach(() => {
  addReaction.mockReset();
  removeReaction.mockReset();
  fetchReactions.mockReset();
  toastError.mockReset();
});
afterEach(() => resetReactionRefresh());

describe("toggleMessageReaction", () => {
  it("patches every cached copy at once, then PUTs by intent", async () => {
    const qc = seeded();
    let answer!: (r: ChatReactionDto[]) => void;
    addReaction.mockImplementation(
      () => new Promise((resolve) => (answer = resolve)),
    );

    const done = toggle(qc, true);
    expect(shown(qc, chatKeys.messages("c1"))).toEqual(mine());
    expect(shown(qc, chatKeys.thread("m1"))).toEqual(mine());
    expect(qc.getQueryData(chatKeys.emojiRecent)).toEqual(["👍"]);

    await Promise.resolve();
    answer(mine(4));
    await done;

    expect(addReaction).toHaveBeenCalledWith("w1", "m1", "👍");
    expect(removeReaction).not.toHaveBeenCalled();
    // Reconciled to the server's summary.
    expect(shown(qc, chatKeys.messages("c1"))).toEqual(mine(4));
  });

  it("sends DELETE for a remove", async () => {
    const qc = seeded();
    qc.setQueryData(chatKeys.messages("c1"), [{ ...root, reactions: mine() }]);
    removeReaction.mockResolvedValue([]);

    await toggle(qc, false);

    expect(removeReaction).toHaveBeenCalledWith("w1", "m1", "👍");
    expect(shown(qc, chatKeys.messages("c1"))).toEqual([]);
  });

  it("runs toggles on one message in order, and lands the last answer", async () => {
    const qc = seeded();
    const order: string[] = [];
    addReaction.mockImplementation(async () => {
      order.push("put");
      return mine();
    });
    removeReaction.mockImplementation(async () => {
      order.push("delete");
      return [];
    });

    void toggle(qc, true);
    void toggle(qc, false);
    await toggle(qc, true);

    expect(order).toEqual(["put", "delete", "put"]);
    expect(shown(qc, chatKeys.messages("c1"))).toEqual(mine());
  });

  it("refetches the summary on failure rather than inverting the patch", async () => {
    const qc = seeded();
    addReaction.mockRejectedValue(new Error("offline"));
    fetchReactions.mockResolvedValue([
      { emoji: "🎉", count: 1, me: false, users: [] },
    ]);

    await toggle(qc, true);

    expect(toastError).toHaveBeenCalledWith(
      "Couldn't add the reaction. Try again.",
    );
    expect(shown(qc, chatKeys.messages("c1"))).toEqual([
      { emoji: "🎉", count: 1, me: false, users: [] },
    ]);
  });

  it("leaves an old backend's message alone", async () => {
    const qc = seeded();
    const old = { ...root };
    delete old.reactions;
    qc.setQueryData(chatKeys.messages("c1"), [old]);
    addReaction.mockResolvedValue(mine());

    await toggle(qc, true);

    expect(shown(qc, chatKeys.messages("c1"))).toBeUndefined();
  });
});
