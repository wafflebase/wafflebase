import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isAdminUser } from './admin-ids';

/**
 * Gates every `/admin/*` route on `WAFFLEBASE_ADMIN_IDS`.
 *
 * Stacked *after* `JwtAuthGuard`, never instead of it: this guard answers "may
 * this user administer", not "who is this user". A request that reaches it
 * with no `req.user` is refused rather than treated as allowed. An empty
 * allowlist refuses everyone.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context
      .switchToHttp()
      .getRequest<{ user?: { id?: number | string } }>();
    if (!isAdminUser(this.config, req.user?.id)) {
      throw new ForbiddenException('Not an admin');
    }
    return true;
  }
}
