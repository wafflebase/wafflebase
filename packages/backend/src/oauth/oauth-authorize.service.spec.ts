/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- in-memory Prisma fakes are untyped */
import type { PrismaService } from '../database/prisma.service';
import {
  InvalidClientError,
  type OAuthClientService,
} from './oauth-client.service';
import { OAuthAuthorizeService } from './oauth-authorize.service';
import { sha256Hex } from './oauth-crypto';

const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const CLIENT = {
  id: 'https://client.example/client.json',
  kind: 'cimd',
  name: 'Example Agent',
  uri: 'https://client.example',
  logoUri: null,
  redirectUris: ['https://client.example/cb', 'http://127.0.0.1/cb'],
};

function setup() {
  const requests = new Map<string, Record<string, any>>();
  const codes: Record<string, any>[] = [];
  const members = [
    { workspaceId: 'ws-1', userId: 7, workspace: { id: 'ws-1', name: 'Team' } },
  ];
  const prisma = {
    oAuthAuthorizationRequest: {
      create: jest.fn(({ data }) => {
        requests.set(data.id, data);
        return Promise.resolve(data);
      }),
      findUnique: jest.fn(({ where }) => {
        const r = requests.get(where.id);
        return Promise.resolve(r ? { ...r, client: CLIENT } : null);
      }),
      deleteMany: jest.fn(({ where }) =>
        Promise.resolve({ count: requests.delete(where.id) ? 1 : 0 }),
      ),
    },
    oAuthAuthorizationCode: {
      create: jest.fn(({ data }) => {
        codes.push(data);
        return Promise.resolve(data);
      }),
    },
    workspaceMember: {
      findMany: jest.fn(({ where }) =>
        Promise.resolve(members.filter((m) => m.userId === where.userId)),
      ),
      findUnique: jest.fn(({ where }) => {
        const { workspaceId, userId } = where.workspaceId_userId;
        return Promise.resolve(
          members.find(
            (m) => m.workspaceId === workspaceId && m.userId === userId,
          ) ?? null,
        );
      }),
    },
  };
  const clients = {
    resolveForAuthorization: jest.fn((id: unknown) =>
      id === CLIENT.id
        ? Promise.resolve(CLIENT)
        : Promise.reject(new InvalidClientError('unknown client_id')),
    ),
  };
  const service = new OAuthAuthorizeService(
    prisma as unknown as PrismaService,
    clients as unknown as OAuthClientService,
  );
  return { service, requests, codes };
}

const baseQuery = {
  response_type: 'code',
  client_id: CLIENT.id,
  redirect_uri: 'https://client.example/cb',
  code_challenge: CHALLENGE,
  code_challenge_method: 'S256',
  state: 'xyz',
  scope: 'read write',
  resource: 'https://api.example.com/mcp',
};

