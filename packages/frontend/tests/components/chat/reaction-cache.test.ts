// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import type { ChatMessageDto, ChatReactionDto } from "@/api/chat";
import { BOARD_EMOTES } from "@/app/board/board-emotes";
import {
  markMessageDeleted,
  messageCacheKeys,
} from "@/components/chat/chat-cache";
import {
  DEFAULT_QUICK_REACTIONS,
  parseStreamReaction,
  quickReactions,
  reactionLabel,
  reactionTooltip,
  replaceReactions,
  toggleReaction,
} from "@/components/chat/reaction-cache";
import { indexCustomEmoji } from "@/components/chat/use-custom-emoji";

const SHIPIT = "11111111-1111-4111-8111-111111111111";
const FOREIGN = "33333333-3333-4333-8333-333333333333";
const custom = indexCustomEmoji([
  {
    id: SHIPIT,
    name: "shipit",
    url: `/api/v1/workspaces/w1/images/${SHIPIT}.png`,
    createdBy: null,
    createdAt: "2026-12-01T00:00:00.000Z",
  },
]);

const ME = { id: 1, username: "me", photo: null };
const user = (id: number, username = `u${id}`) => ({
  id,
  username,
  photo: null,
});
const reaction = (over: Partial<ChatReactionDto> = {}): ChatReactionDto => ({
  emoji: "👍",
  count: 1,
  me: false,
  users: [user(2, "Minji")],
  ...over,
});
const msg = (over: Partial<ChatMessageDto> = {}): ChatMessageDto => ({
  id: "m1",
  channelId: "c1",
  seq: 1,
  author: user(2),
  body: "hi",
  threadRootId: null,
  alsoInChannel: false,
  replyCount: 0,
  lastReplyAt: null,
  editedAt: null,
  deleted: false,
  createdAt: "2026-12-01T00:00:00.000Z",
  reactions: [],
  ...over,
});

describe("parseStreamReaction", () => {
  const ok = {
    workspaceId: "w1",
    channelId: "c1",
    messageId: "m1",
    threadRootId: null,
  };

  it("accepts a well-formed frame", () => {
    expect(parseStreamReaction(JSON.stringify(ok))).toEqual(ok);
    expect(
      parseStreamReaction(JSON.stringify({ ...ok, threadRootId: "r" })),
    ).toEqual({ ...ok, threadRootId: "r" });
  });

  it.each([
    ["non-JSON", "{"],
    ["null", "null"],
    ["no message id", JSON.stringify({ ...ok, messageId: undefined })],
    ["a numeric channel", JSON.stringify({ ...ok, channelId: 1 })],
    ["a missing thread root", JSON.stringify({ ...ok, threadRootId: undefined })],
  ])("rejects %s", (_label, raw) => {
    expect(parseStreamReaction(raw)).toBeNull();
  });
});

describe("replaceReactions", () => {
  it("replaces only the reactions field of the named message", () => {
    const list = [msg(), msg({ id: "m2", body: "other" })];
    const next = replaceReactions(list, "m1", [reaction()]);
    expect(next?.[0]).toEqual({ ...list[0], reactions: [reaction()] });
    expect(next?.[1]).toBe(list[1]);
  });

  it("never touches a deleted row, nor a list that lacks the message", () => {
    const deleted = [msg({ deleted: true, body: "" })];
    expect(replaceReactions(deleted, "m1", [reaction()])).toBe(deleted);
    const other = [msg({ id: "m2" })];
    expect(replaceReactions(other, "m1", [reaction()])).toBe(other);
    expect(replaceReactions(undefined, "m1", [])).toBeUndefined();
  });
});

describe("toggleReaction", () => {
  it("adds a new chip last, as mine", () => {
    expect(toggleReaction([reaction()], "🎉", true, ME)).toEqual([
      reaction(),
      { emoji: "🎉", count: 1, me: true, users: [ME] },
    ]);
  });

  it("increments an existing chip and marks it mine", () => {
    expect(toggleReaction([reaction()], "👍", true, ME)).toEqual([
      reaction({ count: 2, me: true }),
    ]);
  });

  it("decrements, and drops a chip that reaches zero", () => {
    const mine = reaction({ count: 2, me: true, users: [ME, user(2)] });
    expect(toggleReaction([mine], "👍", false, ME)).toEqual([
      reaction({ count: 1, me: false, users: [user(2)] }),
    ]);
    expect(
      toggleReaction([reaction({ me: true, users: [ME] })], "👍", false, ME),
    ).toEqual([]);
  });

  it("is a no-op for an add I already have or a remove I never made", () => {
    const mine = [reaction({ me: true })];
    expect(toggleReaction(mine, "👍", true, ME)).toBe(mine);
    const theirs = [reaction()];
    expect(toggleReaction(theirs, "👍", false, ME)).toBe(theirs);
  });
});

