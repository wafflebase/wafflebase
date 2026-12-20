import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { OAuthTokenService } from '../oauth/oauth-token.service';
import { OAUTH_ACCESS_TOKEN_PREFIX } from '../oauth/oauth-token.types';
import { assertAgentKeyScope } from './agent-key-scope';
import { ApiKeyAuthGuard } from './api-key-auth.guard';

/** The bearer token of an `Authorization` header, if it carries one. */
export function bearerToken(request: {
  headers?: Record<string, unknown>;
}): string | undefined {
  const header = request.headers?.authorization;
  if (typeof header !== 'string') return undefined;
  const [scheme, token] = header.trim().split(/\s+/, 2);
  return scheme?.toLowerCase() === 'bearer' ? token : undefined;
}

/**
 * Authenticates an OAuth access token (`wfo_`) and sets `req.user` in the
 * shape `ApiKeyStrategy` produces — `id` is the granting user, `isApiKey`
 * is true — so `WorkspaceScopeGuard` and `ApiKeyWriteScopeGuard` apply to
 * it unchanged. `apiKeyId` stays unset; `oauthGrantId` names the grant and
 * `oauthClient` the app, which write attribution reads (`actingClientOf`:
 * revision meta, webhook `oauth_writers`). Throws 401 for a dead token, and
 * when no `OAuthTokenService` is wired (fail closed).
 */
export async function authenticateOAuthBearer(
  context: ExecutionContext,
  token: string,
  tokens: OAuthTokenService | undefined,
): Promise<true> {
  const identity = tokens ? await tokens.verifyAccessToken(token) : null;
  if (!identity) {
    throw new UnauthorizedException('Invalid or expired access token');
  }
  const user = {
    id: identity.userId,
    workspaceId: identity.workspaceId,
    scopes: identity.scopes,
    isApiKey: true,
    oauthGrantId: identity.grantId,
    oauthClient: { id: identity.clientId, name: identity.clientName },
  };
  context.switchToHttp().getRequest<{ user?: unknown }>().user = user;
  // OAuth scopes are only read/write today, but keep the one choke point
  // that confines non-person credentials to their routes in the path.
  assertAgentKeyScope(user, context.getClass());
  return true;
}

@Injectable()
export class CombinedAuthGuard implements CanActivate {
  constructor(
    private jwtGuard: JwtAuthGuard,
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

    return this.jwtGuard.canActivate(context) as Promise<boolean>;
  }
}
