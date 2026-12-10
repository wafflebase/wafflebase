import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Kafka, Producer } from 'kafkajs';
import { ViewEvent } from './analytics.types';
import { memberVisitorId } from './member-visitor-id';

/**
 * Fire-and-forget Kafka producer for view events. Ports Yorkie's
 * server/backend/messaging/kafka.go (async writer). A failed produce must
 * never break a document view — errors are logged and swallowed. When
 * WAFFLEBASE_KAFKA_ADDRESSES is unset the service is a no-op (local dev).
 */
/** The shortest key the member-view pseudonym accepts. */
export const MIN_PSEUDONYM_KEY_LENGTH = 32;

@Injectable()
export class AnalyticsProducerService implements OnModuleDestroy {
  private readonly logger = new Logger(AnalyticsProducerService.name);
  private readonly topic: string;
  private producer: Producer | null = null;
  private connecting: Promise<void> | null = null;
  private readonly memberSecret: string;

  constructor(private readonly config: ConfigService) {
    // Its own key when set, so rotating JWT_SECRET (which signs sessions)
    // does not re-key every member's pseudonym; JWT_SECRET otherwise, so a
    // deployment needs no new setting. Rotating either one starts members
    // over as new unique viewers.
    const key =
      this.config.get<string>('ANALYTICS_PSEUDONYM_KEY') ||
      this.config.get<string>('JWT_SECRET') ||
      '';
    // User ids are a small, guessable space: a short key would let anyone
    // holding the warehouse brute-force the pseudonyms back to people, so
    // a key under MIN_PSEUDONYM_KEY_LENGTH records no member views at all.
    this.memberSecret = key.length >= MIN_PSEUDONYM_KEY_LENGTH ? key : '';
    if (key && !this.memberSecret) {
      this.logger.warn(
        `pseudonym key shorter than ${MIN_PSEUDONYM_KEY_LENGTH} chars; member views are not recorded`,
      );
    }
    this.topic =
      this.config.get<string>('WAFFLEBASE_KAFKA_TOPIC') ??
      'wafflebase-view-events';
    const brokers = (
      this.config.get<string>('WAFFLEBASE_KAFKA_ADDRESSES') ?? ''
    )
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    // Only enable with at least one real broker — a whitespace-only value or
    // trailing comma must not leave the producer "enabled" with no brokers
    // (which would silently drop accepted events).
    if (brokers.length > 0) {
      const kafka = new Kafka({ clientId: 'wafflebase-backend', brokers });
      this.producer = kafka.producer();
    }
  }

  isEnabled(): boolean {
    return this.producer !== null;
  }

  /**
   * The keyed pseudonym a member's views are recorded under (see
   * `member-visitor-id.ts`), or null when JWT_SECRET is unset — an empty
   * HMAC key would make the pseudonym recomputable by anyone.
   */
  memberVisitorId(userId: number): string | null {
    return this.memberSecret
      ? memberVisitorId(userId, this.memberSecret)
      : null;
  }

  /** Enrich-and-send is done by the caller; this only ships to Kafka. */
  produce(events: ViewEvent[]): void {
    if (!this.producer || events.length === 0) return;
    void this.send(events).catch((err) => {
      this.logger.warn(`view-event produce failed: ${String(err)}`);
    });
  }

  private async send(events: ViewEvent[]): Promise<void> {
    if (!this.producer) return;
    if (!this.connecting) {
      this.connecting = this.producer.connect().catch((err) => {
        this.connecting = null;
        throw err;
      });
    }
    await this.connecting;
    await this.producer.send({
      topic: this.topic,
      messages: events.map((e) => ({ value: JSON.stringify(e) })),
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.producer) {
      await this.producer.disconnect().catch(() => undefined);
    }
  }
}
