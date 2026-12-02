import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { CHAT_NOTIFY_CHANNEL, presencePayload } from './chat-bus';
import { PresenceAggregate, PresenceState } from './chat.types';

/** How often a client heartbeats its connection (the client's constant). */
export const PRESENCE_HEARTBEAT_MS = 45_000;
/**
 * A row older than this is dead: more than three heartbeats, so one lost or
 * throttled heartbeat never flickers anyone offline.
 */
export const PRESENCE_TTL_SECONDS = 150;
/** How often each replica sweeps expired rows. */
export const PRESENCE_SWEEP_MS = 30_000;
/**
 * The first key of the per-user advisory lock (`pg_advisory_xact_lock(int,
 * int)`); the second is the user id. "chpr" as four bytes, to stay clear of
 * any other advisory lock namespace.
 */
const PRESENCE_LOCK_KEY = 0x63687072;

/** The live-row cutoff, as an SQL expression over UTC-naive timestamps. */
const LIVE_SINCE = Prisma.sql`(now() AT TIME ZONE 'UTC') - make_interval(secs => ${PRESENCE_TTL_SECONDS})`;
const NOW = Prisma.sql`(now() AT TIME ZONE 'UTC')`;

export function isPresenceState(v: unknown): v is PresenceState {
  return v === 'active' || v === 'away';
}

/**
 * Presence (`docs/design/chat-presence.md` § Presence): one `ChatPresence`
 * row per open chat stream, holding what that tab last reported, plus the
 * person's "Set yourself away". The table is the truth; a `prs` NOTIFY only
 * tells replicas to route a change.
 *
 * Every write that can change a person's aggregate state runs in one
 * transaction under a per-user advisory lock: aggregate before, write,
 * aggregate after, and NOTIFY inside the transaction when the two differ.
 * Postgres delivers a transaction's NOTIFYs at commit in commit order, so
 * with the lock the last frame any replica sees for a person is the one
 * computed from every write before it. A heartbeat that changes only
 * `seenAt` takes no lock and sends nothing.
 */
