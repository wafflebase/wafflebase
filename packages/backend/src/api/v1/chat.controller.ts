import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { AuthenticatedRequest } from '../../auth/auth.types';
import { ChatChannelService } from '../../chat/chat-channel.service';
import { ChatMessageService } from '../../chat/chat-message.service';
import { ChannelKind, ChannelSummary } from '../../chat/chat.types';
import { UserThrottlerGuard } from '../../notification/user-throttler.guard';
import { ApiV1PostChatMessageDto } from './chat.dto';

/** The bound `ChatController` puts on a person's posts. */
const MESSAGE_WRITE_THROTTLE = { default: { ttl: 10_000, limit: 30 } };

export type ApiV1ChannelSummary = {
  id: string;
  /** A DM has no name of its own; it is labelled by its other members. */
  name: string;
  kind: ChannelKind;
  topic: string | null;
  isMember: boolean;
  archived: boolean;
};

export type ApiV1ChatMessageSummary = {
  id: string;
  channelId: string;
  seq: number;
  body: string;
  author: { id: number; username: string } | null;
  createdAt: string;
};

/**
 * Workspace chat for API keys (docs/design/remote-mcp.md): list the channels
 * the key's user can read, and post a message as that user.
 *
 * Both go through the chat services the web routes use, so access
 * (`ChatChannelService.resolve` + `canPost`), mentions, document cards,
 * notifications, moderation blocks and the live broadcast all apply exactly
 * as they do for a person typing. The post is attributed to the key's user
 * and records the key (`apiKeyId`), as a bot's task reply does; that is also
 * what keeps an API-key post from carrying `@channel` / `@here`
 * (`mayBroadcast`). A bot's `agent`-scoped key never reaches here: this is
 * not an `@AgentKeyRoute()` controller, so `ApiKeyAuthGuard` refuses it.
 */
@Controller('api/v1/workspaces/:workspaceId/chat/channels')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
export class ApiV1ChatController {
  constructor(
    private readonly channels: ChatChannelService,
    private readonly messages: ChatMessageService,
  ) {}

  @Get()
  async list(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ channels: ApiV1ChannelSummary[] }> {
    const userId = Number(req.user.id);
    const rows = await this.channels.list(userId, workspaceId);
    return { channels: rows.map((c) => toChannelSummary(c, userId)) };
  }

  /**
   * Post a top-level message. `text` is the chat body as the web composer
   * sends it: markdown, mentions as `@[name](userId)`, at most
   * `MAX_BODY_LENGTH` characters. Throttled per user like the web post.
   */
  @Post(':channelId/messages')
  @UseGuards(UserThrottlerGuard)
  @Throttle(MESSAGE_WRITE_THROTTLE)
  async post(
    @Param('workspaceId') workspaceId: string,
    @Param('channelId') channelId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: ApiV1PostChatMessageDto,
  ): Promise<ApiV1ChatMessageSummary> {
    const userId = Number(req.user.id);
    // Scopes the channel to the route's workspace: a channel of another
    // workspace is a 404, as on the web route.
    await this.channels.resolve(userId, channelId, workspaceId);
    const message = await this.messages.post(userId, channelId, {
      body: body.text,
      apiKeyId: req.user.isApiKey ? req.user.apiKeyId : undefined,
      // An OAuth token has no apiKeyId; it is still not the person's
      // session, so it must not broadcast (`mayBroadcast`).
      viaToken: req.user.isApiKey === true,
    });
    return {
      id: message.id,
      channelId: message.channelId,
      seq: message.seq,
      body: message.body,
      author: message.author
        ? { id: message.author.id, username: message.author.username }
        : null,
      createdAt: message.createdAt,
    };
  }
}

function toChannelSummary(
  c: ChannelSummary,
  userId: number,
): ApiV1ChannelSummary {
  const label =
    c.name ??
    (c.members
      .filter((m) => m.id !== userId)
      .map((m) => m.username)
      .join(', ') ||
      'Direct message');
  return {
    id: c.id,
    name: label,
    kind: c.kind,
    topic: c.topic,
    isMember: c.isMember,
    archived: c.archived,
  };
}
