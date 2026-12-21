import { Module } from '@nestjs/common';
import { ChatModule } from '../chat/chat.module';
import { PrismaService } from '../database/prisma.service';
import { NotificationModule } from '../notification/notification.module';
import { ShareLinkModule } from '../share-link/share-link.module';
import { ContentReportService } from './content-report.service';
import {
  ModerationController,
  UserBlockController,
} from './moderation.controller';
import { UserBlockService } from './user-block.service';

/**
 * Report and Block (docs/design/report-and-block.md). Depends on chat for
 * resolving a reported message under the reporter's access and for removing
 * one; chat depends on nothing here — it enforces blocks through the plain
 * functions in `user-blocks.ts` — so the import runs one way.
 */
@Module({
  imports: [ChatModule, NotificationModule, ShareLinkModule],
  controllers: [ModerationController, UserBlockController],
  providers: [ContentReportService, UserBlockService, PrismaService],
  // The admin summary counts the open queue.
  exports: [ContentReportService],
})
export class ModerationModule {}
