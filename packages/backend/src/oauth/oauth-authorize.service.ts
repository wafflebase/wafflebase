import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { OAuthClient } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { InvalidClientError, OAuthClientService } from './oauth-client.service';
import {
  AUTHORIZATION_CODE_TTL_MS,
  AUTHORIZATION_REQUEST_TTL_MS,
  frontendUrl,
  mcpResourceUrl,
  oauthIssuer,
} from './oauth-config';
import {
  isScopeSubset,
  isValidCodeChallenge,
  normalizeScopes,
  parseScope,
  randomToken,
  sha256Hex,
} from './oauth-crypto';
import { isOurResource } from './oauth-token.service';
import {
  isLoopbackRedirect,
  redirectHost,
  redirectUriMatches,
} from './redirect-uri';

/**
 * The outcome of `GET /oauth/authorize`:
 * - `error-page`: the client or redirect URI cannot be trusted, so the error
 *   is shown to the user and nothing is sent anywhere (OAuth 2.1 § 4.1.2.1).
 * - `redirect`: a 302 — to the consent page, or back to the client with an
 *   `error` once the redirect URI is known good.
 */
export type AuthorizeOutcome =
  | { kind: 'error-page'; message: string }
  | { kind: 'redirect'; url: string };

/** Consent-page data (docs/design/remote-mcp.md § Consent-page contract). */
export interface ConsentRequestView {
  id: string;
  client: {
    id: string;
    name: string;
    uri: string | null;
    logoUri: string | null;
    redirectHost: string;
    loopbackOnly: boolean;
  };
  requestedScopes: string[];
  workspaces: { id: string; name: string }[];
  expiresAt: string;
}

export interface ConsentDecision {
  requestId: string;
  approve: boolean;
  workspaceId?: string;
  scopes?: string[];
}

/** `redirectUri` with `params` appended to its query (keeping its own). */
export function withQuery(
  redirectUri: string,
  params: Record<string, string | null | undefined>,
): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, v);
  }
  return url.toString();
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

