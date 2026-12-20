import { Logger } from '@nestjs/common';
import { ChatBus } from './chat-bus';

/**
 * Tell the channel's open streams that a message changed, after the write
 * has committed. Ids only: each client refetches the message, so the new
 * text (or its absence) is read under the reader's own access. A failure is
 * logged, never thrown — the write stands, as a post does. Shared by edits,
 * deletes and late-landing link previews so the payload cannot drift.
 */
export async function announceMessageUpdate(
  bus: ChatBus,
  logger: Logger,
  message: { id: string; threadRootId: string | null },
  channel: { id: string; workspaceId: string },
): Promise<void> {
  try {
    await bus.notifyUpdate({
      t: 'upd',
      c: channel.id,
      w: channel.workspaceId,
      id: message.id,
      r: message.threadRootId,
    });
  } catch (err) {
    logger.warn(`chat update notify failed for ${message.id}: ${String(err)}`);
  }
}
