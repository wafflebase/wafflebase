import { documentRoute } from '@wafflebase/core/document-link';
import type { ApnsPayload } from './apns.client';

/** The notification row a push is built from (the bell's own select). */
export interface PushNotificationRow {
  type: string;
  workspaceId: string;
  documentId: string | null;
  threadId: string | null;
  commentId: string | null;
  preview: string | null;
  actor: { username: string } | null;
  document: { id: string; title: string; type: string } | null;
  workspace: { id: string; name: string } | null;
}

export interface PushMessage {
  payload: ApnsPayload;
  collapseId: string | null;
}

/** APNs refuses an alert payload above 4 KB. */
export const MAX_PAYLOAD_BYTES = 4096;
/** A lock-screen title is one or two lines; longer is cut, not wrapped. */
const MAX_TITLE_LENGTH = 178;
/** The preview is already capped at 200 on the row; this is a backstop. */
const MAX_BODY_LENGTH = 400;

const UNKNOWN_ACTOR = 'Someone';
const UNTITLED_DOCUMENT = 'a document';
const UNNAMED_WORKSPACE = 'the workspace';

/**
 * The sentence the bell shows for this notification, as the push title.
 *
 * Mirrors `notificationSentence` in the frontend's
 * `components/notifications/notification-text.ts` word for word, so a push
 * and the row it opens say the same thing. Keep the two in lockstep; an
 * unknown type falls back to the same generic sentence there and here.
 */
export function pushTitle(n: PushNotificationRow): string {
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
    case 'workspace_member_joined':
      return `${actor} joined ${workspace}`;
    case 'template_approved':
      return `Your template ${document} is now in the public gallery`;
    case 'template_rejected':
      return `Your template ${document} was not accepted into the gallery`;
    case 'template_removed':
      return `Your template ${document} was removed from the gallery`;
    case 'template_needs_review':
      return `${document} left the public gallery for review after it changed`;
    case 'template_review_queued':
      return `${document} is waiting in the template review queue`;
    case 'chat_mention':
      return `${actor} mentioned you in chat`;
    case 'chat_thread_reply':
      return `${actor} replied to a thread you're in`;
    case 'webhook_failing':
      return `A webhook in ${workspace} has been failing and will be turned off soon`;
    case 'webhook_disabled':
      return `A webhook in ${workspace} was turned off`;
    default:
      return `${actor} sent you a notification`;
  }
}

/**
 * Where tapping the push goes: the route the bell row links to.
 *
 * Mirrors `notificationHref` in the frontend's `notification-text.ts`. Where
 * the bell has nowhere to go (a document deleted since, a workspace row
 * missing), the push opens the app's root rather than nothing.
 */
export function pushPath(n: PushNotificationRow): string {
  switch (n.type) {
    case 'workspace_member_joined':
      return n.workspace ? `/w/${n.workspace.id}/settings` : '/';
    case 'template_review_queued':
      return '/admin/templates';
    case 'webhook_failing':
    case 'webhook_disabled': {
      if (!n.workspace) return '/';
      const settings = `/w/${encodeURIComponent(n.workspace.id)}/settings`;
      return n.threadId
        ? `${settings}/webhooks/${encodeURIComponent(n.threadId)}`
        : `${settings}#webhooks`;
    }
    case 'chat_mention':
    case 'chat_thread_reply': {
      if (!n.workspace || !n.threadId) return '/';
      const channel = `/w/${n.workspace.id}/chat/${encodeURIComponent(n.threadId)}`;
      return n.commentId
        ? `${channel}?message=${encodeURIComponent(n.commentId)}`
        : channel;
    }
    default:
      if (!n.document) return '/';
      return `/${documentRoute(n.document.type) ?? 's'}/${n.document.id}`;
  }
}

/**
 * Notification Center groups pushes by `thread-id`: one stack per document,
 * per chat channel, or per workspace for the rows that have neither.
 */
function threadIdFor(n: PushNotificationRow): string {
  if (n.documentId) return `doc:${n.documentId}`;
  if (
    (n.type === 'chat_mention' || n.type === 'chat_thread_reply') &&
    n.threadId
  ) {
    return `chat:${n.threadId}`;
  }
  return `workspace:${n.workspaceId}`;
}

/**
 * `apns-collapse-id` makes a later push *replace* an earlier one, so it is
 * set only where the later one makes the earlier one stale: a webhook that was
 * failing and is now off, a template whose latest review state is the only
 * one that matters. Mentions, replies and joins are separate events and each
 * stays on screen.
 */
function collapseIdFor(n: PushNotificationRow): string | null {
  switch (n.type) {
    case 'webhook_failing':
    case 'webhook_disabled':
      return n.threadId ? `webhook:${n.threadId}` : null;
    case 'template_approved':
    case 'template_rejected':
    case 'template_removed':
    case 'template_needs_review':
      return n.documentId ? `template:${n.documentId}` : null;
    default:
      return null;
  }
}

/** The push for one notification row, within APNs' 4 KB. */
export function buildPushMessage(n: PushNotificationRow): PushMessage {
  const payload: ApnsPayload = {
    aps: {
      alert: {
        title: truncate(pushTitle(n), MAX_TITLE_LENGTH),
        // The bell's second line; empty when the row has none, which iOS
        // renders as a title-only alert.
        body: truncate(n.preview ?? '', MAX_BODY_LENGTH),
      },
      sound: 'default',
      'thread-id': threadIdFor(n),
    },
    path: pushPath(n),
  };
  // The caps above keep any realistic row far below the limit; a path built
  // from oversized ids is the one input they do not bound, and a push that
  // cannot open its row is still worth more than none.
  if (byteLength(payload) > MAX_PAYLOAD_BYTES) payload.path = '/';
  if (byteLength(payload) > MAX_PAYLOAD_BYTES) payload.aps.alert.body = '';
  return { payload, collapseId: collapseIdFor(n) };
}

function truncate(text: string, max: number): string {
  // Code points, not UTF-16 units, so a cut never splits an emoji in half.
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`;
}

function byteLength(payload: ApnsPayload): number {
  return Buffer.byteLength(JSON.stringify(payload));
}
