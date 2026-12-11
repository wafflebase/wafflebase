// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import type { ChatMessageDto } from "@/api/chat";
import {
  chatKeys,
  spliceWindow,
  trimWindow,
  WINDOW_CAP,
  windowMeetsTail,
} from "@/components/chat/chat-cache";

const msg = (seq: number): ChatMessageDto => ({
  id: `m${seq}`,
  channelId: "c1",
  seq,
  author: { id: 2, username: "u", photo: null },
  body: `message ${seq}`,
  threadRootId: null,
  alsoInChannel: false,
  replyCount: 0,
  lastReplyAt: null,
  editedAt: null,
  deleted: false,
  createdAt: "2026-11-20T10:00:00.000Z",
  refs: [],
});
const run = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => msg(from + i));

describe("chatKeys.window", () => {
  it("is outside the tail prefix, so a blanket tail invalidate skips it", () => {
    const key = chatKeys.window("c1");
    expect(key.slice(0, 2)).not.toEqual([...chatKeys.allMessages]);
  });
});

describe("windowMeetsTail", () => {
  const tail = run(200, 249);

  it("meets when the window's newest reaches the tail's oldest", () => {
    expect(windowMeetsTail(run(150, 200), true, tail)).toBe(true);
    expect(windowMeetsTail(run(150, 230), true, tail)).toBe(true);
  });

  it("meets when the window reached the end of the channel", () => {
    expect(windowMeetsTail(run(10, 20), false, tail)).toBe(true);
  });

  it("does not meet on seq arithmetic alone: the gap may be replies", () => {
    // 199 + 1 === 200, but seqs between flow rows can be thread-only replies,
    // so adjacency is proven only by a read that crossed the edge.
    expect(windowMeetsTail(run(150, 199), true, tail)).toBe(false);
  });

  it("does not meet an unloaded or empty tail while it has newer", () => {
    expect(windowMeetsTail(run(1, 5), true, undefined)).toBe(false);
    expect(windowMeetsTail(run(1, 5), true, [])).toBe(false);
  });
});

describe("spliceWindow", () => {
  it("keeps one copy per id, ascending, the window's rows winning", () => {
    const edited = { ...msg(201), body: "edited" };
    const out = spliceWindow(run(200, 210), [...run(190, 200), edited]);
    expect(out.map((m) => m.seq)).toEqual(run(190, 210).map((m) => m.seq));
    expect(out.find((m) => m.seq === 201)?.body).toBe("edited");
  });
});

describe("trimWindow", () => {
  it("leaves a window under the cap alone", () => {
    const w = { messages: run(1, 10), hasOlder: false, hasNewer: true };
    expect(trimWindow(w, "newer")).toBe(w);
  });

  it("after paging newer, drops the oldest rows and flips hasOlder", () => {
    const out = trimWindow(
      { messages: run(1, WINDOW_CAP + 50), hasOlder: false, hasNewer: true },
      "newer",
    );
    expect(out.messages).toHaveLength(WINDOW_CAP);
    expect(out.messages[0].seq).toBe(51);
    expect(out.hasOlder).toBe(true);
    expect(out.hasNewer).toBe(true);
  });

  it("after paging older, drops the newest rows and flips hasNewer", () => {
    const out = trimWindow(
      { messages: run(1, WINDOW_CAP + 50), hasOlder: false, hasNewer: false },
      "older",
    );
    expect(out.messages).toHaveLength(WINDOW_CAP);
    expect(out.messages.at(-1)?.seq).toBe(WINDOW_CAP);
    expect(out.hasNewer).toBe(true);
    expect(out.hasOlder).toBe(false);
  });
});
