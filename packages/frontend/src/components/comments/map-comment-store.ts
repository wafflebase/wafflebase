import type { Document } from "@yorkie-js/react";

import type {
  Comment,
  CommentAnchor,
  CommentAuthor,
  Thread,
} from "@/types/comments.ts";
import type { CommentStore } from "./comment-store.ts";
import {
  planCommentWrite,
  updateWithCommentNotifications,
  type CommentNotifyContext,
} from "./notify.ts";

/** A document root that keeps its threads in a map by thread id. */
export interface CommentMapRoot<A extends CommentAnchor> {
  comments?: { [threadId: string]: Thread<A> };
}

/** What a kind of document adds to {@link MapCommentStore}: its anchors. */
export interface AnchorCodec<A extends CommentAnchor> {
  kind: A["kind"];
  /**
   * Field-by-field copy: a spread would carry live Yorkie proxies out of the
   * CRDT, and an undefined optional must not be written as a key.
   */
  copy: (anchor: A) => A;
}

export interface MapCommentStoreOptions {
  newId?: () => string;
  now?: () => number;
}

function defaultId(): string {
  return Math.random().toString(36).slice(2);
}

// Yorkie classifies integer-valued JS numbers as 32-bit Integer; store
// timestamps as BigInt (Long) and convert back at the read boundary.
export function toYorkieMs(ms: number): number {
  return BigInt(ms) as unknown as number;
}
export function fromYorkieMs(value: number | bigint | undefined): number | undefined {
  if (value === undefined) return undefined;
  return typeof value === "bigint" ? Number(value) : value;
}

function copyAuthor(a: CommentAuthor): CommentAuthor {
  const copy: CommentAuthor = { userId: a.userId, username: a.username };
  if (a.photo !== undefined) copy.photo = a.photo;
  return copy;
}

function copyComment(c: Comment): Comment {
  const copy: Comment = {
    id: c.id,
    author: copyAuthor(c.author),
    body: c.body,
    createdAt: fromYorkieMs(c.createdAt)!,
  };
  const editedAt = fromYorkieMs(c.editedAt);
  if (editedAt !== undefined) copy.editedAt = editedAt;
  return copy;
}

/** Deep-copy a thread out of the Yorkie proxy into plain JS. */
export function copyThread<A extends CommentAnchor>(
  t: Thread<A>,
  copyAnchor: (anchor: A) => A,
): Thread<A> {
  const copy: Thread<A> = {
    id: t.id,
    anchor: copyAnchor(t.anchor),
    comments: Array.from(t.comments ?? []).map(copyComment),
    resolved: t.resolved,
    createdAt: fromYorkieMs(t.createdAt)!,
  };
  const resolvedAt = fromYorkieMs(t.resolvedAt);
  if (resolvedAt !== undefined) copy.resolvedAt = resolvedAt;
  if (t.resolvedBy !== undefined) copy.resolvedBy = copyAuthor(t.resolvedBy);
  return copy;
}

function assertNonEmptyBody(body: string): string {
  if (body.trim().length === 0) throw new Error("Comment body cannot be empty");
  return body;
}

/**
 * Comment threads at `root.comments[threadId]`. The backend's copy path
 * (`stripComments`) drops that key from a copied document.
 *
 * Writes open their own `doc.update`: they come from the comment panel and
 * composer, never from inside an editor store's `batch()`, so there is no batch
 * to nest into. Each write is its own Yorkie change, which means the editor's
 * Mod+Z can undo the latest comment write like any other local change: a known
 * limitation of Yorkie's history, which has no per-change opt-out.
 */
