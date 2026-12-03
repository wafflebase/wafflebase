import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UserThrottlerGuard } from '../notification/user-throttler.guard';
import { ChatSearchService } from './chat-search';
import { SearchQueryDto } from './chat.dto';
import { ChatSearchResultDto } from './chat.types';

/**
 * The per-user pace of searches. A search runs when the reader asks for it
 * (the switcher's "Search messages" row, or Load more), not per keystroke,
 * so 120 a minute is far past a person. As with the Files routes it equals
 * the global per-IP bucket, so it does not loosen that.
 */
const SEARCH_THROTTLE = { default: { ttl: 60_000, limit: 120 } };

/**
 * `GET /workspaces/:wid/chat/search` (docs/design/chat.md § Search): the
 * caller's message search, newest first. A caller outside the workspace is
 * 404, like every chat route.
 */
@Controller('workspaces/:workspaceId/chat/search')
@UseGuards(JwtAuthGuard)
export class ChatSearchController {
  constructor(private readonly search: ChatSearchService) {}

  @Get()
  @UseGuards(UserThrottlerGuard)
  @Throttle(SEARCH_THROTTLE)
  find(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Query() query: SearchQueryDto,
  ): Promise<{ results: ChatSearchResultDto[]; cursor: string | null }> {
    return this.search.search(Number(req.user.id), workspaceId, query);
  }
}
