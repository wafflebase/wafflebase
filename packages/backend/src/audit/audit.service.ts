import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { AuditAction } from './audit-actions';
import { currentAuditVia } from './audit-context';

/** Names what an event is about; the UI links and words it by this. */
export type AuditTargetType =
  | 'share_link'
  | 'api_key'
  | 'invite'
  | 'user'
  | 'document'
  | 'folder'
  | 'workspace'
  | 'webhook';

export interface AuditEntry {
  action: AuditAction;
  /** Null when no person did it. */
  actorUserId: number | null;
  /** Null for a server-wide event. */
  workspaceId: string | null;
  targetType: AuditTargetType;
  targetId: string | number | null;
  targetName?: string | null;
  /**
   * Facts about the change. Never a token, key value or secret. A person in
   * it is an id (`…UserId`), named when the log is read, so that deleting an
   * account leaves no copy of their name here.
   */
  metadata?: Record<string, unknown>;
}

/** Rows per `createMany`. */
const WRITE_CHUNK = 1000;

/** Person fields a row about a user may hold in its metadata. */
const PERSON_KEYS = ['name', 'username', 'email', 'photo'];

/**
 * The one writer of the audit log (docs/design/audit-log.md). Called from the
 * domain services, never from controllers: the web routes and `/api/v1` share
 * those services, so a new route is recorded without knowing about it.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Record one event.
   *
   * With `tx`, the row commits or rolls back with the change, and a failed
   * write throws so the change does not happen unrecorded. Without `tx`, the
   * change has already happened: this never throws, and a lost row is
   * reported at `error` with what it would have said.
   *
   * Pass a real transaction as `tx`, never the plain client: a throw could
   * then no longer undo the change.
   */
  async record(entry: AuditEntry, tx?: Prisma.TransactionClient) {
    await this.recordMany([entry], tx);
  }

  /** {@link record} for the events of one change, in one statement. */
  async recordMany(
    entries: AuditEntry[],
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    if (entries.length === 0) return;
    if (tx) return this.write(entries, tx);
    try {
      await this.write(entries, this.prisma);
    } catch (error) {
      for (const e of entries) {
        // Ids only: names and emails do not belong in the server log.
        this.logger.error(
          `audit row lost: action=${e.action} actor=${e.actorUserId} ` +
            `workspace=${e.workspaceId} target=${e.targetType}:${e.targetId}: ` +
            String(error),
        );
      }
    }
  }

  /**
   * A `member.*` event, naming the member as they are now. In the
   * membership's transaction, like {@link record} with `tx`.
   */
  async recordMember(
    tx: Prisma.TransactionClient,
    input: {
      action: Extract<AuditAction, `member.${string}`>;
      workspaceId: string;
      actorUserId: number | null;
      userId: number;
      metadata: Record<string, unknown>;
    },
  ): Promise<void> {
    const user = await tx.user.findUnique({
      where: { id: input.userId },
      select: { username: true, email: true, kind: true },
    });
    await this.record(
      {
        action: input.action,
        actorUserId: input.actorUserId,
        workspaceId: input.workspaceId,
        targetType: 'user',
        targetId: input.userId,
        targetName: user?.username,
        metadata: {
          ...input.metadata,
          // A bot's address is made up; that it is a bot is the fact.
          ...(user?.kind === 'bot' ? { bot: true } : { email: user?.email }),
        },
      },
      tx,
    );
  }

  private async write(
    entries: AuditEntry[],
    db: Prisma.TransactionClient,
  ): Promise<void> {
    const createdAt = new Date();
    const actorIds = [
      ...new Set(entries.map((e) => e.actorUserId).filter((id) => id !== null)),
    ];
    const actors = new Map(
      actorIds.length === 0
        ? []
        : (
            await db.user.findMany({
              where: { id: { in: actorIds } },
              select: { id: true, username: true, email: true },
            })
          ).map((u) => [u.id, u]),
    );
    const via = await viaColumns(db);
    const rows = entries.map((e): Prisma.AuditLogCreateManyInput => {
      const actor =
        e.actorUserId === null ? undefined : actors.get(e.actorUserId);
      return {
        createdAt,
        action: e.action,
        workspaceId: e.workspaceId,
        actorUserId: e.actorUserId,
        actorName: actor?.username ?? null,
        actorEmail: actor?.email ?? null,
        ...(e.actorUserId === null ? {} : via),
        targetType: e.targetType,
        targetId: e.targetId === null ? null : String(e.targetId),
        targetName: e.targetName ?? null,
        metadata: e.metadata as Prisma.InputJsonValue | undefined,
      };
    });
    for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
      await db.auditLog.createMany({ data: rows.slice(i, i + WRITE_CHUNK) });
    }
  }

  /**
   * Remove a deleted person's name and email from every row, keeping the
   * rows and their ids. Runs in the deletion's transaction, after the events
   * the deletion itself records.
   *
   * `deletedWorkspaceIds` are the workspaces that go with the account. A
   * first workspace is named after its owner ("Ada's Workspace"), so rows
   * about those lose the name too.
   */
  async scrubPerson(
    tx: Prisma.TransactionClient,
    person: { id: number; email: string },
    deletedWorkspaceIds: string[] = [],
  ): Promise<void> {
    await tx.auditLog.updateMany({
      where: { actorUserId: person.id },
      data: { actorName: null, actorEmail: null },
    });
    if (deletedWorkspaceIds.length > 0) {
      await tx.auditLog.updateMany({
        where: {
          targetType: 'workspace',
          targetId: { in: deletedWorkspaceIds },
        },
        data: { targetName: null, metadata: Prisma.DbNull },
      });
    }
    await tx.$executeRaw`
      UPDATE "AuditLog"
      SET "targetName" = NULL,
          "metadata" = "metadata" - ${PERSON_KEYS}::text[]
      WHERE "targetType" = 'user' AND "targetId" = ${String(person.id)}`;
    // A refused sign-up has no account to match by id, only the address it
    // was refused under. Such rows are few and carry no workspace, so
    // reading their text is cheap. What else they say (which rule refused)
    // is not worth keeping a person's address for.
    await tx.$executeRaw`
      UPDATE "AuditLog"
      SET "targetId" = NULL, "targetName" = NULL, "metadata" = NULL
      WHERE "workspaceId" IS NULL
        AND "action" = 'signup.refused'
        AND strpos(
          lower(concat_ws(' ', "targetId", "targetName", "metadata"::text)),
          ${person.email.toLowerCase()}
        ) > 0`;
  }
}

async function viaColumns(db: Prisma.TransactionClient) {
  const via = currentAuditVia();
  switch (via?.via) {
    case undefined:
      return {};
    case 'session':
      return { via: 'session' };
    case 'oauth':
      return { via: 'oauth', viaId: via.clientId, viaName: via.clientName };
    case 'api_key': {
      const key = await db.apiKey.findUnique({
        where: { id: via.apiKeyId },
        select: { name: true, prefix: true },
      });
      return {
        via: 'api_key',
        viaId: via.apiKeyId,
        // The label the settings page shows; the prefix is not the secret.
        viaName: key ? `${key.name} (${key.prefix}…)` : null,
      };
    }
  }
}
