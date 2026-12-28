import { Logger, Module, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModerationModule } from '../moderation/moderation.module';
import { TemplateModule } from '../template/template.module';
import { ADMIN_IDS_ENV, adminIdsFrom, RETIRED_ADMIN_ENVS } from './admin-ids';
import { AccountSuspensionModule } from '../user/account-suspension.module';
import { AdminAccountsController } from './admin-accounts.controller';
import { AdminController } from './admin.controller';

/**
 * The admin allowlist's own surface: the summary the account menu reads,
 * suspending accounts, and a boot-time warning for deployments still on the retired variables.
 * The queues themselves stay with the modules that own them.
 */
@Module({
  imports: [TemplateModule, ModerationModule, AccountSuspensionModule],
  controllers: [AdminController, AdminAccountsController],
})
export class AdminModule implements OnModuleInit {
  private readonly logger = new Logger(AdminModule.name);

  constructor(private readonly config: ConfigService) {}

  /**
   * The reviewer and moderator lists were removed, not aliased, so a
   * deployment that set only them now has no admins. Say so at boot rather
   * than leave the operator to discover it as a 403.
   */
  onModuleInit(): void {
    const retired = RETIRED_ADMIN_ENVS.filter(
      (key) => (this.config.get<string>(key) ?? '').trim() !== '',
    );
    if (retired.length === 0) return;
    const message =
      `${retired.join(', ')} no longer grant anything; ` +
      `set ${ADMIN_IDS_ENV} instead`;
    if (adminIdsFrom(this.config).size === 0) {
      this.logger.error(`${message}. Nobody can open /admin/* until you do.`);
    } else {
      this.logger.warn(`${message}, and remove the old variables.`);
    }
  }
}
