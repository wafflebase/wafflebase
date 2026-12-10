import { Injectable, NotFoundException } from '@nestjs/common';
import { canPost } from './chat-access';
import { ChatBus } from './chat-bus';
import { ChatChannelService } from './chat-channel.service';

/**
 * Typing (`docs/design/chat-presence.md` § Typing): stateless. Nothing is
 * written; a member who can post is announced to the channel's other
 * members, and the client ends the line after a few seconds of silence.
 */
@Injectable()
export class ChatTypingService {
  constructor(
    private readonly channels: ChatChannelService,
    private readonly bus: ChatBus,
  ) {}

  /**
   * A previewer of a public channel has not joined, so their typing is not
   * the channel's business: a non-member is the same 404 as a channel they
   * cannot see. An archived channel takes no messages, so nobody is told.
   */
  async typing(
    userId: number,
    workspaceIdOrSlug: string,
    channelId: string,
    threadRootId: string | null,
  ): Promise<void> {
    const { channel, ctx } = await this.channels.resolve(
      userId,
      channelId,
      workspaceIdOrSlug,
    );
    if (!ctx.isChannelMember) throw new NotFoundException('Channel not found');
    if (!canPost(ctx)) return;
    await this.bus.notifyTyping({
      t: 'typ',
      c: channel.id,
      w: channel.workspaceId,
      u: userId,
      r: threadRootId,
    });
  }
}
