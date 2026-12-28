import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { ApnsClient, ApnsEnvironment } from './apns.client';
import { buildPushMessage } from './push-message';

/** The injection token for the sender; null when APNs is not configured. */
export const APNS_CLIENT = Symbol('APNS_CLIENT');

/**
 * How many devices one user keeps. The app registers on every page load and
 * a reinstall gets a new token, so without a ceiling one account could pile
 * up tokens and turn every notification into that many requests.
 */
export const MAX_DEVICES_PER_USER = 10;

export const PUSH_PLATFORMS = ['ios'] as const;
export type PushPlatform = (typeof PUSH_PLATFORMS)[number];
export const PUSH_ENVIRONMENTS = ['sandbox', 'production'] as const;

/** The columns of a notification row a push is built from. */
const PUSH_SELECT = {
  type: true,
  recipientId: true,
  workspaceId: true,
  documentId: true,
  threadId: true,
  commentId: true,
  preview: true,
  actor: { select: { username: true } },
  document: { select: { id: true, title: true, type: true } },
  workspace: { select: { id: true, name: true } },
  // The push is written in the recipient's language, not the actor's.
  recipient: { select: { locale: true } },
} as const;

/**
 * Device registration and notification fan-out to APNs.
 *
 * Every send is best-effort by design: the notification row is what the user
 * is owed, and it is already written by the time a push is attempted. So
 * `notifyCreated` never throws, and a push that fails is logged and dropped
 * rather than retried — the bell still has it.
 */
@Injectable()
export class PushService implements OnModuleDestroy {
  private readonly logger = new Logger(PushService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(APNS_CLIENT)
    private readonly apns: ApnsClient | null = null,
  ) {}

  get enabled(): boolean {
    return this.apns !== null;
  }

  /**
   * Record that this device belongs to this user now. Idempotent, and a
   * token another account registered moves to this one: the token names the
   * device, and the device is whoever signed in on it last.
   *
   * A bare token is therefore enough to claim a device, which is safe only
   * while tokens stay secret: the iOS app hands its token to no server but
   * the ones that can push to it (`packages/desktop`, `push.rs`
   * `hands_token_to`), so a server the user merely visited cannot replay it
   * here under another account.
   */
  async register(
    userId: number,
    input: {
      token: string;
      platform: PushPlatform;
      environment: ApnsEnvironment;
    },
  ): Promise<void> {
    const now = new Date();
    await this.prisma.pushDevice.upsert({
      where: { token: input.token },
      create: {
        userId,
        token: input.token,
        platform: input.platform,
        environment: input.environment,
        lastSeenAt: now,
      },
      update: {
        userId,
        platform: input.platform,
        environment: input.environment,
        lastSeenAt: now,
      },
    });

    // Beyond the ceiling, the devices seen longest ago go.
    const stale = await this.prisma.pushDevice.findMany({
      where: { userId },
      orderBy: [{ lastSeenAt: 'desc' }, { id: 'desc' }],
      skip: MAX_DEVICES_PER_USER,
      select: { id: true },
    });
    if (stale.length > 0) {
      await this.prisma.pushDevice.deleteMany({
        where: { id: { in: stale.map((d) => d.id) } },
      });
    }
  }

  /**
   * Forget this device for this user. Scoped to the caller, so a token
   * registered to somebody else is left alone; a token nobody has is a no-op.
   */
  async unregister(userId: number, token: string): Promise<void> {
    await this.prisma.pushDevice.deleteMany({ where: { userId, token } });
  }

  /**
   * Push these just-created notifications to their recipients' devices.
   * Called by `NotificationService` after the rows are written; never throws.
   */
  async notifyCreated(notificationIds: string[]): Promise<void> {
    if (!this.apns || notificationIds.length === 0) return;
    try {
      await this.deliver(this.apns, notificationIds);
    } catch (error) {
      this.logger.warn(`Push fan-out failed: ${(error as Error).message}`);
    }
  }

  onModuleDestroy(): void {
    this.apns?.close();
  }

  private async deliver(apns: ApnsClient, ids: string[]): Promise<void> {
    const rows = await this.prisma.notification.findMany({
      where: { id: { in: ids } },
      select: PUSH_SELECT,
    });
    if (rows.length === 0) return;

    const devices = await this.prisma.pushDevice.findMany({
      where: {
        userId: { in: [...new Set(rows.map((r) => r.recipientId))] },
        platform: 'ios',
        // A suspended person's phone stays registered, but hears nothing.
        user: { disabledAt: null },
      },
      select: { token: true, environment: true, userId: true },
    });
    if (devices.length === 0) return;

    const sends: Promise<void>[] = [];
    for (const row of rows) {
      const message = buildPushMessage(row, row.recipient?.locale);
      for (const device of devices) {
        if (device.userId !== row.recipientId) continue;
        sends.push(
          this.sendOne(apns, device, message.payload, message.collapseId),
        );
      }
    }
    await Promise.all(sends);
  }

  private async sendOne(
    apns: ApnsClient,
    device: { token: string; environment: string },
    payload: Parameters<ApnsClient['send']>[0]['payload'],
    collapseId: string | null,
  ): Promise<void> {
    const environment: ApnsEnvironment =
      device.environment === 'sandbox' ? 'sandbox' : 'production';
    // Enough of the token to tell devices apart in a log, not to address one.
    const label = `${device.token.slice(0, 8)}…`;
    try {
      const result = await apns.send({
        token: device.token,
        environment,
        payload,
        collapseId,
      });
      if (result.ok) return;
      if (result.unregistered) {
        await this.prisma.pushDevice.deleteMany({
          where: {
            token: device.token,
            // A 410 says when the token died. A registration after that
            // instant is a reinstall that reused it, and must survive.
            ...(result.unregisteredAt !== null && {
              lastSeenAt: { lt: new Date(result.unregisteredAt) },
            }),
          },
        });
        return;
      }
      this.logger.warn(
        `APNs refused a push to ${label}: ${result.status} ${result.reason ?? ''}`.trim(),
      );
    } catch (error) {
      this.logger.warn(
        `APNs push to ${label} failed: ${(error as Error).message}`,
      );
    }
  }
}
