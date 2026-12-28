import { Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/**
 * One shared `PrismaService`. Each instance opens a connection pool of its
 * own, so a module that lists `PrismaService` in its `providers` costs
 * Postgres another pool per replica: import this module instead.
 */
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}
