import { Module } from '@nestjs/common';
import { PrismaModule } from '../database/prisma.module';
import { WorkspaceModule } from '../workspace/workspace.module';
import {
  AdminAuditLogController,
  AuditLogController,
} from './audit-log.controller';
import { AuditLogService } from './audit-log.service';
import { AuditRetentionService } from './audit-retention.service';

/** Reading, exporting and purging the audit log. `AuditModule` writes it. */
@Module({
  imports: [PrismaModule, WorkspaceModule],
  controllers: [AuditLogController, AdminAuditLogController],
  providers: [AuditLogService, AuditRetentionService],
})
export class AuditLogModule {}
