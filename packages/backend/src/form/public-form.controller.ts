import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type {
  FormSlotCounts,
  FormSubmitResponse,
  PublicFormView,
} from '@wafflebase/core/forms';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { FormSubmitService, type OptionalUser } from './form-submit.service';

/**
 * Respondent routes (docs/design/forms/forms.md § Publishing). Anonymous
 * callers are allowed; a session, when present, is what a `members` form
 * checks. Everything is read from the published snapshot — respondents never
 * attach the form's Yorkie document.
 *
 * Rate: the global per-IP bucket applies to every route (the view and the
 * slot counts are cheap indexed reads), and `FormSubmitService` adds a
 * per-form, per-respondent limit on submit.
 */
@Controller('api/v1/public/forms/:publicId')
@UseGuards(OptionalJwtAuthGuard)
export class PublicFormController {
  constructor(private readonly submissions: FormSubmitService) {}

  @Get()
  view(
    @Param('publicId') publicId: string,
    @Req() req: Request & { user?: OptionalUser },
  ): Promise<PublicFormView> {
    return this.submissions.view(publicId, req.user);
  }

  /** Booking counts for capacity-limited slots dated `from`..`to`. */
  @Get('slots')
  slots(
    @Param('publicId') publicId: string,
    @Req() req: Request & { user?: OptionalUser },
    @Query('from') from: unknown,
    @Query('to') to: unknown,
  ): Promise<FormSlotCounts> {
    return this.submissions.slots(publicId, req.user, from, to, req.ip);
  }

  @Post('responses')
  @HttpCode(202)
  submit(
    @Param('publicId') publicId: string,
    @Req() req: Request & { user?: OptionalUser },
    // `unknown` so the global ValidationPipe passes it through untouched;
    // the service owns the shape checks and their status codes.
    @Body() body: unknown,
  ): Promise<FormSubmitResponse> {
    return this.submissions.submit(publicId, body, req.user, req.ip);
  }
}
