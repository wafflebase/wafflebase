import type { INestApplication } from '@nestjs/common';
import { UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import type { App } from 'supertest/types';
import { ApiKeyService } from '../api-key/api-key.service';
import { OAuthTokenService } from '../oauth/oauth-token.service';
import { McpAuthGuard } from './mcp-auth.guard';
import { MCP_V1_BASE_URL, MCP_V1_FETCH, McpController } from './mcp.controller';
import { MCP_INSTRUCTIONS } from './mcp-server';
import { TOOLS } from './tools';

const BASE = 'https://api.example.com';
const MODERN = '2026-07-28';
const LEGACY = '2025-11-25';

const envelope = {
  'io.modelcontextprotocol/protocolVersion': MODERN,
  'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': {},
};

/** A 2026-07-28 request: `_meta` envelope plus the mirrored headers. */
function modern(
  app: INestApplication,
  token: string,
  id: number,
  method: string,
  params: Record<string, unknown> = {},
) {
  const req = request(app.getHttpServer() as App)
    .post('/mcp')
    .set('Authorization', `Bearer ${token}`)
    .set('Accept', 'application/json, text/event-stream')
    .set('MCP-Protocol-Version', MODERN)
    .set('Mcp-Method', method);
  if (typeof params.name === 'string') req.set('Mcp-Name', params.name);
  return req.send({
    jsonrpc: '2.0',
    id,
    method,
    params: { ...params, _meta: envelope },
  });
}

function legacy(
  app: INestApplication,
  token: string,
  body: Record<string, unknown>,
) {
  return request(app.getHttpServer() as App)
    .post('/mcp')
    .set('Authorization', `Bearer ${token}`)
    .set('Accept', 'application/json, text/event-stream')
    .set('MCP-Protocol-Version', LEGACY)
    .send({ jsonrpc: '2.0', ...body });
}

/** Legacy stateless answers may be framed as SSE; pull the JSON-RPC message. */
interface RpcBody {
  result?: Record<string, unknown>;
  error?: { message: string };
}

interface FetchInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
}

function rpc(res: request.Response): RpcBody {
  if (res.headers['content-type']?.startsWith('text/event-stream')) {
    const data = res.text
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => line.slice('data: '.length));
    return JSON.parse(data[data.length - 1]) as RpcBody;
  }
  return res.body as RpcBody;
}

