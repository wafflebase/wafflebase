import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import { PgBus, sharedPgBus } from '../common/pg-bus';
import { PrismaService } from '../database/prisma.service';

/** The Postgres NOTIFY channel the bell's badge changes cross replicas on. */
export const NOTIFICATION_NOTIFY_CHANNEL = 'notification';
/**
 * Recipients per payload: 500 ids of up to ~10 digits stay well under
 * NOTIFY's 8 kB cap.
 */
export const NOTIFY_CHUNK = 500;

/** Narrow an untrusted `notification` payload to its recipient ids. */
export function parseNotificationPayload(raw: string | undefined): number[] {
  if (!raw) return [];
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!v || typeof v !== 'object') return [];
  const ids = (v as { u?: unknown }).u;
  if (!Array.isArray(ids)) return [];
  return ids.filter(
    (id): id is number =>
      typeof id === 'number' && Number.isSafeInteger(id) && id > 0,
  );
}

/**
 * Cross-replica badge refresh (`docs/design/chat-presence.md` § Bell
 * latency). A notification is written on one replica, while its recipient's
 * bell stream may be open on another, which used to learn of it only from
 * its 60 s poll. Now the writer NOTIFYs `notification` with the recipients
 * whose badge changed (`{"u":[ids…]}`, ids only), and every replica pushes a
 * fresh summary to the ones connected there. The poll stays as the backstop
 * for a lost NOTIFY.
 */
@Injectable()
export class NotificationBus implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationBus.name);
  private readonly changed = new Subject<number[]>();
  /** Recipient ids whose badge changed, from any replica, this one included. */
  readonly changed$: Observable<number[]> = this.changed.asObservable();
  private readonly bus: PgBus;
  private unlisten: (() => Promise<void>) | null = null;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() bus?: PgBus,
  ) {
    this.bus = bus ?? sharedPgBus();
  }

  async onModuleInit(): Promise<void> {
    const unlisten = await this.bus.listen(NOTIFICATION_NOTIFY_CHANNEL, {
      onNotify: (payload) => {
        const ids = parseNotificationPayload(payload);
        if (ids.length > 0) this.changed.next(ids);
      },
    });
    if (this.stopped) {
      await unlisten();
      return;
    }
    this.unlisten = unlisten;
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    const unlisten = this.unlisten;
    this.unlisten = null;
    if (unlisten) await unlisten();
    this.changed.complete();
  }

  /**
   * After commit, best effort: a failed NOTIFY leaves the other replicas to
   * their poll, and the write it announces stands.
   */
  async announce(recipientIds: number[]): Promise<void> {
    const ids = [...new Set(recipientIds)];
    for (let i = 0; i < ids.length; i += NOTIFY_CHUNK) {
      const payload = JSON.stringify({ u: ids.slice(i, i + NOTIFY_CHUNK) });
      try {
        await this.prisma
          .$executeRaw`SELECT pg_notify(${NOTIFICATION_NOTIFY_CHANNEL}, ${payload})`;
      } catch (err) {
        this.logger.warn(
          `notification NOTIFY failed: ${(err as Error).message}`,
        );
      }
    }
  }
}
