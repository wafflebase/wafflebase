import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { McpAuthGuard, wwwAuthenticate } from './mcp-auth.guard';
import type { McpRequest } from './mcp-identity';

const BASE = 'https://api.example.com';

function makeContext(authorization?: string) {
  const headers: Record<string, string> = {};
  const req = {
    headers: authorization ? { authorization } : {},
    protocol: 'https',
    get: (name: string) => (name === 'host' ? 'api.example.com' : undefined),
  } as unknown as McpRequest;
  const res = {
    setHeader: (key: string, value: string) => {
      headers[key] = value;
    },
  };
  const context = {
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ExecutionContext;
  return { context, req, headers };
}

function makeGuard(
  overrides: {
    verifyAccessToken?: jest.Mock;
    validateKey?: jest.Mock;
  } = {},
) {
  const verifyAccessToken =
    overrides.verifyAccessToken ?? jest.fn().mockResolvedValue(null);
  const validateKey =
    overrides.validateKey ??
    jest.fn().mockRejectedValue(new UnauthorizedException('Invalid API key'));
  const guard = new McpAuthGuard(
    { verifyAccessToken } as never,
    { validateKey } as never,
  );
  return { guard, verifyAccessToken, validateKey };
}

describe('McpAuthGuard', () => {
  const env = process.env.PUBLIC_API_URL;
  beforeEach(() => {
    process.env.PUBLIC_API_URL = BASE;
  });
  afterAll(() => {
    if (env === undefined) delete process.env.PUBLIC_API_URL;
    else process.env.PUBLIC_API_URL = env;
  });

  it('answers 401 with the RFC 9728 challenge when no token is sent', async () => {
    const { guard } = makeGuard();
    const { context, headers } = makeContext();
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(headers['WWW-Authenticate']).toBe(
      `Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp", scope="read write"`,
    );
  });

  it('points at the same metadata URL OAuth serves when PUBLIC_API_URL is unset', async () => {
    const origin = process.env.WAFFLEBASE_API_ORIGIN;
    delete process.env.PUBLIC_API_URL;
    process.env.WAFFLEBASE_API_ORIGIN = 'https://api.fallback.test';
    try {
      const { guard } = makeGuard();
      const { context, headers } = makeContext();
      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(headers['WWW-Authenticate']).toContain(
        'resource_metadata="https://api.fallback.test/.well-known/oauth-protected-resource/mcp"',
      );
    } finally {
      if (origin === undefined) delete process.env.WAFFLEBASE_API_ORIGIN;
      else process.env.WAFFLEBASE_API_ORIGIN = origin;
    }
  });

  it('marks a presented but unknown token invalid_token', async () => {
    const { guard } = makeGuard();
    const { context, headers } = makeContext('Bearer wfo_nope');
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(headers['WWW-Authenticate']).toBe(wwwAuthenticate(true));
    expect(headers['WWW-Authenticate']).toContain('error="invalid_token"');
    expect(headers['WWW-Authenticate']).toContain('scope="read write"');
  });

  it('rejects a token that is neither wfo_ nor wfb_ without verifying it', async () => {
    const { guard, verifyAccessToken, validateKey } = makeGuard();
    const { context } = makeContext('Bearer eyJhbGciOi.jwt.token');
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(verifyAccessToken).not.toHaveBeenCalled();
    expect(validateKey).not.toHaveBeenCalled();
  });

  it('accepts a verified OAuth token and binds its workspace and scopes', async () => {
    const verifyAccessToken = jest.fn().mockResolvedValue({
      userId: 7,
      workspaceId: 'ws-1',
      scopes: ['read'],
      clientId: 'https://muse.example/client.json',
      grantId: 'g1',
      resource: `${BASE}/mcp`,
    });
    const { guard } = makeGuard({ verifyAccessToken });
    const { context, req } = makeContext('Bearer wfo_good');
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(verifyAccessToken).toHaveBeenCalledWith('wfo_good');
    expect(req.mcpIdentity).toEqual({
      kind: 'oauth',
      token: 'wfo_good',
      userId: 7,
      workspaceId: 'ws-1',
      scopes: ['read'],
      clientId: 'https://muse.example/client.json',
    });
  });

  it('refuses an OAuth token issued for another resource', async () => {
    const verifyAccessToken = jest.fn().mockResolvedValue({
      userId: 7,
      workspaceId: 'ws-1',
      scopes: ['read', 'write'],
      clientId: 'c',
      grantId: 'g1',
      resource: 'https://other.example/mcp',
    });
    const { guard } = makeGuard({ verifyAccessToken });
    const { context } = makeContext('Bearer wfo_good');
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('accepts an API key as a fallback credential', async () => {
    const validateKey = jest.fn().mockResolvedValue({
      id: 'key-1',
      createdBy: 3,
      workspaceId: 'ws-2',
      scopes: ['read', 'write'],
    });
    const { guard } = makeGuard({ validateKey });
    const { context, req } = makeContext('Bearer wfb_key');
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.mcpIdentity).toMatchObject({
      kind: 'api-key',
      userId: 3,
      workspaceId: 'ws-2',
      scopes: ['read', 'write'],
      clientId: 'api-key:key-1',
    });
  });

  it('answers 401 for a revoked or unknown API key', async () => {
    const { guard } = makeGuard();
    const { context, headers } = makeContext('Bearer wfb_revoked');
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(headers['WWW-Authenticate']).toContain('resource_metadata=');
  });

  it('refuses a bot host key (agent scope)', async () => {
    const validateKey = jest.fn().mockResolvedValue({
      id: 'bot-1',
      createdBy: 3,
      workspaceId: 'ws-2',
      scopes: ['agent'],
    });
    const { guard } = makeGuard({ validateKey });
    const { context, req } = makeContext('Bearer wfb_bot');
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(req.mcpIdentity).toBeUndefined();
  });
});
