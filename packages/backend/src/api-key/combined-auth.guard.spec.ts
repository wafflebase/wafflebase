import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ApiKeyWriteScopeGuard } from '../api/v1/api-key-write-scope.guard';
import type { OAuthTokenService } from '../oauth/oauth-token.service';
import { OptionalCombinedAuthGuard } from './optional-combined-auth.guard';
import type { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { CombinedAuthGuard } from './combined-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ApiKeyAuthGuard } from './api-key-auth.guard';

function createMockContext(
  authHeader?: string,
  method = 'GET',
): ExecutionContext & {
  request: Record<string, unknown> & { user?: Record<string, unknown> };
} {
  const request: Record<string, unknown> & { user?: Record<string, unknown> } =
    {
      method,
      headers: authHeader ? { authorization: authHeader } : {},
    };
  return {
    request,
    switchToHttp: () => ({
      getRequest: () => request,
    }),
    getClass: () => class Controller {},
  } as unknown as ExecutionContext & {
    request: Record<string, unknown> & { user?: Record<string, unknown> };
  };
}

describe('CombinedAuthGuard', () => {
  let guard: CombinedAuthGuard;
  let jwtGuard: JwtAuthGuard;
  let apiKeyGuard: ApiKeyAuthGuard;
  let jwtCanActivate: jest.Mock;
  let apiKeyCanActivate: jest.Mock;

  beforeEach(() => {
    jwtCanActivate = jest.fn().mockResolvedValue(true);
    apiKeyCanActivate = jest.fn().mockResolvedValue(true);
    jwtGuard = { canActivate: jwtCanActivate } as unknown as JwtAuthGuard;
    apiKeyGuard = {
      canActivate: apiKeyCanActivate,
    } as unknown as ApiKeyAuthGuard;
    guard = new CombinedAuthGuard(jwtGuard, apiKeyGuard);
  });

  it('delegates to ApiKeyAuthGuard when header starts with Bearer wfb_', async () => {
    const ctx = createMockContext('Bearer wfb_abc123');

    await guard.canActivate(ctx);

    expect(apiKeyCanActivate).toHaveBeenCalledWith(ctx);
    expect(jwtCanActivate).not.toHaveBeenCalled();
  });

  it('delegates to ApiKeyAuthGuard with lowercase bearer scheme', async () => {
    const ctx = createMockContext('bearer wfb_abc123');

    await guard.canActivate(ctx);

    expect(apiKeyCanActivate).toHaveBeenCalledWith(ctx);
    expect(jwtCanActivate).not.toHaveBeenCalled();
  });

  it('delegates to ApiKeyAuthGuard with extra whitespace', async () => {
    const ctx = createMockContext('Bearer   wfb_abc123');

    await guard.canActivate(ctx);

    expect(apiKeyCanActivate).toHaveBeenCalledWith(ctx);
    expect(jwtCanActivate).not.toHaveBeenCalled();
  });

  it('delegates to JwtAuthGuard when header does not start with Bearer wfb_', async () => {
    const ctx = createMockContext('Bearer eyJhbG...');

    await guard.canActivate(ctx);

    expect(jwtCanActivate).toHaveBeenCalledWith(ctx);
    expect(apiKeyCanActivate).not.toHaveBeenCalled();
  });

  it('delegates to JwtAuthGuard when no Authorization header', async () => {
    const ctx = createMockContext();

    await guard.canActivate(ctx);

    expect(jwtCanActivate).toHaveBeenCalledWith(ctx);
    expect(apiKeyCanActivate).not.toHaveBeenCalled();
  });

  describe('OAuth access tokens (wfo_)', () => {
    const identity = {
      userId: 7,
      workspaceId: 'ws-1',
      scopes: ['read'],
      clientId: 'client-1',
      clientName: 'Claude',
      grantId: 'grant-1',
      resource: 'https://api.example.com/mcp',
    };
    let oauthTokens: { verifyAccessToken: jest.Mock };

    beforeEach(() => {
      oauthTokens = {
        verifyAccessToken: jest.fn().mockResolvedValue(identity),
      };
      guard = new CombinedAuthGuard(
        jwtGuard,
        apiKeyGuard,
        oauthTokens as unknown as OAuthTokenService,
      );
    });

    it('sets the API-key-shaped identity for a live token', async () => {
      const ctx = createMockContext('Bearer wfo_abc');

      await expect(guard.canActivate(ctx)).resolves.toBe(true);

      expect(oauthTokens.verifyAccessToken).toHaveBeenCalledWith('wfo_abc');
      expect(ctx.request.user).toEqual({
        id: 7,
        workspaceId: 'ws-1',
        scopes: ['read'],
        isApiKey: true,
        oauthGrantId: 'grant-1',
        // The app the grant belongs to, for "via Claude" attribution.
        oauthClient: { id: 'client-1', name: 'Claude' },
      });
      expect(ctx.request.user?.apiKeyId).toBeUndefined();
      expect(jwtCanActivate).not.toHaveBeenCalled();
      expect(apiKeyCanActivate).not.toHaveBeenCalled();
    });

    it('rejects a dead token instead of falling through to the JWT guard', async () => {
      oauthTokens.verifyAccessToken.mockResolvedValue(null);
      const ctx = createMockContext('Bearer wfo_dead');

      await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(jwtCanActivate).not.toHaveBeenCalled();
    });

    it('fails closed when no token service is wired', async () => {
      guard = new CombinedAuthGuard(jwtGuard, apiKeyGuard);
      await expect(
        guard.canActivate(createMockContext('Bearer wfo_abc')),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('leaves a read-only grant to ApiKeyWriteScopeGuard on writes', async () => {
      const ctx = createMockContext('Bearer wfo_abc', 'POST');
      await guard.canActivate(ctx);
      expect(() => new ApiKeyWriteScopeGuard().canActivate(ctx)).toThrow(
        'This API key does not have write access',
      );
      oauthTokens.verifyAccessToken.mockResolvedValue({
        ...identity,
        scopes: ['read', 'write'],
      });
      const writeCtx = createMockContext('Bearer wfo_abc', 'POST');
      await guard.canActivate(writeCtx);
      expect(new ApiKeyWriteScopeGuard().canActivate(writeCtx)).toBe(true);
    });

    it('is verified by OptionalCombinedAuthGuard too', async () => {
      const optionalJwt = { canActivate: jest.fn().mockResolvedValue(true) };
      const optional = new OptionalCombinedAuthGuard(
        optionalJwt as unknown as OptionalJwtAuthGuard,
        apiKeyGuard,
        oauthTokens as unknown as OAuthTokenService,
      );
      const ctx = createMockContext('Bearer wfo_abc');
      await optional.canActivate(ctx);
      expect(ctx.request.user?.oauthGrantId).toBe('grant-1');
      expect(optionalJwt.canActivate).not.toHaveBeenCalled();

      oauthTokens.verifyAccessToken.mockResolvedValue(null);
      await expect(
        optional.canActivate(createMockContext('Bearer wfo_dead')),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });
});
