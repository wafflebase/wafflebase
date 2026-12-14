import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  Logger,
  Post,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DocumentService } from './document.service';
import { parseYorkieDocKey } from '../yorkie/yorkie-doc-key';
import { parseYorkieSubject } from '../yorkie/yorkie-subject';
import { YorkieSignatureGuard } from './yorkie-signature.guard';
import { ActorRateLimiter } from './actor-rate-limiter';
import { TemplateReviewSyncService } from '../template/template-review-sync.service';
import { WebhookEventService } from '../webhook/webhook-event.service';
import { NotificationService } from '../notification/notification.service';
import {
  CommentNotificationDto,
  CommentNotificationType,
} from '../notification/notification.dto';

/**
 * Shape of Yorkie's event-webhook body (yorkie 0.7.12,
 * `api/types/event_webhook.go`). Typed loosely and validated by hand so an
 * unexpected/extra field never turns into a 4xx — Yorkie retries on failure,
 * and we would rather swallow-and-200 anything we don't recognize than
 * trigger a retry storm.
 */
interface YorkieEventBody {
  type?: string;
  attributes?: {
    key?: string;
    issuedAt?: string;
    // `DocumentChangeEvent` only. `subject` is what our auth webhook answered
    // for the request that pushed the change; absent when it answered none.
    id?: string;
    subject?: string;
    event?: { type?: string; payload?: unknown };
  };
}

/** Fired on real root edits. */
const DOCUMENT_ROOT_CHANGED = 'DocumentRootChanged';

/**
 * One app-defined event a client attached to a change, delivered once the
 * change is stored. Yorkie never reads the payload; it adds the document key
 * and the auth subject, which are the parts we trust.
 */
const DOCUMENT_CHANGE_EVENT = 'DocumentChangeEvent';

/**
 * Change-event types that become comment notifications. A `Map` rather than
 * an object literal so an event type like `constructor` cannot resolve to an
 * inherited property.
 */
const COMMENT_EVENT_TYPES = new Map<string, CommentNotificationType>([
  ['comment.mention', 'comment_mention'],
  ['comment.reply', 'comment_reply'],
  ['thread.resolved', 'thread_resolved'],
]);

/**
 * Comment events one actor may turn into notifications per minute — the
 * `POST /notifications/comment` route's limit. Per replica, see
 * {@link ActorRateLimiter}.
 */
export const CHANGE_EVENTS_PER_ACTOR_PER_MINUTE = 30;

/**
 * Receives Yorkie document event webhooks and mirrors the last-edit time into
 * Postgres (`Document.updatedAt`), which is what the documents list orders by.
 * This is how content edits — which flow client → Yorkie only, never through
 * this backend — become visible to the list without a per-request Yorkie admin
 * call. It also turns comment `DocumentChangeEvent`s into notifications
 * (`handleChangeEvent`). Authenticated by HMAC signature
 * ({@link YorkieSignatureGuard}); not behind the JWT guard. `@SkipThrottle`
 * so bursts of edit events aren't rate-limited away.
 */
@Controller('internal/yorkie')
@SkipThrottle()
@UseGuards(YorkieSignatureGuard)
export class YorkieEventController {
  private readonly logger = new Logger(YorkieEventController.name);
  private readonly actorLimit = new ActorRateLimiter(
    CHANGE_EVENTS_PER_ACTOR_PER_MINUTE,
    60_000,
  );

  constructor(
    private readonly documentService: DocumentService,
    private readonly templateReviewSync: TemplateReviewSyncService,
    private readonly webhookEvents: WebhookEventService,
    private readonly notifications: NotificationService,
  ) {}

  @Post('events')
  @HttpCode(200)
  async handleEvent(@Body() body: YorkieEventBody): Promise<{ ok: true }> {
    if (body?.type === DOCUMENT_CHANGE_EVENT) {
      await this.handleChangeEvent(body.attributes);
      return { ok: true };
    }
    if (body?.type !== DOCUMENT_ROOT_CHANGED) {
      return { ok: true };
    }

    const key = body.attributes?.key;
    const parsed = key ? parseYorkieDocKey(key) : null;
    if (!parsed) {
      return { ok: true };
    }

    // Trust Yorkie's issue time as the edit time, but clamp it to now() and
    // fall back to now() if missing/unparseable. `touchUpdatedAt` only moves
    // the time forward, so a clock-skewed *future* issuedAt would otherwise pin
    // updatedAt ahead and make the monotonic guard reject every later real
    // edit until wall-clock caught up. Out-of-order / duplicate deliveries stay
    // harmless.
    const now = Date.now();
    const issuedMs = Date.parse(body.attributes?.issuedAt ?? '');
    const at = new Date(Number.isNaN(issuedMs) ? now : Math.min(issuedMs, now));

    await this.documentService.touchUpdatedAt(parsed.id, at);

    // An edit to a document behind an approved public listing returns that
    // listing to review (docs/design/template-gallery.md). Failures are
    // swallowed for the same reason everything else here is: Yorkie retries a
    // non-200, and a retry storm over a template bookkeeping error would cost
    // far more than the delay in noticing one edit.
    await this.templateReviewSync
      .onDocumentChanged(parsed.id, at)
      .catch(() => undefined);

    // `document.content_updated` only opens or extends the document's
    // coalescing window here; the delivery worker turns it into an event once
    // the document is quiet (docs/design/webhooks.md). Nothing outbound is
    // awaited, so a slow receiver can never delay this 200 into a Yorkie
    // retry, and a failure is swallowed for the same reason as above.
    if (this.webhookEvents.enabled) {
      await this.webhookEvents
        .noteContentChange(parsed.id, at)
        .catch(() => undefined);
    }
    return { ok: true };
  }

