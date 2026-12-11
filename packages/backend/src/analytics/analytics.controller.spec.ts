import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsProducerService } from './analytics-producer.service';
import { AnalyticsWarehouseService } from './analytics-warehouse.service';
import { ShareLinkService } from '../share-link/share-link.service';
import { PrismaService } from '../database/prisma.service';
import { WorkspaceService } from '../workspace/workspace.service';
import { memberVisitorId } from './member-visitor-id';

describe('AnalyticsController ingest', () => {
  const link = {
    id: 'link-1',
    role: 'viewer',
    documentId: 'doc-1',
    document: { type: 'sheet' },
  };
  function setup(opts: { recordViews?: boolean; noUserRow?: boolean } = {}) {
    const produced: unknown[] = [];
    const userLookups: unknown[] = [];
    const producer = {
      produce: (e: unknown[]) => produced.push(...e),
      isEnabled: () => true,
    } as unknown as AnalyticsProducerService;
    const shareLink = {
      findByToken: () => Promise.resolve(link),
    } as unknown as ShareLinkService;
    const warehouse = {} as AnalyticsWarehouseService;
    const prisma = {
      user: {
        findUnique: (args: unknown) => {
          userLookups.push(args);
          return Promise.resolve(
            opts.noUserRow
              ? null
              : { analyticsRecordViews: opts.recordViews ?? true },
          );
        },
      },
    } as unknown as PrismaService;
    const controller = new AnalyticsController(
      producer,
      warehouse,
      shareLink,
      prisma,
      {} as WorkspaceService,
    );
    return { controller, produced, userLookups };
  }

  it('records no user id for a token whose account row is gone', async () => {
    const { controller, produced } = setup({ noUserRow: true });
    const req = { headers: {}, user: { id: 42 } } as never;
    await controller.ingest(
      {
        shareToken: 'tok',
        events: [{ sessionId: 's1', visitorId: 'v1', eventType: 'open' }],
      },
      req,
    );
    expect((produced[0] as Record<string, unknown>).user_id).toBe('');
  });

  it('enriches events with server-derived fields and produces them', async () => {
    const { controller, produced } = setup();
    const req = {
      headers: { 'user-agent': 'Mozilla/5.0 Chrome/120 Safari/537.36' },
      user: { id: 42 },
    } as never;
    await controller.ingest(
      {
        shareToken: 'tok',
        events: [{ sessionId: 's1', visitorId: 'v1', eventType: 'open' }],
      },
      req,
    );
    expect(produced).toHaveLength(1);
    const e = produced[0] as Record<string, unknown>;
    expect(e.document_id).toBe('doc-1');
    expect(e.share_link_id).toBe('link-1');
    expect(e.role).toBe('viewer');
    expect(e.user_id).toBe('42');
    expect(e.doc_type).toBe('sheet');
    expect(e.user_agent).toBe('Chrome');
    expect(e.event_type).toBe('open');
  });

  it('parses a text/plain (string) beacon body', async () => {
    const { controller, produced } = setup();
    const req = { headers: {}, user: null } as never;
    await controller.ingest(
      JSON.stringify({
        shareToken: 'tok',
        events: [{ sessionId: 's1', visitorId: 'v1', eventType: 'open' }],
      }),
      req,
    );
    expect(produced).toHaveLength(1);
    expect((produced[0] as Record<string, unknown>).session_id).toBe('s1');
  });

  it('rejects a malformed (non-object) event with 400, not 500', async () => {
    const { controller } = setup();
    const req = { headers: {}, user: null } as never;
    await expect(
      controller.ingest({ shareToken: 'tok', events: [null] as never }, req),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an unparsable string body', async () => {
    const { controller } = setup();
    const req = { headers: {}, user: null } as never;
    await expect(controller.ingest('not json', req)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('records anonymous visitor (no user) with empty user_id', async () => {
    const { controller, produced, userLookups } = setup();
    const req = { headers: {}, user: null } as never;
    await controller.ingest(
      {
        shareToken: 'tok',
        events: [{ sessionId: 's1', visitorId: 'v1', eventType: 'heartbeat' }],
      },
      req,
    );
    expect((produced[0] as Record<string, unknown>).user_id).toBe('');
    // No user, no settings lookup.
    expect(userLookups).toHaveLength(0);
  });

  it.each([
    ['opted in', true, '42'],
    ['opted out', false, ''],
  ])(
    'records a signed-in viewer who %s of recording views',
    async (_name, recordViews, userId) => {
      const { controller, produced, userLookups } = setup({ recordViews });
      const req = { headers: {}, user: { id: 42 } } as never;
      await controller.ingest(
        {
          shareToken: 'tok',
          events: [{ sessionId: 's1', visitorId: 'v1', eventType: 'open' }],
        },
        req,
      );
      expect(userLookups).toEqual([
        { where: { id: 42 }, select: { analyticsRecordViews: true } },
      ]);
      expect(produced[0]).toMatchObject({
        user_id: userId,
        // The client visitor id is kept, as for any share-link viewer.
        visitor_id: 'v1',
      });
    },
  );

  it('rejects an unknown event type', async () => {
    const { controller } = setup();
    const req = { headers: {}, user: null } as never;
    await expect(
      controller.ingest(
        {
          shareToken: 'tok',
          events: [
            { sessionId: 's', visitorId: 'v', eventType: 'evil' as never },
          ],
        },
        req,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a batch with more than 50 events', async () => {
    const { controller } = setup();
    const req = { headers: {}, user: null } as never;
    const events = Array.from({ length: 51 }, (_, i) => ({
      sessionId: 's',
      visitorId: 'v',
      eventType: 'open' as const,
      target: `t${i}`,
    }));
    await expect(
      controller.ingest({ shareToken: 'tok', events }, req),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an event missing sessionId', async () => {
    const { controller } = setup();
    const req = { headers: {}, user: null } as never;
    await expect(
      controller.ingest(
        {
          shareToken: 'tok',
          events: [
            { sessionId: '', visitorId: 'v1', eventType: 'open' },
          ] as never,
        },
        req,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  // An empty visitor id would fold every anonymous share viewer into one.
  it('rejects a share event missing visitorId', async () => {
    const { controller } = setup();
    const req = { headers: {}, user: null } as never;
    await expect(
      controller.ingest(
        {
          shareToken: 'tok',
          events: [
            { sessionId: 's1', visitorId: '', eventType: 'open' },
          ] as never,
        },
        req,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('short-circuits without a share-link lookup when the producer is disabled', async () => {
    const producer = {
      produce: () => {
        throw new Error('should not be called');
      },
      isEnabled: () => false,
    } as unknown as AnalyticsProducerService;
    const shareLink = {
      findByToken: () => {
        throw new Error('should not be called');
      },
    } as unknown as ShareLinkService;
    const controller = new AnalyticsController(
      producer,
      {} as AnalyticsWarehouseService,
      shareLink,
      {} as PrismaService,
      {} as WorkspaceService,
    );
    const req = { headers: {}, user: null } as never;
    const res = await controller.ingest(
      {
        shareToken: 'tok',
        events: [{ sessionId: 's1', visitorId: 'v1', eventType: 'open' }],
      },
      req,
    );
    expect(res).toEqual({ ok: true });
  });
});

describe('AnalyticsController dashboard', () => {
  function setup(opts: {
    memberRole?: string;
    authorID: number | null;
    /** The row is in the trash. The stub honors a `deletedAt: null` filter. */
    trashed?: boolean;
    byShareLink?: Array<{ shareLinkId: string; views: number }>;
    links?: Array<{
      id: string;
      role: string;
      createdAt: Date;
      creator: { username: string } | null;
    }>;
  }) {
    const warehouse = {
      getDocumentAnalytics: () =>
        Promise.resolve({
          enabled: true,
          totalViews: 5,
          byShareLink: opts.byShareLink ?? [],
        }),
    } as unknown as AnalyticsWarehouseService;
    const prisma = {
      document: {
        findUnique: (args: { where: { deletedAt?: null } }) =>
          Promise.resolve(
            opts.trashed && 'deletedAt' in args.where
              ? null
              : {
                  id: 'doc-1',
                  workspaceId: 'ws-1',
                  authorID: opts.authorID,
                  deletedAt: opts.trashed ? new Date() : null,
                },
          ),
      },
      workspaceMember: {
        findUnique: () =>
          Promise.resolve(opts.memberRole ? { role: opts.memberRole } : null),
      },
      shareLink: {
        findMany: () => Promise.resolve(opts.links ?? []),
      },
    } as unknown as PrismaService;
    const controller = new AnalyticsController(
      {} as AnalyticsProducerService,
      warehouse,
      {} as ShareLinkService,
      prisma,
      {} as WorkspaceService,
    );
    return controller;
  }

  it('allows a workspace owner and returns analytics', async () => {
    const c = setup({ memberRole: 'owner', authorID: null });
    const req = { user: { id: 7 } } as never;
    const res = await c.dashboard('doc-1', req, undefined, undefined);
    expect((res as { totalViews: number }).totalViews).toBe(5);
  });

  // A trashed document answers as if it did not exist, so its view counts,
  // per-link breakdown and link creators stay out of reach — the owner's too.
  it('404s a trashed document, even for its workspace owner', async () => {
    const c = setup({ memberRole: 'owner', authorID: null, trashed: true });
    const req = { user: { id: 7 } } as never;
    await expect(
      c.dashboard('doc-1', req, undefined, undefined),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('forbids a non-manager member', async () => {
    const c = setup({ memberRole: 'member', authorID: 999 });
    const req = { user: { id: 7 } } as never;
    await expect(
      c.dashboard('doc-1', req, undefined, undefined),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows the document author even without workspace ownership', async () => {
    // authorID matches the caller; no owner membership row.
    const c = setup({ authorID: 7 });
    const req = { user: { id: 7 } } as never;
    const res = await c.dashboard('doc-1', req, undefined, undefined);
    expect((res as { totalViews: number }).totalViews).toBe(5);
  });

  it('falls back to default window on an unparsable `to` param', async () => {
    const c = setup({ memberRole: 'owner', authorID: null });
    const req = { user: { id: 7 } } as never;
    const res = await c.dashboard('doc-1', req, undefined, 'garbage');
    expect((res as { totalViews: number }).totalViews).toBe(5);
  });

  it('falls back to default window on an unparsable `from` param', async () => {
    const c = setup({ memberRole: 'owner', authorID: null });
    const req = { user: { id: 7 } } as never;
    const res = await c.dashboard('doc-1', req, 'garbage', undefined);
    expect((res as { totalViews: number }).totalViews).toBe(5);
  });

  it('labels share-link rows with role/creator/date from Postgres', async () => {
    const created = new Date('2026-07-10T12:00:00Z');
    const c = setup({
      memberRole: 'owner',
      authorID: null,
      byShareLink: [
        { shareLinkId: 'link-1', views: 3 },
        { shareLinkId: 'gone', views: 1 },
      ],
      links: [
        {
          id: 'link-1',
          role: 'editor',
          createdAt: created,
          creator: { username: 'alice' },
        },
      ],
    });
    const req = { user: { id: 7 } } as never;
    const res = await c.dashboard('doc-1', req, undefined, undefined);
    expect(res.byShareLink[0]).toMatchObject({
      shareLinkId: 'link-1',
      role: 'editor',
      creator: 'alice',
      createdAt: created.toISOString(),
    });
    // A deleted link keeps its raw id and gains no metadata.
    expect(res.byShareLink[1]).toEqual({ shareLinkId: 'gone', views: 1 });
  });
});

describe('AnalyticsController analyticsEnabled', () => {
  function make(enabled: boolean) {
    const warehouse = {
      isEnabled: () => enabled,
    } as unknown as AnalyticsWarehouseService;
    return new AnalyticsController(
      {} as AnalyticsProducerService,
      warehouse,
      {} as ShareLinkService,
      {} as PrismaService,
      {} as WorkspaceService,
    );
  }

  it('reports the warehouse enabled flag', () => {
    expect(make(true).analyticsEnabled()).toEqual({ enabled: true });
    expect(make(false).analyticsEnabled()).toEqual({ enabled: false });
  });
});

describe('AnalyticsController workspaceDashboard', () => {
  let lastFindMany: jest.Mock;

  function setup(opts: { isMember: boolean; role?: string }) {
    const warehouse = {
      getWorkspaceAnalytics: (ids: string[]) =>
        Promise.resolve({
          enabled: true,
          totalViews: 9,
          uniqueVisitors: 4,
          viewsByDay: [],
          byDocument: [
            {
              documentId: 'd1',
              title: '',
              views: 7,
              uniqueVisitors: 3,
              canManage: false,
            },
            {
              documentId: 'd2',
              title: '',
              views: 2,
              uniqueVisitors: 1,
              canManage: false,
            },
          ],
          _ids: ids,
        }),
    } as unknown as AnalyticsWarehouseService;
    const findMany = jest.fn(() =>
      Promise.resolve([
        { id: 'd1', title: 'Budget', authorID: 7 },
        { id: 'd2', title: 'Deck', authorID: 9 },
      ]),
    );
    // d1 is authored by the caller (7), d2 by someone else.
    const prisma = {
      document: { findMany },
      workspaceMember: {
        findUnique: () =>
          Promise.resolve(
            opts.isMember ? { role: opts.role ?? 'member' } : null,
          ),
      },
    } as unknown as PrismaService;
    lastFindMany = findMany;
    const workspace = {
      resolveId: (idOrSlug: string) => Promise.resolve(idOrSlug),
    } as unknown as WorkspaceService;
    const controller = new AnalyticsController(
      {} as AnalyticsProducerService,
      warehouse,
      {} as ShareLinkService,
      prisma,
      workspace,
    );
    return controller;
  }

  it('aggregates a workspace and fills document titles from Postgres', async () => {
    const c = setup({ isMember: true });
    const req = { user: { id: 7 } } as never;
    const res = await c.workspaceDashboard('ws-1', req, undefined, undefined);
    expect(res.totalViews).toBe(9);
    expect(res.byDocument[0].title).toBe('Budget');
  });

  // A workspace the caller may not see answers 404, not 403, like the
  // Realtime/Content/Sharing tabs: a 403 would confirm it exists.
  it('answers a non-member 404, not 403', async () => {
    const c = setup({ isMember: false });
    const req = { user: { id: 7 } } as never;
    await expect(
      c.workspaceDashboard('ws-1', req, undefined, undefined),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(lastFindMany).not.toHaveBeenCalled();
  });

  // The ranking is member-gated but the per-document dashboard it links into
  // is manager-gated, so each row must carry that predicate (issue #732).
  it('marks only manageable rows for a plain member', async () => {
    const c = setup({ isMember: true });
    const req = { user: { id: 7 } } as never;
    const res = await c.workspaceDashboard('ws-1', req, undefined, undefined);
    expect(res.byDocument.map((r) => r.canManage)).toEqual([true, false]);
  });

  it('ranks live documents only', async () => {
    const c = setup({ isMember: true });
    await c.workspaceDashboard(
      'ws-1',
      { user: { id: 7 } } as never,
      undefined,
      undefined,
    );
    expect(lastFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'ws-1', deletedAt: null },
      }),
    );
  });

  it('marks every row manageable for the workspace owner', async () => {
    const c = setup({ isMember: true, role: 'owner' });
    const req = { user: { id: 7 } } as never;
    const res = await c.workspaceDashboard('ws-1', req, undefined, undefined);
    expect(res.byDocument.map((r) => r.canManage)).toEqual([true, true]);
  });
});

describe('AnalyticsController member ingest', () => {
  function setup(opts: {
    enabled?: boolean;
    doc?: { id: string; type: string; workspaceId: string } | null;
    member?: boolean;
    recordViews?: boolean;
    secret?: string;
  }) {
    const produced: Array<Record<string, unknown>> = [];
    const secret = opts.secret ?? 'test-secret';
    const producer = {
      produce: (e: Array<Record<string, unknown>>) => produced.push(...e),
      isEnabled: () => opts.enabled ?? true,
      memberVisitorId: (userId: number) =>
        secret ? memberVisitorId(userId, secret) : null,
    } as unknown as AnalyticsProducerService;
    const lookups: string[] = [];
    const doc =
      opts.doc === undefined
        ? { id: 'doc-1', type: 'docs', workspaceId: 'ws-1' }
        : opts.doc;
    const prisma = {
      document: {
        findUnique: (args: { where: { id: string; deletedAt?: null } }) => {
          lookups.push('document');
          // The live-document filter must be part of the lookup.
          expect(args.where).toHaveProperty('deletedAt', null);
          return Promise.resolve(doc);
        },
      },
      workspaceMember: {
        findUnique: () => {
          lookups.push('member');
          return Promise.resolve(
            opts.member === false ? null : { role: 'member' },
          );
        },
      },
      user: {
        findUnique: () => {
          lookups.push('user');
          return Promise.resolve({
            analyticsRecordViews: opts.recordViews ?? true,
          });
        },
      },
    } as unknown as PrismaService;
    const controller = new AnalyticsController(
      producer,
      {} as AnalyticsWarehouseService,
      {} as ShareLinkService,
      prisma,
      {} as WorkspaceService,
    );
    return { controller, produced, lookups };
  }
  const req = {
    headers: { 'user-agent': 'Mozilla/5.0 Chrome/120 Safari/537.36' },
    user: { id: 42 },
  } as never;
  const body = {
    documentId: 'doc-1',
    events: [
      {
        sessionId: 's1',
        // A client-claimed visitor is ignored: members are counted by a
        // server-derived pseudonym.
        visitorId: 'spoofed',
        eventType: 'open' as const,
        target: 'tab-1',
      },
    ],
  };

  it('produces events with server-derived member attribution', async () => {
    const { controller, produced } = setup({});
    await expect(controller.ingestMember(body, req)).resolves.toEqual({
      ok: true,
    });
    expect(produced).toHaveLength(1);
    expect(produced[0]).toMatchObject({
      document_id: 'doc-1',
      share_link_id: '',
      session_id: 's1',
      visitor_id: memberVisitorId(42, 'test-secret'),
      user_id: '',
      role: 'member',
      event_type: 'open',
      target: 'tab-1',
      doc_type: 'docs',
      user_agent: 'Chrome',
    });
    expect(produced[0].timestamp).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/,
    );
  });

  it('parses a text/plain beacon body and needs no visitorId', async () => {
    const { controller, produced } = setup({});
    await controller.ingestMember(
      JSON.stringify({
        documentId: 'doc-1',
        events: [{ sessionId: 's1', eventType: 'heartbeat' }],
      }),
      req,
    );
    expect(produced[0]).toMatchObject({
      event_type: 'heartbeat',
      visitor_id: memberVisitorId(42, 'test-secret'),
      target: '',
    });
  });

  it('404s a caller who is not a member of the document workspace', async () => {
    const { controller, produced } = setup({ member: false });
    await expect(controller.ingestMember(body, req)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(produced).toHaveLength(0);
  });

  it('404s a missing or trashed document', async () => {
    const { controller, lookups } = setup({ doc: null });
    await expect(controller.ingestMember(body, req)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(lookups).toEqual(['document']);
  });

  it('stores no identifiable user id on a member row', async () => {
    const { controller, produced } = setup({});
    await controller.ingestMember(body, req);
    const row = produced[0];
    expect(row.user_id).toBe('');
    expect(row.visitor_id).toMatch(/^m:[0-9a-f]{32}$/);
    expect(Object.values(row)).not.toContain('42');
    expect(Object.values(row)).not.toContain('user:42');
  });

  it('drops events, answering ok, when JWT_SECRET is unset', async () => {
    const { controller, produced } = setup({ secret: '' });
    await expect(controller.ingestMember(body, req)).resolves.toEqual({
      ok: true,
    });
    expect(produced).toHaveLength(0);
  });

  it('drops events, answering ok, when the member opted out', async () => {
    const { controller, produced } = setup({ recordViews: false });
    await expect(controller.ingestMember(body, req)).resolves.toEqual({
      ok: true,
    });
    expect(produced).toHaveLength(0);
  });

  it('short-circuits before any lookup when the producer is disabled', async () => {
    const { controller, lookups, produced } = setup({ enabled: false });
    await expect(controller.ingestMember(body, req)).resolves.toEqual({
      ok: true,
    });
    expect(lookups).toEqual([]);
    expect(produced).toHaveLength(0);
  });

  it.each([
    ['missing documentId', { events: body.events }],
    ['no events', { documentId: 'doc-1', events: [] }],
    ['a null event', { documentId: 'doc-1', events: [null] }],
    [
      'an unknown event type',
      { documentId: 'doc-1', events: [{ sessionId: 's', eventType: 'evil' }] },
    ],
    [
      // String() of this object throws a TypeError (a 500) if interpolated.
      'an event type with no usable toString',
      {
        documentId: 'doc-1',
        events: [{ sessionId: 's', eventType: { toString: null } }],
      },
    ],
    [
      'a missing sessionId',
      { documentId: 'doc-1', events: [{ sessionId: '', eventType: 'open' }] },
    ],
    [
      'a non-string target',
      {
        documentId: 'doc-1',
        events: [{ sessionId: 's', eventType: 'open', target: 5 }],
      },
    ],
    [
      'more than 50 events',
      {
        documentId: 'doc-1',
        events: Array.from({ length: 51 }, () => ({
          sessionId: 's',
          eventType: 'open',
        })),
      },
    ],
  ])('rejects %s with 400', async (_name, bad) => {
    const { controller, lookups } = setup({});
    await expect(
      controller.ingestMember(bad as never, req),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(lookups).toEqual([]);
  });

  it('rejects an unparsable string body', async () => {
    const { controller } = setup({});
    await expect(
      controller.ingestMember('not json', req),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('AnalyticsController record-views setting', () => {
  function setup(stored: boolean | null) {
    const update = jest.fn(() =>
      Promise.resolve({ count: stored === null ? 0 : 1 }),
    );
    const prisma = {
      user: {
        findUnique: () =>
          Promise.resolve(
            stored === null ? null : { analyticsRecordViews: stored },
          ),
        updateMany: update,
      },
    } as unknown as PrismaService;
    const controller = new AnalyticsController(
      {} as AnalyticsProducerService,
      {} as AnalyticsWarehouseService,
      {} as ShareLinkService,
      prisma,
      {} as WorkspaceService,
    );
    return { controller, update };
  }
  const req = { user: { id: 7 } } as never;

  it('reads the stored setting', async () => {
    await expect(setup(false).controller.recordViews(req)).resolves.toEqual({
      recordViews: false,
    });
    await expect(setup(true).controller.recordViews(req)).resolves.toEqual({
      recordViews: true,
    });
  });

  it("writes the caller's own setting", async () => {
    const { controller, update } = setup(true);
    await expect(
      controller.setRecordViews(req, { recordViews: false }),
    ).resolves.toEqual({ recordViews: false });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 7 },
        data: { analyticsRecordViews: false },
      }),
    );
  });

  it('answers 404, not 500, when the account is gone', async () => {
    const { controller } = setup(null);
    await expect(
      controller.setRecordViews(req, { recordViews: false }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each([['yes'], [1], [null], [undefined]])(
    'rejects a non-boolean value (%p) with 400',
    async (value) => {
      const { controller, update } = setup(true);
      await expect(
        controller.setRecordViews(req, { recordViews: value }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(update).not.toHaveBeenCalled();
    },
  );
});
