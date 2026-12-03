import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UserThrottlerGuard } from '../notification/user-throttler.guard';
import { ContentReportService } from './content-report.service';
import {
  ContentReportView,
  ListReportsQueryDto,
  ReportContentDto,
  ResolveContentReportDto,
} from './moderation.dto';
import { ModeratorGuard } from './moderator.guard';
import { UserBlockService, UserBlockView } from './user-block.service';

/**
 * Reports are per user, not per address (`UserThrottlerGuard`): the unique
 * index bounds rows per reporter and item, and this bounds how fast one
 * account can file them. Ten a minute is far past a person flagging a thread.
 */
const REPORT_THROTTLE = { default: { ttl: 60_000, limit: 10 } };
const BLOCK_THROTTLE = { default: { ttl: 60_000, limit: 30 } };

/**
 * Report and Block (docs/design/report-and-block.md). Reports of chat
 * messages go through the workspace route, which chat's access rules scope;
 * reports of comments may also go through the document route, because the
 * comment UI is mounted in editors that know their document and not always
 * their workspace.
 */
@Controller()
@UseGuards(JwtAuthGuard)
export class ModerationController {
  constructor(private readonly reports: ContentReportService) {}

  @Post('workspaces/:workspaceId/reports')
  @UseGuards(UserThrottlerGuard)
  @Throttle(REPORT_THROTTLE)
  report(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: ReportContentDto,
  ): Promise<{ id: string; status: string }> {
    return this.reports.report(Number(req.user.id), workspaceId, body);
  }

  @Post('documents/:documentId/reports')
  @UseGuards(UserThrottlerGuard)
  @Throttle(REPORT_THROTTLE)
  reportComment(
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: ReportContentDto,
  ): Promise<{ id: string; status: string }> {
    return this.reports.reportComment(Number(req.user.id), documentId, body);
  }

  /** The comments the caller reported in this document, to hide them. */
  @Get('documents/:documentId/reports/mine')
  mine(
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ targets: Array<{ targetType: string; targetId: string }> }> {
    return this.reports.mine(Number(req.user.id), documentId);
  }

  /** The moderators' queue. */
  @Get('admin/reports')
  @UseGuards(ModeratorGuard)
  list(@Query() query: ListReportsQueryDto): Promise<ContentReportView[]> {
    return this.reports.list(query.status);
  }

  @Post('admin/reports/:reportId')
  @UseGuards(ModeratorGuard)
  resolve(
    @Param('reportId') reportId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: ResolveContentReportDto,
  ): Promise<{ resolved: true }> {
    return this.reports.resolve(
      reportId,
      Number(req.user.id),
      body.outcome,
      body.note,
      body.removeContent,
    );
  }
}

/** The caller's block list, managed in account Settings. */
@Controller('users/me/blocks')
@UseGuards(JwtAuthGuard)
export class UserBlockController {
  constructor(private readonly blocks: UserBlockService) {}

  @Get()
  list(@Req() req: AuthenticatedRequest): Promise<{ blocks: UserBlockView[] }> {
    return this.blocks.list(Number(req.user.id));
  }

  @Put(':userId')
  @HttpCode(204)
  @UseGuards(UserThrottlerGuard)
  @Throttle(BLOCK_THROTTLE)
  async block(
    @Param('userId', ParseIntPipe) userId: number,
    @Req() req: AuthenticatedRequest,
  ): Promise<void> {
    await this.blocks.block(Number(req.user.id), userId);
  }

  @Delete(':userId')
  @HttpCode(204)
  @UseGuards(UserThrottlerGuard)
  @Throttle(BLOCK_THROTTLE)
  async unblock(
    @Param('userId', ParseIntPipe) userId: number,
    @Req() req: AuthenticatedRequest,
  ): Promise<void> {
    await this.blocks.unblock(Number(req.user.id), userId);
  }
}
