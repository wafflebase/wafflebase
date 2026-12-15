import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UserThrottlerGuard } from '../notification/user-throttler.guard';
import { MintShareTokenDto } from './share.dto';
import { assertNotReviewAccount } from '../auth/review-login';
import { ShareTokenService, ShareTokenSummary } from './share-token.service';

/**
 * Mints, lists and revokes the share extension's tokens from the signed-in
 * app (docs/design/ios-share-extension.md § How the token reaches the
 * Keychain).
 * Session auth only: a token is never minted from another token or an API
 * key, so its authority always traces back to a live sign-in.
 */
@Controller('auth/share-tokens')
@UseGuards(JwtAuthGuard, UserThrottlerGuard)
// One budget for every route here. The shell mints at most once per full
// page load, one at a time; this leaves room for that plus listing and
// revoking, and none for a loop.
@Throttle({ default: { ttl: 60_000, limit: 20 } })
export class ShareTokenController {
  constructor(private readonly tokens: ShareTokenService) {}

  /** Revokes the caller's earlier tokens for this device. */
  @Post()
  mint(
    @Req() req: AuthenticatedRequest,
    @Body() body: MintShareTokenDto,
  ): Promise<{ token: string; expiresAt: string }> {
    assertNotReviewAccount(req.user, 'share tokens');
    return this.tokens.mint(Number(req.user.id), body.deviceId);
  }

  /** The caller's live tokens across devices. Never the hash. */
  @Get()
  list(@Req() req: AuthenticatedRequest): Promise<ShareTokenSummary[]> {
    return this.tokens.list(Number(req.user.id));
  }

  /**
   * Revokes every live token of the caller, on every device: the way out
   * when the device id is not in this browser. Idempotent.
   */
  @Delete()
  @HttpCode(204)
  async revokeAll(@Req() req: AuthenticatedRequest): Promise<void> {
    await this.tokens.revokeAll(Number(req.user.id));
  }

  /** On sign-out. Idempotent: a device with no live token is a no-op. */
  @Delete(':deviceId')
  @HttpCode(204)
  async revoke(
    @Req() req: AuthenticatedRequest,
    @Param('deviceId', new ParseUUIDPipe()) deviceId: string,
  ): Promise<void> {
    await this.tokens.revoke(Number(req.user.id), deviceId);
  }
}
