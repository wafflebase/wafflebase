import type { AuditEntry, AuditService } from '../../src/audit/audit.service';

/** An `AuditService` double that keeps what the code under test recorded. */
export function fakeAudit() {
  const entries: AuditEntry[] = [];
  /** Whether each entry came with a transaction. */
  const inTx: boolean[] = [];
  const recordMany = jest.fn((added: AuditEntry[], tx?: unknown) => {
    entries.push(...added);
    inTx.push(...added.map(() => tx !== undefined));
    return Promise.resolve();
  });
  const audit = {
    record: jest.fn((entry: AuditEntry, tx?: unknown) =>
      recordMany([entry], tx),
    ),
    recordMany,
    recordMember: jest.fn(
      (
        tx: unknown,
        m: {
          action: AuditEntry['action'];
          workspaceId: string;
          actorUserId: number | null;
          userId: number;
          metadata: Record<string, unknown>;
        },
      ) =>
        recordMany(
          [
            {
              action: m.action,
              actorUserId: m.actorUserId,
              workspaceId: m.workspaceId,
              targetType: 'user',
              targetId: m.userId,
              metadata: m.metadata,
            },
          ],
          tx,
        ),
    ),
    scrubPerson: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditService;
  return { audit, entries, inTx, actions: () => entries.map((e) => e.action) };
}
