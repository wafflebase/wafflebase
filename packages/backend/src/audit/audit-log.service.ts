import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { AuditLog, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { expandActionFilter } from './audit-actions';
import { CSV_BYTE_ORDER_MARK, csvLine } from './audit-csv';
import {
  AUDIT_PAGE_SIZE,
  type AuditActor,
  type AuditEventView,
  type AuditFilterDto,
  type AuditLogPage,
  type ListAuditLogDto,
  MAX_AUDIT_EXPORT_ROWS,
} from './audit-log.dto';

/** Rows read per query while exporting. */
const EXPORT_BATCH = 1000;

/**
 * The newest first. `id` breaks ties, which are common: a bulk trash writes
 * all its rows at one instant.
 */
const NEWEST_FIRST = [
  { createdAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.AuditLogOrderByWithRelationInput[];

type Position = Pick<AuditLog, 'createdAt' | 'id'>;

const CSV_COLUMNS = [
  'time',
  'action',
  'actor_id',
  'actor_name',
  'actor_email',
  'via',
  'via_id',
  'via_name',
  'target_type',
  'target_id',
  'target_name',
  'details',
];

/**
 * Reads the audit log. Authorization is the controllers' job; `workspaceId`
 * null means the server-wide events, not every workspace's.
 */
@Injectable()
export class AuditLogService {
  private readonly logger = new Logger(AuditLogService.name);

  constructor(private readonly prisma: PrismaService) {}

  async list(
    workspaceId: string | null,
    query: ListAuditLogDto,
  ): Promise<AuditLogPage> {
    const limit = query.limit ?? AUDIT_PAGE_SIZE;
    const rows = await this.page(
      auditWhere(workspaceId, query),
      query.cursor ? decodeCursor(query.cursor) : null,
      limit + 1,
    );
    const more = rows.length > limit;
    const page = more ? rows.slice(0, limit) : rows;
    const owners = await this.ownerNames(page);
    return {
      events: page.map((row) => toView(row, owners)),
      nextCursor: more ? encodeCursor(page[page.length - 1]) : null,
    };
  }

  /** Everybody the log has an event by, named as they are called now. */
  async actors(workspaceId: string | null): Promise<AuditActor[]> {
    const groups = await this.prisma.auditLog.groupBy({
      by: ['actorUserId'],
      where: { workspaceId, actorUserId: { not: null } },
    });
    const ids = groups.map((g) => g.actorUserId).filter((id) => id !== null);
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, username: true, email: true },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    return ids
      .map((id) => ({
        id,
        name: byId.get(id)?.username ?? null,
        email: byId.get(id)?.email ?? null,
      }))
      .sort((a, b) =>
        a.name && b.name
          ? a.name.localeCompare(b.name)
          : Number(!a.name) - Number(!b.name) || a.id - b.id,
      );
  }

  /** Whether an export with this filter would leave rows out. */
  async exceedsExport(
    workspaceId: string | null,
    filter: AuditFilterDto,
  ): Promise<boolean> {
    const beyond = await this.prisma.auditLog.findMany({
      where: auditWhere(workspaceId, filter),
      orderBy: NEWEST_FIRST,
      skip: MAX_AUDIT_EXPORT_ROWS,
      take: 1,
      select: { id: true },
    });
    return beyond.length > 0;
  }

  /**
   * The matching rows as CSV text, newest first, a batch at a time, so an
   * export holds one batch in memory whatever its size. Stops at
   * {@link MAX_AUDIT_EXPORT_ROWS}.
   */
  async *exportCsv(
    workspaceId: string | null,
    filter: AuditFilterDto,
  ): AsyncGenerator<string> {
    const where = auditWhere(workspaceId, filter);
    yield CSV_BYTE_ORDER_MARK + csvLine(CSV_COLUMNS);
    let after: Position | null = null;
    for (let left = MAX_AUDIT_EXPORT_ROWS; left > 0; ) {
      const take = Math.min(EXPORT_BATCH, left);
      let rows: AuditLog[];
      try {
        rows = await this.page(where, after, take);
      } catch (error) {
        this.logger.error(`audit export failed midway: ${String(error)}`);
        throw error;
      }
      if (rows.length === 0) return;
      yield rows.map(csvRow).join('');
      if (rows.length < take) return;
      after = rows[rows.length - 1];
      left -= rows.length;
    }
  }

  private page(
    where: Prisma.AuditLogWhereInput,
    after: Position | null,
    take: number,
  ): Promise<AuditLog[]> {
    return this.prisma.auditLog.findMany({
      where: after
        ? {
            AND: [
              where,
              // The first half alone bounds the index range; the second
              // drops the rest of the boundary instant.
              { createdAt: { lte: after.createdAt } },
              {
                OR: [
                  { createdAt: { lt: after.createdAt } },
                  { id: { lt: after.id } },
                ],
              },
            ],
          }
        : where,
      orderBy: NEWEST_FIRST,
      take,
    });
  }

  private ownerNames(rows: AuditLog[]): Promise<Map<number, string>> {
    return this.userNames(
      rows.map(ownerIdOf).filter((id): id is number => id !== null),
    );
  }

  private async userNames(ids: number[]): Promise<Map<number, string>> {
    if (ids.length === 0) return new Map();
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, username: true },
    });
    return new Map(users.map((u) => [u.id, u.username]));
  }
}

function auditWhere(
  workspaceId: string | null,
  filter: AuditFilterDto,
): Prisma.AuditLogWhereInput {
  const where: Prisma.AuditLogWhereInput = { workspaceId };
  if (filter.action) where.action = { in: expandActionFilter(filter.action) };
  if (filter.actorId !== undefined) where.actorUserId = filter.actorId;
  if (filter.from || filter.to) {
    where.createdAt = {
      ...(filter.from ? { gte: new Date(filter.from) } : {}),
      ...(filter.to ? { lt: new Date(filter.to) } : {}),
    };
  }
  return where;
}

function encodeCursor(row: Position): string {
  return `${row.createdAt.toISOString()}_${row.id}`;
}

function decodeCursor(cursor: string): Position {
  const [time, id] = cursor.split('_', 2);
  const createdAt = new Date(time);
  if (!id || Number.isNaN(createdAt.getTime())) {
    throw new BadRequestException('Invalid cursor');
  }
  return { createdAt, id };
}

function metadataOf(row: AuditLog): Record<string, unknown> | null {
  return row.metadata as Record<string, unknown> | null;
}

function ownerIdOf(row: AuditLog): number | null {
  const id = metadataOf(row)?.ownerUserId;
  return typeof id === 'number' ? id : null;
}

function toView(row: AuditLog, owners: Map<number, string>): AuditEventView {
  const ownerId = ownerIdOf(row);
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    action: row.action,
    actor:
      row.actorUserId === null
        ? null
        : { id: row.actorUserId, name: row.actorName, email: row.actorEmail },
    via: row.via === null ? null : { type: row.via, name: row.viaName },
    target: { type: row.targetType, id: row.targetId, name: row.targetName },
    ownerName: ownerId === null ? null : (owners.get(ownerId) ?? null),
    metadata: metadataOf(row),
  };
}

function csvRow(row: AuditLog): string {
  return csvLine([
    row.createdAt.toISOString(),
    row.action,
    row.actorUserId,
    row.actorName,
    row.actorEmail,
    row.via,
    row.viaId,
    row.viaName,
    row.targetType,
    row.targetId,
    row.targetName,
    row.metadata,
  ]);
}
