import {
  BadRequestException,
  ForbiddenException,
  Logger,
  NotFoundException,
  GoneException,
} from '@nestjs/common';
import { fakeAudit } from '../../test/helpers/fake-audit';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'src/database/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { MEMBER_USER_SELECT, WorkspaceService } from './workspace.service';
import { CHAT_NOTIFY_CHANNEL, memPayload } from '../chat/chat-bus';
import type { WebhookEventService } from '../webhook/webhook-event.service';
import type { SampleSeedService } from '../sample/sample-seed.service';
import type { FileService } from '../file/file.service';

/** A `SampleSeedService.seedWelcome` double that seeds nothing. */
const seedWelcomeNoop = () => jest.fn().mockResolvedValue(undefined);

function createMockPrisma() {
  const prisma = {
    workspace: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    workspaceMember: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
      // No memberships yet unless a test says otherwise: a new one is 0.
      aggregate: jest.fn().mockResolvedValue({ _max: { position: null } }),
      count: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    workspaceInvite: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    apiKey: {
      updateManyAndReturn: jest.fn().mockResolvedValue([]),
    },
    document: { count: jest.fn().mockResolvedValue(3) },
    webhook: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    webhookDelivery: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    chatChannelMember: {
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    chatChannel: {
      create: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    notification: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    user: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    botPairingCode: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    agentTask: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue([]),
    // `removeMember` runs its membership delete + key revocation in one
    // interactive transaction. Passing the same mock client through means a
    // test sees the calls exactly as it would outside one; the value of the
    // real thing is atomicity, which a unit test cannot observe anyway.
    $transaction: jest.fn(
      (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(prisma),
    ),
  };
  return prisma;
}

describe('WorkspaceService', () => {
  let service: WorkspaceService;
  let prisma: ReturnType<typeof createMockPrisma>;
  let notifications: { createMemberJoined: jest.Mock };
  let emitMemberEvent: jest.Mock;
  let files: { delete: jest.Mock };
  let audit: ReturnType<typeof fakeAudit>;

  beforeEach(() => {
    prisma = createMockPrisma();
    audit = fakeAudit();
    notifications = {
      createMemberJoined: jest.fn().mockResolvedValue({ created: 0 }),
    };
    emitMemberEvent = jest.fn().mockResolvedValue(undefined);
    files = { delete: jest.fn().mockResolvedValue(undefined) };
    service = new WorkspaceService(
      prisma as unknown as PrismaService,
      notifications as unknown as NotificationService,
      { enabled: true, emitMemberEvent } as unknown as WebhookEventService,
      { seedWelcome: seedWelcomeNoop() } as unknown as SampleSeedService,
      files as unknown as FileService,
      audit.audit,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('create', () => {
    it('creates a workspace and adds the creator as owner', async () => {
      const workspace = {
        id: '11111111-1111-1111-1111-111111111111',
        name: 'My Workspace',
        slug: 'my-workspace',
      };
      prisma.workspace.findUnique.mockResolvedValue(null); // slug check
      prisma.workspace.create.mockResolvedValue(workspace);
      prisma.workspaceMember.create.mockResolvedValue({});

      const result = await service.create(1, { name: 'My Workspace' });

      expect(result).toEqual(workspace);
      expect(prisma.workspace.create).toHaveBeenCalledWith({
        data: { name: 'My Workspace', slug: 'my-workspace' },
      });
      expect(prisma.chatChannel.create).toHaveBeenCalledWith({
        data: {
          workspaceId: '11111111-1111-1111-1111-111111111111',
          kind: 'public',
          name: 'general',
          createdBy: 1,
          defaultKey: '11111111-1111-1111-1111-111111111111',
          lastSeq: 1,
          lastMessageAt: expect.any(Date) as unknown,
          members: { create: { userId: 1 } },
          messages: {
            create: {
              seq: 1,
              body: expect.stringContaining('Welcome to Wafflebase') as unknown,
              systemKind: 'welcome',
            },
          },
        },
      });
      expect(prisma.workspaceMember.create).toHaveBeenCalledWith({
        data: {
          workspaceId: '11111111-1111-1111-1111-111111111111',
          userId: 1,
          role: 'owner',
          position: 0,
        },
      });
    });

    it("appends the new workspace after the creator's last one", async () => {
      prisma.workspace.findUnique.mockResolvedValue(null);
      prisma.workspace.create.mockResolvedValue({ id: 'ws-3', name: 'W' });
      prisma.workspaceMember.create.mockResolvedValue({});
      prisma.workspaceMember.aggregate.mockResolvedValue({
        _max: { position: 4 },
      });

      await service.create(1, { name: 'W' });

      expect(prisma.workspaceMember.aggregate).toHaveBeenCalledWith({
        where: { userId: 1 },
        _max: { position: true },
      });
      expect(prisma.workspaceMember.create).toHaveBeenCalledWith({
        data: { workspaceId: 'ws-3', userId: 1, role: 'owner', position: 5 },
      });
    });

    it('falls back to a non-empty slug when the name has no ASCII alphanumerics', async () => {
      prisma.workspace.findUnique.mockResolvedValue(null); // slug check
      prisma.workspace.create.mockResolvedValue({ id: 'ws-1', name: '라라랄' });
      prisma.workspaceMember.create.mockResolvedValue({});

      await service.create(1, { name: '라라랄' });

      const slug = prisma.workspace.create.mock.calls[0][0].data.slug as string;
      expect(slug).toBe('workspace');
    });

    it('appends a suffix when the fallback slug is already taken', async () => {
      // First lookup (the fallback base) collides; the suffixed slug is used.
      prisma.workspace.findUnique.mockResolvedValue({ id: 'existing' });
      prisma.workspace.create.mockResolvedValue({ id: 'ws-2', name: '🚀' });
      prisma.workspaceMember.create.mockResolvedValue({});

      await service.create(1, { name: '🚀' });

      const slug = prisma.workspace.create.mock.calls[0][0].data.slug as string;
      expect(slug).toMatch(/^workspace-[a-z0-9]{4}$/);
    });
  });

  describe('findAllByUser', () => {
    it('returns workspaces the user belongs to', async () => {
      const workspaces = [
        { id: '11111111-1111-1111-1111-111111111111', name: 'First' },
        { id: 'ws-2', name: 'Second' },
      ];
      prisma.workspaceMember.findMany.mockResolvedValue([
        { workspace: workspaces[0] },
        { workspace: workspaces[1] },
      ]);

      const result = await service.findAllByUser(1);

      expect(result).toEqual(workspaces);
      expect(prisma.workspaceMember.findMany).toHaveBeenCalledWith({
        where: { userId: 1 },
        include: { workspace: true },
        orderBy: [
          { position: 'asc' },
          { joinedAt: 'asc' },
          { workspaceId: 'asc' },
        ],
      });
    });
  });

  describe('reorder', () => {
    const A = '11111111-1111-1111-1111-111111111111';
    const B = '22222222-2222-2222-2222-222222222222';
    const C = '33333333-3333-3333-3333-333333333333';
    const FOREIGN = '44444444-4444-4444-4444-444444444444';

    beforeEach(() => {
      // First call: the membership check; second: findAllByUser's list.
      prisma.workspaceMember.findMany
        .mockResolvedValueOnce([
          { workspaceId: A },
          { workspaceId: B },
          { workspaceId: C },
        ])
        .mockResolvedValueOnce([
          { workspace: { id: C } },
          { workspace: { id: A } },
          { workspace: { id: B } },
        ]);
    });

    it("writes each of the caller's memberships at its index", async () => {
      const result = await service.reorder(7, [C, A, B]);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.workspaceMember.findMany).toHaveBeenNthCalledWith(1, {
        where: { userId: 7 },
        select: { workspaceId: true },
      });
      expect(prisma.workspaceMember.update.mock.calls).toEqual([
        [
          {
            where: { workspaceId_userId: { workspaceId: C, userId: 7 } },
            data: { position: 0 },
          },
        ],
        [
          {
            where: { workspaceId_userId: { workspaceId: A, userId: 7 } },
            data: { position: 1 },
          },
        ],
        [
          {
            where: { workspaceId_userId: { workspaceId: B, userId: 7 } },
            data: { position: 2 },
          },
        ],
      ]);
      expect(result).toEqual([{ id: C }, { id: A }, { id: B }]);
    });

    it.each([
      ['a workspace is missing', [C, A]],
      // Same length as the membership list, so only the duplicate check
      // catches that B is missing.
      ['a workspace is listed twice in place of another', [C, A, A]],
      ['every workspace is listed but one twice', [C, A, B, A]],
      ['an extra id is added', [C, A, B, FOREIGN]],
      ["a foreign id replaces one of the caller's", [C, A, FOREIGN]],
      ['the list is empty', []],
    ])('refuses the list when %s', async (_label, ids) => {
      await expect(service.reorder(7, ids)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.workspaceMember.update).not.toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    it('returns workspace with members if user is a member (by UUID)', async () => {
      const workspace = {
        id: '11111111-1111-1111-1111-111111111111',
        name: 'Test',
        members: [{ userId: 1, role: 'owner', user: { id: 1 } }],
      };
      prisma.workspace.findUnique.mockResolvedValue(workspace);

      const result = await service.findOne(
        '11111111-1111-1111-1111-111111111111',
        1,
      );

      expect(result).toEqual(workspace);
      expect(prisma.workspace.findUnique).toHaveBeenCalledWith({
        where: { id: '11111111-1111-1111-1111-111111111111' },
        include: {
          members: { include: { user: { select: MEMBER_USER_SELECT } } },
        },
      });
    });

    // Every member receives every other member's user row, so only the
    // columns the member list and mention picker render go out. `kind` stays
    // so the UI can badge a bot; the Apple identity, the stored Apple refresh
    // token, the bot management columns and the auth bookkeeping do not.
    it('selects only public user fields for the member list', () => {
      expect(MEMBER_USER_SELECT).toEqual({
        id: true,
        username: true,
        email: true,
        photo: true,
        kind: true,
      });
    });

    it('never returns private user columns in the member list', async () => {
      // A full `User` row, as the database holds it. The mock applies the
      // query's own `select`, so whatever the service asks for is exactly
      // what reaches the response.
      const fullUser = {
        id: 1,
        authProvider: 'apple',
        username: 'alice',
        email: 'alice@example.com',
        photo: null,
        emailVerifiedAt: new Date(),
        appleSub: '001234.abcdef',
        appleRefreshToken: 'r.secret-refresh-token',
        kind: 'person',
        botOwnerId: 7,
        botWorkspaceId: 'ws',
        botInvokers: 'owner',
        botLastSeenAt: new Date(),
      };
      prisma.workspace.findUnique.mockImplementation(
        (args: {
          include: {
            members: { include: { user: { select: Record<string, true> } } };
          };
        }) => {
          const select = args.include.members.include.user.select;
          const user = Object.fromEntries(
            Object.entries(fullUser).filter(([key]) => select[key]),
          );
          return Promise.resolve({
            id: '11111111-1111-1111-1111-111111111111',
            name: 'Test',
            members: [{ userId: 1, role: 'owner', user }],
          });
        },
      );

      const result = await service.findOne(
        '11111111-1111-1111-1111-111111111111',
        1,
      );

      const user = result.members[0].user as Record<string, unknown>;
      expect(Object.keys(user).sort()).toEqual(
        ['email', 'id', 'kind', 'photo', 'username'].sort(),
      );
      for (const secret of [
        'appleSub',
        'appleRefreshToken',
        'authProvider',
        'emailVerifiedAt',
        'botOwnerId',
        'botWorkspaceId',
        'botInvokers',
        'botLastSeenAt',
      ]) {
        expect(user).not.toHaveProperty(secret);
      }
    });

    it('looks up by slug when identifier is not a UUID', async () => {
      const workspace = {
        id: '11111111-1111-1111-1111-111111111111',
        slug: 'my-team',
        name: 'Test',
        members: [{ userId: 1, role: 'owner', user: { id: 1 } }],
      };
      prisma.workspace.findUnique.mockResolvedValue(workspace);

      const result = await service.findOne('my-team', 1);

      expect(result).toEqual(workspace);
      expect(prisma.workspace.findUnique).toHaveBeenCalledWith({
        where: { slug: 'my-team' },
        include: {
          members: { include: { user: { select: MEMBER_USER_SELECT } } },
        },
      });
    });

    it('throws NotFoundException if workspace does not exist', async () => {
      prisma.workspace.findUnique.mockResolvedValue(null);

      await expect(service.findOne('ws-missing', 1)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('throws ForbiddenException if user is not a member', async () => {
      prisma.workspace.findUnique.mockResolvedValue({
        id: '11111111-1111-1111-1111-111111111111',
        name: 'Test',
        members: [{ userId: 99, role: 'owner' }],
      });

      await expect(
        service.findOne('11111111-1111-1111-1111-111111111111', 1),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('update', () => {
    it('throws ForbiddenException if user is not owner', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({
        role: 'member',
      });

      await expect(
        service.update('11111111-1111-1111-1111-111111111111', 1, {
          name: 'New Name',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('updates workspace name if user is owner', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({
        role: 'owner',
      });
      prisma.workspace.update.mockResolvedValue({
        id: '11111111-1111-1111-1111-111111111111',
        name: 'New Name',
      });

      const result = await service.update(
        '11111111-1111-1111-1111-111111111111',
        1,
        { name: 'New Name' },
      );

      expect(result).toEqual({
        id: '11111111-1111-1111-1111-111111111111',
        name: 'New Name',
      });
      expect(prisma.workspace.update).toHaveBeenCalledWith({
        where: { id: '11111111-1111-1111-1111-111111111111' },
        data: { name: 'New Name' },
      });
    });
  });

  describe('remove', () => {
    it('throws ForbiddenException if user is not owner', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({
        role: 'member',
      });

      await expect(
        service.remove('11111111-1111-1111-1111-111111111111', 1),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('deletes workspace if user is owner', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({
        role: 'owner',
      });
      prisma.workspaceMember.count.mockResolvedValue(2);
      prisma.workspace.delete.mockResolvedValue({
        id: '11111111-1111-1111-1111-111111111111',
      });

      const result = await service.remove(
        '11111111-1111-1111-1111-111111111111',
        1,
      );

      expect(result).toEqual({ id: '11111111-1111-1111-1111-111111111111' });
      expect(prisma.workspace.delete).toHaveBeenCalledWith({
        where: { id: '11111111-1111-1111-1111-111111111111' },
      });
    });

    it('deletes the blobs its documents owned, after the workspace', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({ role: 'owner' });
      prisma.workspaceMember.count.mockResolvedValue(2);
      // Which calls ran inside the transaction callback.
      const events: string[] = [];
      let inTx = false;
      prisma.$transaction.mockImplementation(
        async (fn: (tx: unknown) => Promise<unknown>) => {
          inTx = true;
          try {
            return await fn(prisma);
          } finally {
            inTx = false;
          }
        },
      );
      let lock = '';
      prisma.$queryRaw.mockImplementation(
        (strings: TemplateStringsArray, ...values: unknown[]) => {
          events.push(`${inTx ? 'tx' : 'db'}:read`);
          lock = Prisma.sql(strings, ...values).sql;
          return Promise.resolve(rows);
        },
      );
      const rows = [
        {
          fileId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.pdf',
          thumbnailSmId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.webp',
          thumbnailLgId: 'cccccccc-cccc-cccc-cccc-cccccccccccc.webp',
        },
        {
          fileId: null,
          thumbnailSmId: 'dddddddd-dddd-dddd-dddd-dddddddddddd.webp',
          thumbnailLgId: null,
        },
      ];
      prisma.workspace.delete.mockImplementation(() => {
        events.push(`${inTx ? 'tx' : 'db'}:delete`);
        expect(files.delete).not.toHaveBeenCalled();
        return Promise.resolve({ id: 'w' });
      });
      files.delete.mockRejectedValueOnce(new Error('s3 down'));

      await expect(
        service.remove('11111111-1111-1111-1111-111111111111', 1),
      ).resolves.toEqual({ id: 'w' });
      expect(
        (files.delete.mock.calls as Array<[string]>).map(([id]) => id),
      ).toEqual([
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.pdf',
        'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.webp',
        'cccccccc-cccc-cccc-cccc-cccccccccccc.webp',
        'dddddddd-dddd-dddd-dddd-dddddddddddd.webp',
      ]);
      // Read with the rows locked, in the same transaction as the delete, so
      // a preview uploaded in between cannot slip past the cleanup.
      expect(events).toEqual(['tx:read', 'tx:delete']);
      expect(lock).toMatch(/FOR UPDATE$/);
    });

    it('throws ForbiddenException if workspace is the users last', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({
        role: 'owner',
      });
      prisma.workspaceMember.count.mockResolvedValue(1);

      await expect(
        service.remove('11111111-1111-1111-1111-111111111111', 1),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('deletes workspace when user has multiple workspaces', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({
        role: 'owner',
      });
      prisma.workspaceMember.count.mockResolvedValue(2);
      prisma.workspace.delete.mockResolvedValue({
        id: '11111111-1111-1111-1111-111111111111',
      });

      const result = await service.remove(
        '11111111-1111-1111-1111-111111111111',
        1,
      );

      expect(result).toEqual({ id: '11111111-1111-1111-1111-111111111111' });
      expect(prisma.workspace.delete).toHaveBeenCalledWith({
        where: { id: '11111111-1111-1111-1111-111111111111' },
      });
    });
  });

  describe('removeMember', () => {
    it('owner can remove another member', async () => {
      prisma.workspaceMember.findUnique
        .mockResolvedValueOnce({ role: 'owner' }) // assertOwner
        .mockResolvedValueOnce({ role: 'member', userId: 2 }); // target lookup
      prisma.workspaceMember.delete.mockResolvedValue({});

      await service.removeMember('11111111-1111-1111-1111-111111111111', 1, 2);

      expect(prisma.workspaceMember.delete).toHaveBeenCalledWith({
        where: {
          workspaceId_userId: {
            workspaceId: '11111111-1111-1111-1111-111111111111',
            userId: 2,
          },
        },
      });
    });

    it('revokes the API keys the removed member minted in this workspace', async () => {
      prisma.workspaceMember.findUnique
        .mockResolvedValueOnce({ role: 'owner' }) // assertOwner
        .mockResolvedValueOnce({ role: 'member', userId: 2 }); // target lookup
      prisma.workspaceMember.delete.mockResolvedValue({});

      await service.removeMember('11111111-1111-1111-1111-111111111111', 1, 2);

      expect(prisma.apiKey.updateManyAndReturn).toHaveBeenCalledWith({
        where: {
          workspaceId: '11111111-1111-1111-1111-111111111111',
          createdBy: 2,
          revokedAt: null,
        },
        data: { revokedAt: expect.any(Date) },
        select: expect.any(Object),
      });
      // Both halves land together, so a key cannot survive a committed removal.
      expect(prisma.$transaction).toHaveBeenCalled();
    });

    // chat.md § Bot Members: a bot is managed by its owner, so it cannot
    // outlive the owner's membership. Left behind, its paired hosts would
    // keep a read/write key into a workspace the owner no longer belongs to.
    it('removes the bots the removed member owns in this workspace', async () => {
      const wid = '11111111-1111-1111-1111-111111111111';
      prisma.workspaceMember.findUnique
        .mockResolvedValueOnce({ role: 'owner' }) // assertOwner
        .mockResolvedValueOnce({ role: 'member', userId: 2 }); // target lookup
      prisma.workspaceMember.delete.mockResolvedValue({});
      prisma.workspaceMember.deleteMany.mockResolvedValue({ count: 1 });
      prisma.user.findMany.mockResolvedValue([{ id: 50 }]);
      prisma.chatChannelMember.findMany
        .mockResolvedValueOnce([{ channelId: 'c1' }]) // the owner's
        .mockResolvedValueOnce([{ channelId: 'dm' }]); // the bot's

      await service.removeMember(wid, 1, 2);

      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: {
          kind: 'bot',
          botOwnerId: 2,
          botWorkspaceId: wid,
          workspaceMembers: { some: { workspaceId: wid } },
        },
        select: { id: true },
      });
      expect(prisma.workspaceMember.deleteMany).toHaveBeenCalledWith({
        where: { workspaceId: wid, userId: { in: [50] } },
      });
      expect(prisma.apiKey.updateManyAndReturn).toHaveBeenCalledWith({
        where: { workspaceId: wid, createdBy: { in: [50] }, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
        select: expect.any(Object),
      });
      expect(prisma.botPairingCode.deleteMany).toHaveBeenCalledWith({
        where: { botId: { in: [50] }, usedAt: null },
      });
      expect(prisma.agentTask.updateMany).toHaveBeenCalledWith({
        where: { botId: { in: [50] }, status: { in: ['queued', 'claimed'] } },
        data: { status: 'failed', finishedAt: expect.any(Date) },
      });
      expect(prisma.chatChannelMember.deleteMany).toHaveBeenCalledWith({
        where: { userId: { in: [50] }, channelId: { in: ['dm'] } },
      });
      expect(emitMemberEvent).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({
          type: 'member.removed',
          userId: 50,
          role: 'member',
        }),
      );
      // The bot's channels are announced along with the owner's.
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
    });

    it('touches no bot rows when the removed member owns none', async () => {
      prisma.workspaceMember.findUnique
        .mockResolvedValueOnce({ role: 'owner' })
        .mockResolvedValueOnce({ role: 'member', userId: 2 });
      prisma.workspaceMember.delete.mockResolvedValue({});

      await service.removeMember('11111111-1111-1111-1111-111111111111', 1, 2);

      expect(prisma.workspaceMember.deleteMany).not.toHaveBeenCalled();
      expect(prisma.botPairingCode.deleteMany).not.toHaveBeenCalled();
    });

    it("drops the removed member's chat memberships and announces each", async () => {
      prisma.workspaceMember.findUnique
        .mockResolvedValueOnce({ role: 'owner' }) // assertOwner
        .mockResolvedValueOnce({ role: 'member', userId: 2 }); // target lookup
      prisma.workspaceMember.delete.mockResolvedValue({});
      prisma.chatChannelMember.findMany.mockResolvedValue([
        { channelId: 'c1' },
        { channelId: 'c2' },
      ]);

      await service.removeMember('11111111-1111-1111-1111-111111111111', 1, 2);

      expect(prisma.chatChannelMember.deleteMany).toHaveBeenCalledWith({
        where: { userId: 2, channelId: { in: ['c1', 'c2'] } },
      });
      // One membership event per channel, so every hub evicts its cache.
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
    });

    it('announces a membership change for a member in no channel', async () => {
      // Every hub caches who may hear a public channel per workspace, and
      // any `mem` evicts that. Somebody in no channel row (a workspace from
      // before #general) still has to be announced, or their open stream
      // keeps hearing public channels until the cache expires.
      prisma.workspaceMember.findUnique
        .mockResolvedValueOnce({ role: 'owner' }) // assertOwner
        .mockResolvedValueOnce({ role: 'member', userId: 2 }); // target lookup
      prisma.workspaceMember.delete.mockResolvedValue({});
      prisma.chatChannelMember.findMany.mockResolvedValue([]);
      prisma.chatChannel.findFirst.mockResolvedValue({ id: 'pub' });

      await service.removeMember('11111111-1111-1111-1111-111111111111', 1, 2);

      expect(prisma.chatChannel.findFirst).toHaveBeenCalledWith({
        where: {
          workspaceId: '11111111-1111-1111-1111-111111111111',
          kind: 'public',
        },
        select: { id: true },
      });
      const payloads = (prisma.$executeRaw.mock.calls as unknown[][]).map((c) =>
        c.slice(1),
      );
      expect(payloads).toEqual([[CHAT_NOTIFY_CHANNEL, memPayload('pub')]]);
    });

    it("drops the removed member's chat and comment bell rows there", async () => {
      prisma.workspaceMember.findUnique
        .mockResolvedValueOnce({ role: 'owner' }) // assertOwner
        .mockResolvedValueOnce({ role: 'member', userId: 2 }); // target lookup
      prisma.workspaceMember.delete.mockResolvedValue({});

      await service.removeMember('11111111-1111-1111-1111-111111111111', 1, 2);

      // Public channels and document comments included: none of the
      // workspace is readable now.
      expect(prisma.notification.deleteMany).toHaveBeenCalledWith({
        where: {
          recipientId: 2,
          workspaceId: '11111111-1111-1111-1111-111111111111',
          type: {
            in: [
              'chat_mention',
              'chat_thread_reply',
              'chat_dm',
              'comment_mention',
              'comment_reply',
              'thread_resolved',
            ],
          },
        },
      });
    });

    it('deletes a private channel the removal leaves with no members', async () => {
      prisma.workspaceMember.findUnique
        .mockResolvedValueOnce({ role: 'owner' }) // assertOwner
        .mockResolvedValueOnce({ role: 'member', userId: 2 }); // target lookup
      prisma.workspaceMember.delete.mockResolvedValue({});
      prisma.chatChannelMember.findMany.mockResolvedValue([
        { channelId: 'c1' },
        { channelId: 'c2' },
      ]);

      await service.removeMember('11111111-1111-1111-1111-111111111111', 1, 2);

      // Only private channels, only the ones now empty, and only after the
      // member rows are gone. A DM keeps its other participant, and a public
      // channel stays readable (and joinable) by every workspace member.
      expect(prisma.chatChannel.deleteMany).toHaveBeenCalledWith({
        where: {
          id: { in: ['c1', 'c2'] },
          kind: 'private',
          members: { none: {} },
        },
      });
      const memberDelete =
        prisma.chatChannelMember.deleteMany.mock.invocationCallOrder[0];
      const channelDelete =
        prisma.chatChannel.deleteMany.mock.invocationCallOrder[0];
      expect(channelDelete).toBeGreaterThan(memberDelete);
    });

    it('skips the orphan sweep when the member held no chat memberships', async () => {
      prisma.workspaceMember.findUnique
        .mockResolvedValueOnce({ role: 'owner' })
        .mockResolvedValueOnce({ role: 'member', userId: 2 });
      prisma.workspaceMember.delete.mockResolvedValue({});

      await service.removeMember('11111111-1111-1111-1111-111111111111', 1, 2);

      expect(prisma.chatChannel.deleteMany).not.toHaveBeenCalled();
    });

    it('member can leave workspace (self-remove)', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({
        role: 'member',
        userId: 2,
      });
      prisma.workspaceMember.delete.mockResolvedValue({});

      await service.removeMember('11111111-1111-1111-1111-111111111111', 2, 2);

      expect(prisma.workspaceMember.delete).toHaveBeenCalled();
    });

    it('owner cannot leave their own workspace', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({
        role: 'owner',
        userId: 1,
      });

      await expect(
        service.removeMember('11111111-1111-1111-1111-111111111111', 1, 1),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('non-owner cannot remove others', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({
        role: 'member',
      });

      await expect(
        service.removeMember('11111111-1111-1111-1111-111111111111', 2, 3),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('throws NotFoundException if target member not found', async () => {
      prisma.workspaceMember.findUnique
        .mockResolvedValueOnce({ role: 'owner' }) // assertOwner
        .mockResolvedValueOnce(null); // target lookup

      await expect(
        service.removeMember('11111111-1111-1111-1111-111111111111', 1, 99),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('createInvite', () => {
    it('throws ForbiddenException if user is not owner', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({
        role: 'member',
      });

      await expect(
        service.createInvite('11111111-1111-1111-1111-111111111111', 1, {}),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('creates invite with default role if none specified', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({
        role: 'owner',
      });
      prisma.workspaceInvite.create.mockResolvedValue({ id: 'inv-1' });

      await service.createInvite('11111111-1111-1111-1111-111111111111', 1, {});

      expect(prisma.workspaceInvite.create).toHaveBeenCalledWith({
        data: {
          workspaceId: '11111111-1111-1111-1111-111111111111',
          createdBy: 1,
          role: 'member',
          expiresAt: null,
        },
      });
    });

    it('creates invite with specified role and expiration', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({
        role: 'owner',
      });
      prisma.workspaceInvite.create.mockResolvedValue({ id: 'inv-1' });

      const before = Date.now();
      await service.createInvite('11111111-1111-1111-1111-111111111111', 1, {
        role: 'editor',
        expiration: '24h',
      });
      const after = Date.now();

      const createArg = prisma.workspaceInvite.create.mock.calls[0][0];
      expect(createArg.data.role).toBe('editor');
      const expiresAt = createArg.data.expiresAt as Date;
      expect(expiresAt.getTime()).toBeGreaterThanOrEqual(before + 24 * 3600000);
      expect(expiresAt.getTime()).toBeLessThanOrEqual(after + 24 * 3600000);
    });
  });

  describe('findInvites', () => {
    it('returns invites if user is owner', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({ role: 'owner' });
      const invites = [{ id: 'inv-1', token: 'tok-1' }];
      prisma.workspaceInvite.findMany.mockResolvedValue(invites);

      const result = await service.findInvites(
        '11111111-1111-1111-1111-111111111111',
        7,
      );

      expect(result).toEqual(invites);
      expect(prisma.workspaceInvite.findMany).toHaveBeenCalledWith({
        where: { workspaceId: '11111111-1111-1111-1111-111111111111' },
      });
    });

    it('throws ForbiddenException if user is not owner', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({ role: 'member' });

      await expect(
        service.findInvites('11111111-1111-1111-1111-111111111111', 7),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('revokeInvite', () => {
    it('deletes invite if user is owner, scoped to the workspace', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({ role: 'owner' });
      prisma.workspaceInvite.findFirst.mockResolvedValue({
        id: 'inv-1',
        token: 'secret-token',
        role: 'owner',
        workspaceId: '11111111-1111-1111-1111-111111111111',
        expiresAt: null,
      });
      prisma.workspaceInvite.deleteMany.mockResolvedValue({ count: 1 });

      await service.revokeInvite(
        '11111111-1111-1111-1111-111111111111',
        'inv-1',
        7,
      );

      expect(prisma.workspaceInvite.deleteMany).toHaveBeenCalledWith({
        where: {
          id: 'inv-1',
          workspaceId: '11111111-1111-1111-1111-111111111111',
        },
      });
      expect(audit.entries).toEqual([
        expect.objectContaining({
          action: 'invite.revoked',
          actorUserId: 7,
          targetId: 'inv-1',
          metadata: { role: 'owner', expiresAt: null },
        }),
      ]);
    });

    it('throws NotFoundException for an invite of another workspace', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({ role: 'owner' });
      // The workspace-scoped delete matches nothing: the invite belongs to a
      // workspace the caller does not own.
      prisma.workspaceInvite.deleteMany.mockResolvedValue({ count: 0 });

      await expect(
        service.revokeInvite(
          '11111111-1111-1111-1111-111111111111',
          'inv-other-workspace',
          7,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws ForbiddenException if user is not owner', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue({ role: 'member' });

      await expect(
        service.revokeInvite(
          '11111111-1111-1111-1111-111111111111',
          'inv-1',
          7,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.workspaceInvite.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('acceptInvite', () => {
    it('creates membership from valid invite', async () => {
      prisma.workspaceInvite.findUnique.mockResolvedValue({
        token: 'tok-1',
        workspaceId: '11111111-1111-1111-1111-111111111111',
        role: 'member',
        expiresAt: null,
      });
      prisma.workspaceMember.findUnique.mockResolvedValue(null);
      prisma.workspaceMember.create.mockResolvedValue({});

      const result = await service.acceptInvite('tok-1', 5);

      expect(result).toEqual({
        workspaceId: '11111111-1111-1111-1111-111111111111',
      });
      expect(prisma.workspaceMember.create).toHaveBeenCalledWith({
        data: {
          workspaceId: '11111111-1111-1111-1111-111111111111',
          userId: 5,
          role: 'member',
          position: 0,
        },
      });
    });

    it("appends the joined workspace after the invitee's last one", async () => {
      prisma.workspaceInvite.findUnique.mockResolvedValue({
        token: 'tok-1',
        workspaceId: '11111111-1111-1111-1111-111111111111',
        role: 'member',
        expiresAt: null,
      });
      prisma.workspaceMember.findUnique.mockResolvedValue(null);
      prisma.workspaceMember.create.mockResolvedValue({});
      prisma.workspaceMember.aggregate.mockResolvedValue({
        _max: { position: 2 },
      });

      await service.acceptInvite('tok-1', 5);

      expect(prisma.workspaceMember.aggregate).toHaveBeenCalledWith({
        where: { userId: 5 },
        _max: { position: true },
      });
      expect(prisma.workspaceMember.create).toHaveBeenCalledWith({
        data: {
          workspaceId: '11111111-1111-1111-1111-111111111111',
          userId: 5,
          role: 'member',
          position: 3,
        },
      });
    });

    it('joins the default channel at its tail and announces it', async () => {
      prisma.workspaceInvite.findUnique.mockResolvedValue({
        token: 'tok-1',
        workspaceId: '11111111-1111-1111-1111-111111111111',
        role: 'member',
        expiresAt: null,
      });
      prisma.workspaceMember.findUnique.mockResolvedValue(null);
      prisma.workspaceMember.create.mockResolvedValue({});
      prisma.chatChannel.findUnique.mockResolvedValue({
        id: 'general-1',
        lastSeq: 7n,
      });

      await service.acceptInvite('tok-1', 5);

      expect(prisma.chatChannelMember.createMany).toHaveBeenCalledWith({
        data: [{ channelId: 'general-1', userId: 5, lastReadSeq: 7n }],
        skipDuplicates: true,
      });
      expect(prisma.$executeRaw).toHaveBeenCalled();
    });

    it('throws NotFoundException if invite not found', async () => {
      prisma.workspaceInvite.findUnique.mockResolvedValue(null);

      await expect(service.acceptInvite('bad-token', 5)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('throws GoneException if invite has expired', async () => {
      prisma.workspaceInvite.findUnique.mockResolvedValue({
        token: 'tok-1',
        workspaceId: '11111111-1111-1111-1111-111111111111',
        role: 'member',
        expiresAt: new Date(Date.now() - 1000),
      });

      await expect(service.acceptInvite('tok-1', 5)).rejects.toBeInstanceOf(
        GoneException,
      );
    });

    it('is idempotent: returns the workspace if already a member', async () => {
      prisma.workspaceInvite.findUnique.mockResolvedValue({
        token: 'tok-1',
        workspaceId: '11111111-1111-1111-1111-111111111111',
        role: 'member',
        expiresAt: null,
      });
      prisma.workspaceMember.findUnique.mockResolvedValue({
        role: 'member',
      });

      await expect(service.acceptInvite('tok-1', 5)).resolves.toEqual({
        workspaceId: '11111111-1111-1111-1111-111111111111',
      });
      expect(prisma.workspaceMember.create).not.toHaveBeenCalled();
    });

    it('is idempotent under a concurrent create race (P2002)', async () => {
      prisma.workspaceInvite.findUnique.mockResolvedValue({
        token: 'tok-1',
        workspaceId: '11111111-1111-1111-1111-111111111111',
        role: 'member',
        expiresAt: null,
      });
      // A concurrent accept created the row after this request's check,
      // so create() rejects with a unique-constraint violation.
      prisma.workspaceMember.findUnique.mockResolvedValue(null);
      prisma.workspaceMember.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      await expect(service.acceptInvite('tok-1', 5)).resolves.toEqual({
        workspaceId: '11111111-1111-1111-1111-111111111111',
      });
    });

    it('rethrows non-unique-constraint create errors', async () => {
      prisma.workspaceInvite.findUnique.mockResolvedValue({
        token: 'tok-1',
        workspaceId: '11111111-1111-1111-1111-111111111111',
        role: 'member',
        expiresAt: null,
      });
      prisma.workspaceMember.findUnique.mockResolvedValue(null);
      prisma.workspaceMember.create.mockRejectedValue(new Error('db down'));

      await expect(service.acceptInvite('tok-1', 5)).rejects.toThrow('db down');
    });

    it('notifies the owners and the invite creator that someone joined', async () => {
      prisma.workspaceInvite.findUnique.mockResolvedValue({
        token: 'tok-1',
        workspaceId: '11111111-1111-1111-1111-111111111111',
        role: 'member',
        expiresAt: null,
        createdBy: 9,
      });
      prisma.workspaceMember.findUnique.mockResolvedValue(null);
      prisma.workspaceMember.create.mockResolvedValue({});

      await service.acceptInvite('tok-1', 5);

      expect(notifications.createMemberJoined).toHaveBeenCalledWith({
        workspaceId: '11111111-1111-1111-1111-111111111111',
        joinerId: 5,
        inviteCreatorId: 9,
      });
    });

    it('does not notify when the link was already accepted', async () => {
      prisma.workspaceInvite.findUnique.mockResolvedValue({
        token: 'tok-1',
        workspaceId: '11111111-1111-1111-1111-111111111111',
        role: 'member',
        expiresAt: null,
        createdBy: 9,
      });
      prisma.workspaceMember.findUnique.mockResolvedValue({ role: 'member' });

      await service.acceptInvite('tok-1', 5);

      expect(notifications.createMemberJoined).not.toHaveBeenCalled();
    });

    it('does not notify when a concurrent accept won the race', async () => {
      prisma.workspaceInvite.findUnique.mockResolvedValue({
        token: 'tok-1',
        workspaceId: '11111111-1111-1111-1111-111111111111',
        role: 'member',
        expiresAt: null,
        createdBy: 9,
      });
      prisma.workspaceMember.findUnique.mockResolvedValue(null);
      prisma.workspaceMember.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      await service.acceptInvite('tok-1', 5);

      expect(notifications.createMemberJoined).not.toHaveBeenCalled();
    });

    it('still joins the workspace when the notification write fails', async () => {
      prisma.workspaceInvite.findUnique.mockResolvedValue({
        token: 'tok-1',
        workspaceId: '11111111-1111-1111-1111-111111111111',
        role: 'member',
        expiresAt: null,
        createdBy: 9,
      });
      prisma.workspaceMember.findUnique.mockResolvedValue(null);
      prisma.workspaceMember.create.mockResolvedValue({});
      notifications.createMemberJoined.mockRejectedValue(new Error('db down'));
      // The failure is logged on purpose; keep it out of the test output.
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      await expect(service.acceptInvite('tok-1', 5)).resolves.toEqual({
        workspaceId: '11111111-1111-1111-1111-111111111111',
      });
    });
  });

  describe('assertMember', () => {
    it('returns member if user is a member', async () => {
      const member = {
        workspaceId: '11111111-1111-1111-1111-111111111111',
        userId: 1,
        role: 'member',
      };
      prisma.workspaceMember.findUnique.mockResolvedValue(member);

      const result = await service.assertMember(
        '11111111-1111-1111-1111-111111111111',
        1,
      );

      expect(result).toEqual(member);
    });

    it('throws ForbiddenException if user is not a member', async () => {
      prisma.workspaceMember.findUnique.mockResolvedValue(null);

      await expect(
        service.assertMember('11111111-1111-1111-1111-111111111111', 1),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});

/**
 * Membership webhook events (docs/design/webhooks.md § Event catalog). Each
 * is emitted with the transaction client, inside the write's transaction.
 */
describe('WorkspaceService webhook events', () => {
  const WS = '11111111-1111-1111-1111-111111111111';
  let prisma: ReturnType<typeof createMockPrisma>;
  let emitMemberEvent: jest.Mock;
  let service: WorkspaceService;

  beforeEach(() => {
    prisma = createMockPrisma();
    emitMemberEvent = jest.fn().mockResolvedValue(undefined);
    service = new WorkspaceService(
      prisma as unknown as PrismaService,
      {
        createMemberJoined: jest.fn().mockResolvedValue({ created: 0 }),
      } as unknown as NotificationService,
      { enabled: true, emitMemberEvent } as unknown as WebhookEventService,
      { seedWelcome: seedWelcomeNoop() } as unknown as SampleSeedService,
      { delete: jest.fn() } as unknown as FileService,
      fakeAudit().audit,
    );
  });

  it('emits member.joined for the creator of a new workspace', async () => {
    prisma.workspace.findUnique.mockResolvedValue(null);
    prisma.workspace.create.mockResolvedValue({ id: WS, name: 'W', slug: 'w' });
    prisma.workspaceMember.create.mockResolvedValue({});

    await service.create(1, { name: 'W' });

    expect(emitMemberEvent).toHaveBeenCalledWith(prisma, {
      type: 'member.joined',
      workspaceId: WS,
      actor: 1,
      userId: 1,
      role: 'owner',
    });
  });

  it('emits member.joined when an invite creates a membership', async () => {
    prisma.workspaceInvite.findUnique.mockResolvedValue({
      token: 't',
      workspaceId: WS,
      role: 'member',
      expiresAt: null,
      createdBy: 1,
    });
    prisma.workspaceMember.findUnique.mockResolvedValue(null);
    prisma.workspaceMember.create.mockResolvedValue({});

    await service.acceptInvite('t', 5);

    expect(emitMemberEvent).toHaveBeenCalledWith(prisma, {
      type: 'member.joined',
      workspaceId: WS,
      actor: 5,
      userId: 5,
      role: 'member',
    });
  });

  it('emits nothing when the invitee is already a member', async () => {
    prisma.workspaceInvite.findUnique.mockResolvedValue({
      token: 't',
      workspaceId: WS,
      role: 'member',
      expiresAt: null,
    });
    prisma.workspaceMember.findUnique.mockResolvedValue({ role: 'member' });

    await service.acceptInvite('t', 5);

    expect(emitMemberEvent).not.toHaveBeenCalled();
  });

  it("emits member.removed and disables the removed member's webhooks", async () => {
    prisma.workspaceMember.findUnique
      .mockResolvedValueOnce({ role: 'owner' }) // assertOwner
      .mockResolvedValueOnce({ role: 'member', userId: 2 }); // target lookup
    prisma.workspaceMember.delete.mockResolvedValue({});
    prisma.webhook.findMany.mockResolvedValue(
      ['wh-a', 'wh-b'].map((id) => ({
        id,
        name: id,
        url: 'https://hooks.example.com/in',
        workspaceId: WS,
      })),
    );
    prisma.$executeRaw.mockClear();

    await service.removeMember(WS, 1, 2);

    expect(prisma.webhook.findMany).toHaveBeenCalledWith({
      where: { workspaceId: WS, createdBy: 2, status: 'active' },
      select: { id: true, name: true, url: true, workspaceId: true },
    });
    expect(prisma.webhook.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['wh-a', 'wh-b'] }, status: 'active' },
      data: {
        status: 'disabled',
        disabledAt: expect.any(Date),
        disabledReason: 'creator_removed',
      },
    });
    // As on every other disable, what they still had queued fails with it
    // (re-enabling must not flush it) and sets the default "recover since".
    expect(prisma.webhookDelivery.updateMany).toHaveBeenCalledWith({
      where: { webhookId: { in: ['wh-a', 'wh-b'] }, status: 'pending' },
      data: { status: 'failed', lastError: 'Webhook turned off' },
    });
    const sql = (prisma.$executeRaw.mock.calls as unknown[][]).map((c) =>
      (c[0] as string[]).join('?'),
    );
    expect(sql.some((q) => q.includes('"recoverFrom"'))).toBe(true);
    expect(emitMemberEvent).toHaveBeenCalledWith(prisma, {
      type: 'member.removed',
      workspaceId: WS,
      actor: 1,
      userId: 2,
      role: 'member',
    });
    // Same transaction as the membership delete and the key revocation.
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('disables nothing for a member with no webhooks', async () => {
    prisma.workspaceMember.findUnique
      .mockResolvedValueOnce({ role: 'owner' })
      .mockResolvedValueOnce({ role: 'member', userId: 2 });
    prisma.workspaceMember.delete.mockResolvedValue({});

    await service.removeMember(WS, 1, 2);

    expect(prisma.webhook.updateMany).not.toHaveBeenCalled();
    expect(prisma.webhookDelivery.updateMany).not.toHaveBeenCalled();
  });
});

/**
 * The sample welcome note (docs/design/onboarding.md § 2) is seeded after the
 * workspace-creating transaction commits, and never fails the create.
 */
describe('WorkspaceService.create sample seeding', () => {
  const WS = '11111111-1111-1111-1111-111111111111';
  let prisma: ReturnType<typeof createMockPrisma>;

  function serviceWith(seedWelcome: jest.Mock) {
    return new WorkspaceService(
      prisma as unknown as PrismaService,
      {
        createMemberJoined: jest.fn().mockResolvedValue({ created: 0 }),
      } as unknown as NotificationService,
      {
        enabled: false,
        emitMemberEvent: jest.fn().mockResolvedValue(undefined),
      } as unknown as WebhookEventService,
      { seedWelcome } as unknown as SampleSeedService,
      { delete: jest.fn() } as unknown as FileService,
      fakeAudit().audit,
    );
  }

  beforeEach(() => {
    prisma = createMockPrisma();
    prisma.workspace.findUnique.mockResolvedValue(null);
    prisma.workspace.create.mockResolvedValue({ id: WS, name: 'W', slug: 'w' });
    prisma.workspaceMember.create.mockResolvedValue({});
  });

  it('seeds the new workspace after the transaction resolves', async () => {
    let inTransaction = false;
    prisma.$transaction.mockImplementation(
      async (fn: (tx: unknown) => Promise<unknown>) => {
        inTransaction = true;
        try {
          return await fn(prisma);
        } finally {
          inTransaction = false;
        }
      },
    );
    let seededInTransaction: boolean | undefined;
    const seedWelcome = jest.fn().mockImplementation(() => {
      seededInTransaction = inTransaction;
      return Promise.resolve();
    });

    await serviceWith(seedWelcome).create(1, { name: 'W' });

    expect(seedWelcome).toHaveBeenCalledTimes(1);
    expect(seedWelcome).toHaveBeenCalledWith(WS);
    expect(seededInTransaction).toBe(false);
  });

  it('does not seed when the transaction fails', async () => {
    prisma.workspace.create.mockRejectedValue(new Error('database is down'));
    const seedWelcome = jest.fn().mockResolvedValue(undefined);

    await expect(
      serviceWith(seedWelcome).create(1, { name: 'W' }),
    ).rejects.toThrow('database is down');
    expect(seedWelcome).not.toHaveBeenCalled();
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('yorkie is down'))],
    [
      'throws',
      () => {
        throw new Error('yorkie is down');
      },
    ],
  ])('still creates the workspace when the seeder %s', async (_label, impl) => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const seedWelcome = jest.fn().mockImplementation(impl);

    const workspace = await serviceWith(seedWelcome).create(1, { name: 'W' });

    expect(workspace).toEqual({ id: WS, name: 'W', slug: 'w' });
    jest.restoreAllMocks();
  });
});
