import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { FolderController } from './folder.controller';
import { FolderService } from './folder.service';
import { PrismaService } from '../database/prisma.service';
import { WorkspaceModule } from '../workspace/workspace.module';
import { AuthModule } from '../auth/auth.module';
import { WebhookEventModule } from '../webhook/webhook-event.module';

@Module({
  imports: [AuditModule, AuthModule, WorkspaceModule, WebhookEventModule],
  controllers: [FolderController],
  providers: [FolderService, PrismaService],
  exports: [FolderService],
})
export class FolderModule {}
