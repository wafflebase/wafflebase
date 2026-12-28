import { Module } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { NotificationController } from './notification.controller';
import { NotificationBus } from './notification-bus';
import { NotificationHub } from './notification-hub';
import { NotificationService } from './notification.service';
import { PushModule } from '../push/push.module';
import { AccountSuspensionModule } from '../user/account-suspension.module';

/**
 * Deliberately does **not** import `WorkspaceModule`. `WorkspaceService`
 * calls into `NotificationService` when an invite is accepted, so depending
 * on it here would close a cycle; the one membership lookup this module needs
 * goes through Prisma directly. `PushModule` imports nothing back, so the
 * push fan-out after a row is written closes no cycle either.
 */
@Module({
  imports: [PushModule, AccountSuspensionModule],
  controllers: [NotificationController],
  providers: [
    NotificationService,
    NotificationHub,
    NotificationBus,
    PrismaService,
  ],
  exports: [NotificationService],
})
export class NotificationModule {}
