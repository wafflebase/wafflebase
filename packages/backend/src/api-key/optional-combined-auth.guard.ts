import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Optional,
} from '@nestjs/common';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { OAuthTokenService } from '../oauth/oauth-token.service';
import { OAUTH_ACCESS_TOKEN_PREFIX } from '../oauth/oauth-token.types';
import { ApiKeyAuthGuard } from './api-key-auth.guard';
import { authenticateOAuthBearer, bearerToken } from './combined-auth.guard';

/**
 * Like {@link CombinedAuthGuard}, but the JWT branch is *optional*: an
 * anonymous request (no session cookie, no API key) passes the guard with
 * `req.user` left undefined instead of being rejected. Used by routes that
 * must serve workspace members (JWT), API-key integrations, AND anonymous
 * share-link viewers whose authority is a `?token=` checked in the handler.
 *
 * A `Bearer wfb_...` header still routes to the API-key guard, which DOES
 * reject an invalid key — an anonymous caller simply sends no such header.
 * A `Bearer wfo_...` OAuth access token is likewise verified, never ignored.
 */
@Injectable()
export class OptionalCombinedAuthGuard implements CanActivate {
  constructor(
    private optionalJwtGuard: OptionalJwtAuthGuard,
    private apiKeyGuard: ApiKeyAuthGuard,
    @Optional() private oauthTokens?: OAuthTokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const token = bearerToken(
      context
        .switchToHttp()
        .getRequest<{ headers?: Record<string, unknown> }>(),
    );
    if (token?.startsWith('wfb_')) {
      return this.apiKeyGuard.canActivate(context);
    }
    if (token?.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)) {
      return authenticateOAuthBearer(context, token, this.oauthTokens);
    }

    return this.optionalJwtGuard.canActivate(context) as Promise<boolean>;
  }
}
