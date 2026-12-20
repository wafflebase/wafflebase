import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { Document as DocumentModel } from '@prisma/client';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { OptionalJwtAuthGuard } from 'src/auth/optional-jwt-auth.guard';
import { AuthenticatedRequest } from 'src/auth/auth.types';
import { Throttle } from '@nestjs/throttler';
import { UserThrottlerGuard } from 'src/notification/user-throttler.guard';
import {
  TemplateBrowsePage,
  TemplateListingView,
  TemplatePerformanceRow,
  TemplateReportView,
  TemplateService,
} from './template.service';
import {
  BrowseTemplatesDto,
  PublishTemplateDto,
  ReportTemplateDto,
  ResolveReportDto,
  ReviewTemplateDto,
  SubmitTemplateDto,
  UpdateTemplateDto,
  UseTemplateDto,
} from './template.dto';
import { TemplateReviewerGuard } from './template-reviewer.guard';
import {
  type WithThumbnail,
  withThumbnail,
} from 'src/document/document-thumbnail';

/**
 * The template gallery (docs/design/template-gallery.md).
 *
 * Guards are per-route rather than on the controller because `GET
 * /templates/:id` is deliberately **public**: an unlisted or public listing
 * must be readable by a logged-out visitor, which is what makes the landing
 * page work before sign-in. Every mutating route requires a session.
 */
@Controller()
export class TemplateController {
  constructor(private readonly templateService: TemplateService) {}

  /** Publish (or re-publish) a document as a template. Manager-gated. */
  @Post('documents/:id/template')
  @UseGuards(JwtAuthGuard)
  async publish(
    @Param('id') documentId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: PublishTemplateDto,
  ): Promise<TemplateListingView> {
    return this.templateService.publish(documentId, Number(req.user.id), body);
  }

