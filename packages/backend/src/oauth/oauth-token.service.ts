import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { OAuthClient, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { reviewAccessAllowed } from '../auth/review-login';
import { PrismaService } from '../database/prisma.service';
import {
  ACCESS_TOKEN_TTL_MS,
  REFRESH_TOKEN_TTL_MS,
  mcpResourceUrl,
} from './oauth-config';
import {
  isScopeSubset,
  normalizeScopes,
  parseScope,
  randomToken,
  sha256Hex,
  verifyPkceS256,
} from './oauth-crypto';
import { OAuthError } from './oauth-error';
import {
  OAUTH_ACCESS_TOKEN_PREFIX,
  OAUTH_REFRESH_TOKEN_PREFIX,
  type OAuthAccessIdentity,
} from './oauth-token.types';

/** A grant's `lastUsedAt` is bumped at most this often. */
const LAST_USED_THROTTLE_MS = 60 * 1000;

/** The OAuth 2.1 token response (RFC 6749 § 5.1). */
export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  /** Space-separated, e.g. `read write`. */
  scope: string;
}

/** The parameters of a token request, form- or JSON-encoded. */
export type TokenRequestParams = Record<string, unknown>;

/** One row of `GET /oauth/grants` (docs/design/remote-mcp.md). */
export interface GrantView {
  id: string;
  clientId: string;
  clientName: string;
  clientUri: string | null;
  workspaceId: string;
  workspaceName: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

function invalidGrant(description: string): OAuthError {
  return new OAuthError('invalid_grant', description);
}

/** Accepts the resource with or without a trailing slash. */
export function isOurResource(resource: string): boolean {
  return resource.replace(/\/+$/, '') === mcpResourceUrl();
}

/**
 * Issues, verifies, rotates and revokes OAuth tokens.
 *
 * `verifyAccessToken` returns the identity for a live `wfo_` token (hash
 * match, not expired, grant not revoked, account not suspended, workspace
 * membership intact, and — for a review account — its reviewer entry still
 * live) and
 * `null` otherwise. It also bumps the grant's `lastUsedAt`.
 */
@Injectable()
export class OAuthTokenService {
  private readonly logger = new Logger(OAuthTokenService.name);

  constructor(private readonly prisma: PrismaService) {}

  async verifyAccessToken(token: string): Promise<OAuthAccessIdentity | null> {
    if (
      typeof token !== 'string' ||
      !token.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)
    ) {
      return null;
    }
    // The grant's user rides the same query: a review account's tokens die
    // with its `REVIEW_LOGIN_ACCOUNTS` entry (`reviewAccessAllowed`). So does
    // the client's name, which attributes the caller's writes to the app
    // without a lookup per write.
    const row = await this.prisma.oAuthToken.findUnique({
      where: { hashedToken: sha256Hex(token) },
      include: {
        grant: {
          include: {
            user: {
              select: { authProvider: true, email: true, disabledAt: true },
            },
            client: { select: { name: true } },
          },
        },
      },
    });
    const now = new Date();
    if (
      !row ||
      row.kind !== 'access' ||
      row.revokedAt ||
      row.expiresAt <= now ||
      row.grant.revokedAt ||
      row.grant.user.disabledAt ||
      !reviewAccessAllowed(row.grant.user)
    ) {
      return null;
    }
    const { grant } = row;
    if (!(await this.isActiveMember(grant.workspaceId, grant.userId)))
      return null;

    if (
      !grant.lastUsedAt ||
      now.getTime() - grant.lastUsedAt.getTime() > LAST_USED_THROTTLE_MS
    ) {
      this.prisma.oAuthGrant
        .update({ where: { id: grant.id }, data: { lastUsedAt: now } })
        .catch((err: unknown) =>
          this.logger.debug(`grant lastUsedAt update failed: ${String(err)}`),
        );
    }

    return {
      userId: grant.userId,
      workspaceId: grant.workspaceId,
      // A token never carries more than its grant does today.
      scopes: normalizeScopes(
        row.scopes.filter((s) => grant.scopes.includes(s)),
      ),
      clientId: grant.clientId,
      clientName: grant.client.name,
      grantId: grant.id,
      resource: grant.resource,
    };
  }

