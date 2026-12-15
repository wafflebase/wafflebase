// @vitest-environment dom-free
import { beforeEach, describe, expect, it, vi } from "vitest";
import yorkie from "@yorkie-js/sdk";
import { DEFAULT_BLOCK_STYLE, generateBlockId } from "@wafflebase/docs";
import { initialSpreadsheetDocument } from "@wafflebase/sheets";

import type { CommentNotificationInput } from "@/api/notifications";
import {
  updateWithCommentNotifications,
  type CommentNotifyContext,
} from "@/components/comments/notify";
import { PdfCommentStore } from "@/app/files/comments/pdf-comment-store";
import { BoardCommentStore } from "@/app/board/rituals/board-comment-store";
import { pointAnchor } from "@/app/board/rituals/board-anchor";
import { makeYorkieBoardDoc } from "@/app/board/__testkit__";
import { YorkieCommentStore } from "@/app/docs/comments/yorkie-comment-store";
import { YorkieStore } from "@/app/spreadsheet/yorkie-store";
import type { CommentAuthor } from "@/types/comments";

const report = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/api/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/notifications")>()),
  reportCommentNotification: report,
}));

beforeEach(() => {
  report.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

const DOC = "doc-1";
const me: CommentAuthor = { userId: "1", username: "me" };
const bo: CommentAuthor = { userId: "2", username: "bo" };

/**
 * How the fake server answers: `none` lacks the `change-events` capability,
 * `accept` takes the events (recorded, then dropped so the unattached local
 * document can apply the change), `refuse` advertises the capability but the
 * real `update` refuses the events before running the updater — an unattached
 * document throws `ErrNotAttached` there, which stands in for any refusal.
 */
type Server = "none" | "accept" | "refuse";

interface UpdateDoc {
  update(fn: (root: never) => void, options?: unknown): void;
  supportsChangeEvents(): boolean;
}

/** Route a Yorkie document's updates through `server`, logging each. */
function fakeServer(doc: UpdateDoc, server: Server) {
  const calls: Array<{ events?: unknown[] } | undefined> = [];
  const update = doc.update.bind(doc);
  doc.supportsChangeEvents = () => server !== "none";
  doc.update = (fn, options) => {
    calls.push(options as { events?: unknown[] } | undefined);
    return server === "accept" ? update(fn) : update(fn, options);
  };
  return calls;
}

describe("updateWithCommentNotifications", () => {
  const plan: CommentNotificationInput = {
    type: "comment_mention",
    documentId: DOC,
    threadId: "t1",
    commentId: "c1",
    recipientUserIds: [2],
    preview: "hi",
  };

  function fakeDoc(supported: boolean, refuse = false) {
    const writes: Array<{ events?: unknown }> = [];
    const doc = {
      supportsChangeEvents: () => supported,
      update(fn: (root: { n: number }) => void, options?: { events?: unknown }) {
        if (refuse && options?.events) throw new Error("refused");
        const root = { n: 0 };
        fn(root);
        writes.push({ events: options?.events });
      },
    };
    return { doc, writes };
  }

  it("puts the plans on the write and posts nothing when supported", () => {
    const { doc, writes } = fakeDoc(true);
    updateWithCommentNotifications(doc, () => {}, [plan]);

    expect(writes).toEqual([
      {
        events: [
          {
            type: "comment.mention",
            payload: {
              threadId: "t1",
              commentId: "c1",
              recipientUserIds: [2],
              preview: "hi",
            },
          },
        ],
      },
    ]);
    expect(report).not.toHaveBeenCalled();
  });

  it("writes plainly and posts when unsupported", () => {
    const { doc, writes } = fakeDoc(false);
    updateWithCommentNotifications(doc, () => {}, [plan]);

    expect(writes).toEqual([{ events: undefined }]);
    expect(report).toHaveBeenCalledWith(plan);
  });

  it("writes plainly and posts when the events are refused", () => {
    const { doc, writes } = fakeDoc(true, true);
    const updater = vi.fn();
    updateWithCommentNotifications(doc, updater, [plan]);

    expect(updater).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([{ events: undefined }]);
    expect(report).toHaveBeenCalledWith(plan);
  });

  it("propagates the updater's own failure and posts nothing", () => {
    const { doc } = fakeDoc(true);
    const updater = vi.fn(() => {
      throw new Error("Thread not found: t1");
    });

    expect(() => updateWithCommentNotifications(doc, updater, [plan])).toThrow(
      "Thread not found",
    );
    expect(updater).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();
  });

  it("writes without events when there is nothing to notify", () => {
    const { doc, writes } = fakeDoc(true);
    updateWithCommentNotifications(doc, () => {}, []);

    expect(writes).toEqual([{ events: undefined }]);
    expect(report).not.toHaveBeenCalled();
  });
});

/**
 * Each surface's store, reduced to the three writes that notify. `open`
 * writes a thread whose root comment mentions `bo`; `bo` then replies and
 * resolves it, which notifies `me` twice.
 */
interface Surface {
  name: string;
  make(): {
    doc: UpdateDoc;
    open(notify?: CommentNotifyContext): Promise<string>;
    reply(threadId: string, notify?: CommentNotifyContext): Promise<void>;
    resolve(threadId: string, notify?: CommentNotifyContext): Promise<void>;
    bodies(threadId: string): Promise<string[]>;
  };
}

const ROOT_BODY = "hi @[bo](2)";

const surfaces: Surface[] = [
  {
    name: "pdf",
    make() {
      const doc = new yorkie.Document<never>(`pdf-${Math.random()}`);
      const store = new PdfCommentStore(doc as never);
      const anchor = {
        kind: "pdf-region" as const,
        pageIndex: 0,
        rect: { x: 0, y: 0, w: 1, h: 1 },
      };
      return {
        doc: doc as unknown as UpdateDoc,
        open: async (n) => (await store.addThread(anchor, ROOT_BODY, me, n)).id,
        reply: async (id, n) => void (await store.addReply(id, "ok", bo, n)),
        resolve: (id, n) => store.setThreadResolved(id, true, bo, n),
        bodies: async (id) =>
          (await store.listThreads())
            .find((t) => t.id === id)!
            .comments.map((c) => c.body),
      };
    },
  },
  {
    name: "board",
    make() {
      const doc = makeYorkieBoardDoc();
      const store = new BoardCommentStore(doc);
      const anchor = pointAnchor({ x: 1, y: 2 });
      return {
        doc: doc as unknown as UpdateDoc,
        open: async (n) => (await store.addThread(anchor, ROOT_BODY, me, n)).id,
        reply: async (id, n) => void (await store.addReply(id, "ok", bo, n)),
        resolve: (id, n) => store.setThreadResolved(id, true, bo, n),
        bodies: async (id) =>
          (await store.listThreads())
            .find((t) => t.id === id)!
            .comments.map((c) => c.body),
      };
    },
  },
  {
    name: "docs",
    make() {
      const doc = new yorkie.Document<never>(`docs-${Math.random()}`);
      const blockId = generateBlockId();
      (doc as unknown as yorkie.Document<Record<string, unknown>>).update(
        (root) => {
          root.content = new yorkie.Tree({
            type: "doc",
            children: [
              {
                type: "block",
                attributes: {
                  id: blockId,
                  type: "paragraph",
                  alignment: DEFAULT_BLOCK_STYLE.alignment,
                },
                children: [
                  {
                    type: "inline",
                    children: [{ type: "text", value: "Hello world" }],
                  },
                ],
              },
            ],
          });
        },
      );
      const store = new YorkieCommentStore(doc as never);
      const pending = {
        startPath: [0, 0, 0],
        endPath: [0, 0, 5],
        blockId,
        quotedText: "Hello",
      };
      return {
        doc: doc as unknown as UpdateDoc,
        open: async (n) =>
          (await store.addThread(pending, ROOT_BODY, me, n)).id,
        reply: async (id, n) => void (await store.addReply(id, "ok", bo, n)),
        resolve: (id, n) => store.setThreadResolved(id, true, bo, n),
        bodies: async (id) =>
          (await store.listThreads())
            .find((t) => t.id === id)!
            .comments.map((c) => c.body),
      };
    },
  },
  {
    name: "sheets",
    make() {
      const initial = initialSpreadsheetDocument();
      const tabId = initial.tabOrder[0];
      const doc = new yorkie.Document<Record<string, unknown>>(
        `sheet-${Math.random()}`,
      );
      doc.update((root) => {
        for (const [key, value] of Object.entries(initial)) {
          root[key] = JSON.parse(JSON.stringify(value));
        }
      });
      const store = new YorkieStore(doc as never, tabId, false);
      const anchor = {
        kind: "sheet-cell" as const,
        tabId,
        rowId: "r1",
        colId: "c1",
      };
      return {
        doc: doc as unknown as UpdateDoc,
        open: async (n) => (await store.addThread(anchor, ROOT_BODY, me, n)).id,
        reply: async (id, n) => void (await store.addReply(id, "ok", bo, n)),
        resolve: (id, n) => store.setThreadResolved(id, true, bo, n),
        bodies: async (id) =>
          (await store.listThreads())
            .find((t) => t.id === id)!
            .comments.map((c) => c.body),
      };
    },
  },
];

describe.each(surfaces)("$name comment store", (surface) => {
  const notify = { documentId: DOC };

  it("attaches each write's notifications as events when supported", async () => {
    const s = surface.make();
    const calls = fakeServer(s.doc, "accept");

    const threadId = await s.open(notify);
    await s.reply(threadId, notify);
    await s.resolve(threadId, notify);

    expect(calls.map((c) => c?.events)).toEqual([
      [
        {
          type: "comment.mention",
          payload: expect.objectContaining({
            threadId,
            recipientUserIds: [2],
            preview: "hi @bo",
          }),
        },
      ],
      [
        {
          type: "comment.reply",
          payload: expect.objectContaining({
            threadId,
            recipientUserIds: [1],
            preview: "ok",
          }),
        },
      ],
      [
        {
          type: "thread.resolved",
          payload: {
            threadId,
            recipientUserIds: [1],
            preview: "hi @bo",
          },
        },
      ],
    ]);
    expect(report).not.toHaveBeenCalled();
    expect(await s.bodies(threadId)).toEqual([ROOT_BODY, "ok"]);
  });

  it("posts each write's notifications when unsupported", async () => {
    const s = surface.make();
    const calls = fakeServer(s.doc, "none");

    const threadId = await s.open(notify);
    await s.reply(threadId, notify);
    await s.resolve(threadId, notify);

    expect(calls.every((c) => c?.events === undefined)).toBe(true);
    expect(report.mock.calls.map(([p]) => [p.type, p.recipientUserIds])).toEqual([
      ["comment_mention", [2]],
      ["comment_reply", [1]],
      ["thread_resolved", [1]],
    ]);
    expect(report.mock.calls.every(([p]) => p.documentId === DOC)).toBe(true);
  });

  it("still writes the comment and posts when the events are refused", async () => {
    const s = surface.make();
    const calls = fakeServer(s.doc, "refuse");

    const threadId = await s.open(notify);
    await s.reply(threadId, notify);
    await s.resolve(threadId, notify);

    // Every write tried events first, then went out plain.
    expect(calls.map((c) => c?.events !== undefined)).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
    ]);
    expect(await s.bodies(threadId)).toEqual([ROOT_BODY, "ok"]);
    expect(report.mock.calls.map(([p]) => p.type)).toEqual([
      "comment_mention",
      "comment_reply",
      "thread_resolved",
    ]);
  });

  it("notifies nobody without a document id", async () => {
    const s = surface.make();
    const calls = fakeServer(s.doc, "accept");

    const threadId = await s.open({});
    await s.reply(threadId);
    await s.resolve(threadId);

    expect(calls.every((c) => c?.events === undefined)).toBe(true);
    expect(report).not.toHaveBeenCalled();
  });
});
