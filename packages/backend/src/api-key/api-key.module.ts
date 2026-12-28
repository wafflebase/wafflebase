import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ApiKeyController } from './api-key.controller';
import { ApiKeyService } from './api-key.service';
import { ApiKeyStrategy } from './api-key.strategy';
import { PrismaService } from '../database/prisma.service';
import { WorkspaceModule } from '../workspace/workspace.module';

@Module({
  imports: [AuditModule, WorkspaceModule],
  controllers: [ApiKeyController],
  providers: [ApiKeyService, ApiKeyStrategy, PrismaService],
  exports: [ApiKeyService],
})
export class ApiKeyModule {}
