import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { AccountDeletionService } from '../user/account-deletion.service';
import { DeleteAccountDto } from '../user/account-deletion.dto';
import { clearSessionCookies } from './auth-cookies';
import { AuthenticatedRequest } from './auth.types';
import { JwtAuthGuard } from './jwt-auth.guard';

/**
 * The signed-in person's own account. Lives with auth, not with `src/user`,
 * because ending the session (the cookies, the guard) is auth's job and
 * `src/user` may not depend on it.
 *
 * `JwtAuthGuard` only: an API key acts for a workspace, never for the
 * account that minted it, so it cannot delete one.
 */
@Controller('users')
@UseGuards(JwtAuthGuard)
export class AccountController {
  constructor(private readonly accountDeletion: AccountDeletionService) {}

  /**
   * What deleting the account would do right now: the workspaces deleted
   * with it, the ones it leaves, and the ones that block it.
   */
  @Get('me/deletion')
  async deletionPreview(@Req() req: AuthenticatedRequest) {
    return this.accountDeletion.preview(Number(req.user.id));
  }

  /**
   * Delete the account. The body must carry the account's email address as
   * `confirmation`. Answers 204 with the session cookies expired; 400 on a
   * wrong confirmation; 409 with `blockingWorkspaces` while a workspace the
   * user solely owns has other members.
   */
  @Delete('me')
  @HttpCode(204)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async deleteMe(
    @Req() req: AuthenticatedRequest,
    @Body() body: DeleteAccountDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.accountDeletion.deleteAccount(
      Number(req.user.id),
      body.confirmation,
    );
    clearSessionCookies(res);
  }
}
