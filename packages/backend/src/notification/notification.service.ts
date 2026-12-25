import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Subscription } from 'rxjs';
import { PrismaService } from '../database/prisma.service';
import { NotificationBus } from './notification-bus';
import { NotificationHub, NotificationSummary } from './notification-hub';
import { CommentNotificationDto } from './notification.dto';
import { LIVE_DOCUMENT } from '../document/live-document';
import { chatPlainText } from '@wafflebase/core/chat-markdown';
import { canRead } from '../chat/chat-access';
import { BROADCAST_MAX_RECIPIENTS } from '../chat/chat-broadcast';
import { ChannelKind } from '../chat/chat.types';
import { PushService } from '../push/push.service';

/** One report may not fan out further than this. */
export const MAX_RECIPIENTS = 20;
/** Previews are a dropdown line, not the comment. */
export const MAX_PREVIEW_LENGTH = 200;
/** Page size of the dropdown. */
export const LIST_PAGE_SIZE = 20;
/**
 * How long an unread `form_response` row folds new responses in quietly.
 * Past it, the next response moves the row back to the top and pushes again,
 * so a busy form is one line in the bell and one push per window, not one per
 * response.
 */
export const FORM_RESPONSE_COALESCE_MS = 10 * 60_000;
/** Optimistic retries when two responses fold into the same row at once. */
const FORM_RESPONSE_ATTEMPTS = 3;
/** Rows per `createManyAndReturn`, so a broadcast's insert stays a bounded statement. */
const INSERT_CHUNK = 500;

/**
 * Exactly what the dropdown renders. An explicit select rather than an
 * include, so internal bookkeeping never reaches the client: `dedupeKey` would
 * hand out the shape of the unique index, and `recipientId` is the caller.
 *
 * The `workspace` relation is here because a workspace-level notification has
 * no document to name: a reader of "someone joined the workspace" belongs to
 * several, and without the name the row says nothing and without the id it
 * links nowhere.
 *
 * Almost every recipient is a member of the workspace its row belongs to, so
 * the name and id are already theirs to see. `template_review_queued` is the
 * exception and is worth stating rather than glossing: it addresses the global
 * admin allowlist, who are members of nothing. They receive the publishing
 * workspace's name here — a deliberate widening, and a small one beside the
 * document title this row already carries and the preview token that lets a
 * reviewer open the document itself. Anything added to this select later must
 * be checked against *that* recipient, not against the membership rule.
 */
const LIST_SELECT = {
  id: true,
  type: true,
  documentId: true,
  threadId: true,
  commentId: true,
  preview: true,
  readAt: true,
  createdAt: true,
  actor: { select: { id: true, username: true, photo: true } },
  document: { select: { id: true, title: true, type: true } },
  workspace: { select: { id: true, name: true } },
} as const;

/**
 * Which notification a review decision becomes. Kept beside the creator rather
 * than in the template module: this is the notification vocabulary, and the
 * only thing that reads it is the sentence table on the client.
 */
const TEMPLATE_REVIEW_TYPES = {
  approve: 'template_approved',
  reject: 'template_rejected',
  takedown: 'template_removed',
} as const;

/**
 * Collapse a comment body excerpt into one safe dropdown line: control
 * characters (including the newlines a multi-line comment carries) become
 * spaces, runs of whitespace collapse, and the result is capped.
 */
export function sanitizePreview(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const flattened = raw
    // Invisible formatting characters are removed outright: a zero-width
    // space turned into a real space would split a word, and a bidi override
    // left in place lets a peer make the line read in an order its text does
    // not have.
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    // C0/C1 controls become spaces — the newlines of a multi-line comment
    // are word separators, not nothing.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F-\u009F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return flattened ? flattened.slice(0, MAX_PREVIEW_LENGTH) : null;
}

/**
 * `thread_resolved` has no comment of its own, so it keys on the thread —
 * resolving and unresolving repeatedly still notifies once. The other two key
 * on the comment, which the DTO makes mandatory for them: a thread-wide key
 * would be shared by every later comment and suppress all of them.
 */
function dedupeKeyFor(dto: CommentNotificationDto): string {
  if (dto.type === 'thread_resolved') return `${dto.threadId}:resolved`;
  if (!dto.commentId) {
    // Unreachable through the controller; a direct caller that skipped
    // validation gets an error rather than a silently poisoned dedupe key.
    throw new BadRequestException(`${dto.type} requires a commentId`);
  }
  return dto.commentId;
}

