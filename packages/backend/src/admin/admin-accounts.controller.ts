import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  AccountSuspensionService,
  type AdminAccount,
} from '../user/account-suspension.service';
import { AdminGuard } from './admin.guard';

/** Suspending and restoring accounts (`docs/design/oidc-login.md`). */
@Controller('admin/accounts')
@UseGuards(JwtAuthGuard, AdminGuard)
export class AdminAccountsController {
  constructor(private readonly accounts: AccountSuspensionService) {}

  /** `?q=` matches name or email; without it, the suspended accounts. */
  @Get()
  search(@Query('q') q: unknown): Promise<AdminAccount[]> {
    return this.accounts.search(typeof q === 'string' ? q : '');
  }

  @Post(':id/suspend')
  @HttpCode(200)
  suspend(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ): Promise<AdminAccount> {
    return this.accounts.suspend(id, Number(req.user.id));
  }

  @Post(':id/restore')
  @HttpCode(200)
  restore(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ): Promise<AdminAccount> {
    return this.accounts.restore(id, Number(req.user.id));
  }
}
