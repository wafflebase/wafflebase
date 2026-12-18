import { DEFAULT_LOCALE, isLocale } from '@wafflebase/core/i18n';
import {
  notificationHref,
  notificationSentence,
  type NotificationTextInput,
} from '@wafflebase/core/notification';
import type { ApnsPayload } from './apns.client';

/** The notification row a push is built from (the bell's own select). */
export interface PushNotificationRow extends NotificationTextInput {
  workspaceId: string;
  documentId: string | null;
  preview: string | null;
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

/**
 * Where tapping the push goes: the route the bell row links to. Where the
 * bell has nowhere to go (a document deleted since, a workspace row missing),
 * the push opens the app's root rather than nothing.
 */
export function pushPath(n: PushNotificationRow): string {
  return notificationHref(n) ?? '/';
}

/**
 * Notification Center groups pushes by `thread-id`: one stack per document,
 * per chat channel, or per workspace for the rows that have neither.
 */
function threadIdFor(n: PushNotificationRow): string {
  if (n.documentId) return `doc:${n.documentId}`;
  if (
    (n.type === 'chat_mention' ||
      n.type === 'chat_thread_reply' ||
      n.type === 'chat_dm') &&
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
 * one that matters, a DM whose newest message is the one its bell row quotes,
 * a form whose response row folds a burst into one.
 * Mentions, replies and joins are separate events and each stays on screen.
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
    // A DM's bell row folds every message into one, so its pushes do too.
    case 'chat_dm':
      return n.threadId ? `chat-dm:${n.threadId}` : null;
    // So does a form's response row: the newest push says how many.
    case 'form_response':
      return n.documentId ? `form-response:${n.documentId}` : null;
    default:
      return null;
  }
}

/**
 * The push for one notification row, within APNs' 4 KB. `recipientLocale` is
 * the recipient's saved `User.locale`; a missing or unsupported one reads in
 * English, never in the server process's own locale.
 */
export function buildPushMessage(
  n: PushNotificationRow,
  recipientLocale?: string | null,
): PushMessage {
  const locale = isLocale(recipientLocale) ? recipientLocale : DEFAULT_LOCALE;
  const payload: ApnsPayload = {
    aps: {
      alert: {
        title: truncate(notificationSentence(n, locale), MAX_TITLE_LENGTH),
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
