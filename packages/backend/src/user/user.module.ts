import { Module } from '@nestjs/common';
import { UserService } from './user.service';
import { AccountDeletionService } from './account-deletion.service';
import { PrismaService } from 'src/database/prisma.service';
import { AppleSignInService } from 'src/auth/apple-signin';
import { FileModule } from '../file/file.module';
import { WebhookEventModule } from '../webhook/webhook-event.module';

@Module({
  imports: [WebhookEventModule, FileModule],
  providers: [
    UserService,
    AccountDeletionService,
    AppleSignInService,
    PrismaService,
  ],
  exports: [UserService, AccountDeletionService],
})
export class UserModule {}
