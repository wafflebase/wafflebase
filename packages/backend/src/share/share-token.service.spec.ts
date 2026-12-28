import { UnauthorizedException } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../database/prisma.service';
import { SHARE_TOKEN_TTL_MS, ShareTokenService } from './share-token.service';

const DEVICE = '0F6B8C9E-2D4A-4B1C-9E7F-123456789ABC';
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function createMockPrisma() {
  const prisma = {
    shareToken: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({}),
    },
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  return prisma;
}

function tokenRow(over: Record<string, unknown> = {}) {
  return {
    id: 'tok-1',
    userId: 7,
    deviceId: DEVICE.toLowerCase(),
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    user: { id: 7, username: 'alice', email: 'a@example.com', kind: 'person' },
    ...over,
  };
}

describe('ShareTokenService', () => {
  let prisma: ReturnType<typeof createMockPrisma>;
  let service: ShareTokenService;

  beforeEach(() => {
    prisma = createMockPrisma();
    service = new ShareTokenService(prisma as unknown as PrismaService);
  });

  describe('mint', () => {
    it('answers a wfs_ token and stores only its sha256', async () => {
      const before = Date.now();
      const { token, expiresAt } = await service.mint(7, DEVICE);

      expect(token).toMatch(/^wfs_[A-Za-z0-9_-]{43}$/);
      const [{ data }] = prisma.shareToken.create.mock.calls[0] as [
        { data: Record<string, unknown> },
      ];
      expect(data).toMatchObject({
        userId: 7,
        deviceId: DEVICE.toLowerCase(),
        prefix: token.slice(0, 8),
        hashedToken: sha256(token),
      });
      expect(JSON.stringify(data)).not.toContain(token);
      const ttl = new Date(expiresAt).getTime() - before;
      expect(ttl).toBeGreaterThanOrEqual(SHARE_TOKEN_TTL_MS);
      expect(ttl).toBeLessThan(SHARE_TOKEN_TTL_MS + 5_000);
      expect((data.expiresAt as Date).toISOString()).toBe(expiresAt);
    });

    it('revokes the user’s earlier live tokens for the device, in the same transaction', async () => {
      await service.mint(7, DEVICE);

      expect(prisma.shareToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 7, deviceId: DEVICE.toLowerCase(), revokedAt: null },
        data: { revokedAt: expect.any(Date) as unknown },
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      const [ops] = prisma.$transaction.mock.calls[0] as [unknown[]];
      expect(ops).toHaveLength(3);
    });

    it('deletes the device’s revoked or expired rows first, in the same transaction', async () => {
      const before = Date.now();
      await service.mint(7, DEVICE);

      expect(prisma.shareToken.deleteMany).toHaveBeenCalledTimes(1);
      const [{ where }] = prisma.shareToken.deleteMany.mock.calls[0] as [
        {
          where: {
            userId: number;
            deviceId: string;
            OR: [{ revokedAt: { lte: Date } }, { expiresAt: { lte: Date } }];
          };
        },
      ];
      expect(where.userId).toBe(7);
      expect(where.deviceId).toBe(DEVICE.toLowerCase());
      const [revoked, expired] = where.OR;
      expect(revoked.revokedAt.lte.getTime()).toBeGreaterThanOrEqual(before);
      expect(expired.expiresAt.lte.getTime()).toBeGreaterThanOrEqual(before);
      // Before the revoke, so the token this mint replaces survives as a
      // revoked row until the next mint, and the live row is never matched.
      expect(
        prisma.shareToken.deleteMany.mock.invocationCallOrder[0],
      ).toBeLessThan(prisma.shareToken.updateMany.mock.invocationCallOrder[0]);
      const [ops] = prisma.$transaction.mock.calls[0] as [unknown[]];
      expect(ops).toHaveLength(3);
    });

    it('mints a different token every time', async () => {
      const a = await service.mint(7, DEVICE);
      const b = await service.mint(7, DEVICE);
      expect(a.token).not.toBe(b.token);
    });
  });

  describe('revoke', () => {
    it('revokes only this user’s live tokens for the device', async () => {
      await service.revoke(7, DEVICE);

      expect(prisma.shareToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 7, deviceId: DEVICE.toLowerCase(), revokedAt: null },
        data: { revokedAt: expect.any(Date) as unknown },
      });
    });
  });

  describe('list', () => {
    it('answers only the user’s live tokens, without the hash', async () => {
      const row = {
        deviceId: DEVICE.toLowerCase(),
        prefix: 'wfs_abcd',
        createdAt: new Date(),
        lastUsedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
      };
      prisma.shareToken.findMany.mockResolvedValue([row]);
      const before = Date.now();

      await expect(service.list(7)).resolves.toEqual([row]);

      const [args] = prisma.shareToken.findMany.mock.calls[0] as [
        {
          where: {
            userId: number;
            revokedAt: null;
            expiresAt: { gt: Date };
          };
          select: Record<string, boolean>;
        },
      ];
      expect(args.where.userId).toBe(7);
      expect(args.where.revokedAt).toBeNull();
      expect(args.where.expiresAt.gt.getTime()).toBeGreaterThanOrEqual(before);
      expect(args.select).toEqual({
        deviceId: true,
        prefix: true,
        createdAt: true,
        lastUsedAt: true,
        expiresAt: true,
      });
    });
  });

  describe('revokeAll', () => {
    it('revokes every live token of the user, on every device', async () => {
      prisma.shareToken.updateMany.mockResolvedValue({ count: 2 });

      await expect(service.revokeAll(7)).resolves.toBe(2);

      expect(prisma.shareToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 7, revokedAt: null },
        data: { revokedAt: expect.any(Date) as unknown },
      });
    });
  });

  describe('validate', () => {
    it('looks the token up by its hash and answers its owner', async () => {
      prisma.shareToken.findUnique.mockResolvedValue(tokenRow());

      await expect(service.validate('wfs_abc')).resolves.toEqual({
        tokenId: 'tok-1',
        user: { id: 7, username: 'alice', email: 'a@example.com' },
      });
      expect(prisma.shareToken.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { hashedToken: sha256('wfs_abc') } }),
      );
      expect(prisma.shareToken.update).toHaveBeenCalledWith({
        where: { id: 'tok-1' },
        data: { lastUsedAt: expect.any(Date) as unknown },
      });
    });

    it('does not fail the request when recording lastUsedAt fails', async () => {
      prisma.shareToken.findUnique.mockResolvedValue(tokenRow());
      prisma.shareToken.update.mockRejectedValue(new Error('db down'));

      await expect(service.validate('wfs_abc')).resolves.toMatchObject({
        tokenId: 'tok-1',
      });
    });

    it.each([
      ['an unknown token', null],
      ['a revoked token', tokenRow({ revokedAt: new Date() })],
      ['an expired token', tokenRow({ expiresAt: new Date(Date.now() - 1) })],
      [
        'a token of a suspended account',
        tokenRow({
          user: {
            id: 7,
            username: 'alice',
            email: 'a',
            kind: 'person',
            disabledAt: new Date(),
          },
        }),
      ],
      [
        'a token naming a bot',
        tokenRow({ user: { id: 9, username: 'bot', email: 'b', kind: 'bot' } }),
      ],
    ])('refuses %s', async (_label, row) => {
      prisma.shareToken.findUnique.mockResolvedValue(row);

      await expect(service.validate('wfs_abc')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(prisma.shareToken.update).not.toHaveBeenCalled();
    });
  });
});
