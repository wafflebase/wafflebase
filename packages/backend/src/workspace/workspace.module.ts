import { Module } from '@nestjs/common';
import { WorkspaceController } from './workspace.controller';
import { WorkspaceService } from './workspace.service';
import { PrismaService } from '../database/prisma.service';
import { NotificationModule } from '../notification/notification.module';
import { WebhookEventModule } from '../webhook/webhook-event.module';
import { SampleModule } from '../sample/sample.module';
import { FileModule } from '../file/file.module';

@Module({
  imports: [NotificationModule, WebhookEventModule, SampleModule, FileModule],
  controllers: [WorkspaceController],
  providers: [WorkspaceService, PrismaService],
  exports: [WorkspaceService],
})
export class WorkspaceModule {}
