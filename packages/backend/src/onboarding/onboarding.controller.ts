import { Body, Controller, Get, Patch, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { OnboardingPatchDto } from './onboarding.dto';
import { OnboardingService } from './onboarding.service';
import type { OnboardingStateDto } from './onboarding.types';

/**
 * The signed-in person's first-run onboarding state
 * (docs/design/onboarding.md §4). Registered in `AuthModule`, beside the
 * other `users/me` routes.
 *
 * `JwtAuthGuard` only: the prompt and checklist belong to a person, not to
 * an API key acting for a workspace.
 */
@Controller('users/me/onboarding')
@UseGuards(JwtAuthGuard)
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get()
  async get(@Req() req: AuthenticatedRequest): Promise<OnboardingStateDto> {
    return this.onboarding.get(Number(req.user.id));
  }

  @Patch()
  async update(
    @Req() req: AuthenticatedRequest,
    @Body() body: OnboardingPatchDto,
  ): Promise<OnboardingStateDto> {
    return this.onboarding.update(Number(req.user.id), body);
  }
}