  /** `grant_type=authorization_code` (OAuth 2.1 § 4.1.3). */
  async exchangeCode(
    client: OAuthClient,
    params: TokenRequestParams,
  ): Promise<TokenResponse> {
    const code = params.code;
    if (typeof code !== 'string' || !code) {
      throw new OAuthError('invalid_request', 'code is required');
    }
    const row = await this.prisma.oAuthAuthorizationCode.findUnique({
      where: { hashedCode: sha256Hex(code) },
    });
    if (!row) throw invalidGrant('authorization code is invalid');

    if (row.usedAt) {
      // A replayed code: whatever its first redemption issued is suspect.
      if (row.familyId) await this.revokeFamily(row.familyId);
      throw invalidGrant('authorization code was already used');
    }
    if (row.expiresAt <= new Date()) {
      throw invalidGrant('authorization code has expired');
    }
    if (row.clientId !== client.id) {
      throw invalidGrant('authorization code was issued to another client');
    }
    if (params.redirect_uri !== row.redirectUri) {
      throw invalidGrant(
        'redirect_uri does not match the authorization request',
      );
    }
    if (!verifyPkceS256(params.code_verifier, row.codeChallenge)) {
      throw invalidGrant('code_verifier does not match the code_challenge');
    }
    if (
      params.resource !== undefined &&
      (typeof params.resource !== 'string' ||
        params.resource.replace(/\/+$/, '') !== row.resource)
    ) {
      throw new OAuthError(
        'invalid_target',
        'resource does not match the authorization request',
      );
    }
    // Before the code is claimed, as below: the refusal spends nothing.
    if (!(await this.isActiveMember(row.workspaceId, row.userId))) {
      throw invalidGrant(
        'the user is no longer an active member of the workspace',
      );
    }

    const familyId = randomUUID();
    // Claim the code atomically: of two concurrent redemptions, one wins.
    const claimed = await this.prisma.oAuthAuthorizationCode.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: new Date(), familyId },
    });
    if (claimed.count !== 1) {
      throw invalidGrant('authorization code was already used');
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.oAuthGrant.findFirst({
        where: {
          userId: row.userId,
          workspaceId: row.workspaceId,
          clientId: row.clientId,
          revokedAt: null,
        },
        orderBy: { createdAt: 'desc' },
      });
      const grant = existing
        ? await tx.oAuthGrant.update({
            where: { id: existing.id },
            data: { scopes: row.scopes, resource: row.resource },
          })
        : await tx.oAuthGrant.create({
            data: {
              userId: row.userId,
              workspaceId: row.workspaceId,
              clientId: row.clientId,
              scopes: row.scopes,
              resource: row.resource,
            },
          });
      return this.issuePair(tx, grant.id, familyId, row.scopes);
    });
  }

  /** `grant_type=refresh_token` with rotation (OAuth 2.1 § 4.3). */
  async refresh(
    client: OAuthClient,
    params: TokenRequestParams,
  ): Promise<TokenResponse> {
    const token = params.refresh_token;
    if (typeof token !== 'string' || !token) {
      throw new OAuthError('invalid_request', 'refresh_token is required');
    }
    if (!token.startsWith(OAUTH_REFRESH_TOKEN_PREFIX)) {
      throw invalidGrant('refresh token is invalid');
    }
    const row = await this.prisma.oAuthToken.findUnique({
      where: { hashedToken: sha256Hex(token) },
      include: { grant: true },
    });
    if (!row || row.kind !== 'refresh') {
      throw invalidGrant('refresh token is invalid');
    }
    if (row.grant.clientId !== client.id) {
      throw invalidGrant('refresh token was issued to another client');
    }
    if (row.usedAt) {
      // Reuse of a rotated token: someone holds a copy. Kill the family.
      await this.revokeFamily(row.familyId);
      throw invalidGrant('refresh token was already used');
    }
    if (row.revokedAt || row.grant.revokedAt) {
      throw invalidGrant('refresh token has been revoked');
    }
    if (row.expiresAt <= new Date()) {
      throw invalidGrant('refresh token has expired');
    }
    if (!(await this.isActiveMember(row.grant.workspaceId, row.grant.userId))) {
      throw invalidGrant(
        'the user is no longer an active member of the workspace',
      );
    }

    let scopes = normalizeScopes(
      row.scopes.filter((s) => row.grant.scopes.includes(s)),
    );
    if (params.scope !== undefined) {
      const requested = parseScope(params.scope);
      if (!requested || !isScopeSubset(requested, scopes)) {
        throw new OAuthError(
          'invalid_scope',
          'scope exceeds what the grant allows',
        );
      }
      scopes = requested;
    }

    const claimed = await this.prisma.oAuthToken.updateMany({
      where: { id: row.id, usedAt: null, revokedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) {
      await this.revokeFamily(row.familyId);
      throw invalidGrant('refresh token was already used');
    }

    return this.prisma.$transaction((tx) =>
      this.issuePair(tx, row.grantId, row.familyId, scopes),
    );
  }

  /**
   * RFC 7009 revocation. A refresh token takes its whole family with it; an
   * access token only itself. Unknown tokens, and tokens of other clients,
   * are silently ignored (the endpoint always answers 200).
   */
  async revoke(client: OAuthClient, token: unknown): Promise<void> {
    if (typeof token !== 'string' || !token) {
      throw new OAuthError('invalid_request', 'token is required');
    }
    const row = await this.prisma.oAuthToken.findUnique({
      where: { hashedToken: sha256Hex(token) },
      include: { grant: true },
    });
    if (!row || row.grant.clientId !== client.id) return;
    if (row.kind === 'refresh') {
      await this.revokeFamily(row.familyId);
    } else {
      await this.prisma.oAuthToken.updateMany({
        where: { id: row.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
  }

  /** The caller's connected apps, in workspaces they still belong to. */
  async listGrants(userId: number): Promise<GrantView[]> {
    const grants = await this.prisma.oAuthGrant.findMany({
      where: {
        userId,
        revokedAt: null,
        workspace: { members: { some: { userId } } },
      },
      include: { client: true, workspace: true },
      orderBy: { createdAt: 'desc' },
    });
    return grants.map((g) => ({
      id: g.id,
      clientId: g.clientId,
      clientName: g.client.name,
      clientUri: g.client.uri,
      workspaceId: g.workspaceId,
      workspaceName: g.workspace.name,
      scopes: g.scopes,
      createdAt: g.createdAt.toISOString(),
      lastUsedAt: g.lastUsedAt?.toISOString() ?? null,
    }));
  }

  /** Revokes one of the caller's grants and every token under it. */
  async revokeGrant(userId: number, grantId: string): Promise<void> {
    const now = new Date();
    const result = await this.prisma.oAuthGrant.updateMany({
      where: { id: grantId, userId, revokedAt: null },
      data: { revokedAt: now },
    });
    if (result.count === 0) throw new NotFoundException('Grant not found');
    await this.prisma.oAuthToken.updateMany({
      where: { grantId, revokedAt: null },
      data: { revokedAt: now },
    });
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.oAuthToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** A member whose account is not suspended. */
  private async isActiveMember(workspaceId: string, userId: number) {
    const member = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { user: { select: { disabledAt: true } } },
    });
    return !!member && !member.user.disabledAt;
  }

  private async issuePair(
    tx: Prisma.TransactionClient,
    grantId: string,
    familyId: string,
    scopes: string[],
  ): Promise<TokenResponse> {
    const now = Date.now();
    const accessToken = randomToken(OAUTH_ACCESS_TOKEN_PREFIX);
    const refreshToken = randomToken(OAUTH_REFRESH_TOKEN_PREFIX);
    await tx.oAuthToken.createMany({
      data: [
        {
          hashedToken: sha256Hex(accessToken),
          kind: 'access',
          grantId,
          familyId,
          scopes,
          expiresAt: new Date(now + ACCESS_TOKEN_TTL_MS),
        },
        {
          hashedToken: sha256Hex(refreshToken),
          kind: 'refresh',
          grantId,
          familyId,
          scopes,
          expiresAt: new Date(now + REFRESH_TOKEN_TTL_MS),
        },
      ],
    });
    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
      refresh_token: refreshToken,
      scope: scopes.join(' '),
    };
  }
}
