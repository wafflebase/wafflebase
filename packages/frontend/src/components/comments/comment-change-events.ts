import type { ChangeEventInput } from '@yorkie-js/sdk';

import type {
  CommentNotificationInput,
  CommentNotificationType,
} from '@/api/notifications';

/** Yorkie's cap on events per change. */
export const MAX_CHANGE_EVENTS = 10;

/** Yorkie's cap on one event's payload: its JSON text, in UTF-8 bytes. */
export const MAX_CHANGE_EVENT_PAYLOAD_BYTES = 4096;

/**
 * The change-event type for each notification type. The backend's
 * `yorkie-event.controller.ts` maps them back; both sides must agree.
 */
export const COMMENT_CHANGE_EVENT_TYPES: Record<
  CommentNotificationType,
  string
> = {
  comment_mention: 'comment.mention',
  comment_reply: 'comment.reply',
  thread_resolved: 'thread.resolved',
};

// A type alias, not an interface: only an alias is assignable to the SDK's
// index-signature `Json`.
type CommentEventPayload = {
  threadId: string;
  commentId?: string;
  recipientUserIds: number[];
  preview: string;
};

const encoder = new TextEncoder();

function payloadBytes(payload: CommentEventPayload): number {
  return encoder.encode(JSON.stringify(payload)).length;
}

/**
 * The payload for one plan, with `preview` trimmed (by code point, so no
 * surrogate pair is split) until it fits Yorkie's limit, or `null` when even
 * an empty preview does not fit — a recipient list that long only the POST
 * can carry.
 *
 * `type` and `documentId` are left out: the backend takes them from the
 * event type and the document the change was stored in.
 */
function toPayload(plan: CommentNotificationInput): CommentEventPayload | null {
  const payload: CommentEventPayload = {
    threadId: plan.threadId,
    recipientUserIds: plan.recipientUserIds,
    preview: plan.preview,
  };
  // A resolve has no comment of its own; the backend ignores one anyway.
  if (plan.type !== 'thread_resolved' && plan.commentId !== undefined) {
    payload.commentId = plan.commentId;
  }
  if (payloadBytes(payload) <= MAX_CHANGE_EVENT_PAYLOAD_BYTES) return payload;

  const chars = Array.from(payload.preview);
  while (chars.length > 0) {
    chars.pop();
    payload.preview = chars.join('');
    if (payloadBytes(payload) <= MAX_CHANGE_EVENT_PAYLOAD_BYTES) {
      return payload;
    }
  }
  return null;
}

/**
 * Map planned comment notifications to Yorkie change events, or `null` when
 * they cannot all travel as events (more than {@link MAX_CHANGE_EVENTS}, or a
 * payload over the byte limit even without its preview). All or nothing, so
 * a caller never has to split one comment's notifications across two paths.
 */
export function toCommentChangeEvents(
  plans: readonly CommentNotificationInput[],
): ChangeEventInput[] | null {
  if (plans.length > MAX_CHANGE_EVENTS) return null;
  const events: ChangeEventInput[] = [];
  for (const plan of plans) {
    const payload = toPayload(plan);
    if (!payload) return null;
    events.push({
      type: COMMENT_CHANGE_EVENT_TYPES[plan.type],
      payload,
    });
  }
  return events;
}
