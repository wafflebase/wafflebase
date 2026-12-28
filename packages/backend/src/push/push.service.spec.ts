import { Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import type { ApnsClient, ApnsResult } from './apns.client';
import { MAX_DEVICES_PER_USER, PushService } from './push.service';

const TOKEN_A = 'aa'.repeat(32);
const TOKEN_B = 'bb'.repeat(32);

function createMockPrisma() {
  return {
    pushDevice: {
      upsert: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    notification: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
}

function notificationRow(over: Record<string, unknown> = {}) {
  return {
    type: 'comment_reply',
    recipientId: 2,
    workspaceId: 'ws-1',
    documentId: 'doc-1',
    threadId: 'thread-1',
    commentId: 'comment-1',
    preview: 'Looks good',
    actor: { username: 'alice' },
    document: { id: 'doc-1', title: 'Plan', type: 'sheet' },
    workspace: { id: 'ws-1', name: 'Acme' },
    recipient: { locale: null },
    ...over,
  };
}

describe('PushService', () => {
  let prisma: ReturnType<typeof createMockPrisma>;
  let apns: { send: jest.Mock; close: jest.Mock };
  let service: PushService;

  beforeEach(() => {
    // Refusals and failures are logged by design; keep the run quiet.
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    prisma = createMockPrisma();
    apns = {
      send: jest.fn().mockResolvedValue({ ok: true } satisfies ApnsResult),
      close: jest.fn(),
    };
    service = new PushService(
      prisma as unknown as PrismaService,
      apns as unknown as ApnsClient,
    );
  });

  describe('register', () => {
    it('upserts on the token, so registering again only refreshes it', async () => {
      await service.register(1, {
        token: TOKEN_A,
        platform: 'ios',
        environment: 'production',
      });

      const [arg] = prisma.pushDevice.upsert.mock.calls[0] as [
        {
          where: unknown;
          create: Record<string, unknown>;
          update: Record<string, unknown>;
        },
      ];
      expect(arg.where).toEqual({ token: TOKEN_A });
      expect(arg.create).toMatchObject({
        userId: 1,
        token: TOKEN_A,
        platform: 'ios',
        environment: 'production',
      });
      // The owner is rewritten too: the device is whoever signed in last.
      expect(arg.update).toMatchObject({
        userId: 1,
        environment: 'production',
      });
      expect(arg.update.lastSeenAt).toBeInstanceOf(Date);
      expect(prisma.pushDevice.deleteMany).not.toHaveBeenCalled();
    });

    it('drops the devices seen longest ago beyond the ceiling', async () => {
      // One device more than the ceiling, plus a tie on `lastSeenAt` at the
      // boundary. The mock applies the query's own `orderBy` and `skip` to
      // this table, so an inverted or missing order evicts the wrong row.
      const base = Date.UTC(2026, 0, 1);
      const devices = Array.from(
        { length: MAX_DEVICES_PER_USER + 1 },
        (_, i) => ({
          // Inserted newest-first so the table's own order is no help.
          id: `dev-${String(MAX_DEVICES_PER_USER - i).padStart(3, '0')}`,
          lastSeenAt: new Date(base + (MAX_DEVICES_PER_USER - i) * 1000),
        }),
      );
      // The oldest two share a timestamp; `id` breaks the tie, newer id kept.
      devices[devices.length - 1].lastSeenAt =
        devices[devices.length - 2].lastSeenAt;
      const oldest = devices[devices.length - 1].id;

      type Order = Record<string, 'asc' | 'desc'>;
      prisma.pushDevice.findMany.mockImplementation(
        ({ orderBy, skip }: { orderBy: Order[]; skip: number }) => {
          const sorted = [...devices].sort((a, b) => {
            for (const key of orderBy) {
              const [field, dir] = Object.entries(key)[0];
              const av = a[field as keyof typeof a];
              const bv = b[field as keyof typeof b];
              if (av < bv) return dir === 'asc' ? -1 : 1;
              if (av > bv) return dir === 'asc' ? 1 : -1;
            }
            return 0;
          });
          return Promise.resolve(sorted.slice(skip).map((d) => ({ id: d.id })));
        },
      );

      await service.register(1, {
        token: TOKEN_A,
        platform: 'ios',
        environment: 'sandbox',
      });

      expect(prisma.pushDevice.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: 1 },
          skip: MAX_DEVICES_PER_USER,
        }),
      );
      expect(prisma.pushDevice.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: [oldest] } },
      });
    });
  });

  it('unregisters only the caller’s own device', async () => {
    await service.unregister(1, TOKEN_A);

    expect(prisma.pushDevice.deleteMany).toHaveBeenCalledWith({
      where: { userId: 1, token: TOKEN_A },
    });
  });

  describe('notifyCreated', () => {
    beforeEach(() => {
      prisma.notification.findMany.mockResolvedValue([notificationRow()]);
      prisma.pushDevice.findMany.mockResolvedValue([
        { token: TOKEN_A, environment: 'production', userId: 2 },
        { token: TOKEN_B, environment: 'sandbox', userId: 2 },
        // Somebody else's device must not receive user 2's notification.
        { token: 'cc'.repeat(32), environment: 'production', userId: 3 },
      ]);
    });

    it('sends each new row to every device of its recipient', async () => {
      await service.notifyCreated(['n-1']);

      expect(prisma.notification.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: { in: ['n-1'] } } }),
      );
      // A suspended person's devices hear nothing.
      expect(prisma.pushDevice.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            user: { disabledAt: null },
          }) as unknown,
        }),
      );
      expect(apns.send).toHaveBeenCalledTimes(2);
      expect(apns.send).toHaveBeenCalledWith({
        token: TOKEN_A,
        environment: 'production',
        payload: {
          aps: {
            alert: {
              title: 'alice replied to your comment in Plan',
              body: 'Looks good',
            },
            sound: 'default',
            'thread-id': 'doc:doc-1',
          },
          path: '/s/doc-1',
        },
        collapseId: null,
      });
      expect(apns.send).toHaveBeenCalledWith(
        expect.objectContaining({ token: TOKEN_B, environment: 'sandbox' }),
      );
    });

    it("writes the push in the recipient's saved language", async () => {
      prisma.notification.findMany.mockResolvedValue([
        notificationRow({ recipient: { locale: 'ko' } }),
      ]);

      await service.notifyCreated(['n-1']);

      const [query] = prisma.notification.findMany.mock.calls[0] as [
        { select: { recipient?: unknown } },
      ];
      expect(query.select.recipient).toEqual({ select: { locale: true } });
      const [send] = apns.send.mock.calls[0] as [
        { payload: { aps: { alert: { title: string; body: string } } } },
      ];
      expect(send.payload.aps.alert).toEqual({
        title: 'alice 님이 Plan에서 회원님의 댓글에 답글을 남겼습니다',
        body: 'Looks good',
      });
    });

    it('deletes a device APNs reports gone (410)', async () => {
      apns.send.mockImplementation(({ token }: { token: string }) =>
        Promise.resolve(
          token === TOKEN_A
            ? {
                ok: false,
                status: 410,
                reason: 'Unregistered',
                unregistered: true,
                unregisteredAt: 1_700_000_000_000,
              }
            : { ok: true },
        ),
      );

      await service.notifyCreated(['n-1']);

      expect(prisma.pushDevice.deleteMany).toHaveBeenCalledTimes(1);
      expect(prisma.pushDevice.deleteMany).toHaveBeenCalledWith({
        where: {
          token: TOKEN_A,
          // A re-registration after the token died survives.
          lastSeenAt: { lt: new Date(1_700_000_000_000) },
        },
      });
    });

    it('deletes a BadDeviceToken device outright', async () => {
      apns.send.mockResolvedValue({
        ok: false,
        status: 400,
        reason: 'BadDeviceToken',
        unregistered: true,
        unregisteredAt: null,
      });

      await service.notifyCreated(['n-1']);

      expect(prisma.pushDevice.deleteMany).toHaveBeenCalledWith({
        where: { token: TOKEN_A },
      });
    });

    it('keeps a device on any other refusal', async () => {
      apns.send.mockResolvedValue({
        ok: false,
        status: 429,
        reason: 'TooManyRequests',
        unregistered: false,
        unregisteredAt: null,
      });

      await service.notifyCreated(['n-1']);

      expect(prisma.pushDevice.deleteMany).not.toHaveBeenCalled();
    });

    it('never throws, whatever fails', async () => {
      apns.send.mockRejectedValue(new Error('socket hang up'));
      await expect(service.notifyCreated(['n-1'])).resolves.toBeUndefined();

      prisma.notification.findMany.mockRejectedValue(new Error('db down'));
      await expect(service.notifyCreated(['n-1'])).resolves.toBeUndefined();
    });

    it('asks APNs nothing when no recipient has a device', async () => {
      prisma.pushDevice.findMany.mockResolvedValue([]);

      await service.notifyCreated(['n-1']);

      expect(apns.send).not.toHaveBeenCalled();
    });
  });

  describe('when APNs is not configured', () => {
    beforeEach(() => {
      service = new PushService(prisma as unknown as PrismaService, null);
    });

    it('is a no-op that does not even read the rows', async () => {
      expect(service.enabled).toBe(false);

      await service.notifyCreated(['n-1']);

      expect(prisma.notification.findMany).not.toHaveBeenCalled();
      expect(prisma.pushDevice.findMany).not.toHaveBeenCalled();
    });

    it('still records registrations, so enabling push later reaches them', async () => {
      await service.register(1, {
        token: TOKEN_A,
        platform: 'ios',
        environment: 'production',
      });

      expect(prisma.pushDevice.upsert).toHaveBeenCalled();
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it('closes the APNs connections on shutdown', () => {
    service.onModuleDestroy();
    expect(apns.close).toHaveBeenCalled();
  });
});
