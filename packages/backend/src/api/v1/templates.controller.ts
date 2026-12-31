import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { AuthenticatedRequest } from '../../auth/auth.types';
import { UserThrottlerGuard } from '../../notification/user-throttler.guard';
import { TemplateService } from '../../template/template.service';
import { withThumbnail } from '../../document/document-thumbnail';
import { ApiV1BrowseTemplatesDto, ApiV1UseTemplateDto } from './templates.dto';

/** The bound the web `POST /templates/:id/use` carries. */
const USE_THROTTLE = { default: { ttl: 60_000, limit: 20 } };

/**
 * The template gallery for API keys and the MCP connector
 * (docs/design/template-gallery.md): browse the templates this workspace may
 * start from, and start a document from one.
 *
 * Both delegate to `TemplateService` — the same visibility rules as the web
 * gallery. Browsing is a query constraint there (`unlisted` listings appear in
 * no collection); using reads authority from the listing's visibility and
 * write authority from membership of the destination, which on this surface
 * is always the route's workspace. A use is further bounded by the
 * credential's workspace (`readerWorkspaceId`): another workspace's template
 * must be public or unlisted. A template the caller may not see is 404.
 *
 * Both also say whether the template is `fillable`: whether the document it
 * starts has fields (`fields.controller.ts`).
 */
@Controller('api/v1/workspaces/:workspaceId/templates')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
export class ApiV1TemplatesController {
  constructor(private readonly templateService: TemplateService) {}

  @Get()
  async list(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Query() query: ApiV1BrowseTemplatesDto,
  ) {
    const page = await this.templateService.browse(
      { ...query, scope: query.scope ?? 'workspace', workspaceId },
      Number(req.user.id),
    );
    const fillable = await this.templateService.fillableIds(
      page.items.map((item) => item.id),
    );
    return {
      ...page,
      items: page.items.map((item) => ({
        ...item,
        fillable: fillable.has(item.id),
      })),
    };
  }

  /**
   * Copy the template into this workspace as a new document authored by the
   * caller. Throttled per user like the web route: a use is a document copy
   * and bumps the counter the public gallery ranks on.
   */
  @Post(':templateId/use')
  @UseGuards(UserThrottlerGuard)
  @Throttle(USE_THROTTLE)
  async use(
    @Param('workspaceId') workspaceId: string,
    @Param('templateId') templateId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: ApiV1UseTemplateDto,
  ) {
    const doc = withThumbnail(
      await this.templateService.use(
        templateId,
        Number(req.user.id),
        { workspaceId, folderId: body.folderId },
        // The route's workspace is the credential's (WorkspaceScopeGuard), and
        // bounds which listings it may read — not the user's memberships.
        { readerWorkspaceId: workspaceId },
      ),
    );
    const fillable = await this.templateService.fillableIds([templateId]);
    return { ...doc, fillable: fillable.has(templateId) };
  }
}
