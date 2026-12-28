import {
  Controller,
  Header,
  MessageEvent,
  Query,
  Req,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import { Observable, interval, takeUntil } from 'rxjs';
import { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AccountSuspensionService } from '../user/account-suspension.service';
import { ChatHub } from './chat-hub';
import { chatStream } from './chat-stream';
import { withPresence } from './chat-presence-stream';
import { ChatPresenceService, isPresenceState } from './chat-presence.service';

/** Below the usual 30–60s proxy idle timeout. */
const HEARTBEAT_INTERVAL_MS = 25_000;

@Controller('chat')
@UseGuards(JwtAuthGuard)
export class ChatStreamController {
  constructor(
    private readonly hub: ChatHub,
    private readonly presence: ChatPresenceService,
    private readonly suspension: AccountSuspensionService,
  ) {}

  /**
   * One stream per user across every workspace they belong to; `ChatHub`
   * decides which events reach them by channel membership. Ids only — see
   * `chatStream`.
   */
  @Sse('stream')
  @SkipThrottle()
  @Header('X-Accel-Buffering', 'no')
  stream(
    @Req() req: AuthenticatedRequest,
    @Query('state') state?: string,
  ): Observable<MessageEvent> {
    const userId = Number(req.user.id);
    // The connection is this stream's presence row (chat-presence.md): a
    // hidden tab reconnecting says `away`, so it never flashes active.
    const connectionId = randomUUID();
    return withPresence(
      this.presence,
      userId,
      connectionId,
      isPresenceState(state) ? state : 'active',
      chatStream({
        hub: this.hub.subscribe(userId),
        heartbeat: interval(HEARTBEAT_INTERVAL_MS),
        connectionId,
      }),
    ).pipe(takeUntil(this.suspension.endOf(userId)));
  }
}
