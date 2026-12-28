import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { auditRetentionDays } from './audit-config';

const PURGE_INTERVAL_MS = 60 * 60 * 1000;
/** Small enough that no delete holds its locks for long. */
export const PURGE_BATCH = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Hourly purge of rows past `AUDIT_LOG_RETENTION_DAYS`, like
 * `OAuthPruneService`. Safe on several replicas at once: each deletes by id,
 * and a row already gone is not an error.
 */
@Injectable()
export class AuditRetentionService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(AuditRetentionService.name);
  private readonly days = auditRetentionDays(process.env);
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test') return;
    const run = () =>
      void this.purge().catch((error: unknown) =>
        this.logger.warn(`audit log purge failed: ${String(error)}`),
      );
    // At boot too: a server restarted daily would otherwise rarely reach the
    // first tick.
    run();
    this.timer = setInterval(run, PURGE_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async purge(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.days * DAY_MS);
    let purged = 0;
    for (;;) {
      const rows = await this.prisma.auditLog.findMany({
        where: { createdAt: { lt: cutoff } },
        orderBy: { createdAt: 'asc' },
        take: PURGE_BATCH,
        select: { id: true },
      });
      if (rows.length === 0) break;
      const { count } = await this.prisma.auditLog.deleteMany({
        where: { id: { in: rows.map((r) => r.id) } },
      });
      purged += count;
      if (rows.length < PURGE_BATCH) break;
    }
    if (purged > 0) this.logger.log(`purged ${purged} audit log rows`);
    return purged;
  }
}
