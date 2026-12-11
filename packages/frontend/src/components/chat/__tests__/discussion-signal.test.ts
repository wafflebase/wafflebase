// @vitest-environment dom-free
import { describe, expect, it } from "vitest";

import type { ChannelSummary, ChatDiscussedDocument } from "@/api/chat";
import {
  channelMention,
  chatToggleNotice,
  discussionSignals,
} from "../discussion-signal";

function channel(over: Partial<ChannelSummary> & { id: string }): ChannelSummary {
  return {
    kind: "public",
    name: over.id,
    topic: null,
    archived: false,
    isDefault: false,
    isMember: true,
    canManage: false,
    members: [],
    lastSeq: 10,
    lastReadSeq: 10,
    unreadCount: 0,
    mentionCount: 0,
    lastMessageAt: null,
    ...over,
  } as ChannelSummary;
}

const ME = 1;
const alice = { id: 2, username: "alice" } as ChannelSummary["members"][number];
const me = { id: ME, username: "me" } as ChannelSummary["members"][number];

function ref(over: Partial<ChatDiscussedDocument> = {}): ChatDiscussedDocument {
  return {
    documentId: "doc-1",
    channelId: "planning",
    sharedAt: "2026-12-01T00:00:00.000Z",
    seq: "8",
    ...over,
  };
}

describe("channelMention", () => {
  it("names a channel with its hash and a DM by the other person", () => {
    expect(channelMention(channel({ id: "c", name: "q4-planning" }), ME)).toBe(
      "#q4-planning",
    );
    expect(
      channelMention(
        channel({ id: "d", kind: "dm", name: null, members: [me, alice] }),
        ME,
      ),
    ).toBe("alice");
  });
});

describe("discussionSignals", () => {
  it("names the channel a document was shared in, keyed by document", () => {
    const signals = discussionSignals(
      [ref()],
      [channel({ id: "planning", name: "q4-planning" })],
      ME,
    );
    expect(signals.get("doc-1")).toEqual({
      channelId: "planning",
      kind: "public",
      label: "q4-planning",
      name: "#q4-planning",
      sharedAt: "2026-12-01T00:00:00.000Z",
      unread: false,
    });
  });

  it("marks a reference unread only past the channel's read position", () => {
    const unread = channel({ id: "planning", lastReadSeq: 7, unreadCount: 3 });
    expect(discussionSignals([ref({ seq: "8" })], [unread], ME).get("doc-1")?.unread).toBe(true);
    // Read up to the reference: whatever is unread came before it.
    const readPast = channel({ id: "planning", lastReadSeq: 8, unreadCount: 3 });
    expect(discussionSignals([ref({ seq: "8" })], [readPast], ME).get("doc-1")?.unread).toBe(false);
  });

  // The viewer's own card: the server reads it for them, but the cached
  // list's read position may not have caught up yet. Nothing unread in the
  // channel means nothing to emphasise.
  it("is not unread while the channel has nothing unread", () => {
    const stale = channel({ id: "planning", lastReadSeq: 7, unreadCount: 0 });
    expect(discussionSignals([ref({ seq: "8" })], [stale], ME).get("doc-1")?.unread).toBe(false);
  });

  it("drops a reference whose channel is gone from the list, left, or archived", () => {
    const left = channel({ id: "left", isMember: false });
    const archived = channel({ id: "old", archived: true });
    const signals = discussionSignals(
      [
        ref({ documentId: "a", channelId: "missing" }),
        ref({ documentId: "b", channelId: "left" }),
        ref({ documentId: "c", channelId: "old" }),
      ],
      [left, archived],
      ME,
    );
    expect(signals.size).toBe(0);
  });

  it("labels a DM by the other member", () => {
    const dm = channel({ id: "dm", kind: "dm", name: null, members: [me, alice] });
    expect(discussionSignals([ref({ channelId: "dm" })], [dm], ME).get("doc-1")?.name).toBe(
      "alice",
    );
  });
});

describe("chatToggleNotice", () => {
  const unread = channel({ id: "planning", name: "q4-planning", unreadCount: 2, lastReadSeq: 5 });

  it("names the document's channel when it has unread messages", () => {
    expect(chatToggleNotice([unread], "planning", ME)).toBe(
      "New messages in #q4-planning",
    );
  });

  it("says who a DM's messages are from", () => {
    const dm = channel({ id: "dm", kind: "dm", name: null, members: [me, alice], unreadCount: 1 });
    expect(chatToggleNotice([dm], "dm", ME)).toBe("New messages from alice");
  });

  it("is null with nothing unread, no shared channel, or one the viewer left", () => {
    expect(chatToggleNotice([channel({ id: "planning" })], "planning", ME)).toBeNull();
    expect(chatToggleNotice([unread], null, ME)).toBeNull();
    expect(chatToggleNotice(undefined, "planning", ME)).toBeNull();
    expect(
      chatToggleNotice([{ ...unread, isMember: false }], "planning", ME),
    ).toBeNull();
  });
});
