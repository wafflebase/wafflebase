import { Module } from '@nestjs/common';
import { UserService } from './user.service';
import { AccountDeletionService } from './account-deletion.service';
import { PrismaService } from 'src/database/prisma.service';
import { FileModule } from '../file/file.module';
import { WebhookEventModule } from '../webhook/webhook-event.module';
import { SampleModule } from '../sample/sample.module';

@Module({
  imports: [WebhookEventModule, FileModule, SampleModule],
  providers: [UserService, AccountDeletionService, PrismaService],
  exports: [UserService, AccountDeletionService],
})
export class UserModule {}
