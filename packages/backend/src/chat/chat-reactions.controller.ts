import {
  Controller,
  Delete,
  Get,
  Param,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UserThrottlerGuard } from '../notification/user-throttler.guard';
import { ChatReactionService, ParseEmojiCodePipe } from './chat-reactions';
import { ChatReactionDto, ChatUserSummary } from './chat.types';

/**
 * The per-user pace of each reaction write route, the message routes' own
 * (`MESSAGE_WRITE_THROTTLE`). A reaction notifies nobody, so it needs no
 * tighter bound; what it can do is fan out a stream frame per toggle, and
 * 30 per 10 s per route caps that. Reads take the global per-IP bucket.
 */
const REACTION_WRITE_THROTTLE = { default: { ttl: 10_000, limit: 30 } };

/**
 * Reaction routes (`docs/design/chat-reactions.md` § REST), scoped like
 * every chat route by the workspace id or slug in the path. A message
 * outside it, or in a channel the caller cannot read, is 404. `:code` is the
 * emoji's hex code points joined by `-` (`2764-fe0f`).
 *
 * `PUT` and `DELETE` rather than a toggle: both are idempotent by method,
 * so a retry after a lost response is always safe. Both answer the
 * message's fresh summary, which reconciles the client's optimistic state.
 */
@Controller('workspaces/:workspaceId/chat/messages/:messageId/reactions')
@UseGuards(JwtAuthGuard)
export class ChatReactionController {
  constructor(private readonly reactions: ChatReactionService) {}

  @Get()
  list(
    @Param('workspaceId') workspaceId: string,
    @Param('messageId') messageId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<ChatReactionDto[]> {
    return this.reactions.list(Number(req.user.id), messageId, workspaceId);
  }

  /** Everyone who reacted with this emoji, oldest first. */
  @Get(':code')
  async who(
    @Param('workspaceId') workspaceId: string,
    @Param('messageId') messageId: string,
    @Param('code', ParseEmojiCodePipe) emoji: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ users: ChatUserSummary[] }> {
    return {
      users: await this.reactions.who(
        Number(req.user.id),
        messageId,
        emoji,
        workspaceId,
      ),
    };
  }

  @Put(':code')
  @UseGuards(UserThrottlerGuard)
  @Throttle(REACTION_WRITE_THROTTLE)
  add(
    @Param('workspaceId') workspaceId: string,
    @Param('messageId') messageId: string,
    @Param('code', ParseEmojiCodePipe) emoji: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<ChatReactionDto[]> {
    return this.reactions.add(
      Number(req.user.id),
      messageId,
      emoji,
      workspaceId,
    );
  }

  @Delete(':code')
  @UseGuards(UserThrottlerGuard)
  @Throttle(REACTION_WRITE_THROTTLE)
  remove(
    @Param('workspaceId') workspaceId: string,
    @Param('messageId') messageId: string,
    @Param('code', ParseEmojiCodePipe) emoji: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<ChatReactionDto[]> {
    return this.reactions.remove(
      Number(req.user.id),
      messageId,
      emoji,
      workspaceId,
    );
  }
}

/**
 * The caller's recently used emoji. User-scoped like `/chat/stream`: a user
 * spans workspaces, and so do their recents.
 */
@Controller('chat/emoji')
@UseGuards(JwtAuthGuard)
export class ChatEmojiController {
  constructor(private readonly reactions: ChatReactionService) {}

  @Get('recent')
  async recent(@Req() req: AuthenticatedRequest): Promise<{ emoji: string[] }> {
    return { emoji: await this.reactions.recents(Number(req.user.id)) };
  }
}