describe('McpController (HTTP)', () => {
  let app: INestApplication;
  const v1Fetch = jest.fn();
  const env = process.env.PUBLIC_API_URL;

  beforeAll(async () => {
    process.env.PUBLIC_API_URL = BASE;
    const verifyAccessToken = jest.fn((token: string) => {
      if (token === 'wfo_rw' || token === 'wfo_ro') {
        return Promise.resolve({
          userId: 1,
          workspaceId: 'ws-1',
          scopes: token === 'wfo_rw' ? ['read', 'write'] : ['read'],
          clientId: 'client-1',
          grantId: 'grant-1',
          resource: `${BASE}/mcp`,
        });
      }
      return Promise.resolve(null);
    });
    const validateKey = jest
      .fn()
      .mockRejectedValue(new UnauthorizedException('Invalid API key'));
    const moduleRef = await Test.createTestingModule({
      controllers: [McpController],
      providers: [
        McpAuthGuard,
        { provide: OAuthTokenService, useValue: { verifyAccessToken } },
        { provide: ApiKeyService, useValue: { validateKey } },
        { provide: MCP_V1_BASE_URL, useValue: 'http://v1.test' },
        { provide: MCP_V1_FETCH, useValue: v1Fetch },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    if (env === undefined) delete process.env.PUBLIC_API_URL;
    else process.env.PUBLIC_API_URL = env;
  });

  beforeEach(() => v1Fetch.mockReset());

  it('answers 401 with the resource metadata challenge without a token', async () => {
    const res = await request(app.getHttpServer() as App)
      .post('/mcp')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBe(
      `Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp", scope="read write"`,
    );
  });

  it('answers 405 to GET and DELETE (stateless, no sessions)', async () => {
    const server = app.getHttpServer() as App;
    expect((await request(server).get('/mcp')).status).toBe(405);
    expect((await request(server).delete('/mcp')).status).toBe(405);
  });

  it('serves server/discover and tools/list on the 2026-07-28 revision', async () => {
    const discover = await modern(app, 'wfo_ro', 1, 'server/discover');
    expect(discover.status).toBe(200);
    expect(rpc(discover).result!.supportedVersions).toContain(MODERN);
    expect(rpc(discover).result!.instructions).toBe(MCP_INSTRUCTIONS);

    const list = await modern(app, 'wfo_ro', 2, 'tools/list');
    expect(list.status).toBe(200);
    const tools = rpc(list).result!.tools as Array<{
      name: string;
      title?: string;
      annotations?: Record<string, unknown>;
    }>;
    expect(tools).toHaveLength(TOOLS.length);
    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(byName.get('read_document')?.annotations).toMatchObject({
      readOnlyHint: true,
    });
    expect(byName.get('slides_delete_slide')?.annotations).toMatchObject({
      destructiveHint: true,
    });
    expect(byName.get('sheets_write_range')?.title).toBe('Write sheet range');
  });

  it('serves initialize and tools/list on the 2025-11-25 revision', async () => {
    const init = await legacy(app, 'wfo_ro', {
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: LEGACY,
        capabilities: {},
        clientInfo: { name: 'test', version: '1' },
      },
    });
    expect(init.status).toBe(200);
    const initResult = rpc(init).result!;
    expect(initResult.protocolVersion).toBe(LEGACY);
    expect(initResult.instructions).toBe(MCP_INSTRUCTIONS);

    const list = await legacy(app, 'wfo_ro', {
      id: 2,
      method: 'tools/list',
      params: {},
    });
    expect(list.status).toBe(200);
    const tools = rpc(list).result!.tools as unknown[];
    expect(tools).toHaveLength(TOOLS.length);
  });

  it('calls /api/v1 over loopback with the caller token for a tool call', async () => {
    v1Fetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: () =>
        Promise.resolve(
          JSON.stringify([
            { id: 'd1', title: 'Plan', type: 'doc', updatedAt: '2026-01-01' },
          ]),
        ),
    });
    const res = await modern(app, 'wfo_ro', 3, 'tools/call', {
      name: 'list_documents',
      arguments: {},
    });
    expect(res.status).toBe(200);
    expect(rpc(res).result!.isError).toBeFalsy();
    expect(rpc(res).result!.structuredContent).toEqual({
      total: 1,
      documents: [
        { id: 'd1', title: 'Plan', type: 'doc', updatedAt: '2026-01-01' },
      ],
    });
    const [url, init] = v1Fetch.mock.calls[0] as [string, FetchInit];
    expect(url).toBe('http://v1.test/api/v1/workspaces/ws-1/documents');
    expect(init.headers.Authorization).toBe('Bearer wfo_ro');
  });

  it('answers a write tool on a read-only grant with 403 insufficient_scope', async () => {
    const res = await modern(app, 'wfo_ro', 4, 'tools/call', {
      name: 'notes_append',
      arguments: { document_id: 'n1', markdown: 'hi' },
    });
    expect(res.status).toBe(403);
    const challenge = res.headers['www-authenticate'];
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).toContain('scope="read write"');
    expect(challenge).toContain(
      `resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`,
    );
    expect(v1Fetch).not.toHaveBeenCalled();
  });

  it('lets a read-write grant call a write tool', async () => {
    v1Fetch.mockResolvedValue({
      ok: true,
      status: 201,
      text: () => Promise.resolve(JSON.stringify({ ok: true })),
    });
    const res = await legacy(app, 'wfo_rw', {
      id: 5,
      method: 'tools/call',
      params: {
        name: 'notes_append',
        arguments: { document_id: 'n1', markdown: 'hi' },
      },
    });
    expect(res.status).toBe(200);
    expect(rpc(res).result!.isError).toBeFalsy();
    const [url, init] = v1Fetch.mock.calls[0] as [string, FetchInit];
    expect(url).toBe(
      'http://v1.test/api/v1/workspaces/ws-1/documents/n1/content/append',
    );
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body ?? '')).toEqual({ markdown: 'hi' });
  });
});
