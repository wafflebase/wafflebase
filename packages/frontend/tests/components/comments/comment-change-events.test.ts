// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import type { CommentNotificationInput } from "@/api/notifications";
import {
  MAX_CHANGE_EVENT_PAYLOAD_BYTES,
  toCommentChangeEvents,
} from "@/components/comments/comment-change-events";

function plan(
  over: Partial<CommentNotificationInput> = {},
): CommentNotificationInput {
  return {
    type: "comment_mention",
    documentId: "doc-1",
    threadId: "t1",
    commentId: "c1",
    recipientUserIds: [2, 3],
    preview: "hi @bo",
    ...over,
  };
}

const bytes = (payload: unknown) =>
  new TextEncoder().encode(JSON.stringify(payload)).length;

describe("toCommentChangeEvents", () => {
  it("maps each plan to its event type and leaves the document out", () => {
    const events = toCommentChangeEvents([
      plan(),
      plan({ type: "comment_reply", recipientUserIds: [4] }),
      plan({ type: "thread_resolved", commentId: undefined, preview: "q" }),
    ]);

    expect(events).toEqual([
      {
        type: "comment.mention",
        payload: {
          threadId: "t1",
          commentId: "c1",
          recipientUserIds: [2, 3],
          preview: "hi @bo",
        },
      },
      {
        type: "comment.reply",
        payload: {
          threadId: "t1",
          commentId: "c1",
          recipientUserIds: [4],
          preview: "hi @bo",
        },
      },
      {
        type: "thread.resolved",
        payload: { threadId: "t1", recipientUserIds: [2, 3], preview: "q" },
      },
    ]);
  });

  it("never sends a commentId on a resolve", () => {
    const [event] = toCommentChangeEvents([
      plan({ type: "thread_resolved", commentId: "stray" }),
    ])!;
    expect(event.payload).not.toHaveProperty("commentId");
  });

  it("trims the preview by code point until the payload fits", () => {
    // 700 recipient ids take ~3.5 KB, less than the 800 bytes a preview of
    // 200 four-byte characters needs is left.
    const recipientUserIds = Array.from({ length: 700 }, (_, i) => 1000 + i);
    const preview = "😀".repeat(200);
    const [event] = toCommentChangeEvents([
      plan({ recipientUserIds, preview }),
    ])!;
    const payload = event.payload as { preview: string };

    expect(bytes(payload)).toBeLessThanOrEqual(MAX_CHANGE_EVENT_PAYLOAD_BYTES);
    expect(payload.preview.length).toBeGreaterThan(0);
    expect(payload.preview.length).toBeLessThan(preview.length);
    // No half of a surrogate pair is left behind.
    expect(payload.preview).toBe("😀".repeat(payload.preview.length / 2));
  });

  it("gives up when even an empty preview does not fit", () => {
    const recipientUserIds = Array.from({ length: 1000 }, (_, i) => 1000 + i);
    expect(toCommentChangeEvents([plan(), plan({ recipientUserIds })])).toBe(
      null,
    );
  });

  it("gives up on more than ten plans", () => {
    expect(toCommentChangeEvents(Array.from({ length: 10 }, () => plan())))
      .toHaveLength(10);
    expect(toCommentChangeEvents(Array.from({ length: 11 }, () => plan())))
      .toBe(null);
  });
});
