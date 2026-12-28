import { Logger } from '@nestjs/common';
import { fakeAudit } from '../../test/helpers/fake-audit';
import type { PgBus } from '../common/pg-bus';
import type { PrismaService } from '../database/prisma.service';
import {
  AccountSuspensionService,
  STREAM_RECHECK_MS,
} from './account-suspension.service';

describe('AccountSuspensionService', () => {
  let onNotify: (payload?: string) => void;
  const user = {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    updateMany: jest.fn(),
  };
  const webhook = { updateManyAndReturn: jest.fn() };
  const executeRaw = jest.fn();
  let service: AccountSuspensionService;
  let audit: ReturnType<typeof fakeAudit>;

  beforeEach(async () => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.clearAllMocks();
    user.updateMany.mockResolvedValue({ count: 1 });
    user.findUnique.mockResolvedValue({ kind: 'person', disabledAt: null });
    executeRaw.mockResolvedValue(1);
    webhook.updateManyAndReturn.mockResolvedValue([]);
    const bus = {
      listen: (_channel: string, handler: { onNotify: typeof onNotify }) => {
        onNotify = handler.onNotify;
        return Promise.resolve(() => Promise.resolve());
      },
    } as unknown as PgBus;
    audit = fakeAudit();
    service = new AccountSuspensionService(
      {
        user,
        $executeRaw: executeRaw,
        $transaction: (run: (tx: unknown) => unknown) => run({ user, webhook }),
      } as unknown as PrismaService,
      audit.audit,
      bus,
    );
    await service.onModuleInit();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function watch(userId: number) {
    const state = { ended: 0 };
    const subscription = service.endOf(userId).subscribe(() => state.ended++);
    return { state, subscription };
  }

  it('refuses to suspend oneself, a bot, or nobody', async () => {
    await expect(service.suspend(1, 1)).rejects.toMatchObject({ status: 400 });
    user.findUnique.mockResolvedValue({ kind: 'bot' });
    await expect(service.suspend(2, 1)).rejects.toMatchObject({ status: 400 });
    user.findUnique.mockResolvedValue(null);
    await expect(service.suspend(3, 1)).rejects.toMatchObject({ status: 404 });
    await expect(service.restore(3, 1)).rejects.toMatchObject({ status: 404 });
    expect(user.updateMany).not.toHaveBeenCalled();
  });

  it('keeps the first suspension time, and ends that account’s streams', async () => {
    const theirs = watch(2);
    const other = watch(3);
    await service.suspend(2, 1);

    expect(user.updateMany).toHaveBeenCalledWith({
      where: { id: 2, disabledAt: null },
      data: { disabledAt: expect.any(Date) as unknown },
    });
    expect(theirs.state.ended).toBe(1);
    expect(other.state.ended).toBe(0);
    other.subscription.unsubscribe();
  });

  it('records a change in its transaction, and a repeat not at all', async () => {
    user.findUnique.mockResolvedValue({
      kind: 'person',
      username: 'ada',
      email: 'ada@example.com',
    });
    await service.suspend(2, 1);
    await service.restore(2, 1);
    user.updateMany.mockResolvedValue({ count: 0 });
    await service.suspend(2, 1);

    expect(audit.actions()).toEqual(['account.suspended', 'account.restored']);
    expect(audit.inTx).toEqual([true, true]);
    expect(audit.entries[0]).toMatchObject({
      actorUserId: 1,
      workspaceId: null,
      targetId: 2,
      targetName: 'ada',
      metadata: { email: 'ada@example.com' },
    });
  });

  it('suspends even when the announcement fails', async () => {
    executeRaw.mockRejectedValue(new Error('down'));
    await expect(service.suspend(2, 1)).resolves.toBeTruthy();
  });

  it('ends a stream on another replica’s notification', () => {
    const { state } = watch(2);
    onNotify('x');
    onNotify('3');
    expect(state.ended).toBe(0);
    onNotify('2');
    expect(state.ended).toBe(1);
  });

  it('re-reads the account when a notification was missed', async () => {
    const { state } = watch(2);
    await jest.advanceTimersByTimeAsync(STREAM_RECHECK_MS);
    expect(state.ended).toBe(0);
    // A failed read is no verdict.
    user.findUnique.mockRejectedValueOnce(new Error('down'));
    await jest.advanceTimersByTimeAsync(STREAM_RECHECK_MS);
    expect(state.ended).toBe(0);
    user.findUnique.mockResolvedValue({ disabledAt: new Date() });
    await jest.advanceTimersByTimeAsync(STREAM_RECHECK_MS);
    expect(state.ended).toBe(1);
    expect(jest.getTimerCount()).toBe(0);
  });
});
