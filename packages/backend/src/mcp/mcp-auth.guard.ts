import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { AGENT_SCOPE } from '../api-key/agent-key-scope';
import { ApiKeyService } from '../api-key/api-key.service';
import { OAuthTokenService } from '../oauth/oauth-token.service';
import { OAUTH_ACCESS_TOKEN_PREFIX } from '../oauth/oauth-token.types';
import type { McpIdentity, McpRequest } from './mcp-identity';
import {
  mcpResourceUrl,
  protectedResourceMetadataUrl,
} from '../oauth/oauth-config';

const API_KEY_PREFIX = 'wfb_';

/**
 * Authenticates `/mcp` from the `Authorization` header only (never a query
 * parameter or cookie).
 *
 * - `Bearer wfo_…` — an OAuth access token, verified by `OAuthTokenService`.
 * - `Bearer wfb_…` — an API key, for agents that cannot do OAuth. A bot host
 *   key (`agent` scope) is refused: it is confined to the agent task routes.
 *
 * A missing or invalid token answers 401 with the RFC 9728 challenge
 * (`resource_metadata`), which is how an MCP client discovers the
 * authorization server and starts the OAuth flow.
 */
@Injectable()
export class McpAuthGuard implements CanActivate {
  constructor(
    private readonly oauthTokens: OAuthTokenService,
    private readonly apiKeys: ApiKeyService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<McpRequest>();
    const res = http.getResponse<Response>();
    const token = bearerToken(req.headers?.authorization);
    if (!token) {
      throw this.challenge(res, 'Missing bearer token');
    }

    const identity = token.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)
      ? await this.fromOAuth(token)
      : token.startsWith(API_KEY_PREFIX)
        ? await this.fromApiKey(token)
        : null;
    if (!identity) {
      throw this.challenge(res, 'Invalid or expired token', true);
    }

    req.mcpIdentity = identity;
    return true;
  }

  private async fromOAuth(token: string): Promise<McpIdentity | null> {
    const verified = await this.oauthTokens.verifyAccessToken(token);
    if (!verified) return null;
    if (!resourceMatches(verified.resource, mcpResourceUrl())) return null;
    return {
      kind: 'oauth',
      token,
      userId: verified.userId,
      workspaceId: verified.workspaceId,
      scopes: [...verified.scopes],
      clientId: verified.clientId,
    };
  }

  private async fromApiKey(token: string): Promise<McpIdentity | null> {
    let key: Awaited<ReturnType<ApiKeyService['validateKey']>>;
    try {
      key = await this.apiKeys.validateKey(token);
    } catch {
      return null;
    }
    if (key.scopes.includes(AGENT_SCOPE)) {
      throw new ForbiddenException(
        'A bot key works only on the agent task routes, not on /mcp',
      );
    }
    return {
      kind: 'api-key',
      token,
      userId: key.createdBy,
      workspaceId: key.workspaceId,
      scopes: [...key.scopes],
      clientId: `api-key:${key.id}`,
    };
  }

  private challenge(
    res: Response,
    message: string,
    invalidToken = false,
  ): UnauthorizedException {
    res.setHeader('WWW-Authenticate', wwwAuthenticate(invalidToken));
    return new UnauthorizedException(message);
  }
}

/** The RFC 6750 / RFC 9728 challenge for an unauthenticated `/mcp` call. */
export function wwwAuthenticate(invalidToken = false): string {
  const params = [
    ...(invalidToken ? ['error="invalid_token"'] : []),
    `resource_metadata="${protectedResourceMetadataUrl()}"`,
    // Ask for both scopes so the consent screen can offer read-and-write;
    // it still defaults to read-only. Clients such as ChatGPT request exactly
    // this scope, so `read` alone would leave write tools to a step-up
    // re-authorization not every host performs.
    'scope="read write"',
  ];
  return `Bearer ${params.join(', ')}`;
}

function bearerToken(header: string | undefined): string | undefined {
  const [scheme, token] = header?.trim().split(/\s+/, 2) ?? [];
  if (scheme?.toLowerCase() !== 'bearer' || !token) return undefined;
  return token;
}

/**
 * RFC 8707 audience check: a token issued for another resource is not ours
 * to accept. `OAuthTokenService` stamps tokens with the same
 * `mcpResourceUrl()` (`oauth/oauth-config.ts`), so the comparison is exact
 * (minus a trailing slash). A token with no recorded resource predates the
 * resource parameter and is accepted.
 */
function resourceMatches(resource: string, expected: string): boolean {
  if (!resource) return true;
  const normalize = (value: string) => value.replace(/\/+$/, '');
  return normalize(resource) === normalize(expected);
}
