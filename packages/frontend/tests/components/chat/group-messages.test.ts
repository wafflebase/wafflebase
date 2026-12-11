// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import type { ChatMessageDto } from "@/api/chat";
import {
  dropBareTombstones,
  groupMessages,
} from "@/components/chat/group-messages";

const minji = { id: 2, username: "minji", photo: null };
const jun = { id: 3, username: "jun", photo: null };

let seq = 0;
const msg = (
  author: ChatMessageDto["author"],
  at: string,
  over: Partial<ChatMessageDto> = {},
): ChatMessageDto => {
  seq += 1;
  return {
    id: `m${seq}`,
    channelId: "c1",
    seq,
    author,
    body: `message ${seq}`,
    threadRootId: null,
    alsoInChannel: false,
    replyCount: 0,
    lastReplyAt: null,
    editedAt: null,
    deleted: false,
    createdAt: `2026-11-20T${at}:00.000Z`,
    ...over,
  };
};

const shape = (groups: ReturnType<typeof groupMessages>) =>
  groups.map((g) => [g.author?.username ?? null, 1 + g.rest.length]);

describe("groupMessages", () => {
  it("collapses consecutive messages by one author within five minutes", () => {
    const groups = groupMessages([
      msg(minji, "10:00"),
      msg(minji, "10:02"),
      msg(minji, "10:05"),
    ]);
    expect(shape(groups)).toEqual([["minji", 3]]);
    expect(groups[0].first.seq).toBeLessThan(groups[0].rest[0].seq);
  });

  it("starts a new group when the author changes", () => {
    expect(
      shape(
        groupMessages([
          msg(minji, "10:00"),
          msg(jun, "10:01"),
          msg(minji, "10:02"),
        ]),
      ),
    ).toEqual([
      ["minji", 1],
      ["jun", 1],
      ["minji", 1],
    ]);
  });

  it("starts a new group after more than five minutes", () => {
    expect(
      shape(groupMessages([msg(minji, "10:00"), msg(minji, "10:06")])),
    ).toEqual([
      ["minji", 1],
      ["minji", 1],
    ]);
  });

  it("breaks the group after a message that carries a reply count", () => {
    expect(
      shape(
        groupMessages([
          msg(minji, "10:00", { replyCount: 2 }),
          msg(minji, "10:01"),
          msg(minji, "10:02"),
        ]),
      ),
    ).toEqual([
      ["minji", 1],
      ["minji", 2],
    ]);
  });

  it("keeps a system message in a group of its own", () => {
    // An authored system message (a future kind) still never merges.
    const groups = groupMessages([
      msg(minji, "10:00"),
      msg(minji, "10:01", { systemKind: "welcome" }),
      msg(minji, "10:02"),
      msg(minji, "10:03"),
    ]);
    expect(shape(groups)).toEqual([
      ["minji", 1],
      ["minji", 1],
      ["minji", 2],
    ]);
    expect(groups[1].first.systemKind).toBe("welcome");
  });

  it("never merges messages from deleted accounts", () => {
    expect(shape(groupMessages([msg(null, "10:00"), msg(null, "10:01")]))).toEqual(
      [
        [null, 1],
        [null, 1],
      ],
    );
  });

  it("starts a new group at the message a divider sits above", () => {
    const a = msg(minji, "10:00");
    const b = msg(minji, "10:01");
    const c = msg(minji, "10:02");
    expect(shape(groupMessages([a, b, c], b.id))).toEqual([
      ["minji", 1],
      ["minji", 2],
    ]);
  });

  it("is empty for no messages", () => {
    expect(groupMessages([])).toEqual([]);
  });
});

describe("dropBareTombstones", () => {
  it("drops a deleted message nothing hangs off", () => {
    const kept = msg(minji, "10:00");
    const gone = msg(minji, "10:01", { deleted: true, body: "" });
    expect(dropBareTombstones([kept, gone])).toEqual([kept]);
  });

  it("keeps a deleted thread root with replies, and the linked message", () => {
    const root = msg(minji, "10:00", { deleted: true, replyCount: 2 });
    const linked = msg(jun, "10:01", { deleted: true });
    expect(dropBareTombstones([root, linked], linked.id)).toEqual([
      root,
      linked,
    ]);
  });

  it("returns the same array when nothing is dropped", () => {
    const lines = [msg(minji, "10:00")];
    expect(dropBareTombstones(lines)).toBe(lines);
  });
});