export class MapCommentStore<A extends CommentAnchor, R extends CommentMapRoot<A>>
  implements CommentStore<A>
{
  private readonly doc: Document<R>;
  private readonly codec: AnchorCodec<A>;
  private readonly newId: () => string;
  private readonly now: () => number;
  private readonly subscribers = new Set<() => void>();
  private readonly unsubscribeRoot: () => void;

  constructor(doc: Document<R>, codec: AnchorCodec<A>, opts: MapCommentStoreOptions = {}) {
    this.doc = doc;
    this.codec = codec;
    this.newId = opts.newId ?? defaultId;
    this.now = opts.now ?? (() => Date.now());
    // Content events only. Presence traffic (every peer cursor
    // move) must not re-list the threads.
    const off = doc.subscribe((e: { type: string }) => {
      if (
        e.type === "local-change" ||
        e.type === "remote-change" ||
        e.type === "snapshot"
      ) {
        this.notify();
      }
    });
    this.unsubscribeRoot = off as unknown as () => void;
  }

  dispose(): void {
    this.unsubscribeRoot();
    this.subscribers.clear();
  }

  async addThread(
    anchor: A,
    body: string,
    author: CommentAuthor,
    notify?: CommentNotifyContext,
  ): Promise<Thread<A>> {
    const text = assertNonEmptyBody(body);
    const threadId = this.newId();
    const rootCommentId = this.newId();
    const ts = this.now();
    const plans = planCommentWrite(notify, () => {
      const comment: Comment = {
        id: rootCommentId,
        author: copyAuthor(author),
        body: text,
        createdAt: ts,
      };
      return {
        event: "thread",
        actorUserId: author.userId,
        thread: { id: threadId, comments: [comment] },
        comment,
      };
    });
    updateWithCommentNotifications(
      this.doc,
      (root) => {
        // Seeded when an editor attaches; guarded for a document attached
        // before the seed existed.
        if (!root.comments) root.comments = {};
        root.comments[threadId] = {
          id: threadId,
          anchor: this.codec.copy(anchor),
          comments: [
            {
              id: rootCommentId,
              author: copyAuthor(author),
              body: text,
              createdAt: toYorkieMs(ts),
            },
          ],
          resolved: false,
          createdAt: toYorkieMs(ts),
        };
      },
      plans,
    );
    const stored = this.doc.getRoot().comments?.[threadId];
    if (!stored) throw new Error("addThread: thread vanished after insert");
    return this.copy(stored);
  }

  async addReply(
    threadId: string,
    body: string,
    author: CommentAuthor,
    notify?: CommentNotifyContext,
  ): Promise<Comment> {
    const text = assertNonEmptyBody(body);
    const reply: Comment = {
      id: this.newId(),
      author: copyAuthor(author),
      body: text,
      createdAt: toYorkieMs(this.now()),
    };
    const plans = planCommentWrite(notify, () => {
      const before = this.findThread(threadId);
      if (!before) return undefined;
      const comment = copyComment(reply);
      return {
        event: "reply",
        actorUserId: author.userId,
        thread: { id: threadId, comments: [...before.comments, comment] },
        comment,
      };
    });
    updateWithCommentNotifications(
      this.doc,
      (root) => {
        this.requireThread(root, threadId).comments.push(reply);
      },
      plans,
    );
    return copyComment(reply);
  }

  async editComment(threadId: string, commentId: string, body: string): Promise<void> {
    const text = assertNonEmptyBody(body);
    const editedAt = toYorkieMs(this.now());
    this.doc.update((root) => {
      const t = this.requireThread(root, threadId);
      const c = t.comments.find((x) => x.id === commentId);
      if (!c) throw new Error(`Comment not found: ${commentId}`);
      c.body = text;
      c.editedAt = editedAt;
    });
  }

  async deleteComment(threadId: string, commentId: string): Promise<void> {
    this.doc.update((root) => {
      const t = this.requireThread(root, threadId);
      const idx = t.comments.findIndex((c) => c.id === commentId);
      if (idx < 0) throw new Error(`Comment not found: ${commentId}`);
      if (idx === 0) {
        delete root.comments![threadId];
        return;
      }
      t.comments.splice(idx, 1);
    });
  }

  async setThreadResolved(
    threadId: string,
    resolved: boolean,
    by: CommentAuthor,
    notify?: CommentNotifyContext,
  ): Promise<void> {
    const ts = toYorkieMs(this.now());
    // Reopening is not an event anyone is waiting on.
    const plans = resolved
      ? planCommentWrite(notify, () => {
          const thread = this.findThread(threadId);
          return thread
            ? { event: "resolve", actorUserId: by.userId, thread }
            : undefined;
        })
      : [];
    updateWithCommentNotifications(
      this.doc,
      (root) => {
        const t = this.requireThread(root, threadId);
        t.resolved = resolved;
        if (resolved) {
          t.resolvedAt = ts;
          t.resolvedBy = copyAuthor(by);
        } else {
          delete t.resolvedAt;
          delete t.resolvedBy;
        }
      },
      plans,
    );
  }

  async listThreads(opts?: { resolved?: boolean }): Promise<Thread<A>[]> {
    return this.listThreadsSync(opts);
  }

  /** Synchronous read, for a pin layer. */
  listThreadsSync(opts?: { resolved?: boolean }): Thread<A>[] {
    const map = this.doc.getRoot().comments;
    if (!map) return [];
    const all = Object.values(map)
      .filter((t) => t?.anchor?.kind === this.codec.kind)
      .map((t) => this.copy(t))
      .sort((a, b) => a.createdAt - b.createdAt);
    if (opts?.resolved === undefined) return all;
    return all.filter((t) => t.resolved === opts.resolved);
  }

  subscribe(cb: () => void): () => void {
    this.subscribers.add(cb);
    return () => {
      this.subscribers.delete(cb);
    };
  }

  private copy(thread: Thread<A>): Thread<A> {
    return copyThread(thread, this.codec.copy);
  }

  /** A plain copy of the thread as it stands, before a write. */
  private findThread(threadId: string): Thread<A> | undefined {
    const stored = this.doc.getRoot().comments?.[threadId];
    return stored ? this.copy(stored) : undefined;
  }

  private requireThread(root: R, threadId: string): Thread<A> {
    const thread = root.comments?.[threadId];
    if (!thread) throw new Error(`Thread not found: ${threadId}`);
    return thread as Thread<A>;
  }

  private notify(): void {
    for (const cb of this.subscribers) cb();
  }
}