describe("quickReactions", () => {
  it("is the board's emote set, so the app has one vocabulary", () => {
    expect([...DEFAULT_QUICK_REACTIONS]).toEqual([...BOARD_EMOTES]);
  });

  it("puts recents first and fills from the fallback, without repeats", () => {
    expect(quickReactions([], 3)).toEqual(["👍", "❤️", "😂"]);
    expect(quickReactions(["✅", "👍"], 3)).toEqual(["✅", "👍", "❤️"]);
    expect(quickReactions(["✅"], 6)).toHaveLength(6);
  });

  it("drops a custom recent this workspace does not have", () => {
    const recents = [`custom:${FOREIGN}`, `custom:${SHIPIT}`, "✅"];
    expect(quickReactions(recents, 3, custom)).toEqual([
      `custom:${SHIPIT}`,
      "✅",
      "👍",
    ]);
    // Without the workspace's list, no custom recent is usable.
    expect(quickReactions(recents, 2)).toEqual(["✅", "👍"]);
  });
});

describe("chip words", () => {
  it("names You first, then the reactors it carries", () => {
    expect(
      reactionTooltip(
        reaction({ count: 3, me: true, users: [ME, user(2, "Minji"), user(3, "Joe")] }),
        ME.id,
      ),
    ).toBe("You, Minji and Joe reacted with 👍");
  });

  it("counts the rest as others", () => {
    const five = ["Minji", "Joe", "Sam", "Ana", "Lee"].map((n, i) =>
      user(i + 2, n),
    );
    expect(
      reactionTooltip(reaction({ emoji: "🎉", count: 12, users: five }), ME.id),
    ).toBe("Minji, Joe, Sam, Ana, Lee and 7 others reacted with 🎉");
    expect(
      reactionTooltip(reaction({ count: 4, me: true, users: [ME, user(2, "Minji")] }), ME.id),
    ).toBe("You, Minji and 2 others reacted with 👍");
  });

  it("reads one reactor alone", () => {
    expect(reactionTooltip(reaction(), ME.id)).toBe("Minji reacted with 👍");
    expect(reactionTooltip(reaction({ me: true, users: [ME] }), ME.id)).toBe(
      "You reacted with 👍",
    );
  });

  it("labels a chip with its count and the reader's state", () => {
    expect(reactionLabel(reaction({ count: 3, me: true }))).toBe(
      "👍, 3 reactions, including you",
    );
    expect(reactionLabel(reaction())).toBe("👍, 1 reaction");
  });

  it("names a custom emoji :name:", () => {
    const r = reaction({ emoji: `custom:${SHIPIT}` });
    expect(reactionLabel(r, custom)).toBe(":shipit:, 1 reaction");
    expect(reactionTooltip(r, ME.id, custom)).toBe(
      "Minji reacted with :shipit:",
    );
  });
});

describe("chat-cache seams", () => {
  it("lists the channel log, the message's thread and the window", () => {
    expect(
      messageCacheKeys({ channelId: "c1", messageId: "m1", threadRootId: null }),
    ).toEqual([
      ["chat", "messages", "c1"],
      ["chat", "thread", "m1"],
      ["chat", "window", "c1"],
    ]);
    expect(
      messageCacheKeys({ channelId: "c1", messageId: "m2", threadRootId: "m1" }),
    ).toEqual([
      ["chat", "messages", "c1"],
      ["chat", "thread", "m1"],
      ["chat", "window", "c1"],
    ]);
  });

  it("clears a deleted message's reactions, but keeps an old backend's absence", () => {
    expect(
      markMessageDeleted([msg({ reactions: [reaction()] })], "m1")?.[0]
        .reactions,
    ).toEqual([]);
    const old = msg();
    delete old.reactions;
    expect(markMessageDeleted([old], "m1")?.[0]).not.toHaveProperty(
      "reactions",
    );
  });
});
