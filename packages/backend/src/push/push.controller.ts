import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UserThrottlerGuard } from '../notification/user-throttler.guard';
import { DEVICE_TOKEN_PATTERN, RegisterPushDeviceDto } from './push.dto';
import { PushService } from './push.service';

/**
 * The signed-in app's device registration. Session (cookie) auth only: an API
 * key acts for a script, and a script has no phone to push to.
 */
@Controller('push/devices')
@UseGuards(JwtAuthGuard, UserThrottlerGuard)
// The app registers once per page load; this leaves ample room for that and
// none for a loop.
@Throttle({ default: { ttl: 60_000, limit: 30 } })
export class PushController {
  constructor(private readonly service: PushService) {}

  /** Idempotent: registering the same token again only refreshes it. */
  @Post()
  @HttpCode(204)
  async register(
    @Req() req: AuthenticatedRequest,
    @Body() body: RegisterPushDeviceDto,
  ): Promise<void> {
    await this.service.register(Number(req.user.id), body);
  }

  /** Idempotent: an unknown token, or somebody else's, is a no-op. */
  @Delete(':token')
  @HttpCode(204)
  async unregister(
    @Req() req: AuthenticatedRequest,
    @Param('token') token: string,
  ): Promise<void> {
    if (!DEVICE_TOKEN_PATTERN.test(token)) {
      throw new BadRequestException('token must be lowercase hex');
    }
    await this.service.unregister(Number(req.user.id), token);
  }
}