@Injectable()
export class NotificationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationService.name);
  private busSubscription: Subscription | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly hub: NotificationHub,
    private readonly push: PushService,
    /** Cross-replica badge refresh; absent in unit tests. */
    @Optional() private readonly bus?: NotificationBus,
  ) {}

  /**
   * A badge changed on some replica (this one included): refresh it for the
   * recipients connected here. `publishSummary` skips everyone else, so a
   * 1,000-row broadcast costs nothing where none of them is connected.
   */
  onModuleInit(): void {
    if (!this.bus) return;
    this.busSubscription = this.bus.changed$.subscribe((ids) => {
      for (const id of ids) {
        this.publishSummary(id).catch((err: unknown) => {
          this.logger.warn(`badge refresh failed: ${String(err)}`);
        });
      }
    });
  }

  onModuleDestroy(): void {
    this.busSubscription?.unsubscribe();
    this.busSubscription = null;
  }

  /**
   * Record a comment event reported by the client. The body is *not* trusted
   * to say who may be notified: the actor must belong to the document's
   * workspace, and so must every recipient. See `docs/design/notifications.md`
   * for why content itself is not verified.
   */
  async createFromComment(
    actorId: number,
    dto: CommentNotificationDto,
  ): Promise<{ created: number }> {
    // A trashed document takes no new comment events (the Yorkie webhook
    // refuses its attach anyway); already-delivered rows are history and stay.
    const document = await this.prisma.document.findUnique({
      where: { id: dto.documentId, ...LIVE_DOCUMENT },
      select: { id: true, workspaceId: true },
    });
    if (!document) throw new NotFoundException('Document not found');

    const candidates = unique(dto.recipientUserIds).filter(
      (id) => id !== actorId,
    );
    const memberIds = await this.memberIdsAmong(document.workspaceId, [
      actorId,
      ...candidates,
    ]);
    if (!memberIds.has(actorId)) {
      throw new ForbiddenException('Not a member of this workspace');
    }

    // A recipient who has left the workspace is dropped rather than rejected:
    // one stale id must not fail the whole report.
    const recipients = candidates
      .filter((id) => memberIds.has(id))
      .slice(0, MAX_RECIPIENTS);

    return this.insert(
      recipients.map((recipientId) => ({
        type: dto.type,
        recipientId,
        actorId,
        workspaceId: document.workspaceId,
        documentId: document.id,
        threadId: dto.threadId,
        commentId: dto.commentId ?? null,
        dedupeKey: dedupeKeyFor(dto),
        preview: sanitizePreview(dto.preview),
      })),
    );
  }

  /**
   * Someone accepted an invite link. Unlike comment events this is created
   * server-side, inside `WorkspaceService.acceptInvite`, where the backend
   * already knows what happened.
   */
  async createMemberJoined(input: {
    workspaceId: string;
    joinerId: number;
    inviteCreatorId: number;
  }): Promise<{ created: number }> {
    const members = await this.prisma.workspaceMember.findMany({
      where: { workspaceId: input.workspaceId },
      select: { userId: true, role: true },
    });
    const owners = members
      .filter((m) => m.role === 'owner')
      .map((m) => m.userId);
    const recipients = unique([...owners, input.inviteCreatorId]).filter(
      (id) => id !== input.joinerId,
    );

    return this.insert(
      recipients.map((recipientId) => ({
        type: 'workspace_member_joined',
        recipientId,
        actorId: input.joinerId,
        workspaceId: input.workspaceId,
        documentId: null,
        threadId: null,
        commentId: null,
        // Null, so re-joining a workspace notifies again (Postgres treats
        // NULLs as distinct in a unique index).
        dedupeKey: null,
        preview: null,
      })),
    );
  }

  /**
   * A webhook is failing (`webhook_failing`, sent once per failure streak) or
   * was turned off (`webhook_disabled`). Created server-side by the webhook
   * delivery worker and management service.
   *
   * Addressed to **every owner**, not the creator: the creator may be the
   * reason it was disabled (`creator_removed`), and any owner can re-enable
   * it. There is no document; `threadId` carries the webhook id so the
   * client can link to its detail page, the way chat rows carry a channel.
   *
   * `dedupeKey` is `<webhookId>:<type>:<since>` — the streak start for a
   * warning, the disable instant for a disable — so a retried call creates no
   * second row while the next streak or disable still notifies.
   */
  async createWebhookAlert(input: {
    workspaceId: string;
    webhook: { id: string; name: string };
    type: 'webhook_failing' | 'webhook_disabled';
    /** Plain words, appended to the name in the preview. */
    reason: string;
    since: Date;
    /** Who caused it, when a person did (a manual disable). */
    actorId?: number | null;
  }): Promise<{ created: number }> {
    const owners = await this.prisma.workspaceMember.findMany({
      where: { workspaceId: input.workspaceId, role: 'owner' },
      select: { userId: true },
    });
    const actorId = input.actorId ?? null;
    return this.insert(
      unique(owners.map((o) => o.userId))
        .filter((id) => id !== actorId)
        .map((recipientId) => ({
          type: input.type,
          recipientId,
          actorId,
          workspaceId: input.workspaceId,
          documentId: null,
          threadId: input.webhook.id,
          commentId: null,
          dedupeKey: `${input.webhook.id}:${input.type}:${input.since.toISOString()}`,
          preview: sanitizePreview(`${input.webhook.name}: ${input.reason}`),
        })),
    );
  }

  /**
   * A reviewer decided a template submission. Created server-side, like
   * `createMemberJoined` and unlike the comment events — review happens in
   * this backend, so no client reports it.
   *
   * The **decision is the type**, not a field: `comment_mention` and
   * `comment_reply` are separate types for the same reason, because the reader
   * renders one sentence per type and "your template was reviewed" says
   * nothing. A client that has not learned these yet falls back to its generic
   * sentence rather than rendering a raw value.
   *
   * Addressed to the listing's publisher (`createdBy`), which is who submitted
   * it. A submission that disappears silently is the failure mode this pipeline
   * exists to avoid, so the reviewer's note rides along as the preview: for a
   * rejection or a takedown it is the reason, and it is the only place the
   * publisher is told one.
   *
   * `dedupeKey` carries the decision instant rather than the listing id alone.
   * The unique index would otherwise absorb the second decision on a listing
   * that was rejected, revised and rejected again — which is precisely the
   * sequence a publisher most needs to hear about.
   */
  async createTemplateReviewed(input: {
    listing: {
      id: string;
      createdBy: number;
      workspaceId: string;
      documentId: string;
    };
    reviewerId: number;
    decision: 'approve' | 'reject' | 'takedown';
    note?: string;
    /** The decision instant, so the row and its dedupe key agree. */
    decidedAt: Date;
  }): Promise<{ created: number }> {
    // A reviewer who decides their own listing is not notified, for the same
    // reason an actor never notifies themselves anywhere else here.
    if (input.listing.createdBy === input.reviewerId) return { created: 0 };

    const type = TEMPLATE_REVIEW_TYPES[input.decision];
    return this.insert([
      {
        type,
        recipientId: input.listing.createdBy,
        actorId: input.reviewerId,
        workspaceId: input.listing.workspaceId,
        documentId: input.listing.documentId,
        threadId: null,
        commentId: null,
        dedupeKey: `${input.listing.id}:${input.decidedAt.toISOString()}`,
        preview: sanitizePreview(input.note),
      },
    ]);
  }

  /**
   * An approved public listing's document was edited, so the listing left the
   * gallery and is waiting to be reviewed again.
   *
   * The publisher caused it, but they did not necessarily know it would happen
   * — the edit was to their document, not to the listing — so a template that
   * quietly stops being public is exactly the silent disappearance this
   * pipeline exists to avoid.
   *
   * Deduped **per day**: editing a document is not one event, and a key on the
   * listing alone would notify once ever while a per-edit key would notify on
   * every keystroke burst. One "your template is being reviewed again" a day is
   * the useful granularity.
   */
  async createTemplateNeedsReview(input: {
    listing: {
      id: string;
      createdBy: number;
      workspaceId: string;
      documentId: string;
    };
    at: Date;
  }): Promise<{ created: number }> {
    const day = input.at.toISOString().slice(0, 10);
    return this.insert([
      {
        type: 'template_needs_review',
        recipientId: input.listing.createdBy,
        // Nobody acted on the publisher's behalf; the edit was their own.
        actorId: null,
        workspaceId: input.listing.workspaceId,
        documentId: input.listing.documentId,
        threadId: null,
        commentId: null,
        dedupeKey: `${input.listing.id}:rereview:${day}`,
        preview: null,
      },
    ]);
  }

  /**
   * Something is waiting in the template review queue.
   *
   * Addressed to the admin allowlist, and it exists because the queue has
   * no other signal: `/admin/templates` is a page somebody has to remember to
   * open, while submissions arrive whenever a publisher acts and re-reviews
   * arrive whenever anyone edits an approved template's document. An unwatched
   * queue means the gallery quietly empties, which is the same silent failure
   * the publisher-facing notifications exist to prevent, seen from the other
   * side.
   *
   * Deduped per listing per day, so a burst of activity is one nudge.
   */
  async createTemplateReviewQueued(input: {
    reviewerIds: number[];
    listing: { id: string; workspaceId: string; documentId: string };
    /** Who caused it, when that is a person acting deliberately. */
    actorId: number | null;
    at: Date;
  }): Promise<{ created: number }> {
    const day = input.at.toISOString().slice(0, 10);
    return this.insert(
      unique(input.reviewerIds)
        // A reviewer reviewing their own submission needs no telling.
        .filter((id) => id !== input.actorId)
        .map((recipientId) => ({
          type: 'template_review_queued',
          recipientId,
          actorId: input.actorId,
          workspaceId: input.listing.workspaceId,
          documentId: input.listing.documentId,
          threadId: null,
          commentId: null,
          dedupeKey: `${input.listing.id}:queued:${day}`,
          preview: null,
        })),
    );
  }

  /**
   * Somebody reported content in a workspace these owners can see
   * (docs/design/report-and-block.md). The caller picks the recipients — the
   * owners who can read the content, minus its author and the reporter.
   *
   * `actorId` is null on purpose: naming the reporter would let a reported
   * member learn who reported them by asking an owner. The preview is the
   * reason, never the reported text. A message rides like a chat mention
   * (channel in `threadId`, message in `commentId`); a comment carries its
   * document. Deduped per item, so ten reports of one message ping once.
   */
  async createContentReported(input: {
    workspaceId: string;
    recipientIds: number[];
    target:
      | { type: 'chat_message'; channelId: string; messageId: string }
      | { type: 'comment'; documentId: string; commentId: string };
    reasonLabel: string;
  }): Promise<{ created: number }> {
    const { target } = input;
    const targetId =
      target.type === 'chat_message' ? target.messageId : target.commentId;
    return this.insert(
      unique(input.recipientIds).map((recipientId) => ({
        type: 'content_reported',
        recipientId,
        actorId: null,
        workspaceId: input.workspaceId,
        documentId: target.type === 'comment' ? target.documentId : null,
        threadId: target.type === 'chat_message' ? target.channelId : null,
        commentId: target.type === 'chat_message' ? target.messageId : null,
        dedupeKey: `${target.type}:${targetId}:reported`,
        preview: sanitizePreview(input.reasonLabel),
      })),
    );
  }

  /**
   * A report is waiting in the moderators' queue. Addressed to the moderator
   * allowlist, like `createTemplateReviewQueued` and for the same reason: the
   * queue is a page nobody opens on their own, and Guideline 1.2 expects a
   * report acted on within a day. Moderators receive the workspace name and,
   * for a comment, the document title — the same deliberate widening
   * `LIST_SELECT` describes for template reviewers. Deduped per report.
   */
  async createContentReportQueued(input: {
    moderatorIds: number[];
    reportId: string;
    workspaceId: string;
    documentId: string | null;
    reporterId: number;
    reasonLabel: string;
  }): Promise<{ created: number }> {
    return this.insert(
      unique(input.moderatorIds)
        // A moderator who reported it knows it is there.
        .filter((id) => id !== input.reporterId)
        .map((recipientId) => ({
          type: 'content_report_queued',
          recipientId,
          actorId: null,
          workspaceId: input.workspaceId,
          documentId: input.documentId,
          threadId: null,
          commentId: null,
          dedupeKey: `${input.reportId}:queued`,
          preview: sanitizePreview(input.reasonLabel),
        })),
    );
  }

  /**
   * A chat message mentioned these users. Created server-side when the message
   * is posted: chat lives in Postgres, so unlike a comment there is no client
   * report to distrust.
   *
   * `recipients` arrive already authorized — the caller ran `mentionOutcome`
   * against each mentioned user's channel access, which is what keeps a
   * private channel or a DM from leaking to somebody outside it. Workspace
   * membership is checked again here anyway, so a stale or careless caller
   * still cannot address a non-member.
   *
   * The chat location rides in the existing opaque columns: the channel id in
   * `threadId` and the message id in `commentId`, which is everything
   * `notificationHref` needs. Keyed on the message, so an edit that re-runs
   * this never notifies twice.
   */
  async createChatMention(input: {
    workspaceId: string;
    actorId: number;
    channelId: string;
    messageId: string;
    threadRootId: string | null;
    recipients: number[];
    preview: string;
    /**
     * The recipients include a `@channel` / `@here` expansion the server
     * computed, so the cap is `BROADCAST_MAX_RECIPIENTS` rather than the 20
     * that bounds a hand-written list (chat-presence.md § Notification
     * fan-out).
     */
    broadcast?: boolean;
  }): Promise<{ created: number }> {
    const candidates = unique(input.recipients).filter(
      (id) => id !== input.actorId,
    );
    if (candidates.length === 0) return { created: 0 };
    const memberIds = await this.chatMemberIdsAmong(
      input.workspaceId,
      candidates,
    );
    const recipients = candidates
      .filter((id) => memberIds.has(id))
      .slice(0, input.broadcast ? BROADCAST_MAX_RECIPIENTS : MAX_RECIPIENTS);

    return this.insert(
      recipients.map((recipientId) =>
        chatRow(input, 'chat_mention', recipientId, input.messageId),
      ),
    );
  }

  /**
   * A chat message was edited. Every bell row that quotes it — its
   * `chat_mention` rows, a `chat_thread_reply` row it opened and a `chat_dm`
   * row it is the newest message of — gets the
   * new text as its preview, so an edit cannot leave the old wording sitting
   * in somebody's inbox. A `chat_mention` whose recipient is no longer in
   * `recipients` (the mention was edited out) is deleted; a recipient who is
   * new is notified through `createChatMention`, whose unique key on the
   * message leaves the rows that already exist alone, read state included.
   *
   * `recipients` are authorized exactly as `createChatMention` expects.
   */
  async syncChatMessage(input: {
    workspaceId: string;
    actorId: number;
    channelId: string;
    messageId: string;
    threadRootId: string | null;
    recipients: number[];
    preview: string;
    broadcast?: boolean;
    /**
     * The body still holds the broadcast it was posted with: every row it
     * created stays, since `@here` was resolved against presence at send
     * time and recomputing would notify whoever is active now. People newly
     * mentioned by name are still added.
     */
    keepExisting?: boolean;
  }): Promise<void> {
    const quoting = {
      workspaceId: input.workspaceId,
      threadId: input.channelId,
      commentId: input.messageId,
    };
    const dropped = input.keepExisting
      ? []
      : await this.prisma.notification.findMany({
          where: {
            ...quoting,
            type: 'chat_mention',
            // No mention left drops every row: said outright rather than left
            // to how an empty `notIn` compiles.
            ...(input.recipients.length > 0 && {
              recipientId: { notIn: input.recipients },
            }),
          },
          select: { id: true, recipientId: true },
        });
    if (dropped.length > 0) {
      await this.prisma.notification.deleteMany({
        where: { id: { in: dropped.map((n) => n.id) } },
      });
    }
    await this.prisma.notification.updateMany({
      where: {
        ...quoting,
        type: { in: ['chat_mention', 'chat_thread_reply', 'chat_dm'] },
      },
      data: {
        preview: sanitizePreview(chatPlainText(input.preview)),
      },
    });
    await this.createChatMention(input);
    // `createChatMention` refreshed the badges it raised; one that dropped
    // needs the same, or it shows a count with nothing behind it.
    if (dropped.length > 0) {
      await this.publishAll(dropped.map((n) => n.recipientId));
    }
  }

  /**
   * A reply was posted in a thread. Everyone already in it — the root's
   * author and anyone who replied before — hears about it, except the actor
   * and `excludeUserIds` (the users this same message already reached through
   * `createChatMention`, for whom a second row would be noise).
   *
   * Deduped **per thread per UTC hour**: a busy thread is one row an hour
   * rather than one per message, and the next hour's first reply notifies
   * again so a thread that comes back to life is not silent.
   *
   * Participation is history, not access: somebody who replied and has since
   * left a private channel, or the workspace, must not keep receiving its
   * content as previews. So every candidate is re-checked with `canRead`.
   */
  async createChatThreadReply(input: {
    workspaceId: string;
    actorId: number;
    channelId: string;
    messageId: string;
    threadRootId: string;
    preview: string;
    excludeUserIds: number[];
  }): Promise<{ created: number }> {
    const [channel, root, replies] = await Promise.all([
      this.prisma.chatChannel.findUnique({
        where: { id: input.channelId },
        select: { kind: true },
      }),
      this.prisma.chatMessage.findUnique({
        where: { id: input.threadRootId },
        select: { authorId: true },
      }),
      this.prisma.chatMessage.findMany({
        where: { threadRootId: input.threadRootId, authorId: { not: null } },
        select: { authorId: true },
        distinct: ['authorId'],
      }),
    ]);
    if (!channel || !root) return { created: 0 };

    const excluded = new Set([input.actorId, ...input.excludeUserIds]);
    const candidates = unique(
      [root.authorId, ...replies.map((r) => r.authorId)].filter(
        (id): id is number => id !== null && !excluded.has(id),
      ),
    );
    if (candidates.length === 0) return { created: 0 };

    const [workspaceMemberIds, channelMembers] = await Promise.all([
      this.chatMemberIdsAmong(input.workspaceId, candidates),
      this.prisma.chatChannelMember.findMany({
        where: { channelId: input.channelId, userId: { in: candidates } },
        select: { userId: true },
      }),
    ]);
    const channelMemberIds = new Set(channelMembers.map((m) => m.userId));
    const recipients = candidates.filter((id) =>
      canRead({
        kind: channel.kind as ChannelKind,
        // Reading needs no write access, so archiving changes nothing here.
        archived: false,
        isWorkspaceMember: workspaceMemberIds.has(id),
        isChannelMember: channelMemberIds.has(id),
      }),
    );

    // `2026-11-21T09:41:00.000Z` → `2026-11-21T09`.
    const hour = new Date().toISOString().slice(0, 13);
    return this.insert(
      recipients.map((recipientId) =>
        chatRow(
          input,
          'chat_thread_reply',
          recipientId,
          `${input.threadRootId}:${hour}`,
        ),
      ),
    );
  }

  /**
   * A message was posted in a DM or group DM. Everyone else in it hears
   * about it, except `excludeUserIds` (the users this same message already
   * reached by mention).
   *
   * **One row per DM per recipient**, keyed on the channel: a later message
   * folds into it — the row quotes the newest message, turns unread again
   * and moves to the top of the bell — so a chatty DM is one line in the
   * inbox, never one per message. `readChatDm` clears it once the reader
   * has read that far. Every fold is pushed again; `push-message.ts`
   * collapses a DM's pushes into one on the lock screen the same way.
   *
   * A DM cannot be left, but its members can leave the workspace, so they
   * are re-checked here as `createChatMention` does.
   */
  async createChatDm(input: {
    workspaceId: string;
    actorId: number;
    channelId: string;
    messageId: string;
    preview: string;
    excludeUserIds: number[];
  }): Promise<{ created: number }> {
    const members = await this.prisma.chatChannelMember.findMany({
      where: {
        channelId: input.channelId,
        userId: { notIn: unique([input.actorId, ...input.excludeUserIds]) },
        // A bot reads its DMs through its inbox, not a bell.
        user: { kind: 'person' },
      },
      select: { userId: true },
    });
    const candidates = members.map((m) => m.userId);
    if (candidates.length === 0) return { created: 0 };
    const memberIds = await this.chatMemberIdsAmong(
      input.workspaceId,
      candidates,
    );
    const recipients = candidates.filter((id) => memberIds.has(id));
    if (recipients.length === 0) return { created: 0 };

    const at = new Date();
    const rows = await Promise.all(
      recipients.map((recipientId) => {
        const row = chatRow(input, 'chat_dm', recipientId, input.channelId);
        const upsert = () =>
          this.prisma.notification.upsert({
            where: {
              recipientId_type_dedupeKey: {
                recipientId,
                type: 'chat_dm',
                dedupeKey: input.channelId,
              },
            },
            create: row as never,
            update: {
              actorId: input.actorId,
              commentId: input.messageId,
              preview: row.preview as string | null,
              readAt: null,
              createdAt: at,
            },
            select: { id: true },
          });
        // Two posts racing to create this row: the loser's insert hits the
        // unique key, and asked again it finds the row and folds into it.
        return upsert().catch((err: unknown) => {
          if (
            err instanceof Prisma.PrismaClientKnownRequestError &&
            err.code === 'P2002'
          ) {
            return upsert();
          }
          throw err;
        });
      }),
    );
    await this.publishAll(recipients);
    // Not awaited, as in `insert`.
    void this.push.notifyCreated(rows.map((r) => r.id));
    return { created: rows.length };
  }

  /**
   * A form with `settings.notify` accepted a response: tell the form
   * document's author (docs/design/forms/forms.md). Created server-side by
   * the submit path after the response commits; the honeypot's fake success
   * never reaches here.
   *
   * **One row per form per recipient**, keyed on the form id, like `chat_dm`:
   * `threadId` holds the first seq of the unread run and `commentId` the
   * latest, so the client reads the count as `latest - first + 1` (seqs are
   * gapless per form). While the row is unread a response folds into it —
   * silently within {@link FORM_RESPONSE_COALESCE_MS} of the row's
   * `createdAt`, and past it by moving the row to the top and pushing again.
   * A read row restarts the run at this response. Each fold is an
   * optimistic `updateMany` guarded on the values it read, retried when a
   * concurrent response or a mark-read got there first.
   *
   * Skipped when the author is gone, has left the workspace, the form is
   * trashed, or the respondent is the author. Never throws for those: a
   * response must not fail over its notification.
   */
  async createFormResponse(input: {
    formId: string;
    seq: number;
    /** The signed-in respondent of a `members` form; null for a link form. */
    respondentId: number | null;
  }): Promise<{ created: number }> {
    const form = await this.prisma.document.findUnique({
      where: { id: input.formId, ...LIVE_DOCUMENT },
      select: { workspaceId: true, authorID: true, title: true },
    });
    const recipientId = form?.authorID ?? null;
    if (!form || recipientId === null) return { created: 0 };
    if (recipientId === input.respondentId) return { created: 0 };
    const members = await this.memberIdsAmong(form.workspaceId, [recipientId]);
    if (!members.has(recipientId)) return { created: 0 };

    const seq = String(input.seq);
    const preview = sanitizePreview(form.title);
    const key = {
      recipientId,
      type: 'form_response',
      dedupeKey: input.formId,
    };
    for (let attempt = 0; attempt < FORM_RESPONSE_ATTEMPTS; attempt++) {
      const now = new Date();
      const existing = await this.prisma.notification.findUnique({
        where: { recipientId_type_dedupeKey: key },
        select: {
          id: true,
          readAt: true,
          createdAt: true,
          threadId: true,
          commentId: true,
        },
      });

      if (!existing) {
        try {
          const row = await this.prisma.notification.create({
            data: {
              ...key,
              actorId: input.respondentId,
              workspaceId: form.workspaceId,
              documentId: input.formId,
              threadId: seq,
              commentId: seq,
              preview,
              createdAt: now,
            },
            select: { id: true },
          });
          await this.surfaced(recipientId, row.id);
          return { created: 1 };
        } catch (err) {
          if (isUniqueViolation(err)) continue;
          throw err;
        }
      }

      if (existing.readAt === null) {
        const first = Math.min(
          Number(existing.threadId) || input.seq,
          input.seq,
        );
        const latest = Math.max(Number(existing.commentId) || 0, input.seq);
        const resurface =
          now.getTime() - existing.createdAt.getTime() >=
          FORM_RESPONSE_COALESCE_MS;
        const { count } = await this.prisma.notification.updateMany({
          where: {
            id: existing.id,
            readAt: null,
            threadId: existing.threadId,
            commentId: existing.commentId,
          },
          data: {
            actorId: input.respondentId,
            threadId: String(first),
            commentId: String(latest),
            preview,
            ...(resurface && { createdAt: now }),
          },
        });
        if (count === 0) continue;
        if (!resurface) return { created: 0 };
        await this.surfaced(recipientId, existing.id);
        return { created: 1 };
      }

      const { count } = await this.prisma.notification.updateMany({
        where: { id: existing.id, readAt: { not: null } },
        data: {
          actorId: input.respondentId,
          threadId: seq,
          commentId: seq,
          preview,
          readAt: null,
          createdAt: now,
        },
      });
      if (count === 0) continue;
      await this.surfaced(recipientId, existing.id);
      return { created: 1 };
    }
    this.logger.warn(
      `form_response for form ${input.formId} lost ${FORM_RESPONSE_ATTEMPTS} races`,
    );
    return { created: 0 };
  }

  /** A row became (or returned as) a new unread one: badge, then push. */
  private async surfaced(recipientId: number, id: string): Promise<void> {
    await this.publishAll([recipientId]);
    // Not awaited, as in `insert`.
    void this.push.notifyCreated([id]);
  }

  /**
   * The reader moved their read position in a DM: its `chat_dm` row is read
   * once that position reaches the message the row quotes. A message that
   * arrived since keeps it unread, as the channel's own badge does.
   */
  async readChatDm(recipientId: number, channelId: string): Promise<void> {
    const changed = await this.prisma.$executeRaw`
      UPDATE "Notification" n
      SET "readAt" = now() AT TIME ZONE 'UTC'
      FROM "ChatMessage" x, "ChatChannelMember" m
      WHERE n."recipientId" = ${recipientId}
        AND n.type = 'chat_dm'
        AND n."threadId" = ${channelId}
        AND n."readAt" IS NULL
        AND x.id = n."commentId"
        AND m."channelId" = ${channelId}
        AND m."userId" = ${recipientId}
        AND x.seq <= m."lastReadSeq"`;
    if (changed > 0) await this.publishAll([recipientId]);
  }

  /**
   * One page, newest first. The cursor is the `(createdAt, id)` pair of the
   * last row of the previous page: a timestamp alone would skip every row
   * sharing the boundary instant, and one report inserts its whole batch at a
   * single instant. `id` also breaks ordering ties so paging is stable.
   */
  async list(recipientId: number, cursor?: { before: Date; id?: string }) {
    return this.prisma.notification.findMany({
      where: cursor
        ? {
            recipientId,
            OR: [
              { createdAt: { lt: cursor.before } },
              ...(cursor.id
                ? [{ createdAt: cursor.before, id: { lt: cursor.id } }]
                : []),
            ],
          }
        : { recipientId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: LIST_PAGE_SIZE,
      select: LIST_SELECT,
    });
  }

  async unreadCount(recipientId: number): Promise<number> {
    return this.prisma.notification.count({
      where: { recipientId, readAt: null },
    });
  }

  /** Mark the caller's notifications read. Omitting `ids` marks all of them. */
  async markRead(recipientId: number, ids?: string[]): Promise<void> {
    await this.prisma.notification.updateMany({
      // Always scoped to the caller — an id from someone else's inbox matches
      // nothing rather than being marked read.
      where: ids
        ? { recipientId, readAt: null, id: { in: ids } }
        : { recipientId, readAt: null },
      data: { readAt: new Date() },
    });
    await this.publishAll([recipientId]);
  }

  /** Current stream summary for a user, used by the SSE poll fallback too. */
  async summaryFor(recipientId: number): Promise<NotificationSummary> {
    const [unreadCount, latest] = await Promise.all([
      this.unreadCount(recipientId),
      this.prisma.notification.findMany({
        where: { recipientId },
        // Same tiebreak as `list`. Without it two rows sharing the newest
        // `createdAt` — one report inserts its batch at a single timestamp —
        // let the planner return either, so `latestId` flips between polls and
        // the stream reads that as a change.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 1,
        select: { id: true },
      }),
    ]);
    return { unreadCount, latestId: latest[0]?.id ?? null };
  }

  private async insert(
    rows: Array<Record<string, unknown>>,
  ): Promise<{ created: number }> {
    if (rows.length === 0) return { created: 0 };

    // `skipDuplicates` lets the unique index absorb a client retry or a
    // double submit without a round trip to check first. A broadcast's rows
    // go in chunks, so no one statement grows with the channel. The rows come
    // back so the push fan-out reaches exactly the ones written, not the
    // absorbed duplicates a second report would otherwise push again.
    const created: Array<{ id: string }> = [];
    for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
      const batch = await this.prisma.notification.createManyAndReturn({
        data: rows.slice(i, i + INSERT_CHUNK) as never,
        skipDuplicates: true,
        select: { id: true },
      });
      created.push(...batch);
    }

    // Nothing was written (every row was an absorbed duplicate), so no badge
    // anywhere changed.
    if (created.length === 0) return { created: 0 };

    await this.publishAll(rows.map((r) => r.recipientId as number));
    // Not awaited: a push is a slow round trip to Apple that the caller must
    // not wait on, and it never throws, so a failed push cannot fail the
    // notification it is about.
    void this.push.notifyCreated(created.map((n) => n.id));
    return { created: created.length };
  }

  /**
   * Refresh these badges here at once, and tell the other replicas
   * (`NotificationBus`), whose subscribers used to wait for the 60 s poll.
   * This replica hears its own NOTIFY too; publishing a summary twice is
   * harmless, since the client sets its badge to the value.
   */
  private async publishAll(recipientIds: number[]): Promise<void> {
    const ids = unique(recipientIds);
    await Promise.all(ids.map((id) => this.publishSummary(id)));
    await this.bus?.announce(ids);
  }

  /**
   * Push a fresh summary to this user's connections on this replica.
   *
   * A summary costs two queries and `publish` only reaches *local*
   * subscribers, so computing one for a user with no connection here is pure
   * waste — a 20-recipient mention would otherwise fire 40 queries, most of
   * them discarded. Users connected to another replica hear of it through
   * `NotificationBus` (or, if that NOTIFY is lost, their replica's poll).
   */
  private async publishSummary(recipientId: number): Promise<void> {
    if (this.hub.subscriberCount(recipientId) === 0) return;
    this.hub.publish(recipientId, await this.summaryFor(recipientId));
  }

  /** Which of these users belong to the workspace. */
  private async memberIdsAmong(
    workspaceId: string,
    userIds: number[],
  ): Promise<Set<number>> {
    const rows = await this.prisma.workspaceMember.findMany({
      where: { workspaceId, userId: { in: unique(userIds) } },
      select: { userId: true },
    });
    return new Set(rows.map((r) => r.userId));
  }

  /**
   * Which of these users a chat notification may reach: members of the
   * workspace, and nobody while it has chat off. The chat services already
   * refuse the post that would notify; this also catches one accepted just
   * before an owner turned chat off, and any later caller. It is a read, not
   * a lock: a notification already past it is still written and pushed.
   */
  private async chatMemberIdsAmong(
    workspaceId: string,
    userIds: number[],
  ): Promise<Set<number>> {
    const rows = await this.prisma.workspaceMember.findMany({
      where: {
        workspaceId,
        userId: { in: unique(userIds) },
        workspace: { chatEnabled: true },
      },
      select: { userId: true },
    });
    return new Set(rows.map((r) => r.userId));
  }
}

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
  );
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

/**
 * One chat notification row. The preview is flattened before sanitizing so a
 * mention reads as `@username` rather than the raw `@[username](id)` token.
 */
function chatRow(
  input: {
    workspaceId: string;
    actorId: number;
    channelId: string;
    messageId: string;
    preview: string;
  },
  type: 'chat_mention' | 'chat_thread_reply' | 'chat_dm',
  recipientId: number,
  dedupeKey: string,
): Record<string, unknown> {
  return {
    type,
    recipientId,
    actorId: input.actorId,
    workspaceId: input.workspaceId,
    documentId: null,
    threadId: input.channelId,
    commentId: input.messageId,
    dedupeKey,
    preview: sanitizePreview(chatPlainText(input.preview)),
  };
}
