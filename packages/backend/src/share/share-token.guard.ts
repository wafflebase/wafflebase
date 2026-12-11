import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';
import { SHARE_TOKEN_PREFIX, ShareTokenService } from './share-token.service';

/** The request identity `ShareTokenGuard` sets: `id` as everywhere else. */
export interface ShareUser {
  id: number;
  username: string;
  email: string;
  isShareToken: true;
  shareTokenId: string;
}

export interface ShareRequest extends Request {
  user: ShareUser;
}

/**
 * The `/share` routes' only authentication: `Authorization: Bearer wfs_…`.
 * The reverse holds too — `JwtAuthGuard` fails a `wfs_` bearer as a malformed
 * JWT, and `CombinedAuthGuard` routes only `wfb_` to the API-key strategy —
 * so this credential reaches nothing but `ShareController`. A session
 * cookie is ignored here: the extension has none, and these routes answer
 * to this one credential only.
 */
@Injectable()
export class ShareTokenGuard implements CanActivate {
  constructor(private readonly tokens: ShareTokenService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ShareRequest>();
    const header = req.headers?.authorization;
    const [scheme, token] = header?.trim().split(/\s+/, 2) ?? [];
    if (
      scheme?.toLowerCase() !== 'bearer' ||
      !token?.startsWith(SHARE_TOKEN_PREFIX)
    ) {
      throw new UnauthorizedException('A share token is required');
    }

    const { tokenId, user } = await this.tokens.validate(token);
    req.user = { ...user, isShareToken: true, shareTokenId: tokenId };
    return true;
  }
}
