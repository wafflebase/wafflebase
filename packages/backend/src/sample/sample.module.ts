import { Module } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { SampleSeedService } from './sample-seed.service';

/**
 * Sample documents for new workspaces. Depends only on Prisma and the global
 * `YorkieModule`, so `UserModule` and `WorkspaceModule` can import it without
 * the `DocumentModule` -> `AuthModule` -> `UserModule` cycle.
 */
@Module({
  providers: [SampleSeedService, PrismaService],
  exports: [SampleSeedService, PrismaService],
})
export class SampleModule {}
