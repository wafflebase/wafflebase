import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type {
  FormDefinition,
  FormResponsesPage,
  FormStatus,
} from '@wafflebase/core/forms';
import { CombinedAuthGuard } from '../api-key/combined-auth.guard';
import { ApiKeyWriteScopeGuard } from '../api/v1/api-key-write-scope.guard';
import { WorkspaceScopeGuard } from '../api/v1/workspace-scope.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { FormService } from './form.service';

/**
 * Author routes for a `form` document (docs/design/forms/forms.md § REST):
 * status, the draft definition, publish, change the live form's settings
 * (open or close it, notify, time zone), link a response tab, read
 * responses. JWT or API key, workspace-scoped, write scope on the PUTs and
 * POSTs — the v1 stack.
 */
@Controller('api/v1/workspaces/:workspaceId/forms/:documentId')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
export class FormController {
  constructor(private readonly forms: FormService) {}

  @Get()
  async status(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
  ): Promise<FormStatus> {
    await this.forms.assertForm(documentId, workspaceId);
    return this.forms.status(documentId);
  }

  @Get('definition')
  definition(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
  ): Promise<FormDefinition> {
    return this.forms.getDefinition(workspaceId, documentId);
  }

  @Put('definition')
  replaceDefinition(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    // Typed `unknown` so the global ValidationPipe passes it through; the
    // service sanitizes it and answers 400 naming the bad path.
    @Body() body: unknown,
  ): Promise<FormDefinition> {
    return this.forms.putDefinition(workspaceId, documentId, body);
  }

  @Post('publish')
  @HttpCode(200)
  publish(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
  ): Promise<FormStatus> {
    return this.forms.publish(workspaceId, documentId);
  }

  @Put('live-settings')
  setLiveSettings(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    // Typed `unknown` so the global ValidationPipe passes it through; the
    // service checks `accepting`, `closedMessage`, `notify` and `timeZone`.
    @Body() body: unknown,
  ): Promise<FormStatus> {
    return this.forms.setLiveSettings(workspaceId, documentId, body);
  }

  /** The older route, an alias of `live-settings`. */
  @Put('accepting')
  setAccepting(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ): Promise<FormStatus> {
    return this.forms.setAccepting(workspaceId, documentId, body);
  }

  @Post('link')
  @HttpCode(200)
  link(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
    // Typed `unknown` so the global ValidationPipe passes it through; the
    // service checks the one field it reads.
    @Body() body: unknown,
  ): Promise<FormStatus> {
    const sheetId =
      typeof body === 'object' && body !== null
        ? (body as { sheetId?: unknown }).sheetId
        : undefined;
    return this.forms.link(
      workspaceId,
      documentId,
      Number(req.user.id),
      sheetId,
    );
  }

  @Get('responses')
  responses(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Query('offset') offset?: unknown,
    @Query('limit') limit?: unknown,
  ): Promise<FormResponsesPage> {
    return this.forms.responses(workspaceId, documentId, offset, limit);
  }
}