describe('OAuthAuthorizeService', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...savedEnv,
      PUBLIC_API_URL: 'https://api.example.com',
      FRONTEND_URL: 'https://app.example.com',
    };
  });

  afterAll(() => {
    process.env = savedEnv;
  });

  describe('authorize', () => {
    it('parks a valid request and sends the browser to consent', async () => {
      const { service, requests } = setup();
      const outcome = await service.authorize(baseQuery);
      expect(outcome.kind).toBe('redirect');
      const url = new URL((outcome as { url: string }).url);
      expect(url.origin + url.pathname).toBe(
        'https://app.example.com/oauth/consent',
      );
      const id = url.searchParams.get('request')!;
      expect(requests.get(id)).toMatchObject({
        clientId: CLIENT.id,
        scopes: ['read', 'write'],
        resource: 'https://api.example.com/mcp',
        state: 'xyz',
      });
      expect(id.length).toBeGreaterThanOrEqual(43);
    });

    it('shows an error page, not a redirect, for a bad client or redirect URI', async () => {
      const { service } = setup();
      for (const query of [
        { ...baseQuery, client_id: 'unknown' },
        { ...baseQuery, redirect_uri: 'https://evil.example/cb' },
        { ...baseQuery, redirect_uri: undefined },
      ]) {
        const outcome = await service.authorize(query);
        expect(outcome.kind).toBe('error-page');
      }
    });

    it('accepts a loopback redirect on any port', async () => {
      const { service } = setup();
      const outcome = await service.authorize({
        ...baseQuery,
        redirect_uri: 'http://127.0.0.1:43123/cb',
      });
      expect((outcome as { url: string }).url).toContain('/oauth/consent');
    });

    it.each([
      [{ response_type: 'token' }, 'unsupported_response_type'],
      [{ code_challenge_method: 'plain' }, 'invalid_request'],
      [{ code_challenge: undefined }, 'invalid_request'],
      [{ scope: 'admin' }, 'invalid_scope'],
      [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
    ])('redirects back with an error for %j', async (patch, error) => {
      const { service, requests } = setup();
      const outcome = await service.authorize({ ...baseQuery, ...patch });
      expect(outcome.kind).toBe('redirect');
      const url = new URL((outcome as { url: string }).url);
      expect(url.origin).toBe('https://client.example');
      expect(url.searchParams.get('error')).toBe(error);
      expect(url.searchParams.get('state')).toBe('xyz');
      expect(url.searchParams.get('iss')).toBe('https://api.example.com');
      expect(requests.size).toBe(0);
    });

    // Clients that send no scope (ChatGPT) get the same request our 401
    // challenge advertises; the consent screen still defaults to read-only.
    it('defaults the scope to read and write and the resource to the MCP server', async () => {
      const { service, requests } = setup();
      await service.authorize({
        ...baseQuery,
        scope: undefined,
        resource: undefined,
      });
      const [request] = [...requests.values()];
      expect(request.scopes).toEqual(['read', 'write']);
      expect(request.resource).toBe('https://api.example.com/mcp');
    });
  });

  describe('consent', () => {
    async function parked(query: Record<string, unknown> = baseQuery) {
      const ctx = setup();
      const outcome = await ctx.service.authorize(query);
      const id = new URL((outcome as { url: string }).url).searchParams.get(
        'request',
      )!;
      return { ...ctx, id };
    }

    it('serves the consent-page contract', async () => {
      const { service, id } = await parked();
      const view = await service.getRequest(id, 7);
      expect(view).toEqual({
        id,
        client: {
          id: CLIENT.id,
          name: 'Example Agent',
          uri: 'https://client.example',
          logoUri: null,
          redirectHost: 'client.example',
          loopbackOnly: false,
        },
        requestedScopes: ['read', 'write'],
        workspaces: [{ id: 'ws-1', name: 'Team' }],
        expiresAt: expect.any(String),
      });
    });

    it('flags a loopback redirect', async () => {
      const { service, id } = await parked({
        ...baseQuery,
        redirect_uri: 'http://127.0.0.1:5000/cb',
      });
      const view = await service.getRequest(id, 7);
      expect(view.client.loopbackOnly).toBe(true);
    });

    it('404s for an unknown or expired request', async () => {
      const { service, id, requests } = await parked();
      await expect(service.getRequest('nope', 7)).rejects.toThrow(
        'Authorization request not found',
      );
      requests.get(id)!.expiresAt = new Date(Date.now() - 1);
      await expect(service.getRequest(id, 7)).rejects.toThrow(
        'Authorization request not found',
      );
    });

    it('issues a code bound to the request on approval', async () => {
      const { service, id, codes, requests } = await parked();
      const { redirectUrl } = await service.decide(
        { requestId: id, approve: true, workspaceId: 'ws-1', scopes: ['read'] },
        7,
      );
      const url = new URL(redirectUrl);
      expect(url.origin + url.pathname).toBe('https://client.example/cb');
      expect(url.searchParams.get('state')).toBe('xyz');
      expect(url.searchParams.get('iss')).toBe('https://api.example.com');
      const code = url.searchParams.get('code')!;
      expect(codes).toHaveLength(1);
      expect(codes[0]).toMatchObject({
        hashedCode: sha256Hex(code),
        clientId: CLIENT.id,
        redirectUri: 'https://client.example/cb',
        codeChallenge: CHALLENGE,
        resource: 'https://api.example.com/mcp',
        scopes: ['read'],
        userId: 7,
        workspaceId: 'ws-1',
      });
      const ttl = codes[0].expiresAt.getTime() - Date.now();
      expect(ttl).toBeLessThanOrEqual(60_000);
      // Single use: the request is gone.
      expect(requests.has(id)).toBe(false);
      await expect(
        service.decide(
          { requestId: id, approve: true, workspaceId: 'ws-1' },
          7,
        ),
      ).rejects.toThrow('Authorization request not found');
    });

    it('redirects with access_denied on denial', async () => {
      const { service, id, codes } = await parked();
      const { redirectUrl } = await service.decide(
        { requestId: id, approve: false },
        7,
      );
      const url = new URL(redirectUrl);
      expect(url.searchParams.get('error')).toBe('access_denied');
      expect(url.searchParams.get('state')).toBe('xyz');
      expect(url.searchParams.get('iss')).toBe('https://api.example.com');
      expect(codes).toHaveLength(0);
    });

    it('refuses a workspace the user is not in, and wider scopes', async () => {
      const { service, id } = await parked({ ...baseQuery, scope: 'read' });
      await expect(
        service.decide(
          { requestId: id, approve: true, workspaceId: 'ws-2' },
          7,
        ),
      ).rejects.toThrow('Workspace not found');
      await expect(
        service.decide(
          {
            requestId: id,
            approve: true,
            workspaceId: 'ws-1',
            scopes: ['write'],
          },
          7,
        ),
      ).rejects.toThrow('scopes exceed');
      await expect(
        service.decide({ requestId: id, approve: true }, 7),
      ).rejects.toThrow('workspaceId is required');
    });
  });
});
