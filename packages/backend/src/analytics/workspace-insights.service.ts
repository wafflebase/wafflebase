import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LIVE_SINCE, tabRank } from '../chat/chat-presence.service';
import { PrismaService } from '../database/prisma.service';
import { LIVE_DOCUMENT } from '../document/live-document';
import {
  ShareViewersNowProvider,
  WorkspaceContent,
  WorkspaceRealtime,
  WorkspaceSharing,
} from './workspace-insights.types';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** Realtime's "recently edited" reaches back this far. */
export const RECENTLY_EDITED_MS = 30 * MINUTE_MS;
export const RECENTLY_EDITED_LIMIT = 20;
/** Content's "stale": not edited for at least this long. */
export const STALE_AFTER_MS = 90 * DAY_MS;
export const STALE_LIMIT = 20;
export const MOST_DISCUSSED_LIMIT = 10;
/** Sharing's "expiring soon" horizon. */
export const EXPIRING_SOON_MS = 7 * DAY_MS;
export const SHARING_LINKS_LIMIT = 100;

const DOC_SELECT = {
  id: true,
  type: true,
  title: true,
  folderId: true,
  updatedAt: true,
} as const satisfies Prisma.DocumentSelect;

/** One online co-member and the live document of this workspace they are on. */
interface PlacementRow {
  userId: number;
  id: string | null;
  type: string | null;
  title: string | null;
  folderId: string | null;
}

/**
 * The Postgres-backed Analytics tabs (`docs/design/workspace-analytics-tabs.md`).
 * Callers gate on membership; every method takes a resolved workspace id.
 */
/** Midnight UTC of the day `d` falls on. */
function utcDayStart(d: Date): Date {
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
  );
}

