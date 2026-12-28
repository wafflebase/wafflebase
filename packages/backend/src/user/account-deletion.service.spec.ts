import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { fakeAudit } from '../../test/helpers/fake-audit';
import { Prisma } from '@prisma/client';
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
    apiKey: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    workspaceInvite: {
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    document: { count: jest.fn().mockResolvedValue(3) },
    shareLink: { findMany: jest.fn().mockResolvedValue([]) },
    templateListing: { findMany: jest.fn().mockResolvedValue([]) },
    dataSource: { findMany: jest.fn().mockResolvedValue([]) },
    bigQuerySource: { findMany: jest.fn().mockResolvedValue([]) },
    lakehouseSource: { findMany: jest.fn().mockResolvedValue([]) },
    // The workspace lock reads nothing back; the locked read of the deleted
    // workspaces' documents finds one blob.
    $queryRaw: jest.fn((strings: TemplateStringsArray) =>
      Promise.resolve(
        strings.join('?').includes('FROM "Document"')
          ? [{ fileId: BLOB, thumbnailSmId: null, thumbnailLgId: null }]
          : [],
      ),
    ),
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
  const audit = fakeAudit();
  const service = new AccountDeletionService(
    prisma as unknown as PrismaService,
    { emitMemberEvent: jest.fn() } as unknown as WebhookEventService,
    files as unknown as FileService,
    audit.audit,
  );
  return { audit, prisma, files, service };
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

  it('locks the workspaces FOR UPDATE before planning, in the transaction', async () => {
    const { prisma, service } = setup([solo('ws-a'), solo('ws-b')]);
    // Every read and the lock, tagged with whether it ran inside the
    // transaction callback.
    const events: string[] = [];
    let inTx = false;
    const tag = (what: string) => events.push(`${inTx ? 'tx' : 'db'}:${what}`);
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
    const findMembers =
      prisma.workspaceMember.findMany.getMockImplementation()!;
    prisma.workspaceMember.findMany.mockImplementation(
      (args: { select: { workspaceId?: boolean } }) => {
        tag(args.select.workspaceId ? 'ids' : 'plan');
        return findMembers(args);
      },
    );
    let lock: Prisma.Sql | undefined;
    prisma.$queryRaw.mockImplementation(
      (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = Prisma.sql(strings, ...values);
        if (sql.sql.includes('FROM "Workspace"')) {
          tag('lock');
          lock = sql;
        }
        return Promise.resolve([]);
      },
    );
    prisma.workspace.deleteMany.mockImplementation(() => {
      tag('delete');
      return Promise.resolve({ count: 2 });
    });

    await service.deleteAccount(1, USER.email);

    // The lock targets exactly this user's workspaces, row-locked.
    expect(lock).toBeDefined();
    expect(lock!.sql.replace(/\s+/g, ' ')).toBe(
      'SELECT id FROM "Workspace" WHERE id IN (?,?) FOR UPDATE',
    );
    expect(lock!.values).toEqual(['ws-a', 'ws-b']);
    // ...and is taken inside the transaction, after reading which
    // workspaces they are and before the memberships the plan reads.
    expect(events).toEqual(['tx:ids', 'tx:lock', 'tx:plan', 'tx:delete']);
  });

  it('deletes sole workspaces, personal rows and the user, then blobs', async () => {
    const { prisma, files, service, audit } = setup([solo('ws-a')]);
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
    // Where a server admin finds it: nobody is left to read the workspace's.
    expect(audit.entries).toEqual([
      expect.objectContaining({
        action: 'workspace.deleted',
        workspaceId: null,
        targetId: 'ws-a',
      }),
    ]);
    expect(audit.audit.scrubPerson).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ id: 1, email: USER.email }),
      ['ws-a'],
    );
    // A blob goes only once the rows are committed.
    expect(order).toEqual(['user', 'blob']);
    expect(files.delete).toHaveBeenCalledWith(BLOB);
  });

  it('still succeeds when a blob cannot be deleted', async () => {
    const { files, service } = setup([solo('ws-a')]);
    files.delete.mockRejectedValue(new Error('s3 down'));
    await expect(service.deleteAccount(1, USER.email)).resolves.toEqual({
      appleRefreshToken: null,
    });
  });

  // Revoking it at Apple is `AccountController`'s (`src/auth`) job.
  it('hands back the sealed Apple refresh token, read before the row went', async () => {
    const { prisma, service } = setup([solo('ws-a')]);
    const order: string[] = [];
    prisma.user.findUnique.mockImplementation(() => {
      order.push('read');
      return Promise.resolve({ ...USER, appleRefreshToken: 'sealed' });
    });
    prisma.user.delete.mockImplementation(() => {
      order.push('delete');
      return Promise.resolve(USER);
    });

    await expect(service.deleteAccount(1, USER.email)).resolves.toEqual({
      appleRefreshToken: 'sealed',
    });
    expect(order).toEqual(['read', 'delete']);
  });

  it('hands back no token for an account without one', async () => {
    const { service } = setup();
    await expect(service.deleteAccount(1, USER.email)).resolves.toEqual({
      appleRefreshToken: null,
    });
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
