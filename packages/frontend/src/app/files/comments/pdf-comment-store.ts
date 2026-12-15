import type { Document } from '@yorkie-js/react';

import type { CommentStore } from '@/components/comments/comment-store.ts';
import {
  planCommentWrite,
  updateWithCommentNotifications,
  type CommentNotifyContext,
} from '@/components/comments/notify.ts';
import type {
  Comment,
  CommentAuthor,
  PdfAnchor,
  PdfRect,
  Thread,
} from '@/types/comments.ts';
import type { YorkiePdfRoot } from '@/types/pdf-document.ts';

export interface PdfCommentStoreOptions {
  newId?: () => string;
  now?: () => number;
}

function defaultId(): string {
  return Math.random().toString(36).slice(2);
}

// Yorkie classifies integer-valued JS numbers as 32-bit Integer; store
// timestamps as BigInt (Long) and convert back at the read boundary.
function toYorkieMs(ms: number): number {
  return BigInt(ms) as unknown as number;
}
function fromYorkieMs(value: number | bigint | undefined): number | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'bigint' ? Number(value) : value;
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

const copyRect = (r: PdfRect): PdfRect => ({ x: r.x, y: r.y, w: r.w, h: r.h });

/**
 * Deep-copy an anchor field by field. Every value is read off the Yorkie
 * proxy explicitly — a spread would carry live proxy objects out of the CRDT,
 * which is the bug this whole copy layer exists to prevent.
 */
function copyAnchor(anchor: PdfAnchor): PdfAnchor {
  if (anchor.kind === 'pdf-text') {
    return {
      kind: 'pdf-text',
      pageIndex: anchor.pageIndex,
      rects: Array.from(anchor.rects ?? []).map(copyRect),
      quote: anchor.quote,
    };
  }
  return {
    kind: 'pdf-region',
    pageIndex: anchor.pageIndex,
    rect: copyRect(anchor.rect),
  };
}

/** Deep-copy a thread out of the Yorkie proxy into plain JS. */
export function copyPdfThread(t: Thread<PdfAnchor>): Thread<PdfAnchor> {
  const copy: Thread<PdfAnchor> = {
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
  if (body.trim().length === 0) throw new Error('Comment body cannot be empty');
  return body;
}

export class PdfCommentStore implements CommentStore<PdfAnchor> {
  private readonly doc: Document<YorkiePdfRoot>;
  private readonly newId: () => string;
  private readonly now: () => number;
  private readonly subscribers = new Set<() => void>();
  private readonly unsubscribeRoot: () => void;

  constructor(doc: Document<YorkiePdfRoot>, opts: PdfCommentStoreOptions = {}) {
    this.doc = doc;
    this.newId = opts.newId ?? defaultId;
    this.now = opts.now ?? (() => Date.now());
    const off = doc.subscribe(() => this.notify());
    this.unsubscribeRoot = off as unknown as () => void;
  }

  dispose(): void {
    this.unsubscribeRoot();
    this.subscribers.clear();
  }

  async addThread(
    anchor: PdfAnchor,
    body: string,
    author: CommentAuthor,
    notify?: CommentNotifyContext,
  ): Promise<Thread<PdfAnchor>> {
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
        event: 'thread',
        actorUserId: author.userId,
        thread: { id: threadId, comments: [comment] },
        comment,
      };
    });

    updateWithCommentNotifications(
      this.doc,
      (root) => {
        // Seeded at bootstrap (initialPdfRoot); guard only for legacy docs.
        if (!root.comments) root.comments = {};
        root.comments[threadId] = {
          id: threadId,
          anchor: copyAnchor(anchor),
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
    if (!stored) throw new Error('addThread: thread vanished after insert');
    return copyPdfThread(stored);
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
        event: 'reply',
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
    // Only resolving is worth a notification; reopening is not an event
    // anyone is waiting on.
    const plans = resolved
      ? planCommentWrite(notify, () => {
          const thread = this.findThread(threadId);
          return thread
            ? { event: 'resolve', actorUserId: by.userId, thread }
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

  async listThreads(opts?: { resolved?: boolean }): Promise<Thread<PdfAnchor>[]> {
    const map = this.doc.getRoot().comments;
    if (!map) return [];
    const all = Object.values(map).map(copyPdfThread);
    if (opts?.resolved === undefined) return all;
    return all.filter((t) => t.resolved === opts.resolved);
  }

  subscribe(cb: () => void): () => void {
    this.subscribers.add(cb);
    return () => {
      this.subscribers.delete(cb);
    };
  }

  /** A plain copy of the thread as it stands, before a write. */
  private findThread(threadId: string): Thread<PdfAnchor> | undefined {
    const stored = this.doc.getRoot().comments?.[threadId];
    return stored ? copyPdfThread(stored) : undefined;
  }

  private requireThread(root: YorkiePdfRoot, threadId: string): Thread<PdfAnchor> {
    const thread = root.comments?.[threadId];
    if (!thread) throw new Error(`Thread not found: ${threadId}`);
    return thread as Thread<PdfAnchor>;
  }

  private notify(): void {
    for (const cb of this.subscribers) cb();
  }
}
