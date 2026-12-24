import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Client } from '@yorkie-js/sdk';
import type { WebhookEventService } from '../webhook/webhook-event.service';
import { YorkieService } from './yorkie.service';

const SECRET = 'test-secret';

type Call = {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
};

/** A stand-in Yorkie: records each RPC and answers from `replies`. */
describe('YorkieService.withRevisions', () => {
  let server: Server;
  let calls: Call[];
  let replies: Record<string, { status?: number; body: string }>;
  const webhookEvents = {
    enabled: true,
    noteApiWrite: jest.fn().mockResolvedValue(undefined),
  };
  let service: YorkieService;

  beforeEach(async () => {
    calls = [];
    webhookEvents.noteApiWrite.mockClear();
    replies = {
      ActivateClient: { body: '{"clientId":"c1"}' },
      // A change pack the SDK would have to decode; here it must be ignored.
      AttachDocument: {
        body: '{"documentId":"d1","changePack":{"snapshot":"bm90IGEgc25hcHNob3Q="}}',
      },
      CreateRevision: {
        body: '{"revision":{"id":"r9","label":"Safety","snapshot":"{}","createdAt":"2026-12-24T00:00:00Z"}}',
      },
    };
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const method = (req.url ?? '').split('/').pop() ?? '';
        calls.push({
          method,
          headers: req.headers,
          body: JSON.parse(Buffer.concat(chunks).toString()) as Call['body'],
        });
        const reply = replies[method] ?? { body: '{}' };
        res.writeHead(reply.status ?? 200, {
          'content-type': 'application/json',
        });
        res.end(reply.body);
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = server.address() as AddressInfo;
    const env: Record<string, string> = {
      YORKIE_RPC_ADDR: `http://127.0.0.1:${port}/`,
      YORKIE_PUBLIC_KEY: 'pub',
      JWT_SECRET: SECRET,
    };
    service = new YorkieService(
      { get: (key: string) => env[key] } as unknown as ConfigService,
      webhookEvents as unknown as WebhookEventService,
    );
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const methods = () => calls.map((c) => c.method);

  it('restores without building the document through the SDK', async () => {
    const sdkAttach = jest.spyOn(Client.prototype, 'attach');

    await service.withRevisions('abc', (r) => r.restoreRevision('r1'), {
      docKeyPrefix: 'doc-',
      syncMode: 'readonly',
    });

    expect(sdkAttach).not.toHaveBeenCalled();
    expect(methods()).toEqual([
      'ActivateClient',
      'AttachDocument',
      'RestoreRevision',
      'DeactivateClient',
    ]);
    expect(calls[1].body).toMatchObject({
      clientId: 'c1',
      changePack: { documentKey: 'doc-abc' },
      disableGc: true,
    });
    expect(calls[2].body).toEqual({
      clientId: 'c1',
      documentId: 'd1',
      revisionId: 'r1',
    });
    expect(calls[3].body).toEqual({ clientId: 'c1', synchronous: true });
    expect(webhookEvents.noteApiWrite).not.toHaveBeenCalled();
  });

  it('authenticates every call with a token scoped to the document', async () => {
    await service.withRevisions('abc', (r) => r.restoreRevision('r1'), {
      docKeyPrefix: 'doc-',
    });

    expect(calls).toHaveLength(4);
    for (const { headers } of calls) {
      expect(headers['x-api-key']).toBe('pub');
      expect(
        new JwtService().verify(headers.authorization as string, {
          secret: SECRET,
        }),
      ).toMatchObject({ typ: 'yorkie-service', key: 'doc-abc' });
    }
    expect(calls[2].headers['x-shard-key']).toBe('pub/doc-abc');
  });

  it('lists revisions newest first, filling what proto JSON omits', async () => {
    replies.ListRevisions = {
      body: '{"revisions":[{"id":"r2","label":"Launch","description":"d","createdAt":"2026-12-24T00:00:00Z"},{"id":"r1","createdAt":"2026-12-23T00:00:00Z"}]}',
    };
    const page = { pageSize: 10, offset: 20 };
    const list = () =>
      service.withRevisions('abc', (r) => r.listRevisions(page), {
        syncMode: 'readonly',
      });

    await expect(list()).resolves.toEqual([
      {
        id: 'r2',
        label: 'Launch',
        description: 'd',
        createdAt: '2026-12-24T00:00:00Z',
      },
      {
        id: 'r1',
        label: '',
        description: '',
        createdAt: '2026-12-23T00:00:00Z',
      },
    ]);
    expect(calls[2].body).toMatchObject({ ...page, isForward: false });

    replies.ListRevisions = { body: '{}' };
    await expect(list()).resolves.toEqual([]);
  });

  it('creates a revision and notes the write for the loop guard', async () => {
    const writer = { apiKeyId: 'k1' } as never;
    const created = await service.withRevisions(
      'abc',
      (r) => r.createRevision('Safety'),
      { writer },
    );

    expect(created).toEqual({
      id: 'r9',
      label: 'Safety',
      description: '',
      createdAt: '2026-12-24T00:00:00Z',
    });
    expect(calls[1].body).toMatchObject({
      changePack: { documentKey: 'sheet-abc' },
    });
    expect(webhookEvents.noteApiWrite).toHaveBeenCalledWith('abc', writer);
  });

  it('reports the Connect code of a refused restore, and still closes', async () => {
    replies.RestoreRevision = {
      status: 404,
      body: '{"code":"not_found","message":"revision not found"}',
    };

    await expect(
      service.withRevisions('abc', (r) => r.restoreRevision('nope')),
    ).rejects.toMatchObject({
      name: 'YorkieRpcError',
      code: 'not_found',
      message: 'Yorkie RestoreRevision failed: [not_found] revision not found',
    });
    expect(methods()).toContain('DeactivateClient');
    expect(webhookEvents.noteApiWrite).not.toHaveBeenCalled();
  });

  it('deactivates after a failed attach answered by a proxy page', async () => {
    replies.AttachDocument = { status: 503, body: '<html>unavailable</html>' };

    await expect(
      service.withRevisions('abc', (r) => r.restoreRevision('r1')),
    ).rejects.toMatchObject({ code: 'http_503' });
    expect(methods()).toEqual([
      'ActivateClient',
      'AttachDocument',
      'DeactivateClient',
    ]);
  });

  it('keeps the result when only the deactivation fails', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    replies.DeactivateClient = { status: 500, body: '{"code":"internal"}' };

    await expect(
      service.withRevisions('abc', () => Promise.resolve('done')),
    ).resolves.toBe('done');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('deactivate failed for abc'),
    );
  });
});
