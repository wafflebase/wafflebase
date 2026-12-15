import type {
  Comment,
  CommentAnchor,
  CommentAuthor,
  Thread,
} from './types.ts';
import type { CommentNotifyContext } from './notify.ts';

/**
 * `AnchorInput` is what the caller passes to addThread; `A` is what's
 * persisted. They are usually the same — sheets passes its stored
 * `sheet-cell` anchor directly. Docs differs: the caller passes path
 * endpoints that the Yorkie store turns into a CRDT-stable `posRange`
 * inside the same `doc.update()` transaction.
 */
export interface CommentStore<
  A extends CommentAnchor = CommentAnchor,
  AnchorInput = A,
> {
  /**
   * `notify`, on the three writes that can notify someone, names the
   * document to report the comment's notifications for. A Yorkie-backed
   * store attaches them to the write's own change when the server can take
   * change events, and POSTs them otherwise (`updateWithCommentNotifications`).
   */
  addThread(
    input: AnchorInput,
    body: string,
    author: CommentAuthor,
    notify?: CommentNotifyContext,
  ): Promise<Thread<A>>;
  addReply(
    threadId: string,
    body: string,
    author: CommentAuthor,
    notify?: CommentNotifyContext,
  ): Promise<Comment>;
  editComment(threadId: string, commentId: string, body: string): Promise<void>;
  deleteComment(threadId: string, commentId: string): Promise<void>;
  setThreadResolved(
    threadId: string,
    resolved: boolean,
    by: CommentAuthor,
    notify?: CommentNotifyContext,
  ): Promise<void>;
  /**
   * Read threads. Filter by resolved state; anchor-based filtering belongs
   * to the UI because anchor resolution is a live tree operation.
   */
  listThreads(opts?: { resolved?: boolean }): Promise<Thread<A>[]>;
  /**
   * Subscribe to thread-set changes (add/remove/edit) from both local and
   * remote sources. Returns unsubscribe.
   */
  subscribe(cb: () => void): () => void;
}
