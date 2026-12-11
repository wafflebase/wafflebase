import {
  Body,
  Controller,
  Delete,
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
import { ShareTokenService } from './share-token.service';

/**
 * Mints and revokes the share extension's token from the signed-in app
 * (docs/design/ios-share-extension.md § How the token reaches the Keychain).
 * Session auth only: a token is never minted from another token or an API
 * key, so its authority always traces back to a live sign-in.
 */
@Controller('auth/share-tokens')
@UseGuards(JwtAuthGuard, UserThrottlerGuard)
// The shell mints at most once a page load, and only when its token is
// missing or a week old; this leaves room for that and none for a loop.
@Throttle({ default: { ttl: 60_000, limit: 20 } })
export class ShareTokenController {
  constructor(private readonly tokens: ShareTokenService) {}

  /** Revokes the caller's earlier tokens for this device. */
  @Post()
  mint(
    @Req() req: AuthenticatedRequest,
    @Body() body: MintShareTokenDto,
  ): Promise<{ token: string; expiresAt: string }> {
    return this.tokens.mint(Number(req.user.id), body.deviceId);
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
