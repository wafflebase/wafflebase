import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
/** Expired rows linger a day so replays still read as replays meanwhile. */
const EXPIRED_GRACE_MS = 24 * 60 * 60 * 1000;
/** A dynamically registered client nobody used for this long is dropped. */
const UNUSED_DCR_CLIENT_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Hourly cleanup of OAuth rows nothing can use any more. Every read already
 * checks expiry, so this only bounds table growth; running it on several
 * replicas at once is harmless.
 */
@Injectable()
export class OAuthPruneService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(OAuthPruneService.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      this.prune().catch((err: unknown) =>
        this.logger.warn(`OAuth prune failed: ${String(err)}`),
      );
    }, PRUNE_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async prune(now = new Date()): Promise<void> {
    const graceCutoff = new Date(now.getTime() - EXPIRED_GRACE_MS);
    await this.prisma.oAuthAuthorizationRequest.deleteMany({
      where: { expiresAt: { lt: now } },
    });
    await this.prisma.oAuthAuthorizationCode.deleteMany({
      where: { expiresAt: { lt: graceCutoff } },
    });
    await this.prisma.oAuthToken.deleteMany({
      where: { expiresAt: { lt: graceCutoff } },
    });
    const unusedCutoff = new Date(now.getTime() - UNUSED_DCR_CLIENT_MS);
    await this.prisma.oAuthClient.deleteMany({
      where: {
        // Metadata-document clients are upserted on any authorize attempt,
        // so an unused one is dropped like an unused registration.
        kind: { in: ['dcr', 'cimd'] },
        grants: { none: {} },
        OR: [
          { lastUsedAt: null, createdAt: { lt: unusedCutoff } },
          { lastUsedAt: { lt: unusedCutoff } },
        ],
      },
    });
  }
}
