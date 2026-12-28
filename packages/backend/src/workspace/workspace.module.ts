import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { WorkspaceController } from './workspace.controller';
import { WorkspaceService } from './workspace.service';
import { PrismaModule } from '../database/prisma.module';
import { NotificationModule } from '../notification/notification.module';
import { WebhookEventModule } from '../webhook/webhook-event.module';
import { SampleModule } from '../sample/sample.module';
import { FileModule } from '../file/file.module';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    NotificationModule,
    WebhookEventModule,
    SampleModule,
    FileModule,
  ],
  controllers: [WorkspaceController],
  providers: [WorkspaceService],
  exports: [WorkspaceService],
})
export class WorkspaceModule {}
