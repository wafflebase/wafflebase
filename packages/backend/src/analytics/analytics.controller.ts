import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PrismaService } from '../database/prisma.service';
import { isDocumentManager } from '../document/document-access';
import { ShareLinkService } from '../share-link/share-link.service';
import { UserThrottlerGuard } from '../notification/user-throttler.guard';
import { WorkspaceService } from '../workspace/workspace.service';
import { AnalyticsProducerService } from './analytics-producer.service';
import { AnalyticsWarehouseService } from './analytics-warehouse.service';
import { coarseUserAgent } from './coarse-user-agent';
import {
  DocumentAnalytics,
  ViewEvent,
  ViewEventInput,
  VIEW_EVENT_TYPES,
  WorkspaceAnalytics,
} from './analytics.types';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { LIVE_DOCUMENT } from '../document/live-document';
import { resolveWindow } from './analytics-window';

interface IngestBody {
  shareToken: string;
  events: ViewEventInput[];
}

interface MemberIngestBody {
  documentId: string;
  events: ViewEventInput[];
}

/** Client-supplied fields of one validated event. */
interface ValidEvent {
  sessionId: string;
  visitorId: string;
  eventType: ViewEventInput['eventType'];
  target: string;
}

const MAX_EVENTS_PER_BATCH = 50;

/** Same budget as "Show which document I'm in": a settings toggle. */
const SETTING_THROTTLE = { default: { ttl: 60_000, limit: 60 } };
// Per member, not per IP: a tab beats once per 30 s, so this covers many open
// documents and fast navigation while capping forged views from one account.
const MEMBER_INGEST_THROTTLE = { default: { ttl: 60_000, limit: 120 } };

/**
 * Beacons are sent as text/plain — a CORS-safelisted content type — so
 * navigator.sendBeacon and keepalive fetch avoid a cross-origin preflight
 * that the beacon transport cannot perform. Parse the JSON payload here.
 */
function parseBeaconBody(rawBody: unknown): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody;
  } catch {
    throw new BadRequestException('invalid JSON body');
  }
  return parsed && typeof parsed === 'object'
    ? (parsed as Record<string, unknown>)
    : {};
}

/**
 * Validate a beacon's event batch — shared by the share-link and member
 * ingests. Client-supplied events are unvalidated JSON, so every field's
 * runtime shape is guarded: a malformed event answers 400, not 500.
 *
 * `visitorId` is required only where the client supplies it (share links);
 * the member ingest derives it from the session.
 */
function validateEvents(
  events: unknown,
  opts: { requireVisitorId: boolean },
): ValidEvent[] {
  if (!Array.isArray(events) || events.length === 0) {
    throw new BadRequestException('events are required');
  }
  if (events.length > MAX_EVENTS_PER_BATCH) {
    throw new BadRequestException('too many events in one batch');
  }
  return events.map((raw: unknown) => {
    if (!raw || typeof raw !== 'object') {
      throw new BadRequestException('invalid event');
    }
    const e = raw as Record<string, unknown>;
    if (
      !VIEW_EVENT_TYPES.includes(e.eventType as ViewEventInput['eventType'])
    ) {
      // Interpolate only a string: String() of a client object such as
      // `{ toString: null }` throws a TypeError, a 500 instead of this 400.
      throw new BadRequestException(
        typeof e.eventType === 'string'
          ? `invalid event type: ${e.eventType.slice(0, 32)}`
          : 'invalid event type',
      );
    }
    if (typeof e.sessionId !== 'string' || !e.sessionId) {
      throw new BadRequestException('sessionId is required');
    }
    if (
      opts.requireVisitorId &&
      (typeof e.visitorId !== 'string' || !e.visitorId)
    ) {
      throw new BadRequestException('sessionId and visitorId are required');
    }
    if (e.target != null && typeof e.target !== 'string') {
      throw new BadRequestException('invalid target');
    }
    return {
      sessionId: e.sessionId.slice(0, 64),
      visitorId:
        typeof e.visitorId === 'string' ? e.visitorId.slice(0, 64) : '',
      eventType: e.eventType as ViewEventInput['eventType'],
      target: ((e.target as string | undefined) ?? '').slice(0, 128),
    };
  });
}

