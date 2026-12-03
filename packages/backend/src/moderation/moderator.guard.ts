import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parseModeratorIds } from './moderation.constants';

/**
 * Gates the content report queue on `WAFFLEBASE_MODERATOR_IDS` (falling back
 * to `WAFFLEBASE_TEMPLATE_REVIEWER_IDS`). Stacked after `JwtAuthGuard`, like
 * `TemplateReviewerGuard`: it answers "may this user moderate", and a
 * request with no user is refused. An empty list refuses everyone.
 */
@Injectable()
export class ModeratorGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context
      .switchToHttp()
      .getRequest<{ user?: { id?: number | string } }>();
    const rawId = req.user?.id;
    const userId = typeof rawId === 'string' ? Number(rawId) : rawId;
    if (typeof userId !== 'number' || !Number.isSafeInteger(userId)) {
      throw new ForbiddenException('Not a moderator');
    }
    const moderators = parseModeratorIds(
      this.config.get<string>('WAFFLEBASE_MODERATOR_IDS'),
      this.config.get<string>('WAFFLEBASE_TEMPLATE_REVIEWER_IDS'),
    );
    if (!moderators.has(userId)) {
      throw new ForbiddenException('Not a moderator');
    }
    return true;
  }
}
