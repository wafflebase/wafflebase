import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import {
  Observable,
  Subject,
  catchError,
  exhaustMap,
  filter,
  from,
  interval,
  map,
  merge,
  of,
  take,
} from 'rxjs';
import { AuditService } from '../audit/audit.service';
import { PgBus, sharedPgBus } from '../common/pg-bus';
import { PrismaService } from '../database/prisma.service';

/** NOTIFY channel naming an account that was just suspended (payload: id). */
export const ACCOUNT_SUSPENDED_CHANNEL = 'account_suspended';

/**
 * How often an open stream re-reads its account, for the suspension whose
 * NOTIFY this replica missed (its listener was down).
 */
export const STREAM_RECHECK_MS = 60_000;

/** The most accounts one search returns. */
const SEARCH_LIMIT = 50;

const ACCOUNT_FIELDS = {
  id: true,
  username: true,
  email: true,
  authProvider: true,
  disabledAt: true,
} as const;

/** An account as the admin page lists it. */
export interface AdminAccount {
  id: number;
  username: string;
  email: string;
  authProvider: string;
  disabledAt: Date | null;
}

/**
 * Suspends and restores accounts (`docs/design/oidc-login.md` § Suspension).
 *
 * `User.disabledAt` is the whole state. Every credential check reads it, so
 * nothing is revoked or deleted here, and restoring makes the same
 * credentials work again. The one thing a check cannot reach is a stream that
 * is already open, which `endOf` closes.
 */
@Injectable()
export class AccountSuspensionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AccountSuspensionService.name);
  private readonly bus: PgBus;
  private readonly suspended = new Subject<number>();
  private unlisten: (() => Promise<void>) | null = null;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    /** Tests inject one; otherwise the process-wide bus is shared. */
    @Optional() bus?: PgBus,
  ) {
    this.bus = bus ?? sharedPgBus();
  }

  async onModuleInit(): Promise<void> {
    const unlisten = await this.bus.listen(ACCOUNT_SUSPENDED_CHANNEL, {
      // Untrusted, but the worst a forged one does is make a client reconnect.
      onNotify: (payload) => {
        if (payload && /^[1-9]\d{0,15}$/.test(payload)) {
          this.suspended.next(Number(payload));
        }
      },
    });
    if (this.stopped) {
      await unlisten();
      return;
    }
    this.unlisten = unlisten;
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    const unlisten = this.unlisten;
    this.unlisten = null;
    if (unlisten) await unlisten();
  }

  /**
   * People whose name or email contains `query`, or, with none, everyone
   * suspended. Bots are left out: they stop with their owner.
   */
  async search(query: string): Promise<AdminAccount[]> {
    const text = query.trim();
    const contains = { contains: text, mode: 'insensitive' } as const;
    return this.prisma.user.findMany({
      where: {
        kind: 'person',
        ...(text
          ? { OR: [{ email: contains }, { username: contains }] }
          : { disabledAt: { not: null } }),
      },
      select: ACCOUNT_FIELDS,
      orderBy: { id: 'asc' },
      take: SEARCH_LIMIT,
    });
  }

  /**
   * Suspend `userId` on behalf of the admin `actorId`. Suspending an account
   * already suspended keeps the original time.
   */
  async suspend(userId: number, actorId: number): Promise<AdminAccount> {
    if (userId === actorId) {
      throw new BadRequestException('You cannot suspend your own account');
    }
    await this.change(userId, actorId, new Date());
    await this.announce(userId);
    return this.account(userId);
  }

  /** Undo {@link suspend}. Restoring an active account changes nothing. */
  async restore(userId: number, actorId: number): Promise<AdminAccount> {
    await this.change(userId, actorId, null);
    return this.account(userId);
  }

  /** Set or clear `disabledAt`, recorded only when that changes something. */
  private async change(
    userId: number,
    actorId: number,
    disabledAt: Date | null,
  ): Promise<void> {
    const person = await this.assertPerson(userId);
    const changed = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({
        where: { id: userId, disabledAt: disabledAt ? null : { not: null } },
        data: { disabledAt },
      });
      if (count === 0) return false;
      await this.audit.record(
        {
          action: disabledAt ? 'account.suspended' : 'account.restored',
          actorUserId: actorId,
          workspaceId: null,
          targetType: 'user',
          targetId: userId,
          targetName: person.username,
          metadata: { email: person.email },
        },
        tx,
      );
      return true;
    });
    if (changed) {
      this.logger.log(
        `account ${userId} ${disabledAt ? 'suspended' : 'restored'} by ${actorId}`,
      );
    }
  }

  /**
   * Emits once when `userId` is suspended or deleted. An open stream was
   * authenticated only when it started, so it ends on this
   * (`takeUntil`); the client's reconnect is then refused like any request.
   */
  endOf(userId: number): Observable<void> {
    const told = this.suspended.pipe(filter((id) => id === userId));
    const recheck = interval(STREAM_RECHECK_MS).pipe(
      exhaustMap(() =>
        from(this.isActive(userId)).pipe(
          // A database hiccup is no verdict; the next tick asks again.
          catchError(() => of(true)),
        ),
      ),
      filter((active) => !active),
    );
    return merge(told, recheck).pipe(
      take(1),
      map(() => undefined),
    );
  }

  private async isActive(userId: number): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { disabledAt: true },
    });
    return !!user && !user.disabledAt;
  }

  private async assertPerson(
    userId: number,
  ): Promise<{ username: string; email: string }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { kind: true, username: true, email: true },
    });
    if (!user) throw new NotFoundException('Account not found');
    if (user.kind === 'bot') {
      throw new BadRequestException(
        'A bot cannot be suspended. Suspend its owner, or delete the bot.',
      );
    }
    return user;
  }

  private async account(userId: number): Promise<AdminAccount> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: ACCOUNT_FIELDS,
    });
    if (!user) throw new NotFoundException('Account not found');
    return user;
  }

  /**
   * End the account's open streams: here directly, on other replicas through
   * Postgres. Best effort, since the suspension itself has committed and
   * every stream re-checks within `STREAM_RECHECK_MS`.
   */
  private async announce(userId: number): Promise<void> {
    this.suspended.next(userId);
    try {
      await this.prisma
        .$executeRaw`SELECT pg_notify(${ACCOUNT_SUSPENDED_CHANNEL}, ${String(userId)})`;
    } catch (error) {
      this.logger.warn(
        `announcing the suspension of ${userId} failed: ${String(error)}`,
      );
    }
  }
}
