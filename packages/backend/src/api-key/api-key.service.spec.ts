import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { fakeAudit } from '../../test/helpers/fake-audit';
import { PrismaService } from 'src/database/prisma.service';
import { ApiKeyService } from './api-key.service';
import { createHash } from 'crypto';
import { hashReviewEntry, reviewExpiryDate } from '../auth/review-login';

const GITHUB_CREATOR = { authProvider: 'github', email: 'a@example.com' };

function createMockPrisma() {
  return {
    apiKey: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };
}

describe('ApiKeyService', () => {
  let service: ApiKeyService;
  let prisma: ReturnType<typeof createMockPrisma>;
  let audit: ReturnType<typeof fakeAudit>;

  beforeEach(() => {
    prisma = createMockPrisma();
    audit = fakeAudit();
    service = new ApiKeyService(
      prisma as unknown as PrismaService,
      audit.audit,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('create', () => {
    it('generates a key with wfb_ prefix and stores the hash', async () => {
      prisma.apiKey.create.mockImplementation(async ({ data }) => ({
        id: 'key-1',
        name: data.name,
        prefix: data.prefix,
        hashedKey: data.hashedKey,
      }));

      const result = await service.create(1, 'ws-1', 'My Key');

      expect(result.key).toMatch(/^wfb_/);
      expect(result.name).toBe('My Key');
      expect(result.prefix).toBe(result.key.slice(0, 8));
      expect(result.id).toBe('key-1');

      const createArg = prisma.apiKey.create.mock.calls[0][0];
      const expectedHash = createHash('sha256')
        .update(result.key)
        .digest('hex');
      expect(createArg.data.hashedKey).toBe(expectedHash);
      expect(createArg.data.workspaceId).toBe('ws-1');
      expect(createArg.data.createdBy).toBe(1);
      expect(createArg.data.scopes).toEqual(['read', 'write']);

      // The audit row says which key, not what it is.
      expect(audit.actions()).toEqual(['api_key.created']);
      const recorded = JSON.stringify(audit.entries);
      expect(recorded).not.toContain(result.key);
      expect(recorded).not.toContain(expectedHash);
    });

    it('audits a key made for somebody else under whoever made it', async () => {
      prisma.apiKey.create.mockImplementation(async ({ data }) => ({
        id: 'k',
        ...data,
      }));
      await service.create(50, 'ws-1', 'Host', ['agent'], undefined, 1);
      expect(audit.entries[0]).toMatchObject({
        actorUserId: 1,
        metadata: { ownerUserId: 50 },
      });
    });

    it('accepts custom scopes and expiresAt', async () => {
      prisma.apiKey.create.mockImplementation(async ({ data }) => ({
        id: 'key-2',
        name: data.name,
        prefix: data.prefix,
      }));

      const expiresAt = new Date('2030-01-01');
      await service.create(1, 'ws-1', 'Custom', ['read'], expiresAt);

      const createArg = prisma.apiKey.create.mock.calls[0][0];
      expect(createArg.data.scopes).toEqual(['read']);
      expect(createArg.data.expiresAt).toBe(expiresAt);
    });
  });

  describe('list', () => {
    it('returns non-revoked keys for the workspace', async () => {
      const keys = [
        { id: 'k1', name: 'Key 1', prefix: 'wfb_abcd' },
        { id: 'k2', name: 'Key 2', prefix: 'wfb_efgh' },
      ];
      prisma.apiKey.findMany.mockResolvedValue(keys);

      const result = await service.list('ws-1');

      expect(result).toEqual(keys);
      expect(prisma.apiKey.findMany).toHaveBeenCalledWith({
        where: { workspaceId: 'ws-1', revokedAt: null },
        select: {
          id: true,
          name: true,
          prefix: true,
          scopes: true,
          createdBy: true,
          createdAt: true,
          expiresAt: true,
          lastUsedAt: true,
        },
      });
    });

    it('narrows to the caller when a creator scope is given', async () => {
      prisma.apiKey.findMany.mockResolvedValue([]);

      await service.list('ws-1', { createdBy: 7 });

      expect(prisma.apiKey.findMany.mock.calls[0][0].where).toEqual({
        workspaceId: 'ws-1',
        revokedAt: null,
        createdBy: 7,
      });
    });

    it('does not narrow when the scope is empty, as it is for an owner', async () => {
      prisma.apiKey.findMany.mockResolvedValue([]);

      await service.list('ws-1', {});

      expect(prisma.apiKey.findMany.mock.calls[0][0].where).toEqual({
        workspaceId: 'ws-1',
        revokedAt: null,
      });
    });
  });

  describe('revoke', () => {
    const KEY = {
      id: 'k1',
      name: 'CI',
      prefix: 'wfb_abcd',
      scopes: ['read'],
      createdBy: 7,
      workspaceId: 'ws-1',
      expiresAt: null,
      revokedAt: new Date(),
    };

    it('audits the revocation by whoever revoked it, once', async () => {
      prisma.apiKey.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.apiKey.findFirst.mockResolvedValue(KEY);
      await service.revoke('k1', 'ws-1', {}, 9);
      expect(audit.entries).toEqual([
        {
          action: 'api_key.revoked',
          actorUserId: 9,
          workspaceId: 'ws-1',
          targetType: 'api_key',
          targetId: 'k1',
          targetName: 'CI',
          metadata: {
            prefix: 'wfb_abcd',
            scopes: ['read'],
            expiresAt: null,
            ownerUserId: 7,
          },
        },
      ]);

      // Revoking it again succeeds and changes nothing.
      prisma.apiKey.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(service.revoke('k1', 'ws-1', {}, 9)).resolves.toMatchObject({
        id: 'k1',
      });
      expect(audit.entries).toHaveLength(1);
    });

    it('sets revokedAt on the key', async () => {
      prisma.apiKey.updateMany.mockResolvedValue({ count: 1 });
      prisma.apiKey.findFirst.mockResolvedValue(KEY);

      await service.revoke('k1', 'ws-1', {}, 9);

      const updateArg = prisma.apiKey.updateMany.mock.calls[0][0];
      expect(updateArg.where).toEqual({
        id: 'k1',
        workspaceId: 'ws-1',
        revokedAt: null,
      });
      expect(updateArg.data.revokedAt).toBeInstanceOf(Date);
    });

    it('returns the revoked key without its hash, which callers report', async () => {
      prisma.apiKey.updateMany.mockResolvedValue({ count: 1 });
      prisma.apiKey.findFirst.mockResolvedValue(KEY);

      const result = await service.revoke('k1', 'ws-1', {}, 9);

      expect(result).toEqual({
        id: 'k1',
        name: 'CI',
        prefix: 'wfb_abcd',
        scopes: ['read'],
        createdBy: 7,
        revokedAt: KEY.revokedAt,
      });
      expect(
        prisma.apiKey.findFirst.mock.calls[0][0].select.hashedKey,
      ).toBeUndefined();
    });

    it('revokes only the caller-owned key when a creator scope is given', async () => {
      prisma.apiKey.updateMany.mockResolvedValue({ count: 1 });
      prisma.apiKey.findFirst.mockResolvedValue(KEY);

      await service.revoke('k1', 'ws-1', { createdBy: 7 }, 7);

      expect(prisma.apiKey.updateMany.mock.calls[0][0].where).toEqual({
        id: 'k1',
        workspaceId: 'ws-1',
        createdBy: 7,
        revokedAt: null,
      });
    });

    it("answers 404 rather than 403 for another member's key", async () => {
      prisma.apiKey.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.revoke('k1', 'ws-1', { createdBy: 7 }, 7),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('validateKey', () => {
    const rawKey = 'wfb_test-key-value';
    const hashedKey = createHash('sha256').update(rawKey).digest('hex');

    it('returns the key record for a valid key', async () => {
      const apiKey = {
        id: 'k1',
        hashedKey,
        createdBy: 1,
        workspaceId: 'ws-1',
        scopes: ['read', 'write'],
        revokedAt: null,
        expiresAt: null,
      };
      prisma.apiKey.findUnique.mockResolvedValue({
        ...apiKey,
        creator: GITHUB_CREATOR,
      });
      prisma.apiKey.update.mockResolvedValue({});

      const result = await service.validateKey(rawKey);

      // The joined creator is only for the review check, never returned.
      expect(result).toEqual(apiKey);
      expect(prisma.apiKey.findUnique).toHaveBeenCalledWith({
        where: { hashedKey },
        include: {
          creator: {
            select: {
              authProvider: true,
              email: true,
              disabledAt: true,
              botOwner: { select: { disabledAt: true } },
            },
          },
        },
      });
    });

    it('throws UnauthorizedException for unknown key', async () => {
      prisma.apiKey.findUnique.mockResolvedValue(null);

      await expect(service.validateKey(rawKey)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('throws UnauthorizedException for revoked key', async () => {
      prisma.apiKey.findUnique.mockResolvedValue({
        id: 'k1',
        hashedKey,
        revokedAt: new Date(),
        expiresAt: null,
        creator: GITHUB_CREATOR,
      });

      await expect(service.validateKey(rawKey)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it.each([
      ['its creator is suspended', { disabledAt: new Date() }],
      [
        'it is a bot key whose owner is suspended',
        { disabledAt: null, botOwner: { disabledAt: new Date() } },
      ],
    ])('refuses a key while %s', async (_label, creator) => {
      prisma.apiKey.findUnique.mockResolvedValue({
        id: 'k1',
        hashedKey,
        revokedAt: null,
        expiresAt: null,
        creator: { ...GITHUB_CREATOR, ...creator },
      });

      await expect(service.validateKey(rawKey)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(prisma.apiKey.update).not.toHaveBeenCalled();
    });

    it('throws UnauthorizedException for expired key', async () => {
      prisma.apiKey.findUnique.mockResolvedValue({
        id: 'k1',
        hashedKey,
        revokedAt: null,
        expiresAt: new Date(Date.now() - 1000),
        creator: GITHUB_CREATOR,
      });

      await expect(service.validateKey(rawKey)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('updates lastUsedAt on successful validation', async () => {
      const apiKey = {
        id: 'k1',
        hashedKey,
        createdBy: 1,
        workspaceId: 'ws-1',
        scopes: ['read'],
        revokedAt: null,
        expiresAt: null,
        creator: GITHUB_CREATOR,
      };
      prisma.apiKey.findUnique.mockResolvedValue(apiKey);
      prisma.apiKey.update.mockResolvedValue({});

      await service.validateKey(rawKey);

      expect(prisma.apiKey.update).toHaveBeenCalledWith({
        where: { id: 'k1' },
        data: { lastUsedAt: expect.any(Date) },
      });
    });

    // A key minted by a review account dies with its REVIEW_LOGIN_ACCOUNTS
    // entry, like the account's sessions and connector tokens.
    describe('keys minted by a review account', () => {
      const saved = process.env.REVIEW_LOGIN_ACCOUNTS;
      const reviewCreator = {
        authProvider: 'review',
        email: 'reviewer@example.com',
      };
      let entry: string;

      beforeAll(async () => {
        entry = await hashReviewEntry(
          reviewCreator.email,
          'correct-horse-battery',
          reviewExpiryDate(14),
        );
      });

      beforeEach(() => {
        prisma.apiKey.findUnique.mockResolvedValue({
          id: 'k1',
          hashedKey,
          revokedAt: null,
          expiresAt: null,
          creator: reviewCreator,
        });
        prisma.apiKey.update.mockResolvedValue({});
      });

      afterEach(() => {
        if (saved === undefined) delete process.env.REVIEW_LOGIN_ACCOUNTS;
        else process.env.REVIEW_LOGIN_ACCOUNTS = saved;
      });

      it('accepts the key while the entry is live', async () => {
        process.env.REVIEW_LOGIN_ACCOUNTS = entry;
        await expect(service.validateKey(rawKey)).resolves.toMatchObject({
          id: 'k1',
        });
      });

      it('refuses the key once the entry is removed or expired', async () => {
        delete process.env.REVIEW_LOGIN_ACCOUNTS;
        await expect(service.validateKey(rawKey)).rejects.toBeInstanceOf(
          UnauthorizedException,
        );
        process.env.REVIEW_LOGIN_ACCOUNTS = entry.replace(
          /@\d{4}-\d{2}-\d{2}$/,
          '@2020-01-01',
        );
        await expect(service.validateKey(rawKey)).rejects.toBeInstanceOf(
          UnauthorizedException,
        );
      });
    });
  });
});
