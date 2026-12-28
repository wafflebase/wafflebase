import {
  Controller,
  Get,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AdminGuard } from '../admin/admin.guard';
import { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { WorkspaceService } from '../workspace/workspace.service';
import {
  type AuditActor,
  AuditFilterDto,
  type AuditLogPage,
  ListAuditLogDto,
} from './audit-log.dto';
import { AuditLogService } from './audit-log.service';

/** Each export can read tens of thousands of rows. */
const EXPORT_THROTTLE = { default: { ttl: 60_000, limit: 10 } };

/**
 * A workspace's audit log, for its owners. A signed-in person only, never an
 * API key: a leaked key must not be able to read who the people here are.
 * Anyone else gets what `assertOwner` answers on the other owner-only
 * settings (invites, webhooks).
 */
@Controller('workspaces/:workspaceId/audit-log')
@UseGuards(JwtAuthGuard)
export class AuditLogController {
  constructor(
    private readonly log: AuditLogService,
    private readonly workspaces: WorkspaceService,
  ) {}

  @Get()
  async list(
    @Param('workspaceId') idOrSlug: string,
    @Req() req: AuthenticatedRequest,
    @Query() query: ListAuditLogDto,
  ): Promise<AuditLogPage> {
    return this.log.list(await this.owned(idOrSlug, req), query);
  }

  @Get('actors')
  async actors(
    @Param('workspaceId') idOrSlug: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<AuditActor[]> {
    return this.log.actors(await this.owned(idOrSlug, req));
  }

  @Get('export')
  @Throttle(EXPORT_THROTTLE)
  async export(
    @Param('workspaceId') idOrSlug: string,
    @Req() req: AuthenticatedRequest,
    @Query() filter: AuditFilterDto,
    @Res() res: Response,
  ): Promise<void> {
    await sendCsv(this.log, await this.owned(idOrSlug, req), filter, res);
  }

  private async owned(
    idOrSlug: string,
    req: AuthenticatedRequest,
  ): Promise<string> {
    const workspaceId = await this.workspaces.resolveId(idOrSlug);
    await this.workspaces.assertOwner(workspaceId, Number(req.user.id));
    return workspaceId;
  }
}

/**
 * The events that belong to no workspace: accounts, refused sign-ups, deleted
 * workspaces. Never a workspace's own log, which is its owners' to read.
 */
@Controller('admin/audit-log')
@UseGuards(JwtAuthGuard, AdminGuard)
export class AdminAuditLogController {
  constructor(private readonly log: AuditLogService) {}

  @Get()
  list(@Query() query: ListAuditLogDto): Promise<AuditLogPage> {
    return this.log.list(null, query);
  }

  @Get('export')
  @Throttle(EXPORT_THROTTLE)
  async export(
    @Query() filter: AuditFilterDto,
    @Res() res: Response,
  ): Promise<void> {
    await sendCsv(this.log, null, filter, res);
  }
}

async function sendCsv(
  log: AuditLogService,
  workspaceId: string | null,
  filter: AuditFilterDto,
  res: Response,
): Promise<void> {
  const truncated = await log.exceedsExport(workspaceId, filter);
  const day = new Date().toISOString().slice(0, 10);
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="audit-log-${day}.csv"`,
    'Cache-Control': 'no-store',
    // The page says so when the file is not the whole answer.
    'X-Audit-Log-Truncated': String(truncated),
  });
  // Added to what CORS already exposes, not in its place.
  res.append('Access-Control-Expose-Headers', 'X-Audit-Log-Truncated');
  try {
    await pipeline(Readable.from(log.exportCsv(workspaceId, filter)), res);
  } catch {
    // The status went out with the first batch, so all that is left is to
    // cut the connection, which `pipeline` has done: the client sees a
    // failed download, not a short file. The service logged a read failure;
    // a client that hung up needs no log.
  }
}
