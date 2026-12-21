import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ContentReportService } from '../moderation/content-report.service';
import { TemplateService } from '../template/template.service';
import { AdminGuard } from './admin.guard';

/** What waits for an admin, by queue. */
export interface AdminSummary {
  /** Template submissions awaiting a decision (`/admin/templates`). */
  templateReviews: number;
  /** Open reports against gallery listings (`/admin/templates`). */
  templateReports: number;
  /** Open reports against chat messages and comments (`/admin/reports`). */
  contentReports: number;
}

@Controller('admin')
@UseGuards(JwtAuthGuard, AdminGuard)
export class AdminController {
  constructor(
    private readonly templates: TemplateService,
    private readonly reports: ContentReportService,
  ) {}

  /**
   * The counts behind the account menu's Admin group. Its own route rather
   * than fields on `GET /auth/me`, so the session check every page makes
   * stays free of queue queries.
   */
  @Get('summary')
  async summary(): Promise<AdminSummary> {
    const [gallery, contentReports] = await Promise.all([
      this.templates.countAwaitingAdmin(),
      this.reports.countOpen(),
    ]);
    return {
      templateReviews: gallery.reviews,
      templateReports: gallery.reports,
      contentReports,
    };
  }
}