function nowStarRocks(): string {
  // StarRocks DATETIME: 'YYYY-MM-DD HH:MM:SS' (UTC).
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

@Controller()
export class AnalyticsController {
  constructor(
    private readonly producer: AnalyticsProducerService,
    private readonly warehouse: AnalyticsWarehouseService,
    private readonly shareLink: ShareLinkService,
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
  ) {}

  @Post('internal/analytics/view-events')
  @UseGuards(OptionalJwtAuthGuard)
  async ingest(
    @Body() rawBody: IngestBody | string,
    @Req() req: Request,
  ): Promise<{ ok: true }> {
    const body = parseBeaconBody(rawBody);
    if (
      typeof body.shareToken !== 'string' ||
      body.shareToken.trim().length === 0
    ) {
      throw new BadRequestException(
        'shareToken must be a non-empty string and events are required',
      );
    }
    const events = validateEvents(body.events, { requireVisitorId: true });
    if (!this.producer.isEnabled()) {
      return { ok: true };
    }

    // Server-derived attribution: the client cannot claim a document, link,
    // role, or user — all come from the resolved share token / session.
    const link = await this.shareLink.findByToken(body.shareToken);
    const user = (req as unknown as { user?: { id: number } | null }).user;
    // A signed-in viewer who turned off "Record my document views" is
    // recorded like any anonymous viewer: no user id, the client visitor id.
    const settings = user
      ? await this.prisma.user.findUnique({
          where: { id: Number(user.id) },
          select: { analyticsRecordViews: true },
        })
      : null;
    // Fail closed: a token outliving its deleted account records no user id.
    const userId =
      user && settings?.analyticsRecordViews === true ? String(user.id) : '';
    const userAgent = coarseUserAgent(req.headers['user-agent']);
    const timestamp = nowStarRocks();

    const enriched: ViewEvent[] = events.map((e) => ({
      document_id: link.documentId,
      share_link_id: link.id,
      session_id: e.sessionId,
      visitor_id: e.visitorId,
      user_id: userId,
      role: link.role,
      event_type: e.eventType,
      target: e.target,
      doc_type: link.document.type,
      user_agent: userAgent,
      timestamp,
    }));

    this.producer.produce(enriched);
    return { ok: true };
  }

  /**
   * Member view ingest (`docs/design/workspace-analytics-tabs.md` § Member
   * view ingest): a signed-in member's open/heartbeat/close in the editor.
   *
   * Authenticated by the httpOnly session cookie, which both sendBeacon and
   * keepalive fetch with `credentials: 'include'` carry (the cookie is
   * SameSite=Lax and frontend + backend share a site); a beacon cannot set
   * an Authorization header, so a bearer-only client must use fetch.
   *
   * Everything but the session id, event type and target is server-derived:
   * the event is recorded with no share link, role `member`, no user id, and
   * a keyed pseudonym of the caller as visitor (`member-visitor-id.ts`), so
   * unique viewers count people without the row naming one. With no
   * JWT_SECRET to key it, nothing is recorded.
   */
  @Post('internal/analytics/member-view-events')
  @UseGuards(JwtAuthGuard, UserThrottlerGuard)
  @Throttle(MEMBER_INGEST_THROTTLE)
  async ingestMember(
    @Body() rawBody: MemberIngestBody | string,
    @Req() req: Request,
  ): Promise<{ ok: true }> {
    const body = parseBeaconBody(rawBody);
    if (typeof body.documentId !== 'string' || !body.documentId) {
      throw new BadRequestException(
        'documentId must be a non-empty string and events are required',
      );
    }
    const events = validateEvents(body.events, { requireVisitorId: false });
    if (!this.producer.isEnabled()) {
      return { ok: true };
    }

    const userId = Number((req as unknown as { user: { id: number } }).user.id);
    const doc = await this.prisma.document.findUnique({
      where: { id: body.documentId, ...LIVE_DOCUMENT },
      select: { id: true, type: true, workspaceId: true },
    });
    const membership = doc
      ? await this.prisma.workspaceMember.findUnique({
          where: {
            workspaceId_userId: { workspaceId: doc.workspaceId, userId },
          },
          select: { role: true },
        })
      : null;
    if (!doc || !membership) {
      throw new NotFoundException('Document not found');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { analyticsRecordViews: true },
    });
    // The client stops sending when the setting is off; this drops what a
    // stale tab still sends.
    if (!user?.analyticsRecordViews) {
      return { ok: true };
    }
    const visitorId = this.producer.memberVisitorId(userId);
    if (!visitorId) {
      return { ok: true };
    }

    const userAgent = coarseUserAgent(req.headers['user-agent']);
    const timestamp = nowStarRocks();
    const enriched: ViewEvent[] = events.map((e) => ({
      document_id: doc.id,
      share_link_id: '',
      session_id: e.sessionId,
      visitor_id: visitorId,
      user_id: '',
      role: 'member',
      event_type: e.eventType,
      target: e.target,
      doc_type: doc.type,
      user_agent: userAgent,
      timestamp,
    }));
    this.producer.produce(enriched);
    return { ok: true };
  }

  /** "Record my document views" (default on). */
  @Get('analytics/record-views')
  @UseGuards(JwtAuthGuard)
  async recordViews(@Req() req: Request): Promise<{ recordViews: boolean }> {
    const userId = Number((req as unknown as { user: { id: number } }).user.id);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { analyticsRecordViews: true },
    });
    return { recordViews: user?.analyticsRecordViews ?? true };
  }

  @Put('analytics/record-views')
  @UseGuards(JwtAuthGuard, UserThrottlerGuard)
  @Throttle(SETTING_THROTTLE)
  async setRecordViews(
    @Req() req: Request,
    @Body() body: { recordViews?: unknown },
  ): Promise<{ recordViews: boolean }> {
    if (typeof body?.recordViews !== 'boolean') {
      throw new BadRequestException('recordViews must be a boolean');
    }
    const userId = Number((req as unknown as { user: { id: number } }).user.id);
    // updateMany, not update: a token outliving its deleted account would
    // make update throw P2025, a 500, where the row is simply gone.
    const { count } = await this.prisma.user.updateMany({
      where: { id: userId },
      data: { analyticsRecordViews: body.recordViews },
    });
    if (count === 0) throw new NotFoundException('User not found');
    return { recordViews: body.recordViews };
  }

  /** Whether the analytics dashboards have a warehouse to read from. The
   * web app no longer calls it: Analytics always shows, and Overview reads
   * `enabled` from its own response (workspace-analytics-tabs.md). Kept for
   * a frontend older than the backend during a deploy, which still gates
   * its nav entry on it. */
  @Get('analytics/enabled')
  @UseGuards(JwtAuthGuard)
  analyticsEnabled(): { enabled: boolean } {
    return { enabled: this.warehouse.isEnabled() };
  }

  @Get('documents/:id/analytics')
  @UseGuards(JwtAuthGuard)
  async dashboard(
    @Param('id') documentId: string,
    @Req() req: Request,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
  ): Promise<DocumentAnalytics> {
    const userId = Number((req as unknown as { user: { id: number } }).user.id);
    const doc = await this.prisma.document.findUnique({
      where: { id: documentId, ...LIVE_DOCUMENT },
    });
    if (!doc) throw new NotFoundException('Document not found');
    const membership = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: doc.workspaceId, userId } },
    });
    if (!isDocumentManager(membership?.role, doc.authorID, userId)) {
      throw new ForbiddenException(
        'Only a document manager can view analytics',
      );
    }

    const [lo, hi] = resolveWindow(from, to);
    const result = await this.warehouse.getDocumentAnalytics(
      documentId,
      lo,
      hi,
    );

    // Postgres owns share-link metadata; StarRocks only stores share_link_id.
    // Label each row by role/creator/created-at (there is no `name` column).
    if (result.byShareLink.length > 0) {
      const links = await this.prisma.shareLink.findMany({
        where: { id: { in: result.byShareLink.map((r) => r.shareLinkId) } },
        select: {
          id: true,
          role: true,
          createdAt: true,
          creator: { select: { username: true } },
        },
      });
      const meta = new Map(links.map((l) => [l.id, l]));
      result.byShareLink = result.byShareLink.map((r) => {
        const m = meta.get(r.shareLinkId);
        return m
          ? {
              ...r,
              role: m.role,
              createdAt: m.createdAt.toISOString(),
              creator: m.creator?.username,
            }
          : r;
      });
    }
    return result;
  }

  @Get('workspaces/:workspaceId/analytics')
  @UseGuards(JwtAuthGuard)
  async workspaceDashboard(
    @Param('workspaceId') workspaceIdOrSlug: string,
    @Req() req: Request,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
  ): Promise<WorkspaceAnalytics> {
    const userId = Number((req as unknown as { user: { id: number } }).user.id);
    // Gate on plain workspace membership (any member sees workspace
    // analytics). A non-member gets the 404 an unknown workspace gets, like
    // the other Analytics tabs (workspace-insights.controller.ts).
    const workspaceId = await this.workspace.resolveId(workspaceIdOrSlug);
    const member = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { role: true },
    });
    if (!member) throw new NotFoundException('Workspace not found');

    // Postgres owns the doc set + titles; StarRocks only knows document_id.
    // Trashed documents drop out of the ranking with the rest of the
    // workspace's live surfaces (see live-document.ts).
    const docs = await this.prisma.document.findMany({
      where: { workspaceId, ...LIVE_DOCUMENT },
      select: { id: true, title: true, authorID: true },
    });
    const meta = new Map(docs.map((d) => [d.id, d]));
    const [lo, hi] = resolveWindow(from, to);
    const result = await this.warehouse.getWorkspaceAnalytics(
      docs.map((d) => d.id),
      lo,
      hi,
    );
    // Annotate each row with the *detail* endpoint's manager predicate so the
    // client only links into dashboards this caller is allowed to open.
    return {
      ...result,
      byDocument: result.byDocument.map((r) => {
        const d = meta.get(r.documentId);
        return {
          ...r,
          title: d?.title ?? r.documentId,
          canManage: isDocumentManager(
            member.role,
            d?.authorID ?? null,
            userId,
          ),
        };
      }),
    };
  }
}
