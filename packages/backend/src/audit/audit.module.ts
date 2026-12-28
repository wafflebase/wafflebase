import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { PrismaModule } from '../database/prisma.module';
import { AuditContextInterceptor } from './audit-context';
import { AuditService } from './audit.service';

/**
 * Recording only, with no dependency beyond Prisma, so every domain module
 * can import it without a cycle. Reading lives in `AuditLogModule`, which
 * needs `WorkspaceModule`.
 */
@Module({
  imports: [PrismaModule],
  providers: [
    AuditService,
    { provide: APP_INTERCEPTOR, useClass: AuditContextInterceptor },
  ],
  exports: [AuditService],
})
export class AuditModule {}
