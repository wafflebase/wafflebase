import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../database/prisma.service';
import type { FileService } from '../file/file.service';
import type { WebhookEventService } from '../webhook/webhook-event.service';
import { AccountDeletionService } from './account-deletion.service';

const USER = { id: 1, email: 'ada@example.com', kind: 'person' };
const BLOB = '11111111-1111-1111-1111-111111111111.pdf';

/**
 * Just enough Prisma for the service's control flow. What each relation
 * ends up as is covered against a real database in
 * `test/account-deletion.e2e-spec.ts`; this suite covers the gates and the
 * ordering around the transaction.
 */
function makePrisma(memberships: unknown[] = []) {
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue(USER),
      findMany: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue(USER),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    workspaceMember: {
      findMany: jest.fn((args: { select: { workspaceId?: boolean } }) =>
        Promise.resolve(
          args.select.workspaceId
            ? memberships.map((m) => ({
                workspaceId: (m as { workspace: { id: string } }).workspace.id,
              }))
            : memberships,
        ),
      ),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    workspace: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    document: {
      findMany: jest.fn().mockResolvedValue([{ fileId: BLOB }]),
    },
    apiKey: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    workspaceInvite: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    shareLink: { findMany: jest.fn().mockResolvedValue([]) },
    templateListing: { findMany: jest.fn().mockResolvedValue([]) },
    dataSource: { findMany: jest.fn().mockResolvedValue([]) },
    bigQuerySource: { findMany: jest.fn().mockResolvedValue([]) },
    lakehouseSource: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  );
  return prisma;
}

function solo(id: string) {
  return {
    role: 'owner',
    workspace: {
      id,
      name: id,
      slug: id,
      members: [{ userId: USER.id, role: 'owner', user: { kind: 'person' } }],
    },
  };
}

function setup(memberships: unknown[] = []) {
  const prisma = makePrisma(memberships);
  const files = { delete: jest.fn().mockResolvedValue(undefined) };
  const service = new AccountDeletionService(
    prisma as unknown as PrismaService,
    { emitMemberEvent: jest.fn() } as unknown as WebhookEventService,
    files as unknown as FileService,
  );
  return { prisma, files, service };
}

describe('AccountDeletionService.deleteAccount', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('refuses a confirmation that is not the account email', async () => {
    const { prisma, service } = setup();
    await expect(service.deleteAccount(1, 'yes')).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a bot account', async () => {
    const { prisma, service } = setup();
    prisma.user.findUnique.mockResolvedValue({ ...USER, kind: 'bot' });
    await expect(service.deleteAccount(1, USER.email)).rejects.toThrow(
      ForbiddenException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('answers 404 for an account that is already gone', async () => {
    const { prisma, service } = setup();
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.deleteAccount(1, USER.email)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('refuses with the blocking workspaces and deletes nothing', async () => {
    const team = {
      role: 'owner',
      workspace: {
        id: 'ws-team',
        name: 'Team',
        slug: 'team',
        members: [
          { userId: 1, role: 'owner', user: { kind: 'person' } },
          { userId: 2, role: 'member', user: { kind: 'person' } },
        ],
      },
    };
    const { prisma, files, service } = setup([team]);

    const error = await service
      .deleteAccount(1, USER.email)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      blockingWorkspaces: [{ id: 'ws-team', name: 'Team', slug: 'team' }],
    });
    expect((error as ConflictException).message).toContain('Team');
    expect(prisma.workspace.deleteMany).not.toHaveBeenCalled();
    expect(prisma.user.delete).not.toHaveBeenCalled();
    expect(files.delete).not.toHaveBeenCalled();
  });

  it('locks the workspaces before planning', async () => {
    const { prisma, service } = setup([solo('ws-a')]);
    await service.deleteAccount(1, USER.email);
    expect(prisma.$queryRaw).toHaveBeenCalled();
  });

  it('deletes sole workspaces, personal rows and the user, then blobs', async () => {
    const { prisma, files, service } = setup([solo('ws-a')]);
    const order: string[] = [];
    prisma.user.delete.mockImplementation(() => {
      order.push('user');
      return Promise.resolve(USER);
    });
    files.delete.mockImplementation(() => {
      order.push('blob');
      return Promise.resolve();
    });

    await service.deleteAccount(1, ` ${USER.email.toUpperCase()} `);

    expect(prisma.workspace.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['ws-a'] } },
    });
    expect(prisma.apiKey.deleteMany).toHaveBeenCalledWith({
      where: { createdBy: 1 },
    });
    expect(prisma.workspaceInvite.deleteMany).toHaveBeenCalledWith({
      where: { createdBy: 1 },
    });
    expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: 1 } });
    // A blob goes only once the rows are committed.
    expect(order).toEqual(['user', 'blob']);
    expect(files.delete).toHaveBeenCalledWith(BLOB);
  });

  it('still succeeds when a blob cannot be deleted', async () => {
    const { files, service } = setup([solo('ws-a')]);
    files.delete.mockRejectedValue(new Error('s3 down'));
    await expect(service.deleteAccount(1, USER.email)).resolves.toBeUndefined();
  });

  it('deletes the bots that lived in a deleted workspace', async () => {
    const { prisma, service } = setup([solo('ws-a')]);
    prisma.user.findMany.mockResolvedValue([{ id: 50 }]);
    await service.deleteAccount(1, USER.email);
    expect(prisma.user.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: [50] }, kind: 'bot' },
    });
  });
});