@Injectable()
export class WorkspaceInsightsService {
  private readonly logger = new Logger(WorkspaceInsightsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Who is where right now. Each other member (bots excluded) with a live
   * presence row is placed by the same tab ranking as `ChatPresenceService.location`, so a
   * person sits on at most one document — the one their profile card
   * shows. A person who hides their document, or whose top tab is off a
   * document, on another workspace's, or on a trashed one, is "elsewhere".
   */
  async realtime(
    workspaceId: string,
    viewerId: number,
    shareViewersNow?: ShareViewersNowProvider,
  ): Promise<WorkspaceRealtime> {
    const now = new Date();
    const [placements, recent, shareViewers] = await Promise.all([
      this.prisma.$queryRaw<PlacementRow[]>`
        WITH online AS (
          SELECT u.id AS "userId", u."presenceShowDocument" AS shows,
            (SELECT CASE
                WHEN d."workspaceId" = ${workspaceId} AND d."deletedAt" IS NULL
                THEN d.id END
              FROM "ChatPresence" p
              LEFT JOIN "Document" d ON d.id = p."documentId"
              WHERE p."userId" = u.id AND p."seenAt" > ${LIVE_SINCE}
              ORDER BY ${tabRank(Prisma.sql`${workspaceId}`)}
              LIMIT 1) AS "documentId"
          FROM "WorkspaceMember" wm
          JOIN "User" u ON u.id = wm."userId"
          WHERE wm."workspaceId" = ${workspaceId}
            AND wm."userId" <> ${viewerId}
            AND u.kind <> 'bot'
            AND EXISTS (
              SELECT 1 FROM "ChatPresence" p
              WHERE p."userId" = u.id AND p."seenAt" > ${LIVE_SINCE})
        )
        SELECT o."userId", d.id, d.type, d.title, d."folderId"
        FROM online o
        LEFT JOIN "Document" d ON o.shows AND d.id = o."documentId"`,
      this.prisma.document.findMany({
        where: {
          workspaceId,
          ...LIVE_DOCUMENT,
          updatedAt: { gte: new Date(now.getTime() - RECENTLY_EDITED_MS) },
        },
        select: DOC_SELECT,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        take: RECENTLY_EDITED_LIMIT,
      }),
      this.shareViewersNow(workspaceId, shareViewersNow),
    ]);

    const byDoc = new Map<string, WorkspaceRealtime['documents'][number]>();
    let elsewhere = 0;
    for (const row of placements) {
      if (row.id === null) {
        elsewhere += 1;
        continue;
      }
      let doc = byDoc.get(row.id);
      if (!doc) {
        doc = {
          id: row.id,
          type: row.type!,
          title: row.title!,
          folderId: row.folderId,
          userIds: [],
        };
        byDoc.set(row.id, doc);
      }
      doc.userIds.push(row.userId);
    }
    const documents = [...byDoc.values()];
    for (const d of documents) d.userIds.sort((a, b) => a - b);
    documents.sort(
      (a, b) =>
        b.userIds.length - a.userIds.length ||
        compare(a.title, b.title) ||
        compare(a.id, b.id),
    );

    return {
      generatedAt: now.toISOString(),
      othersOnline: placements.length,
      documents,
      othersElsewhere: elsewhere,
      recentlyEdited: recent.map((d) => ({
        id: d.id,
        type: d.type,
        title: d.title,
        folderId: d.folderId,
        updatedAt: d.updatedAt.toISOString(),
      })),
      shareViewersNow: shareViewers,
    };
  }

  /**
   * What the workspace holds and how it moves within the whole UTC days
   * `from` through `to` — the warehouse's window, so `to`'s own day ("today"
   * in the default range) counts. Live
   * documents only. `mostDiscussed` counts links posted in public channels
   * — archived ones included, since the discussion did happen in the
   * window — and never private channels or DMs, whose existence a member
   * outside them must not learn.
   */
  async content(
    workspaceId: string,
    from: Date,
    to: Date,
  ): Promise<WorkspaceContent> {
    const lo = utcDayStart(from);
    const hi = new Date(utcDayStart(to).getTime() + DAY_MS);
    const live = { workspaceId, ...LIVE_DOCUMENT };
    const staleBefore = new Date(Date.now() - STALE_AFTER_MS);
    const [
      totalDocuments,
      storage,
      byType,
      createdByDay,
      editedInRange,
      stale,
      mostDiscussed,
    ] = await Promise.all([
      this.prisma.document.count({ where: live }),
      this.prisma.document.aggregate({
        where: live,
        _sum: { fileSize: true },
      }),
      this.prisma.document.groupBy({
        by: ['type'],
        where: live,
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<{ date: string; value: number }[]>`
        SELECT to_char(date_trunc('day', d."createdAt"), 'YYYY-MM-DD') AS date,
          count(*)::int AS value
        FROM "Document" d
        WHERE d."workspaceId" = ${workspaceId} AND d."deletedAt" IS NULL
          AND d."createdAt" >= ${lo} AND d."createdAt" < ${hi}
        GROUP BY 1
        ORDER BY 1`,
      this.prisma.document.count({
        where: { ...live, updatedAt: { gte: lo, lt: hi } },
      }),
      this.prisma.document.findMany({
        where: { ...live, updatedAt: { lt: staleBefore } },
        select: DOC_SELECT,
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        take: STALE_LIMIT,
      }),
      this.prisma.$queryRaw<
        { id: string; type: string; title: string; mentions: number }[]
      >`
        SELECT d.id, d.type, d.title, count(*)::int AS mentions
        FROM "ChatDocumentRef" r
        JOIN "ChatMessage" m
          ON m.id = r."messageId" AND m."channelId" = r."channelId"
        JOIN "ChatChannel" c ON c.id = r."channelId"
        JOIN "Document" d ON d.id = r."documentId"
        WHERE c."workspaceId" = ${workspaceId}
          AND c.kind = 'public'
          AND m."deletedAt" IS NULL
          AND d."workspaceId" = ${workspaceId}
          AND d."deletedAt" IS NULL
          AND r."createdAt" >= ${lo} AND r."createdAt" < ${hi}
        GROUP BY d.id, d.type, d.title
        ORDER BY mentions DESC, d.title, d.id
        LIMIT ${MOST_DISCUSSED_LIMIT}`,
    ]);

    return {
      totalDocuments,
      storageBytes: storage._sum.fileSize ?? 0,
      byType: byType
        .map((t) => ({ type: t.type, count: t._count._all }))
        .sort((a, b) => b.count - a.count || compare(a.type, b.type)),
      createdByDay,
      createdInRange: createdByDay.reduce((sum, d) => sum + d.value, 0),
      editedInRange,
      stale: stale.map((d) => ({
        id: d.id,
        type: d.type,
        title: d.title,
        folderId: d.folderId,
        updatedAt: d.updatedAt.toISOString(),
      })),
      mostDiscussed,
    };
  }

  /**
   * The workspace's share links that still grant access: on a live
   * document and not expired. An expired link stays in the table but opens
   * nothing, so it is left out of every figure.
   */
  async sharing(workspaceId: string): Promise<WorkspaceSharing> {
    const now = new Date();
    const where = {
      document: { workspaceId, ...LIVE_DOCUMENT },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    } satisfies Prisma.ShareLinkWhereInput;
    const [byRole, neverExpiring, expiringSoon, links] = await Promise.all([
      this.prisma.shareLink.groupBy({
        by: ['role'],
        where,
        _count: { _all: true },
      }),
      this.prisma.shareLink.count({
        where: { ...where, expiresAt: null },
      }),
      this.prisma.shareLink.count({
        where: {
          ...where,
          expiresAt: {
            gt: now,
            lte: new Date(now.getTime() + EXPIRING_SOON_MS),
          },
        },
      }),
      this.prisma.shareLink.findMany({
        where,
        select: {
          id: true,
          role: true,
          createdAt: true,
          expiresAt: true,
          creator: { select: { username: true } },
          document: { select: { id: true, type: true, title: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: SHARING_LINKS_LIMIT,
      }),
    ]);

    const roles = byRole
      .map((r) => ({ role: r.role, count: r._count._all }))
      .sort((a, b) => b.count - a.count || compare(a.role, b.role));
    return {
      totalLinks: roles.reduce((sum, r) => sum + r.count, 0),
      byRole: roles,
      neverExpiring,
      expiringSoon,
      links: links.map((l) => ({
        id: l.id,
        role: l.role,
        createdAt: l.createdAt.toISOString(),
        expiresAt: l.expiresAt?.toISOString() ?? null,
        creator: l.creator?.username ?? null,
        document: l.document,
      })),
    };
  }

  /** Realtime must render without a warehouse: a failing provider is null. */
  private async shareViewersNow(
    workspaceId: string,
    provider?: ShareViewersNowProvider,
  ): Promise<number | null> {
    if (!provider) return null;
    try {
      return await provider(workspaceId);
    } catch (err) {
      this.logger.warn(
        `share viewers lookup failed: ${(err as Error).message}`,
      );
      return null;
    }
  }
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
