import {
  reportCommentNotification,
  type CommentNotificationInput,
} from '@/api/notifications';
import type { Comment, Thread } from '@/types/comments';
import { planCommentNotifications as planShared } from '@wafflebase/sheets';
import type { ChangeEventInput } from '@yorkie-js/sdk';

import { toCommentChangeEvents } from './comment-change-events';

export interface CommentEvent {
  /** `thread` opens one, `reply` appends, `resolve` closes it. */
  event: 'thread' | 'reply' | 'resolve';
  documentId: string;
  /** The acting user's `CommentAuthor.userId`. */
  actorUserId: string;
  /** Thread state *after* the write; only its id and comments are read. */
  thread: Pick<Thread, 'id' | 'comments'>;
  /** The comment just written. Absent for `resolve`. */
  comment?: Comment;
}

/**
 * Decide which notifications a comment event should produce.
 *
 * The rule itself is `@wafflebase/sheets`' `planCommentNotifications` — a
 * reply notifies the thread's earlier participants minus anyone that same
 * reply *mentions*, and the actor is excluded everywhere — shared with the
 * backend's `/api/v1` comment routes, which write comments of their own and
 * have to reach the same answer. This is the browser's adapter onto it: the
 * `Thread` here carries anchor variants sheets does not know, and the request
 * body is the frontend's `CommentNotificationInput`.
 *
 * The backend re-checks membership and re-applies its own caps; this only
 * decides intent, so an event with nobody to notify costs no request at all.
 */
export function planCommentNotifications(
  input: CommentEvent,
): CommentNotificationInput[] {
  return planShared({
    event: input.event,
    documentId: input.documentId,
    actorUserId: input.actorUserId,
    thread: { id: input.thread.id, comments: input.thread.comments },
    comment: input.comment,
  });
}

/**
 * Where a store's comment write should report its notifications. Absent, or
 * without a `documentId` (an anonymous share-link session), the write reports
 * nothing: there is no document to attribute a notification to.
 */
export interface CommentNotifyContext {
  documentId?: string;
}

/**
 * Plan the notifications for a comment write the caller is about to make.
 * `build` describes the event with the thread as it will be *after* the
 * write; it runs only when there is a document to notify about, so a store
 * pays for reading the thread only when it will be used.
 */
export function planCommentWrite(
  notify: CommentNotifyContext | undefined,
  build: () => Omit<CommentEvent, 'documentId'> | undefined,
): CommentNotificationInput[] {
  const documentId = notify?.documentId;
  if (!documentId) return [];
  const event = build();
  if (!event) return [];
  return planCommentNotifications({ ...event, documentId });
}

/**
 * Report planned notifications through `POST /notifications/comment`.
 * Fire-and-forget by design: the comment is already committed to the CRDT,
 * so a failed notification must never surface an error to the author or
 * block the UI.
 */
export function postCommentNotifications(
  plans: readonly CommentNotificationInput[],
): void {
  for (const plan of plans) {
    void reportCommentNotification(plan).catch((err: unknown) => {
      console.warn('[notifications] report failed', err);
    });
  }
}

/**
 * The part of a Yorkie `Document` a comment write needs. `R` is the root.
 */
export interface CommentWriteDoc<R> {
  update(
    updater: (root: R) => void,
    options?: { events?: ChangeEventInput[] },
  ): void;
  supportsChangeEvents(): boolean;
}

/**
 * Make a comment write and deliver its planned notifications.
 *
 * When the server can take change events, the notifications ride on the
 * write's own change (`doc.update(updater, { events })`), and Yorkie delivers
 * them to the backend once the change is stored — attributed to the user the
 * auth webhook verified. Otherwise the write goes out plain and the
 * notifications are POSTed after it, as before change events existed. Both
 * paths use the same dedupe keys, so a backend that sees both writes one row.
 *
 * Notifications never block or fail the write. `update` checks events before
 * it runs the updater, so a refusal there (a limit, the document detached, the
 * capability gone) leaves the document untouched: the write is retried
 * without events and the notifications are POSTed. An error from the updater
 * itself, or anything after it, is the write's own failure and propagates as
 * it would without events — and nothing is POSTed for a comment that was
 * never written.
 */
export function updateWithCommentNotifications<R>(
  doc: CommentWriteDoc<R>,
  updater: (root: R) => void,
  plans: readonly CommentNotificationInput[],
): void {
  const events =
    plans.length > 0 && doc.supportsChangeEvents()
      ? toCommentChangeEvents(plans)
      : null;
  if (events) {
    let ran = false;
    try {
      doc.update(
        (root) => {
          ran = true;
          updater(root);
        },
        { events },
      );
      return;
    } catch (err) {
      if (ran) throw err;
      console.warn('[notifications] change events refused, posting', err);
    }
  }
  doc.update(updater);
  postCommentNotifications(plans);
}
