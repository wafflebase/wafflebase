import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { AccountDeletionService } from '../user/account-deletion.service';
import { DeleteAccountDto } from '../user/account-deletion.dto';
import { UserService } from '../user/user.service';
import { SetLocaleDto } from './account-locale.dto';
import { AppleSignInService, openAppleRefreshToken } from './apple-signin';
import { clearSessionCookies } from './auth-cookies';
import { AuthenticatedRequest } from './auth.types';
import { JwtAuthGuard } from './jwt-auth.guard';
import { appleAuthConfigured } from './oauth-providers';

/**
 * The signed-in person's own account. Lives with auth, not with `src/user`,
 * because ending the session (the cookies, the guard) is auth's job and
 * `src/user` may not depend on it.
 *
 * Withdrawing Sign in with Apple at Apple is auth's job for the same
 * reason: `AccountDeletionService` hands back the stored token and this
 * controller revokes it.
 *
 * `JwtAuthGuard` only: an API key acts for a workspace, never for the
 * account that minted it, so it cannot delete one.
 */
@Controller('users')
@UseGuards(JwtAuthGuard)
export class AccountController {
  private readonly logger = new Logger(AccountController.name);

  constructor(
    private readonly accountDeletion: AccountDeletionService,
    private readonly appleSignIn: AppleSignInService,
    private readonly users: UserService,
  ) {}

  /**
   * What deleting the account would do right now: the workspaces deleted
   * with it, the ones it leaves, and the ones that block it.
   */
  @Get('me/deletion')
  async deletionPreview(@Req() req: AuthenticatedRequest) {
    return this.accountDeletion.preview(Number(req.user.id));
  }

  /**
   * Save the UI language picked in Settings or the homepage footer (null
   * clears it back to the default, English).
   * `GET /auth/me` returns it, so a new browser starts in it, and pushes are
   * written in it. Answers 204; 400 on an unsupported value.
   */
  @Put('me/locale')
  @HttpCode(204)
  async setLocale(
    @Req() req: AuthenticatedRequest,
    @Body() body: SetLocaleDto,
  ): Promise<void> {
    await this.users.updateUser({
      where: { id: Number(req.user.id) },
      data: { locale: body.locale },
    });
  }

  /**
   * Delete the account. The body must carry the account's email address as
   * `confirmation`. Answers 204 with the session cookies expired; 400 on a
   * wrong confirmation; 409 with `blockingWorkspaces` while a workspace the
   * user solely owns has other members.
   *
   * A Sign in with Apple authorization is revoked at Apple once the rows
   * are gone, as Apple requires of apps offering it. Best-effort, like the
   * blob cleanup: the account is already deleted, so a failure is logged,
   * not reported.
   */
  @Delete('me')
  @HttpCode(204)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async deleteMe(
    @Req() req: AuthenticatedRequest,
    @Body() body: DeleteAccountDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const userId = Number(req.user.id);
    const { appleRefreshToken } = await this.accountDeletion.deleteAccount(
      userId,
      body.confirmation,
    );
    if (appleRefreshToken) {
      await this.revokeApple(userId, appleRefreshToken);
    }
    clearSessionCookies(res);
  }

  /** Withdraw the app's Sign in with Apple authorization; never throws. */
  private async revokeApple(userId: number, sealed: string): Promise<void> {
    if (!appleAuthConfigured()) {
      this.logger.warn(
        `Account ${userId} has an Apple refresh token but Sign in with ` +
          'Apple is not configured; it was not revoked at Apple',
      );
      return;
    }
    try {
      await this.appleSignIn.revoke(openAppleRefreshToken(sealed));
    } catch (err) {
      this.logger.warn(
        `Failed to revoke Sign in with Apple for account ${userId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}
