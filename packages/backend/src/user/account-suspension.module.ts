import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../database/prisma.module';
import { AccountSuspensionService } from './account-suspension.service';

/**
 * Its own module, importing only the audit log, so the chat and notification
 * streams can depend on it without closing a cycle through `UserModule`.
 */
@Module({
  imports: [PrismaModule, AuditModule],
  providers: [AccountSuspensionService],
  exports: [AccountSuspensionService],
})
export class AccountSuspensionModule {}