  /**
   * A comment event a client attached to its change. It becomes exactly what
   * the client's own `POST /notifications/comment` report becomes — the same
   * service call, so the same membership checks, caps and dedupe key — and an
   * event and a report for one comment therefore write one row.
   *
   * What the event adds over the report is where its two trusted fields come
   * from: the actor is the user our auth webhook verified for the push
   * (`subject`), and the document is the one Yorkie stored the change in. The
   * payload — thread, comment, recipients, preview — is still the client's
   * word, exactly as in the report (docs/design/notifications.md).
   *
   * Anything that will fail the same way on every delivery is logged and
   * answered 200, because Yorkie retries a non-200: no subject, an unknown
   * event type or document key, a payload that does not validate, an actor
   * over the rate limit, and a 4xx from the service (except 429). Anything
   * else — the database, a 5xx or 429 thrown below — propagates, so the retry
   * redelivers and the dedupe key absorbs a repeat.
   */
  private async handleChangeEvent(
    attributes: YorkieEventBody['attributes'],
  ): Promise<void> {
    const eventId = String(attributes?.id ?? '?');
    const eventType = attributes?.event?.type;
    const type =
      typeof eventType === 'string'
        ? COMMENT_EVENT_TYPES.get(eventType)
        : undefined;
    if (!type) {
      this.logger.log(
        `change event ${eventId}: ignored unknown type ${String(eventType)}`,
      );
      return;
    }

    // Share-link visitors and the backend's service token get no subject, so
    // their events have no actor to attribute; neither does a deployment whose
    // auth webhook is not registered for PushPull.
    const actorId = parseYorkieSubject(attributes?.subject);
    if (actorId === null) {
      this.logger.warn(`change event ${eventId}: ignored, no user subject`);
      return;
    }

    const key = attributes?.key;
    const parsed = typeof key === 'string' ? parseYorkieDocKey(key) : null;
    if (!parsed) {
      this.logger.warn(`change event ${eventId}: ignored, unknown key`);
      return;
    }

    const dto = await commentDtoFromEvent(
      type,
      parsed.id,
      attributes?.event?.payload,
    );
    if (!dto) {
      this.logger.warn(`change event ${eventId}: ignored, invalid payload`);
      return;
    }

    // The route's per-user throttle has no hook here, and one change carries
    // up to 10 events of 20 recipients each, with no bound on changes.
    if (!this.actorLimit.take(actorId)) {
      this.logger.warn(
        `change event ${eventId}: dropped, actor ${actorId} over ${CHANGE_EVENTS_PER_ACTOR_PER_MINUTE}/min`,
      );
      return;
    }

    try {
      await this.notifications.createFromComment(actorId, dto);
    } catch (err) {
      if (isPermanentRefusal(err)) {
        this.logger.warn(
          `change event ${eventId}: ignored, ${err.getStatus()} ${err.message}`,
        );
        return;
      }
      // Yorkie will redeliver this event, and the redelivery must not be
      // refused by the slot this attempt used. Only an event that reached a
      // final outcome stays counted.
      this.actorLimit.refund(actorId);
      throw err;
    }
  }
}

/**
 * A 4xx that a redelivery would meet again. A 429 is a "later", not a "no",
 * and a 5xx is the server's own trouble, so both go back to Yorkie to retry.
 */
function isPermanentRefusal(err: unknown): err is HttpException {
  if (!(err instanceof HttpException)) return false;
  const status = err.getStatus();
  return status < 500 && status !== 429;
}

/**
 * The `POST /notifications/comment` DTO for an event payload, validated by the
 * same decorators, or `null` when it does not validate.
 *
 * `type` and `documentId` are never read from the payload: they come from the
 * event type and the document key. Other unknown fields are dropped rather
 * than rejected — the route forbids them, but there the 400 reaches the client
 * that sent them; here a rejection would silently drop the notification, and a
 * newer frontend adding a field would lose every event on an older backend.
 */
async function commentDtoFromEvent(
  type: CommentNotificationType,
  documentId: string,
  payload: unknown,
): Promise<CommentNotificationDto | null> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const fields = payload as Record<string, unknown>;
  const dto = plainToInstance(CommentNotificationDto, {
    type,
    documentId,
    threadId: fields.threadId,
    // A resolve has no comment of its own: the DTO skips `commentId`'s
    // validators for it, and the client's plan never sends one, so a value
    // here would reach the column unchecked. Its dedupe key is the thread.
    commentId: type === 'thread_resolved' ? undefined : fields.commentId,
    recipientUserIds: fields.recipientUserIds,
    preview: fields.preview,
  });
  const errors = await validate(dto, { forbidUnknownValues: true });
  return errors.length === 0 ? dto : null;
}