@Injectable()
export class ChatPresenceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChatPresenceService.name);
  private sweeper: NodeJS.Timeout | null = null;
  private sweeping = false;

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Each replica sweeps on its own; two replicas sweeping one user serialize
   * on the lock, and the second deletes nothing and stays silent.
   */
  onModuleInit(): void {
    this.sweeper = setInterval(() => void this.sweep(), PRESENCE_SWEEP_MS);
    this.sweeper.unref?.();
  }

  onModuleDestroy(): void {
    if (this.sweeper) clearInterval(this.sweeper);
    this.sweeper = null;
  }

  /** A stream opened: its row is created in the state the tab reported. */
  async connect(
    userId: number,
    connectionId: string,
    state: PresenceState,
  ): Promise<void> {
    await this.transition(userId, async (tx) => {
      await tx.$executeRaw`
        INSERT INTO "ChatPresence" ("connectionId", "userId", state, "seenAt")
        VALUES (${connectionId}, ${userId}, ${state}, ${NOW})
        ON CONFLICT ("connectionId") DO NOTHING`;
    });
  }

  /**
   * `PUT /chat/presence`: a state change or a heartbeat. A heartbeat whose
   * state is unchanged, on a row still live, only refreshes `seenAt`. A
   * connection that is not the caller's is a 404. One that no longer exists
   * is re-created for the caller: the sweeper removes a row whose tab missed
   * heartbeats past the TTL (a sleeping laptop whose stream survived), and
   * that tab must come back on its next heartbeat, not stay offline until
   * its stream happens to reconnect.
   */
  async report(
    userId: number,
    connectionId: string,
    state: PresenceState,
  ): Promise<void> {
    const refreshed = await this.prisma.$executeRaw`
      UPDATE "ChatPresence" SET "seenAt" = ${NOW}
      WHERE "connectionId" = ${connectionId} AND "userId" = ${userId}
        AND state = ${state} AND "seenAt" > ${LIVE_SINCE}`;
    if (refreshed > 0) return;
    await this.transition(userId, async (tx) => {
      const updated = await tx.$executeRaw`
        UPDATE "ChatPresence" SET state = ${state}, "seenAt" = ${NOW}
        WHERE "connectionId" = ${connectionId} AND "userId" = ${userId}`;
      if (updated > 0) return;
      // Absent, or somebody else's: the insert only lands in the first case.
      const inserted = await tx.$executeRaw`
        INSERT INTO "ChatPresence" ("connectionId", "userId", state, "seenAt")
        VALUES (${connectionId}, ${userId}, ${state}, ${NOW})
        ON CONFLICT ("connectionId") DO NOTHING`;
      if (inserted === 0) throw new NotFoundException('Connection not found');
    });
  }

  /** The stream closed: its row goes now, not at the TTL. */
  async disconnect(userId: number, connectionId: string): Promise<void> {
    await this.transition(userId, async (tx) => {
      await tx.$executeRaw`
        DELETE FROM "ChatPresence"
        WHERE "connectionId" = ${connectionId} AND "userId" = ${userId}`;
    });
  }

  /** "Set yourself away": every connection aggregates to away while set. */
  async setAway(userId: number, away: boolean): Promise<{ away: boolean }> {
    await this.transition(userId, async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { presenceAway: away },
      });
    });
    return { away };
  }

  async isAway(userId: number): Promise<{ away: boolean }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { presenceAway: true },
    });
    return { away: user?.presenceAway ?? false };
  }

  /**
   * Expire dead rows, one user at a time under that user's lock, so each
   * user who drops to offline is announced exactly once across replicas.
   * Overlapping ticks on one replica are skipped.
   */
  async sweep(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const rows = await this.prisma.$queryRaw<{ userId: number }[]>`
        SELECT DISTINCT "userId" FROM "ChatPresence"
        WHERE "seenAt" <= ${LIVE_SINCE}`;
      for (const { userId } of rows) {
        // "Before" counts the dead rows too: they are what the person's
        // co-members last heard about, so dropping them is the change.
        await this.transition(
          userId,
          async (tx) => {
            await tx.$executeRaw`
              DELETE FROM "ChatPresence"
              WHERE "userId" = ${userId} AND "seenAt" <= ${LIVE_SINCE}`;
          },
          { beforeIncludesExpired: true },
        );
      }
    } catch (err) {
      this.logger.warn(`presence sweep failed: ${(err as Error).message}`);
    } finally {
      this.sweeping = false;
    }
  }

  /**
   * `GET /workspaces/:wid/chat/presence`: the workspace's members who are
   * not offline. Never a timestamp.
   */
  async snapshot(
    workspaceId: string,
  ): Promise<{ userId: number; state: PresenceState }[]> {
    const rows = await this.prisma.$queryRaw<
      { userId: number; state: PresenceAggregate }[]
    >`
      SELECT u.id AS "userId", ${aggregateCase()} AS state
      FROM "WorkspaceMember" wm
      JOIN "User" u ON u.id = wm."userId"
      JOIN "ChatPresence" p
        ON p."userId" = u.id AND p."seenAt" > ${LIVE_SINCE}
      WHERE wm."workspaceId" = ${workspaceId}
      GROUP BY u.id, u."presenceAway"`;
    return rows.flatMap((r) =>
      r.state === 'offline' ? [] : [{ userId: r.userId, state: r.state }],
    );
  }

  /** Which of these users are active right now (`@here`'s audience). */
  async activeAmong(userIds: number[]): Promise<Set<number>> {
    if (userIds.length === 0) return new Set();
    const rows = await this.prisma.$queryRaw<{ userId: number }[]>`
      SELECT u.id AS "userId"
      FROM "User" u
      JOIN "ChatPresence" p
        ON p."userId" = u.id AND p."seenAt" > ${LIVE_SINCE}
      WHERE u.id IN (${Prisma.join(userIds)}) AND NOT u."presenceAway"
      GROUP BY u.id
      HAVING bool_or(p.state = 'active')`;
    return new Set(rows.map((r) => r.userId));
  }

  /**
   * Run `write` under the user's lock and announce the aggregate if it
   * changed. The NOTIFY is inside the transaction, so it is sent at commit
   * and never for a write that rolled back.
   */
  private async transition(
    userId: number,
    write: (tx: Prisma.TransactionClient) => Promise<void>,
    opts: { beforeIncludesExpired?: boolean } = {},
  ): Promise<PresenceAggregate> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PRESENCE_LOCK_KEY}::int, ${userId}::int)`;
      const before = await aggregateOf(
        tx,
        userId,
        opts.beforeIncludesExpired === true,
      );
      await write(tx);
      const after = await aggregateOf(tx, userId);
      if (after !== before) {
        await tx.$executeRaw`SELECT pg_notify(${CHAT_NOTIFY_CHANNEL}, ${presencePayload(userId, after)})`;
      }
      return after;
    });
  }
}

/** The aggregate rule over live rows `p` of user `u`, grouped by user. */
function aggregateCase(): Prisma.Sql {
  return Prisma.sql`CASE
      WHEN count(p.*) = 0 THEN 'offline'
      WHEN u."presenceAway" THEN 'away'
      WHEN bool_or(p.state = 'active') THEN 'active'
      ELSE 'away' END`;
}

/** One person's state across their live connections. */
async function aggregateOf(
  tx: Prisma.TransactionClient,
  userId: number,
  includeExpired = false,
): Promise<PresenceAggregate> {
  const live = includeExpired
    ? Prisma.sql`true`
    : Prisma.sql`p."seenAt" > ${LIVE_SINCE}`;
  const rows = await tx.$queryRaw<{ state: PresenceAggregate }[]>`
    SELECT ${aggregateCase()} AS state
    FROM "User" u
    LEFT JOIN "ChatPresence" p
      ON p."userId" = u.id AND ${live}
    WHERE u.id = ${userId}
    GROUP BY u.id, u."presenceAway"`;
  return rows[0]?.state ?? 'offline';
}
