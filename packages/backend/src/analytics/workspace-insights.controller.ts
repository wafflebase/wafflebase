import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PrismaService } from '../database/prisma.service';
import { LIVE_DOCUMENT } from '../document/live-document';
import { WorkspaceService } from '../workspace/workspace.service';
import { AnalyticsWarehouseService } from './analytics-warehouse.service';
import { resolveWindow } from './analytics-window';
import { WorkspaceInsightsService } from './workspace-insights.service';
import {
  WorkspaceContent,
  WorkspaceRealtime,
  WorkspaceSharing,
} from './workspace-insights.types';

/**
 * The Realtime, Content and Sharing tabs of workspace Analytics
 * (`docs/design/workspace-analytics-tabs.md`). Postgres only, so they work
 * without a warehouse. A workspace the caller cannot see answers 404, never
 * 403 — and Sharing, owner-only, answers the same 404 to other members.
 * Realtime's `shareViewersNow` alone reads the warehouse, and is null
 * without one.
 */
@Controller('workspaces/:workspaceId/analytics')
@UseGuards(JwtAuthGuard)
export class WorkspaceInsightsController {
  constructor(
    private readonly insights: WorkspaceInsightsService,
    private readonly workspace: WorkspaceService,
    private readonly prisma: PrismaService,
    private readonly warehouse: AnalyticsWarehouseService,
  ) {}

  @Get('realtime')
  async realtime(
    @Param('workspaceId') workspaceIdOrSlug: string,
    @Req() req: Request,
  ): Promise<WorkspaceRealtime> {
    const userId = userIdOf(req);
    const workspaceId = await this.visibleWorkspace(workspaceIdOrSlug, userId);
    return this.insights.realtime(workspaceId, userId, (id) =>
      this.liveShareViewers(id),
    );
  }

  @Get('content')
  async content(
    @Param('workspaceId') workspaceIdOrSlug: string,
    @Req() req: Request,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
  ): Promise<WorkspaceContent> {
    const workspaceId = await this.visibleWorkspace(
      workspaceIdOrSlug,
      userIdOf(req),
    );
    const [lo, hi] = resolveWindow(from, to);
    return this.insights.content(workspaceId, lo, hi);
  }

  @Get('sharing')
  async sharing(
    @Param('workspaceId') workspaceIdOrSlug: string,
    @Req() req: Request,
  ): Promise<WorkspaceSharing> {
    const workspaceId = await this.visibleWorkspace(
      workspaceIdOrSlug,
      userIdOf(req),
      'owner',
    );
    return this.insights.sharing(workspaceId);
  }

  /**
   * Share-link sessions open now across the workspace's live documents.
   * Only a document with a share link can have one, so the warehouse is
   * asked about those alone, not every document id on each poll.
   */
  private async liveShareViewers(workspaceId: string): Promise<number | null> {
    if (!this.warehouse.isEnabled()) return null;
    const docs = await this.prisma.document.findMany({
      where: { workspaceId, ...LIVE_DOCUMENT, shareLinks: { some: {} } },
      select: { id: true },
    });
    return this.warehouse.getLiveShareViewers(docs.map((d) => d.id));
  }

  /**
   * The resolved workspace id when the caller is a member (with `role`, when
   * given); otherwise the same 404 an unknown workspace gets.
   */
  private async visibleWorkspace(
    idOrSlug: string,
    userId: number,
    role?: 'owner',
  ): Promise<string> {
    const workspaceId = await this.workspace.resolveId(idOrSlug);
    const member = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { role: true },
    });
    if (!member || (role !== undefined && member.role !== role)) {
      throw new NotFoundException('Workspace not found');
    }
    return workspaceId;
  }
}

function userIdOf(req: Request): number {
  return Number((req as unknown as { user: { id: number } }).user.id);
}