  /** The listing attached to a document, or `null` — the Share dialog's tab. */
  @Get('documents/:id/template')
  @UseGuards(JwtAuthGuard)
  async findByDocument(
    @Param('id') documentId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<TemplateListingView | null> {
    return this.templateService.findByDocument(documentId, Number(req.user.id));
  }

  @Patch('templates/:id')
  @UseGuards(JwtAuthGuard)
  async update(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: UpdateTemplateDto,
  ): Promise<TemplateListingView> {
    return this.templateService.update(id, Number(req.user.id), body);
  }

  /** Unpublish. The listing and its preview link go; the document stays. */
  @Delete('templates/:id')
  @UseGuards(JwtAuthGuard)
  async unpublish(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ deleted: true }> {
    return this.templateService.unpublish(id, Number(req.user.id));
  }

  /**
   * Browse listings — the collection behind the workspace Templates tab, the
   * New-from-template picker, and (Phase 3) the public gallery.
   *
   * Optional auth for the same reason `GET /templates/:id` has it: the public
   * scope must serve a logged-out visitor, while `scope=workspace` needs the
   * caller's identity and is refused without it.
   *
   * Declared **before** `GET /templates/:id` so `/templates` is not swallowed
   * by the parameterized route.
   */
  @Get('templates')
  @UseGuards(OptionalJwtAuthGuard)
  async browse(
    @Query() query: BrowseTemplatesDto,
    @Req() req: Request & { user?: { id: number } },
  ): Promise<TemplateBrowsePage> {
    const userId = req.user ? Number(req.user.id) : undefined;
    return this.templateService.browse(query, userId);
  }

  /**
   * What `/t/:id` renders, signed in or not. The `previewToken` it returns is
   * what the read-only viewer mounts on.
   *
   * `OptionalJwtAuthGuard` rather than no guard at all: an anonymous visitor
   * must reach an unlisted or public listing, while a signed-in member must
   * additionally reach their own workspace's listings and be told whether they
   * can manage one.
   */
  @Get('templates/:id')
  @UseGuards(OptionalJwtAuthGuard)
  async find(
    @Param('id') id: string,
    @Req() req: Request & { user?: { id: number } },
  ): Promise<TemplateListingView> {
    const userId = req.user ? Number(req.user.id) : undefined;
    // The address and user agent feed only the listing's `viewCount` dedupe
    // and crawler filter; neither is stored.
    return this.templateService.findForViewer(id, userId, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  /**
   * Ask for the public tier. Manager-gated, and deliberately a separate verb
   * from `PATCH /templates/:id`: `visibility` is the effective tier and no
   * request body may write `public` to it.
   */
  @Post('templates/:id/submit')
  @UseGuards(JwtAuthGuard)
  async submit(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: SubmitTemplateDto,
  ): Promise<TemplateListingView> {
    return this.templateService.submit(id, Number(req.user.id), body);
  }

  /**
   * The review queue — pending submissions, with their preview tokens.
   *
   * Gated by both guards in order: `JwtAuthGuard` establishes who the caller
   * is, `TemplateReviewerGuard` whether they may review. Unlike `GET
   * /templates`, this one needs no ordering care — it sits under a different
   * first path segment, so `GET /templates/:id` cannot swallow it.
   */
  @Get('admin/templates/review')
  @UseGuards(JwtAuthGuard, TemplateReviewerGuard)
  async listForReview(): Promise<TemplateListingView[]> {
    return this.templateService.listForReview();
  }

  /** Approve, reject, or take down. Reviewer-allowlist gated. */
  @Post('templates/:id/review')
  @UseGuards(JwtAuthGuard, TemplateReviewerGuard)
  async review(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: ReviewTemplateDto,
  ): Promise<TemplateListingView> {
    return this.templateService.review(id, Number(req.user.id), body);
  }

  /**
   * Flag a listing for a reviewer. Authenticated so a report is attributable
   * and the one-per-reporter index can exist, and throttled on the *caller*
   * rather than their address — the whole point of the unique index is that
   * one person cannot bury a queue, and IP keying would let them.
   */
  @Post('templates/:id/report')
  @UseGuards(JwtAuthGuard, UserThrottlerGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async report(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: ReportTemplateDto,
  ): Promise<{ reported: true }> {
    return this.templateService.report(id, Number(req.user.id), body);
  }

  /**
   * The gallery funnel per public listing — views, uses, conversion — for the
   * Performance section of the review page. Reviewer-gated like the queue.
   */
  @Get('admin/templates/performance')
  @UseGuards(JwtAuthGuard, TemplateReviewerGuard)
  async listPerformance(): Promise<TemplatePerformanceRow[]> {
    return this.templateService.listPerformance();
  }

  /** Open reports, for the review queue. */
  @Get('admin/templates/reports')
  @UseGuards(JwtAuthGuard, TemplateReviewerGuard)
  async listReports(): Promise<TemplateReportView[]> {
    return this.templateService.listReports();
  }

  /** Close a report, whether or not the listing was touched. */
  @Post('admin/templates/reports/:reportId')
  @UseGuards(JwtAuthGuard, TemplateReviewerGuard)
  async resolveReport(
    @Param('reportId') reportId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: ResolveReportDto,
  ): Promise<{ resolved: true }> {
    return this.templateService.resolveReport(
      reportId,
      Number(req.user.id),
      body.outcome,
    );
  }

  /**
   * Start a new document from this template, in a workspace the caller owns.
   *
   * Throttled per user: a use is a document copy — a Yorkie read plus a write
   * plus any image re-hosting — and it also increments the counter the public
   * gallery ranks on. Neither should be reachable in a tight loop.
   */
  @Post('templates/:id/use')
  @UseGuards(JwtAuthGuard, UserThrottlerGuard)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  async use(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: UseTemplateDto,
  ): Promise<WithThumbnail<DocumentModel>> {
    // A use is a document copy, which carries the source's preview.
    return withThumbnail(
      await this.templateService.use(id, Number(req.user.id), body),
    );
  }
}
