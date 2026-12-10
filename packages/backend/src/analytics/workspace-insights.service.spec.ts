import { PrismaService } from '../database/prisma.service';
import { WorkspaceInsightsService } from './workspace-insights.service';

/**
 * Shaping only, over a mocked Prisma. The SQL itself runs against a real
 * database in `test/workspace-insights.e2e-spec.ts`.
 */
/** The first argument of a mocked Prisma call. */
interface FindArgs {
  where: Record<string, unknown> & { updatedAt?: { gte: Date } };
  take: number;
  orderBy: unknown[];
}
function firstArgs(mock: jest.Mock): FindArgs {
  return (mock.mock.calls as FindArgs[][])[0][0];
}

describe('WorkspaceInsightsService', () => {
  const WS = 'ws-1';
  const at = (iso: string) => new Date(iso);

  describe('realtime', () => {
    function setup(placements: unknown[], recent: unknown[] = []) {
      const prisma = {
        $queryRaw: jest.fn().mockResolvedValue(placements),
        document: { findMany: jest.fn().mockResolvedValue(recent) },
      };
      return {
        prisma,
        service: new WorkspaceInsightsService(
          prisma as unknown as PrismaService,
        ),
      };
    }

    it('groups placed people by document, most people first then title', async () => {
      const { service } = setup([
        { userId: 3, id: 'b', type: 'doc', title: 'Beta', folderId: null },
        { userId: 2, id: 'a', type: 'sheet', title: 'Alpha', folderId: 'f' },
        { userId: 5, id: 'c', type: 'doc', title: 'Gamma', folderId: null },
        { userId: 4, id: 'c', type: 'doc', title: 'Gamma', folderId: null },
        { userId: 6, id: null, type: null, title: null, folderId: null },
      ]);
      const r = await service.realtime(WS, 1);
      expect(r.othersOnline).toBe(5);
      expect(r.othersElsewhere).toBe(1);
      expect(r.documents).toEqual([
        {
          id: 'c',
          type: 'doc',
          title: 'Gamma',
          folderId: null,
          userIds: [4, 5],
        },
        { id: 'a', type: 'sheet', title: 'Alpha', folderId: 'f', userIds: [2] },
        { id: 'b', type: 'doc', title: 'Beta', folderId: null, userIds: [3] },
      ]);
      expect(r.shareViewersNow).toBeNull();
      expect(Number.isNaN(Date.parse(r.generatedAt))).toBe(false);
    });

    it('leaves bots out of the placement query', async () => {
      const { service, prisma } = setup([]);
      await service.realtime(WS, 1);
      const [strings] = prisma.$queryRaw.mock.calls[0] as [string[]];
      expect(strings.join('?')).toContain(`u.kind <> 'bot'`);
    });

    it('lists recently edited live documents from the last 30 minutes', async () => {
      const { service, prisma } = setup(
        [],
        [
          {
            id: 'd1',
            type: 'doc',
            title: 'Notes',
            folderId: null,
            updatedAt: at('2026-12-10T10:00:00.000Z'),
          },
        ],
      );
      const before = Date.now();
      const r = await service.realtime(WS, 1);
      const after = Date.now();
      expect(r.recentlyEdited).toEqual([
        {
          id: 'd1',
          type: 'doc',
          title: 'Notes',
          folderId: null,
          updatedAt: '2026-12-10T10:00:00.000Z',
        },
      ]);
      const args = firstArgs(prisma.document.findMany);
      expect(args.where).toMatchObject({ workspaceId: WS, deletedAt: null });
      expect(args.take).toBe(20);
      expect(args.orderBy[0]).toEqual({ updatedAt: 'desc' });
      const since = args.where.updatedAt!.gte.getTime();
      // The cutoff is taken during the call: bracket it by the clock
      // before and after.
      expect(since).toBeGreaterThanOrEqual(before - 30 * 60 * 1000);
      expect(since).toBeLessThanOrEqual(after - 30 * 60 * 1000);
    });

    it('asks a share-viewer provider and degrades to null when it fails', async () => {
      const { service } = setup([]);
      const ok = jest.fn().mockResolvedValue(3);
      expect((await service.realtime(WS, 1, ok)).shareViewersNow).toBe(3);
      expect(ok).toHaveBeenCalledWith(WS);
      const failing = jest.fn().mockRejectedValue(new Error('down'));
      expect((await service.realtime(WS, 1, failing)).shareViewersNow).toBe(
        null,
      );
    });
  });

  describe('content', () => {
    it('shapes counts, types, days, stale and discussed', async () => {
      const prisma = {
        document: {
          count: jest.fn().mockResolvedValueOnce(12).mockResolvedValueOnce(4),
          aggregate: jest.fn().mockResolvedValue({ _sum: { fileSize: null } }),
          groupBy: jest.fn().mockResolvedValue([
            { type: 'doc', _count: { _all: 2 } },
            { type: 'sheet', _count: { _all: 5 } },
            { type: 'board', _count: { _all: 5 } },
          ]),
          findMany: jest.fn().mockResolvedValue([
            {
              id: 's1',
              type: 'doc',
              title: 'Old',
              folderId: 'f1',
              updatedAt: at('2026-01-01T00:00:00.000Z'),
            },
          ]),
        },
        $queryRaw: jest
          .fn()
          .mockResolvedValueOnce([
            { date: '2026-12-01', value: 2 },
            { date: '2026-12-03', value: 1 },
          ])
          .mockResolvedValueOnce([
            { id: 'x', type: 'doc', title: 'Hot', mentions: 4 },
          ]),
      };
      const service = new WorkspaceInsightsService(
        prisma as unknown as PrismaService,
      );
      const c = await service.content(
        WS,
        at('2026-11-10T00:00:00.000Z'),
        at('2026-12-10T00:00:00.000Z'),
      );
      expect(c).toEqual({
        totalDocuments: 12,
        storageBytes: 0,
        byType: [
          { type: 'board', count: 5 },
          { type: 'sheet', count: 5 },
          { type: 'doc', count: 2 },
        ],
        createdByDay: [
          { date: '2026-12-01', value: 2 },
          { date: '2026-12-03', value: 1 },
        ],
        createdInRange: 3,
        editedInRange: 4,
        stale: [
          {
            id: 's1',
            type: 'doc',
            title: 'Old',
            folderId: 'f1',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
        mostDiscussed: [{ id: 'x', type: 'doc', title: 'Hot', mentions: 4 }],
      });
      const staleArgs = firstArgs(prisma.document.findMany);
      expect(staleArgs.orderBy[0]).toEqual({ updatedAt: 'asc' });
      expect(staleArgs.take).toBe(20);
      // `to` is a UTC midnight from a date preset: its whole day counts, as
      // in the warehouse's exclusive `to + 1 day` bound.
      const counts = prisma.document.count.mock.calls as unknown as [
        { where: { updatedAt?: unknown } },
      ][];
      const edited = counts.find(([a]) => a.where.updatedAt)![0];
      expect(edited.where.updatedAt).toEqual({
        gte: at('2026-11-10T00:00:00.000Z'),
        lt: at('2026-12-11T00:00:00.000Z'),
      });
    });
  });

  describe('sharing', () => {
    it('totals roles and shapes links', async () => {
      const prisma = {
        shareLink: {
          groupBy: jest.fn().mockResolvedValue([
            { role: 'viewer', _count: { _all: 3 } },
            { role: 'editor', _count: { _all: 1 } },
          ]),
          count: jest.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(1),
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'l1',
              role: 'viewer',
              createdAt: at('2026-12-01T00:00:00.000Z'),
              expiresAt: null,
              creator: { username: 'ann' },
              document: { id: 'd1', type: 'doc', title: 'Plan' },
            },
            {
              id: 'l2',
              role: 'editor',
              createdAt: at('2026-11-01T00:00:00.000Z'),
              expiresAt: at('2026-12-12T00:00:00.000Z'),
              creator: null,
              document: { id: 'd2', type: 'sheet', title: 'Budget' },
            },
          ]),
        },
      };
      const service = new WorkspaceInsightsService(
        prisma as unknown as PrismaService,
      );
      const s = await service.sharing(WS);
      expect(s).toEqual({
        totalLinks: 4,
        byRole: [
          { role: 'viewer', count: 3 },
          { role: 'editor', count: 1 },
        ],
        neverExpiring: 2,
        expiringSoon: 1,
        links: [
          {
            id: 'l1',
            role: 'viewer',
            createdAt: '2026-12-01T00:00:00.000Z',
            expiresAt: null,
            creator: 'ann',
            document: { id: 'd1', type: 'doc', title: 'Plan' },
          },
          {
            id: 'l2',
            role: 'editor',
            createdAt: '2026-11-01T00:00:00.000Z',
            expiresAt: '2026-12-12T00:00:00.000Z',
            creator: null,
            document: { id: 'd2', type: 'sheet', title: 'Budget' },
          },
        ],
      });
      const listArgs = firstArgs(prisma.shareLink.findMany);
      expect(listArgs.where.document).toEqual({
        workspaceId: WS,
        deletedAt: null,
      });
      expect(listArgs.take).toBe(100);
    });
  });
});
