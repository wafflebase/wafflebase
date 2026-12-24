import { useCallback, useEffect, useRef, useState } from "react";

import type { CommentAnchor, CommentAuthor, Thread } from "@/types/comments";
import type { CommentMapRoot, MapCommentStore } from "./map-comment-store";

export interface CommentThreads<A extends CommentAnchor> {
  threads: Thread<A>[];
  /** The new thread's id, or `null` when nothing could be written. */
  addThread: (anchor: A, body: string) => Promise<string | null>;
  addReply: (threadId: string, body: string) => Promise<void>;
  setResolved: (threadId: string, resolved: boolean) => Promise<void>;
  editComment: (threadId: string, commentId: string, body: string) => Promise<void>;
  deleteComment: (threadId: string, commentId: string) => Promise<void>;
}

/**
 * The threads of a {@link MapCommentStore} as React state, with its writes made
 * by `author`. Without an author, or read-only, every write is a no-op.
 */
export function useCommentThreads<
  A extends CommentAnchor,
  R extends CommentMapRoot<A>,
>({
  store,
  author,
  readOnly,
  documentId,
}: {
  store: MapCommentStore<A, R> | null;
  author: CommentAuthor | null;
  readOnly: boolean;
  /** Names the document in notifications; none are sent without it. */
  documentId?: string;
}): CommentThreads<A> {
  const [threads, setThreads] = useState<Thread<A>[]>([]);

  // The store reports content changes only (no presence). The signature check
  // skips the React commit when an edit elsewhere left the threads untouched,
  // as most edits of a busy document do.
  const signatureRef = useRef("");
  const refresh = useCallback(() => {
    const next = store?.listThreadsSync() ?? [];
    const signature = JSON.stringify(next);
    if (signature === signatureRef.current) return;
    signatureRef.current = signature;
    setThreads(next);
  }, [store]);
  useEffect(() => {
    refresh();
    return store?.subscribe(refresh);
  }, [store, refresh]);

  const addThread = useCallback(
    async (anchor: A, body: string) => {
      if (!store || !author || readOnly) return null;
      const t = await store.addThread(anchor, body, author, { documentId });
      refresh();
      return t.id;
    },
    [store, author, readOnly, documentId, refresh],
  );
  const addReply = useCallback(
    async (threadId: string, body: string) => {
      if (!store || !author || readOnly) return;
      await store.addReply(threadId, body, author, { documentId });
      refresh();
    },
    [store, author, readOnly, documentId, refresh],
  );
  const setResolved = useCallback(
    async (threadId: string, resolved: boolean) => {
      if (!store || !author || readOnly) return;
      await store.setThreadResolved(threadId, resolved, author, { documentId });
      refresh();
    },
    [store, author, readOnly, documentId, refresh],
  );
  const editComment = useCallback(
    async (threadId: string, commentId: string, body: string) => {
      if (!store || readOnly) return;
      await store.editComment(threadId, commentId, body);
      refresh();
    },
    [store, readOnly, refresh],
  );
  const deleteComment = useCallback(
    async (threadId: string, commentId: string) => {
      if (!store || readOnly) return;
      await store.deleteComment(threadId, commentId);
      refresh();
    },
    [store, readOnly, refresh],
  );

  return { threads, addThread, addReply, setResolved, editComment, deleteComment };
}
