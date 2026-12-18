import { documentsApiMessages } from "./documents.messages";
import type { DocumentType } from "@/types/documents";
import { fetchWithAuth } from "./auth";
import { assertOk } from "./http-error";

/**
 * The comment events a *client* may report. Its own union, not a subtraction
 * from `NotificationType`: the report endpoint accepts exactly these, and
 * deriving it with `Exclude` meant every server-created type added later
 * silently widened what a client was allowed to claim happened.
 */
export type CommentNotificationType =
  | "comment_mention"
  | "comment_reply"
  | "thread_resolved";

export type NotificationType =
  | CommentNotificationType
  | "workspace_member_joined"
  // Created server-side when a reviewer decides a template submission. The
  // decision is the type, so the dropdown can render one sentence per outcome.
  | "template_approved"
  | "template_rejected"
  | "template_removed"
  // The publisher edited the document behind an approved public listing, so it
  // left the gallery and is waiting to be reviewed again.
  | "template_needs_review"
  // Addressed to the reviewer allowlist: something is waiting in the queue.
  | "template_review_queued"
  // Created server-side when a chat message is posted. Both carry the channel
  // id in `threadId` and the message id in `commentId`, and no document.
  | "chat_mention"
  | "chat_thread_reply"
  // One row per DM or group DM, folded: it quotes the DM's newest message
  // and is read once the reader has read that far (docs/design/chat.md).
  | "chat_dm"
  // Created server-side for every workspace owner when a webhook keeps
  // failing (sent once per failure streak) or is turned off. No document;
  // `threadId` carries the webhook id, `preview` its name and the reason.
  | "webhook_failing"
  | "webhook_disabled"
  // Report and Block (docs/design/report-and-block.md). `content_reported`
  // goes to workspace owners who can read the content and names no reporter;
  // `content_report_queued` goes to the moderator allowlist.
  | "content_reported"
  | "content_report_queued"
  // Created server-side for a form's author when `settings.notify` is on.
  // One row per form, folded: `threadId` is the unread run's first response
  // seq, `commentId` its latest, `preview` the form title.
  | "form_response";

export interface Notification {
  id: string;
  type: NotificationType;
  /** Null once the acting user is deleted. */
  actor: { id: number; username: string; photo: string | null } | null;
  /** Null for workspace-level notifications. */
  document: { id: string; title: string; type: DocumentType } | null;
  /**
   * The workspace the event happened in. It is what names and links a
   * notification that has no document; nullable so a workspace deleted since
   * the row was written degrades to a row that goes nowhere.
   */
  workspace: { id: string; name: string } | null;
  threadId: string | null;
  commentId: string | null;
  preview: string | null;
  readAt: string | null;
  createdAt: string;
}

/** What the client reports after writing a comment to the CRDT. */
export interface CommentNotificationInput {
  type: CommentNotificationType;
  documentId: string;
  threadId: string;
  commentId?: string;
  recipientUserIds: number[];
  preview: string;
}

const base = () => `${import.meta.env.VITE_BACKEND_API_URL}/notifications`;

/** Mirrors the backend's `LIST_PAGE_SIZE`: a shorter page is the last one. */
export const NOTIFICATIONS_PAGE_SIZE = 20;

/**
 * Where the next page starts: the `(createdAt, id)` of the previous page's
 * last row. Both halves, because one report inserts its whole batch at a
 * single instant and a timestamp alone would skip the rest of that batch.
 */
export interface NotificationCursor {
  before: string;
  beforeId: string;
}

/** Most recent notifications, newest first. `cursor` pages backwards. */
export async function fetchNotifications(
  cursor?: NotificationCursor,
): Promise<Notification[]> {
  const url = new URL(base());
  if (cursor) {
    url.searchParams.set("before", cursor.before);
    url.searchParams.set("beforeId", cursor.beforeId);
  }
  const response = await fetchWithAuth(url.toString());
  await assertOk(response, documentsApiMessages().loadNotificationsFailed);
  return response.json();
}

export async function fetchUnreadCount(): Promise<number> {
  const response = await fetchWithAuth(`${base()}/unread-count`);
  await assertOk(response, documentsApiMessages().loadUnreadCountFailed);
  const body: { count: number } = await response.json();
  return body.count;
}

/** Omit `ids` to mark everything read. */
export async function markNotificationsRead(ids?: string[]): Promise<void> {
  const response = await fetchWithAuth(`${base()}/read`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(ids ? { ids } : {}),
  });
  await assertOk(response, documentsApiMessages().markNotificationsReadFailed);
}

/**
 * Tell the backend a comment event happened. Comments live in Yorkie, so the
 * server cannot see them; it authorizes this report rather than trusting it.
 */
export async function reportCommentNotification(
  input: CommentNotificationInput,
): Promise<void> {
  const response = await fetchWithAuth(`${base()}/comment`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  await assertOk(response, documentsApiMessages().reportCommentNotificationFailed);
}
