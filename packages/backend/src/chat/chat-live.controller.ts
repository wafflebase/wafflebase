import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UserThrottlerGuard } from '../notification/user-throttler.guard';
import { ChatChannelService } from './chat-channel.service';
import {
  ReportPresenceDto,
  SetAwayDto,
  SetShowDocumentDto,
  TypingDto,
} from './chat-live.dto';
import { ChatPresenceService } from './chat-presence.service';
import { ChatTypingService } from './chat-typing';
import { PresenceLocation, PresenceState } from './chat.types';

/** About three channels typed in at once; a person types in one. */
const TYPING_THROTTLE = { default: { ttl: 10_000, limit: 20 } };
/**
 * Per person, across their tabs: each heartbeats every 45 s and reports a
 * state change or a move to another document at once. 60 a minute leaves
 * room for a burst of navigation in several tabs.
 */
const PRESENCE_THROTTLE = { default: { ttl: 60_000, limit: 60 } };

/**
 * Typing and presence (`docs/design/chat-presence.md` § API and stream
 * summary). Web session routes only: presence and typing describe a person
 * at a screen, so `/api/v1` (bots, the CLI) gains none of them.
 */
@Controller()
@UseGuards(JwtAuthGuard)
export class ChatLiveController {
  constructor(
    private readonly channels: ChatChannelService,
    private readonly presence: ChatPresenceService,
    private readonly typingService: ChatTypingService,
  ) {}

  @Post('workspaces/:workspaceId/chat/channels/:channelId/typing')
  @HttpCode(204)
  @UseGuards(UserThrottlerGuard)
  @Throttle(TYPING_THROTTLE)
  async typing(
    @Param('workspaceId') workspaceId: string,
    @Param('channelId') channelId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: TypingDto,
  ): Promise<void> {
    await this.typingService.typing(
      Number(req.user.id),
      workspaceId,
      channelId,
      body.threadRootId ?? null,
    );
  }

  /** The workspace's members who are not offline. Members only. */
  @Get('workspaces/:workspaceId/chat/presence')
  async snapshot(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ users: { userId: number; state: PresenceState }[] }> {
    const { workspaceId: id } = await this.channels.assertWorkspaceMember(
      Number(req.user.id),
      workspaceId,
    );
    return { users: await this.presence.snapshot(id) };
  }

  /**
   * Where a member is: the document one of their tabs shows, as far as the
   * caller may see it. Members only, like the snapshot; null for a person
   * who is not a member, is offline, or hides their document.
   */
  @Get('workspaces/:workspaceId/chat/presence/:userId/location')
  async location(
    @Param('workspaceId') workspaceId: string,
    @Param('userId', ParseIntPipe) userId: number,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ location: PresenceLocation | null }> {
    const { workspaceId: id } = await this.channels.assertWorkspaceMember(
      Number(req.user.id),
      workspaceId,
    );
    return { location: await this.presence.location(id, userId) };
  }

  /** A connection's state change, and its heartbeat. */
  @Put('chat/presence')
  @HttpCode(204)
  @UseGuards(UserThrottlerGuard)
  @Throttle(PRESENCE_THROTTLE)
  async report(
    @Req() req: AuthenticatedRequest,
    @Body() body: ReportPresenceDto,
  ): Promise<void> {
    await this.presence.report(
      Number(req.user.id),
      body.connectionId,
      body.state,
      body.documentId ?? null,
    );
  }

  @Get('chat/presence/away')
  away(@Req() req: AuthenticatedRequest): Promise<{ away: boolean }> {
    return this.presence.isAway(Number(req.user.id));
  }

  @Put('chat/presence/away')
  @UseGuards(UserThrottlerGuard)
  @Throttle(PRESENCE_THROTTLE)
  setAway(
    @Req() req: AuthenticatedRequest,
    @Body() body: SetAwayDto,
  ): Promise<{ away: boolean }> {
    return this.presence.setAway(Number(req.user.id), body.away);
  }

  @Get('chat/presence/show-document')
  showDocument(@Req() req: AuthenticatedRequest): Promise<{ show: boolean }> {
    return this.presence.isShowingDocument(Number(req.user.id));
  }

  @Put('chat/presence/show-document')
  @UseGuards(UserThrottlerGuard)
  @Throttle(PRESENCE_THROTTLE)
  setShowDocument(
    @Req() req: AuthenticatedRequest,
    @Body() body: SetShowDocumentDto,
  ): Promise<{ show: boolean }> {
    return this.presence.setShowDocument(Number(req.user.id), body.show);
  }
}