@Injectable()
export class OAuthAuthorizeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clients: OAuthClientService,
  ) {}

  /** Validates an authorization request and parks it for consent. */
  async authorize(query: Record<string, unknown>): Promise<AuthorizeOutcome> {
    let client: OAuthClient;
    try {
      client = await this.clients.resolveForAuthorization(query.client_id);
    } catch (err) {
      if (err instanceof InvalidClientError) {
        return { kind: 'error-page', message: err.message };
      }
      throw err;
    }

    const redirectUri = str(query.redirect_uri);
    if (!redirectUri) {
      return { kind: 'error-page', message: 'redirect_uri is required' };
    }
    if (!redirectUriMatches(client.redirectUris, redirectUri)) {
      return {
        kind: 'error-page',
        message: 'redirect_uri is not registered for this client',
      };
    }

    // From here on the redirect URI is trusted: errors go back to the client.
    const state = str(query.state);
    const fail = (error: string, description: string): AuthorizeOutcome => ({
      kind: 'redirect',
      url: withQuery(redirectUri, {
        error,
        error_description: description,
        state,
        iss: oauthIssuer(),
      }),
    });

    if (query.response_type !== 'code') {
      return fail('unsupported_response_type', 'response_type must be code');
    }
    if (query.code_challenge_method !== 'S256') {
      return fail('invalid_request', 'code_challenge_method must be S256');
    }
    if (!isValidCodeChallenge(query.code_challenge)) {
      return fail('invalid_request', 'code_challenge is missing or malformed');
    }
    // No scope (ChatGPT sends none) means what our 401 challenge advertises,
    // read and write; the consent screen still defaults to read-only.
    const scopes =
      query.scope === undefined || query.scope === ''
        ? (['read', 'write'] as const).slice()
        : parseScope(query.scope);
    if (!scopes) {
      return fail('invalid_scope', 'scope may only contain read and write');
    }
    // RFC 8707: this server protects exactly one resource.
    const resource = mcpResourceUrl();
    if (
      query.resource !== undefined &&
      (typeof query.resource !== 'string' || !isOurResource(query.resource))
    ) {
      return fail('invalid_target', `resource must be ${resource}`);
    }

    const request = await this.prisma.oAuthAuthorizationRequest.create({
      data: {
        id: randomToken(),
        clientId: client.id,
        redirectUri,
        state: state ?? null,
        codeChallenge: query.code_challenge,
        scopes,
        resource,
        expiresAt: new Date(Date.now() + AUTHORIZATION_REQUEST_TTL_MS),
      },
    });
    return {
      kind: 'redirect',
      url: `${frontendUrl()}/oauth/consent?request=${encodeURIComponent(request.id)}`,
    };
  }

  /** The consent page's data for a pending request. 404 once expired. */
  async getRequest(id: string, userId: number): Promise<ConsentRequestView> {
    const request = await this.findLive(id);
    const memberships = await this.prisma.workspaceMember.findMany({
      where: { userId },
      include: { workspace: { select: { id: true, name: true } } },
      orderBy: { joinedAt: 'asc' },
    });
    return {
      id: request.id,
      client: {
        id: request.client.id,
        name: request.client.name,
        uri: request.client.uri,
        logoUri: request.client.logoUri,
        redirectHost: redirectHost(request.redirectUri),
        loopbackOnly: isLoopbackRedirect(request.redirectUri),
      },
      requestedScopes: request.scopes,
      workspaces: memberships.map((m) => ({
        id: m.workspace.id,
        name: m.workspace.name,
      })),
      expiresAt: request.expiresAt.toISOString(),
    };
  }

  /**
   * Records the user's decision. The pending request is consumed either
   * way; an approval mints a single-use code bound to everything the
   * token request must repeat.
   */
  async decide(
    decision: ConsentDecision,
    userId: number,
  ): Promise<{ redirectUrl: string }> {
    const request = await this.findLive(decision.requestId);
    const iss = oauthIssuer();

    if (!decision.approve) {
      await this.consume(request.id);
      return {
        redirectUrl: withQuery(request.redirectUri, {
          error: 'access_denied',
          state: request.state,
          iss,
        }),
      };
    }

    if (!decision.workspaceId) {
      throw new BadRequestException('workspaceId is required to approve');
    }
    const member = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: { workspaceId: decision.workspaceId, userId },
      },
      select: { id: true },
    });
    // Not a member reads as "no such workspace" (404, not 403).
    if (!member) throw new NotFoundException('Workspace not found');

    const scopes = normalizeScopes(decision.scopes ?? ['read']);
    if (!isScopeSubset(scopes, request.scopes)) {
      throw new BadRequestException('scopes exceed what the client requested');
    }

    await this.consume(request.id);
    const code = randomToken();
    await this.prisma.oAuthAuthorizationCode.create({
      data: {
        hashedCode: sha256Hex(code),
        clientId: request.clientId,
        redirectUri: request.redirectUri,
        codeChallenge: request.codeChallenge,
        resource: request.resource,
        scopes,
        userId,
        workspaceId: decision.workspaceId,
        expiresAt: new Date(Date.now() + AUTHORIZATION_CODE_TTL_MS),
      },
    });
    return {
      redirectUrl: withQuery(request.redirectUri, {
        code,
        state: request.state,
        iss,
      }),
    };
  }

  private async findLive(id: string) {
    const request =
      typeof id === 'string' && id
        ? await this.prisma.oAuthAuthorizationRequest.findUnique({
            where: { id },
            include: { client: true },
          })
        : null;
    if (!request || request.expiresAt <= new Date()) {
      throw new NotFoundException('Authorization request not found');
    }
    return request;
  }

  /** Deletes the request; a concurrent second decision loses (404). */
  private async consume(id: string) {
    const result = await this.prisma.oAuthAuthorizationRequest.deleteMany({
      where: { id },
    });
    if (result.count !== 1) {
      throw new NotFoundException('Authorization request not found');
    }
  }
}
