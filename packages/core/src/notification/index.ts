/**
 * Notification text: the sentence a notification reads as, and the route it
 * opens.
 *
 * The frontend's bell renders these, and the backend sends the same sentence
 * and route as an APNs push. Each side used to carry its own copy kept in step
 * by a comment; a push that says something other than the row it opens, or
 * opens somewhere else, is a drift nobody notices until a user does — so the
 * rule lives here, once.
 *
 * Pure and dependency-free apart from the document-route grammar.
 */
import { documentRoute } from '../document-link/index';

/**
 * The fields of a notification row these helpers read. Structural, so the
 * frontend's API type and the backend's Prisma select both satisfy it.
 */
export interface NotificationTextInput {
  type: string;
  /** Null once the acting user is deleted. */
  actor: { username: string } | null;
  /** Null for workspace-level notifications, or a document deleted since. */
  document: { id: string; title: string; type: string } | null;
  /** Null when the workspace relation is missing. */
  workspace: { id: string; name: string } | null;
  threadId: string | null;
  commentId: string | null;
}

/** Shown when the acting user has been deleted (`actor` is null). */
const UNKNOWN_ACTOR = 'Someone';
/** Shown when a document row exists but carries no usable title. */
const UNTITLED_DOCUMENT = 'a document';
/** Shown when the workspace relation is missing or carries no usable name. */
const UNNAMED_WORKSPACE = 'the workspace';

/**
 * One line describing what happened, in the same voice across every type.
 * An unrecognized type falls back to a generic sentence rather than leaking
 * its raw value, so a backend that learns a new type ahead of the client
 * degrades instead of rendering `comment_something_new`.
 */
export function notificationSentence(n: NotificationTextInput): string {
  const actor = n.actor?.username || UNKNOWN_ACTOR;
  const document = n.document?.title || UNTITLED_DOCUMENT;
  const workspace = n.workspace?.name || UNNAMED_WORKSPACE;

  switch (n.type) {
    case 'comment_mention':
      return `${actor} mentioned you in ${document}`;
    case 'comment_reply':
      return `${actor} replied to your comment in ${document}`;
    case 'thread_resolved':
      return `${actor} resolved your comment in ${document}`;
    // Named, not "the workspace": the reader belongs to several, and this is
    // the one type that carries no document to identify itself by.
    case 'workspace_member_joined':
      return `${actor} joined ${workspace}`;
    // The decision is the type, not a field — "your template was reviewed"
    // would make the reader open it to learn the one thing they want to know.
    case 'template_approved':
      return `Your template ${document} is now in the public gallery`;
    case 'template_rejected':
      return `Your template ${document} was not accepted into the gallery`;
    case 'template_removed':
      return `Your template ${document} was removed from the gallery`;
    // No actor, and no "you": a collaborator or an editor-share-link holder
    // can change the document too, so naming the publisher as the editor would
    // often be wrong.
    case 'template_needs_review':
      return `${document} left the public gallery for review after it changed`;
    // Reviewer-facing, so it names the queue rather than "your template".
    case 'template_review_queued':
      return `${document} is waiting in the template review queue`;
    // Chat rows carry no document, and the channel name is not on the row;
    // the preview line under the sentence says what was written.
    case 'chat_mention':
      return `${actor} mentioned you in chat`;
    case 'chat_thread_reply':
      return `${actor} replied to a thread you're in`;
    // One row per DM, quoting its newest message; a group DM is a direct
    // message too.
    case 'chat_dm':
      return `${actor} sent you a direct message`;
    // Owner-facing, from the delivery worker: no actor. The preview line
    // carries "<name>: <reason>", so the sentence only says what state it is.
    case 'webhook_failing':
      return `A webhook in ${workspace} has been failing and will be turned off soon`;
    case 'webhook_disabled':
      return `A webhook in ${workspace} was turned off`;
    // Owner-facing (docs/design/report-and-block.md). The reporter is never
    // named, so a reported member cannot learn who reported them by asking an
    // owner; the preview line carries the reason, never the reported text.
    case 'content_reported':
      return n.document
        ? `A comment in ${document} was reported`
        : `A message in ${workspace} was reported`;
    // Moderator-facing, like `template_review_queued`: it names the queue.
    case 'content_report_queued':
      return 'A report is waiting in the moderation queue';
    default:
      return `${actor} sent you a notification`;
  }
}

/**
 * Where opening the notification goes, or null when there is nowhere useful.
 *
 * The destination follows from **what happened**, not from which rows the
 * notification happens to carry — two types would be wrong under a rule that
 * just opens any attached document. A workspace join carries no document and
 * still has a destination; a review-queue nudge carries one its recipient
 * cannot open, because a reviewer is on a global allowlist and is not a member
 * of the publishing workspace.
 *
 * Unknown types keep the document behaviour, so a type this client has not
 * learned yet degrades to opening what it is about rather than to nothing.
 */
export function notificationHref(n: NotificationTextInput): string | null {
  switch (n.type) {
    // The member list is a section of the settings page; there is no members
    // route. Both recipient classes — workspace owners and the invite's
    // creator — are members, so the page is theirs to open.
    case 'workspace_member_joined':
      return n.workspace ? `/w/${n.workspace.id}/settings` : null;
    // Reviewer-facing. The queue is the whole point of the notification: it is
    // a page nobody remembers to open on their own.
    case 'template_review_queued':
      return '/admin/templates';
    // Moderators are members of nothing; the queue is where they act.
    case 'content_report_queued':
      return '/admin/reports';
    // The webhook id rides in `threadId`; without it, the settings section
    // still lists every webhook. Recipients are owners, who can open both.
    case 'webhook_failing':
    case 'webhook_disabled': {
      if (!n.workspace) return null;
      const settings = `/w/${encodeURIComponent(n.workspace.id)}/settings`;
      return n.threadId
        ? `${settings}/webhooks/${encodeURIComponent(n.threadId)}`
        : `${settings}#webhooks`;
    }
    // A reported message rides like a mention (channel in `threadId`, message
    // in `commentId`); a reported comment carries its document instead, and
    // opens it the way every document row does.
    case 'content_reported':
      if (n.document) {
        return `/${documentRoute(n.document.type) ?? 's'}/${n.document.id}`;
      }
      return chatHref(n);
    case 'chat_mention':
    case 'chat_thread_reply':
    case 'chat_dm':
      return chatHref(n);
    default:
      // Null when a document was deleted since — the row cascades away, but a
      // stale list in an open dropdown can still hold one.
      if (!n.document) return null;
      return `/${documentRoute(n.document.type) ?? 's'}/${n.document.id}`;
  }
}

/**
 * A chat row's link. The channel id rides in `threadId`, the message in
 * `commentId`; the chat page opens the thread itself when that message is a
 * reply.
 */
function chatHref(n: NotificationTextInput): string | null {
  if (!n.workspace || !n.threadId) return null;
  const channel = `/w/${n.workspace.id}/chat/${encodeURIComponent(n.threadId)}`;
  return n.commentId
    ? `${channel}?message=${encodeURIComponent(n.commentId)}`
    : channel;
}
