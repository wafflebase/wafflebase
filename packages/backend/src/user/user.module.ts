import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { UserService } from './user.service';
import { AccountDeletionService } from './account-deletion.service';
import { PrismaModule } from 'src/database/prisma.module';
import { FileModule } from '../file/file.module';
import { WebhookEventModule } from '../webhook/webhook-event.module';
import { SampleModule } from '../sample/sample.module';
import { signUpPolicy } from './sign-up-policy';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    WebhookEventModule,
    FileModule,
    SampleModule,
  ],
  providers: [UserService, AccountDeletionService],
  exports: [UserService, AccountDeletionService],
})
export class UserModule {
  /** An unreadable sign-up setting stops the boot (`signUpPolicy`). */
  constructor() {
    signUpPolicy();
  }
}
