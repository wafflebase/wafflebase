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
 * Pure and dependency-free apart from the document-route grammar and the
 * per-locale wording (`messages.ts`).
 */
import { documentRoute } from '../document-link/index';
import { getLocale, type Locale } from '../i18n/index';
import { notificationMessages, type NotificationWords } from './messages';

export { notificationMessages, type NotificationWords } from './messages';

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

/**
 * One line describing what happened, in the same voice across every type,
 * in `locale` (the page's UI locale by default; the backend passes the
 * recipient's). An unrecognized type falls back to a generic sentence rather
 * than leaking its raw value, so a backend that learns a new type ahead of
 * the client degrades instead of rendering `comment_something_new`.
 *
 * A deleted actor, a document with no usable title and a missing workspace
 * relation each read as that language's generic word ("Someone", "a
 * document", "the workspace").
 */
export function notificationSentence(
  n: NotificationTextInput,
  locale: Locale = getLocale(),
): string {
  const t = notificationMessages.in(locale);
  const w: NotificationWords = {
    actor: n.actor?.username || null,
    document: n.document?.title || null,
    workspace: n.workspace?.name || null,
  };

  switch (n.type) {
    case 'comment_mention':
    case 'comment_reply':
    case 'thread_resolved':
    // Named, not "the workspace": the reader belongs to several, and this is
    // the one type that carries no document to identify itself by.
    case 'workspace_member_joined':
    // The decision is the type, not a field — "your template was reviewed"
    // would make the reader open it to learn the one thing they want to know.
    case 'template_approved':
    case 'template_rejected':
    case 'template_removed':
    // No actor, and no "you": a collaborator or an editor-share-link holder
    // can change the document too, so naming the publisher as the editor would
    // often be wrong.
    case 'template_needs_review':
    // Reviewer-facing, so it names the queue rather than "your template".
    case 'template_review_queued':
    // Chat rows carry no document, and the channel name is not on the row;
    // the preview line under the sentence says what was written.
    case 'chat_mention':
    case 'chat_thread_reply':
    // One row per DM, quoting its newest message; a group DM is a direct
    // message too.
    case 'chat_dm':
    // Owner-facing, from the delivery worker: no actor. The preview line
    // carries "<name>: <reason>", so the sentence only says what state it is.
    case 'webhook_failing':
    case 'webhook_disabled':
      return t[n.type](w);
    // Owner-facing (docs/design/report-and-block.md). The reporter is never
    // named, so a reported member cannot learn who reported them by asking an
    // owner; the preview line carries the reason, never the reported text.
    case 'content_reported':
      return n.document ? t.comment_reported(w) : t.message_reported(w);
    // Moderator-facing, like `template_review_queued`: it names the queue.
    case 'content_report_queued':
      return t.content_report_queued;
    // Author-facing, one row per form folding a burst of responses. No actor
    // (most respondents are anonymous) and no form name: the preview line
    // carries the form's title.
    case 'form_response':
      return t.form_response(formResponseCount(n));
    default:
      return t.unknown(w);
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
    // A form's responses open on its Responses tab.
    case 'form_response':
      return n.document
        ? `/${documentRoute(n.document.type) ?? 'q'}/${encodeURIComponent(n.document.id)}?tab=responses`
        : null;
    default:
      // Null when a document was deleted since — the row cascades away, but a
      // stale list in an open dropdown can still hold one.
      if (!n.document) return null;
      return `/${documentRoute(n.document.type) ?? 's'}/${n.document.id}`;
  }
}

/**
 * How many responses a `form_response` row stands for. The backend folds a
 * burst into one row, keeping the run's first seq in `threadId` and its
 * latest in `commentId`; seqs are gapless per form, so the difference is the
 * count. A row that does not parse reads as one.
 */
export function formResponseCount(
  n: Pick<NotificationTextInput, 'threadId' | 'commentId'>,
): number {
  const first = Number(n.threadId);
  const latest = Number(n.commentId);
  if (!Number.isInteger(first) || !Number.isInteger(latest)) return 1;
  return Math.max(1, latest - first + 1);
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
