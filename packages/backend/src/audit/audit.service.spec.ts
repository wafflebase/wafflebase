import { Logger } from '@nestjs/common';
import type { PrismaService } from '../database/prisma.service';
import { AUDIT_ACTIONS, expandActionFilter } from './audit-actions';
import { auditRetentionDays } from './audit-config';
import { auditViaOf, runWithAuditVia } from './audit-context';
import { csvLine } from './audit-csv';
import { type AuditEntry, AuditService } from './audit.service';

function makePrisma() {
  return {
    user: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 7, username: 'ada', email: 'ada@x.io' }]),
    },
    apiKey: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ name: 'CI', prefix: 'wfb_abcd' }),
    },
    auditLog: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
}

const ENTRY: AuditEntry = {
  action: 'document.trashed',
  actorUserId: 7,
  workspaceId: 'w1',
  targetType: 'document',
  targetId: 'd1',
  targetName: 'Plan',
};

describe('AuditService', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let service: AuditService;
  let errors: jest.SpyInstance;

  beforeEach(() => {
    prisma = makePrisma();
    service = new AuditService(prisma as unknown as PrismaService);
    errors = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  const written = () =>
    (
      prisma.auditLog.createMany.mock.calls as Array<
        [{ data: Array<Record<string, unknown>> }]
      >
    ).flatMap(([arg]) => arg.data);

  it('snapshots who acted', async () => {
    await service.record(ENTRY);
    expect(written()).toEqual([
      expect.objectContaining({
        actorUserId: 7,
        actorName: 'ada',
        actorEmail: 'ada@x.io',
        targetId: 'd1',
      }),
    ]);
  });

  it('writes on the transaction it is given, and lets it fail', async () => {
    const tx = makePrisma();
    await service.record(ENTRY, tx as never);
    expect(tx.auditLog.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.auditLog.createMany).not.toHaveBeenCalled();

    tx.auditLog.createMany.mockRejectedValue(new Error('full'));
    await expect(service.record(ENTRY, tx as never)).rejects.toThrow('full');
  });

  it('never fails a change that already happened, and logs the lost row', async () => {
    prisma.auditLog.createMany.mockRejectedValue(new Error('db down'));
    await expect(service.record(ENTRY)).resolves.toBeUndefined();
    const [message] = errors.mock.calls[0] as [string];
    expect(message).toContain('document.trashed');
    expect(message).toContain('actor=7');
    expect(message).toContain('document:d1');
    expect(message).not.toContain('Plan');
  });

  it('splits a very large batch', async () => {
    await service.recordMany(Array.from({ length: 2500 }, () => ENTRY));
    expect(prisma.auditLog.createMany).toHaveBeenCalledTimes(3);
    // One lookup however many rows share the actor.
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
  });

  it('records the credential', async () => {
    const via = async (user: unknown) => {
      prisma.auditLog.createMany.mockClear();
      await runWithAuditVia(auditViaOf(user)!, () => service.record(ENTRY));
      const { via, viaId, viaName } = written()[0];
      return { via, viaId, viaName };
    };
    expect(await via({ id: 7 })).toEqual({ via: 'session' });
    expect(await via({ id: 7, isApiKey: true, apiKeyId: 'k1' })).toEqual({
      via: 'api_key',
      viaId: 'k1',
      viaName: 'CI (wfb_abcd…)',
    });
    expect(
      await via({
        id: 7,
        isApiKey: true,
        oauthClient: { id: 'c1', name: 'Claude' },
      }),
    ).toEqual({ via: 'oauth', viaId: 'c1', viaName: 'Claude' });
    // No request, no claim.
    prisma.auditLog.createMany.mockClear();
    await service.record(ENTRY);
    expect(written()[0]).not.toHaveProperty('via');
    expect(auditViaOf(undefined)).toBeUndefined();
    expect(auditViaOf({ id: 7, isApiKey: true })).toBeUndefined();
    expect(auditViaOf({ id: 7, isShareToken: true })).toBeUndefined();
  });
});

describe('expandActionFilter', () => {
  it('widens a group and leaves anything else alone', () => {
    expect(expandActionFilter('invite')).toEqual([
      'invite.created',
      'invite.revoked',
      'invite.accepted',
    ]);
    expect(expandActionFilter('invite.revoked')).toEqual(['invite.revoked']);
    expect(expandActionFilter('from.the_future')).toEqual(['from.the_future']);
  });

  it('has the server-wide names the account work records', () => {
    expect(AUDIT_ACTIONS).toEqual(
      expect.arrayContaining([
        'account.created',
        'account.suspended',
        'account.restored',
        'signup.refused',
      ]),
    );
  });
});

describe('auditRetentionDays', () => {
  it('defaults to a year', () => {
    expect(auditRetentionDays({})).toBe(365);
    expect(auditRetentionDays({ AUDIT_LOG_RETENTION_DAYS: ' ' })).toBe(365);
    expect(auditRetentionDays({ AUDIT_LOG_RETENTION_DAYS: '90' })).toBe(90);
  });

  it.each(['0', '-1', '1.5', '90d', '999999'])('refuses %s', (value) => {
    expect(() =>
      auditRetentionDays({ AUDIT_LOG_RETENTION_DAYS: value }),
    ).toThrow('AUDIT_LOG_RETENTION_DAYS');
  });
});

describe('csvLine', () => {
  it('defuses formulas and quotes what needs it', () => {
    expect(
      csvLine([
        '=HYPERLINK("http://evil")',
        ' +1+1',
        '@SUM(A1)',
        '-5',
        'a,b',
        null,
        { a: 1 },
      ]),
    ).toBe(
      `"'=HYPERLINK(""http://evil"")",' +1+1,'@SUM(A1),-5,"a,b",,"{""a"":1}"\r\n`,
    );
  });
});
