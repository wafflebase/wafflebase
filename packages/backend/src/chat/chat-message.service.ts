import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ChatChannel, ChatMessage, Prisma } from '@prisma/client';
import { chatMentionIds } from '@wafflebase/core/chat-markdown';
import { PrismaService } from '../database/prisma.service';
import {
  MAX_RECIPIENTS,
  NotificationService,
} from '../notification/notification.service';
import {
  AccessContext,
  BroadcastContext,
  canPost,
  mayBroadcast,
  mentionOutcome,
} from './chat-access';
import {
  BROADCAST_IDS,
  BROADCAST_MAX_RECIPIENTS,
  BROADCAST_RATE_LIMIT,
  BroadcastKind,
  broadcastRateLimited,
  broadcastsIn,
  recentBroadcastCount,
} from './chat-broadcast';
import { ChatAgentTaskTrigger } from './chat-agent-tasks';
import { ChatBus } from './chat-bus';
import { ChatChannelService } from './chat-channel.service';
import { canonicalMentions } from './chat-mentions';
import { reactionSummaries, recordSentEmoji } from './chat-reactions';
import { MAX_BODY_LENGTH } from './chat.dto';
import {
  ChatDocumentRefService,
  describeError,
  REFS_INCLUDE,
  RefRow,
  toRefDtos,
} from './chat-document-refs';
import { ChatPresenceService } from './chat-presence.service';
import { announceMessageUpdate } from './chat-announce';
import {
  ChatUnfurlService,
  toUnfurlDtos,
  UNFURLS_INCLUDE,
  UnfurlRow,
} from './unfurl/chat-unfurl.service';
import {
  assertNoDmBlock,
  blockedByViewer,
  blockersOf,
} from '../moderation/user-blocks';
import {
  ChannelKind,
  ChatContextDto,
  ChatMessageDto,
  ChatSystemKind,
  UserKind,
} from './chat.types';
import {
  assembleWindow,
  ContextQuery,
  exactlyOneAnchor,
  splitLimit,
} from './chat-context';
import {
  toUserSummary,
  USER_SUMMARY_SELECT,
  UserSummaryRow,
} from './chat-user';

export const PAGE_SIZE = 50;

/** Where a body comes from, for `mayBroadcast`. */
interface BroadcastOrigin {
  mode: 'post' | 'edit';
  authorId: number;
  threadRootId: string | null;
  alsoInChannel: boolean;
  apiKeyId: string | null;
  /** Posted with an API key or OAuth token, not a session. */
  viaToken?: boolean;
  /** Edit only: the body as stored before this edit. */
  stored?: string;
}

/** A person (never a bot) who still belongs to the channel's workspace. */
function personInWorkspace(channel: ChatChannel): Prisma.UserWhereInput {
  return {
    kind: 'person',
    workspaceMembers: { some: { workspaceId: channel.workspaceId } },
  };
}

/**
 * Twenty parallel posts to one channel queue on its row lock, each holding a
 * pooled connection while it waits, so Prisma's 2 s default for acquiring
 * one is too tight for a busy channel.
 */
const POST_TRANSACTION = { maxWait: 10_000, timeout: 10_000 };

const DELETED_ROOT = 'That message was deleted, so it cannot be replied to';
const DELETED_REPLAY = 'That message was sent and has since been deleted';

const AUTHOR = { select: USER_SUMMARY_SELECT } as const;

/**
 * What a message read includes: its author, its document cards and its
 * link previews.
 */
export const MESSAGE_INCLUDE = {
  author: AUTHOR,
  refs: REFS_INCLUDE,
  unfurls: UNFURLS_INCLUDE,
  channel: { select: { workspaceId: true } },
} as const;

export type MessageRow = ChatMessage & {
  author: UserSummaryRow | null;
  refs?: RefRow[];
  unfurls?: UnfurlRow[];
  channel?: { workspaceId: string };
};

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
  );
}

/** An idempotent retry's answer: the earlier message, unless it is gone. */
function replayed(row: MessageRow): ChatMessageDto {
  if (row.deletedAt !== null) throw new ConflictException(DELETED_REPLAY);
  return toDto(row);
}

function toDto(m: MessageRow): ChatMessageDto {
  return {
    id: m.id,
    channelId: m.channelId,
    seq: Number(m.seq),
    author: m.author ? toUserSummary(m.author) : null,
    body: m.deletedAt ? '' : m.body,
    threadRootId: m.threadRootId,
    alsoInChannel: m.alsoInChannel,
    replyCount: m.replyCount,
    lastReplyAt: m.lastReplyAt ? m.lastReplyAt.toISOString() : null,
    editedAt: m.editedAt ? m.editedAt.toISOString() : null,
    deleted: m.deletedAt !== null,
    createdAt: m.createdAt.toISOString(),
    refs:
      m.deletedAt || !m.channel ? [] : toRefDtos(m.refs, m.channel.workspaceId),
    // `toDtos` empties them again when unfurl is off.
    unfurls: m.deletedAt ? [] : toUnfurlDtos(m.unfurls),
    // A new message has none; reads fill them in through `toDtos`.
    reactions: [],
    // Viewer-relative, like `reactions`: `toDtos` fills them in.
    reportedByMe: false,
    authorBlocked: false,
    systemKind: (m.systemKind as ChatSystemKind | null) ?? null,
  };
}

/** Trimmed, non-empty and within the cap, or a 400. */
function checkBody(raw: string): string {
  const body = raw.trim();
  if (body.length === 0) {
    throw new BadRequestException('Message body must not be empty');
  }
  if (body.length > MAX_BODY_LENGTH) {
    throw new BadRequestException(
      `Message body must be at most ${MAX_BODY_LENGTH} characters`,
    );
  }
  return body;
}

/**
 * Messages, threads and read position. Authorization is
 * `ChatChannelService.resolve` (read) plus `canPost` (write); this service
 * adds only what is specific to a message: author-only edits and the `seq`
 * allocation that orders a channel.
 */
@Injectable()
export class ChatMessageService {
  private readonly logger = new Logger(ChatMessageService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChatChannelService,
    private readonly bus: ChatBus,
    private readonly notifications: NotificationService,
    private readonly documentRefs: ChatDocumentRefService,
    private readonly agentTasks: ChatAgentTaskTrigger,
    private readonly presence: ChatPresenceService,
    private readonly unfurls: ChatUnfurlService,
  ) {}

  /**
   * Whether `userId` may post in `channel` now, as resolved by
   * `ChatChannelService.resolve`: a 409 for an archived channel, a 403 for a
   * DM a block stands in, in either direction, including one that was open
   * before it (docs/design/report-and-block.md). `post` runs it itself; a
   * caller with work to do before posting (the share extension stores
   * files first) runs it up front so a refusal costs nothing.
   */
  async assertCanPost(
    userId: number,
    channel: Pick<ChatChannel, 'id' | 'kind'>,
    ctx: AccessContext,
  ): Promise<void> {
    if (!canPost(ctx)) throw new ConflictException('Channel is archived');
    if (channel.kind !== 'dm') return;
    const others = await this.prisma.chatChannelMember.findMany({
      where: { channelId: channel.id, userId: { not: userId } },
      select: { userId: true },
    });
    await assertNoDmBlock(
      this.prisma,
      userId,
      others.map((m) => m.userId),
    );
  }

  /**
   * Posts a message. One transaction allocates the next `seq` under the
   * channel's row lock, inserts, bumps a thread root's reply count, and moves
   * the author's read position to their own message — joining a public
   * channel they were not in, which is what posting there means. A
   * thread-only reply joins too but leaves an existing read position alone,
   * since replying in a thread is not reading the channel. Only after
   * it commits do other replicas hear of it, so nobody is told about a
   * message they cannot fetch yet.
   *
   * A `clientId` makes the post idempotent per author and channel: a retry
   * whose first attempt did reach the server — the response was lost, or a
   * reload cut it off — gets that message back, with no second `seq`, event
   * or notification. Two attempts racing both miss the lookup; the unique
   * index lets one insert win and the other reads the winner. If that message
   * has since been deleted the retry is a 409, a refusal the client reports
   * and does not retry: the blank row is not a send that just landed, and a
   * fresh insert would collide with the same `clientId`.
   *
   * `agentTaskId` and `apiKeyId` are for a bot answering through
   * `/api/v1/…/agent/tasks/:id/reply`: the task the message belongs to, and
   * the key that posted it. The chat routes never set them.
   */
  async post(
    userId: number,
    channelId: string,
    data: {
      body: string;
      threadRootId?: string;
      alsoInChannel?: boolean;
      clientId?: string;
      agentTaskId?: string;
      apiKeyId?: string;
      viaToken?: boolean;
    },
  ): Promise<ChatMessageDto> {
    checkBody(data.body);
    const { channel, ctx } = await this.channels.resolve(userId, channelId);
    const clientId = data.clientId ?? null;
    if (clientId !== null) {
      // Before the archive check: a send that landed just before the
      // channel was archived still reports success on retry.
      const earlier = await this.findByClientId(userId, channelId, clientId);
      if (earlier) return replayed(earlier);
    }
    // After the replay above, so a send that landed before the channel was
    // archived or the block was placed still reports success.
    await this.assertCanPost(userId, channel, ctx);
    const threadRootId = data.threadRootId ?? null;
    const body = await this.canonicalBody(data.body, channel, {
      mode: 'post',
      authorId: userId,
      threadRootId,
      alsoInChannel: threadRootId !== null && data.alsoInChannel === true,
      apiKeyId: data.apiKeyId ?? null,
      viaToken: data.viaToken === true || data.apiKeyId !== undefined,
    });
    const broadcasts = broadcastsIn(body);

    if (threadRootId !== null) {
      const root = await this.prisma.chatMessage.findUnique({
        where: { id: threadRootId },
        select: { channelId: true, threadRootId: true, deletedAt: true },
      });
      if (!root || root.channelId !== channelId || root.threadRootId !== null) {
        throw new BadRequestException(
          'threadRootId must be a top-level message in this channel',
        );
      }
      if (root.deletedAt !== null) throw new ConflictException(DELETED_ROOT);
    }
    // "Also send to channel" only means something for a reply.
    const alsoInChannel = threadRootId !== null && data.alsoInChannel === true;

    const inserting = this.prisma.$transaction(async (tx) => {
      // The archive check is repeated here, under the lock, so a channel
      // archived after `resolve` cannot take one more message.
      const allocated = await tx.$queryRaw<{ lastSeq: bigint }[]>`
        UPDATE "ChatChannel"
        SET "lastSeq" = "lastSeq" + 1,
            "lastMessageAt" = now() AT TIME ZONE 'UTC'
        WHERE id = ${channelId} AND "archivedAt" IS NULL
        RETURNING "lastSeq"`;
      if (allocated.length === 0) {
        throw new ConflictException('Channel is archived');
      }
      const seq = allocated[0].lastSeq;
      // Under the channel's row lock, so concurrent posts on any replica
      // serialize here; the throw rolls the `lastSeq` bump back.
      if (broadcasts.size > 0) {
        const sent = await recentBroadcastCount(tx, channelId, userId, seq);
        if (sent >= BROADCAST_RATE_LIMIT) {
          throw broadcastRateLimited(
            channel.name,
            broadcasts.has('channel') ? 'channel' : 'here',
          );
        }
      }

      const message = await tx.chatMessage.create({
        data: {
          channelId,
          seq,
          authorId: userId,
          body,
          threadRootId,
          alsoInChannel,
          clientId,
          agentTaskId: data.agentTaskId ?? null,
          apiKeyId: data.apiKeyId ?? null,
        },
        include: { author: AUTHOR },
      });
      if (threadRootId !== null) {
        // `deletedAt: null` again under the write: a root deleted after the
        // check above takes no reply, and the whole post rolls back.
        const { count } = await tx.chatMessage.updateMany({
          where: { id: threadRootId, deletedAt: null },
          data: {
            replyCount: { increment: 1 },
            lastReplyAt: message.createdAt,
          },
        });
        if (count === 0) throw new ConflictException(DELETED_ROOT);
      }
      // A message in the channel's own flow (top-level, or a reply also
      // sent to it) is posting there, so it reads everything up to it. A
      // thread-only reply is not: the author may never have seen the
      // channel's latest messages, so an existing read position stays put.
      // Either way a non-member joins, at the tail, as `join` would.
      if (threadRootId === null || alsoInChannel) {
        await tx.$executeRaw`
          INSERT INTO "ChatChannelMember" ("channelId", "userId", "lastReadSeq")
          VALUES (${channelId}, ${userId}, ${seq})
          ON CONFLICT ("channelId", "userId") DO UPDATE
          SET "lastReadSeq" = GREATEST(
            "ChatChannelMember"."lastReadSeq", EXCLUDED."lastReadSeq")`;
      } else {
        await tx.$executeRaw`
          INSERT INTO "ChatChannelMember" ("channelId", "userId", "lastReadSeq")
          VALUES (${channelId}, ${userId}, ${seq})
          ON CONFLICT ("channelId", "userId") DO NOTHING`;
      }
      return message;
    }, POST_TRANSACTION);
    let duplicate: MessageRow | null = null;
    const created = await inserting.catch(async (err: unknown) => {
      if (clientId === null || !isUniqueViolation(err)) throw err;
      duplicate = await this.findByClientId(userId, channelId, clientId);
      if (!duplicate) throw err;
      return duplicate;
    });
    if (duplicate) return replayed(duplicate);

    const dto = toDto(created);
    dto.refs = await this.documentRefs.sync(dto.id, channel, body);
    // Never throws: the cached previews now, the rest announced as they land.
    dto.unfurls = await this.unfurls.schedule({ id: dto.id, channelId, body });
    await recordSentEmoji(this.prisma, userId, body);
    try {
      await this.bus.notifyMessage({
        t: 'msg',
        c: channelId,
        w: channel.workspaceId,
        s: dto.seq,
        r: threadRootId,
        a: userId,
        i: alsoInChannel,
      });
    } catch (err) {
      // Committed already: a client that misses this event catches up by
      // `after=<seq>` on its next reconnect, whereas failing the request
      // would invite a retry that posts the message twice.
      this.logger.warn(
        `chat message notify failed for ${channelId}: ${String(err)}`,
      );
    }
    if (!ctx.isChannelMember) {
      await this.channels.announceMembership(channelId);
    }
    await this.afterPost(dto, channel, ctx);
    return dto;
  }

  /** The message this author already posted to the channel under `clientId`. */
  private findByClientId(
    userId: number,
    channelId: string,
    clientId: string,
  ): Promise<MessageRow | null> {
    return this.prisma.chatMessage.findFirst({
      where: { channelId, authorId: userId, clientId },
      // The earlier send's cards come back with it.
      include: MESSAGE_INCLUDE,
    });
  }

  /**
   * One page of a channel, oldest first. Without a cursor it is the newest
   * page; `before` pages back and `after` pages forward (the catch-up
   * cursor). Without `thread` only the channel's own flow is returned —
   * top-level messages and replies also sent to it. With `thread` it is that
   * thread, root first, since the root has the lowest `seq` in it.
   */
  async page(
    userId: number,
    channelId: string,
    query: { before?: number; after?: number; thread?: string },
  ): Promise<ChatMessageDto[]> {
    await this.channels.resolve(userId, channelId);

    const where = await this.flowWhere(channelId, query.thread);
    const seq: Prisma.BigIntFilter = {};
    if (query.before !== undefined) seq.lt = BigInt(query.before);
    if (query.after !== undefined) seq.gt = BigInt(query.after);
    if (query.before !== undefined || query.after !== undefined) {
      where.seq = seq;
    }

    const forward = query.after !== undefined;
    const rows = await this.prisma.chatMessage.findMany({
      where,
      orderBy: { seq: forward ? 'asc' : 'desc' },
      take: PAGE_SIZE,
      include: MESSAGE_INCLUDE,
    });
    if (!forward) rows.reverse();
    return this.toDtos(rows, userId);
  }

  /**
   * The rows `page` and `context` read: the channel's own flow (top-level
   * messages and replies also sent to it), or with `thread` that thread, root
   * first. A `thread` that is not a root of this channel is a 404.
   */
  private async flowWhere(
    channelId: string,
    thread: string | undefined,
  ): Promise<Prisma.ChatMessageWhereInput> {
    const where: Prisma.ChatMessageWhereInput = { channelId };
    if (thread !== undefined) {
      const root = await this.prisma.chatMessage.findUnique({
        where: { id: thread },
        select: { channelId: true, threadRootId: true },
      });
      if (!root || root.channelId !== channelId || root.threadRootId !== null) {
        throw new NotFoundException('Thread not found');
      }
      where.OR = [{ id: thread }, { threadRootId: thread }];
    } else {
      where.OR = [{ threadRootId: null }, { alsoInChannel: true }];
    }
    return where;
  }

  /**
   * A window of the channel (or one thread) around one anchor, for a deep
   * link, a jump to date or a search result
   * (docs/design/chat-message-links.md § API). Two range reads around the
   * anchor's `seq`, each one row long so the spare row answers `hasOlder` /
   * `hasNewer`. A thread-only reply named without `thread` anchors the
   * channel on its root and says which thread to open. An unknown message,
   * one in another channel, and one outside the given thread are the same
   * 404, so a window never confirms what the caller cannot read.
   */
  async context(
    userId: number,
    channelId: string,
    query: ContextQuery,
  ): Promise<ChatContextDto> {
    const anchor = exactlyOneAnchor(query);
    await this.channels.resolve(userId, channelId);
    const where = await this.flowWhere(channelId, query.thread);
    const split = splitLimit(query.limit ?? PAGE_SIZE);

    let anchorSeq: bigint | null = null;
    let found: NonNullable<ChatContextDto['anchor']> | null = null;
    if (anchor.kind === 'message') {
      const row = await this.prisma.chatMessage.findUnique({
        where: { id: anchor.id },
        select: {
          id: true,
          channelId: true,
          seq: true,
          threadRootId: true,
          alsoInChannel: true,
        },
      });
      const inScope =
        !!row &&
        row.channelId === channelId &&
        (query.thread === undefined ||
          row.id === query.thread ||
          row.threadRootId === query.thread);
      if (!row || !inScope) throw new NotFoundException('Message not found');
      if (
        query.thread === undefined &&
        row.threadRootId !== null &&
        !row.alsoInChannel
      ) {
        // A thread-only reply is not in the channel's flow: centre on its
        // root, which is, and hand the thread back to open.
        const root = await this.prisma.chatMessage.findUnique({
          where: { id: row.threadRootId },
          select: { id: true, seq: true },
        });
        if (!root) throw new NotFoundException('Message not found');
        anchorSeq = root.seq;
        found = {
          messageId: root.id,
          threadRootId: root.id,
          targetSeq: Number(row.seq),
        };
      } else {
        anchorSeq = row.seq;
        found = {
          messageId: row.id,
          threadRootId: null,
          targetSeq: Number(row.seq),
        };
      }
    } else if (anchor.kind === 'around') {
      anchorSeq = BigInt(anchor.seq);
    } else {
      // `(channelId, createdAt)` index: a range scan in time order that
      // stops at the first row in the flow.
      const first = await this.prisma.chatMessage.findFirst({
        where: { ...where, createdAt: { gte: anchor.at } },
        orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
        select: { seq: true },
      });
      anchorSeq = first ? first.seq : null;
    }

    if (anchorSeq !== null) {
      const [olderDesc, newerAsc] = await Promise.all([
        this.prisma.chatMessage.findMany({
          where: { ...where, seq: { lt: anchorSeq } },
          orderBy: { seq: 'desc' },
          take: split.older + 1,
          include: MESSAGE_INCLUDE,
        }),
        this.prisma.chatMessage.findMany({
          where: { ...where, seq: { gte: anchorSeq } },
          orderBy: { seq: 'asc' },
          take: split.newer + 1,
          include: MESSAGE_INCLUDE,
        }),
      ]);
      // An `around` past the last message has nothing at or after it.
      if (newerAsc.length > 0) {
        const { rows, hasOlder, hasNewer } = assembleWindow(
          olderDesc,
          newerAsc,
          split,
        );
        return {
          messages: await this.toDtos(rows, userId),
          anchor: found ?? {
            messageId: newerAsc[0].id,
            threadRootId: null,
            targetSeq: null,
          },
          hasOlder,
          hasNewer,
        };
      }
    }

    // Past the end: the newest rows, as the first page would be.
    const limit = split.older + split.newer;
    const newest = await this.prisma.chatMessage.findMany({
      where,
      orderBy: { seq: 'desc' },
      take: limit + 1,
      include: MESSAGE_INCLUDE,
    });
    const hasOlder = newest.length > limit;
    return {
      messages: await this.toDtos(newest.slice(0, limit).reverse(), userId),
      anchor: null,
      hasOlder,
      hasNewer: false,
    };
  }

  /**
   * One message, for a deep link that knows only its id (the bell carries a
   * channel and a message, and only the message says whether it is a thread
   * reply). A message in a channel the caller cannot read is 404, exactly as
   * an unknown id is.
   */
  async get(
    userId: number,
    messageId: string,
    workspaceIdOrSlug?: string,
  ): Promise<ChatMessageDto> {
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      include: MESSAGE_INCLUDE,
    });
    if (!message) throw new NotFoundException('Message not found');
    await this.channels.resolve(userId, message.channelId, workspaceIdOrSlug);
    const [dto] = await this.toDtos([message], userId);
    return dto;
  }

  /**
   * Edit one's own message. Another author's message, a deleted one, and one
   * in a channel the caller can no longer read are all the same 404. The bell
   * follows the edit (`afterEdit`): its previews quote the new text, a
   * mention taken out takes its notification with it, and one put in
   * notifies as a post would.
   */
  async edit(
    userId: number,
    messageId: string,
    body: string,
    workspaceIdOrSlug?: string,
  ): Promise<ChatMessageDto> {
    checkBody(body);
    const { message, channel, ctx } = await this.ownMessage(
      userId,
      messageId,
      workspaceIdOrSlug,
    );
    const text = await this.canonicalBody(body, channel, {
      mode: 'edit',
      authorId: userId,
      threadRootId: message.threadRootId,
      alsoInChannel: message.alsoInChannel,
      apiKeyId: null,
      stored: message.body,
    });
    // `deletedAt: null` in the write itself: a delete that commits after
    // `ownMessage` read the row must not have its cleared body written back.
    const { count } = await this.prisma.chatMessage.updateMany({
      where: { id: messageId, deletedAt: null },
      data: { body: text, editedAt: new Date() },
    });
    if (count === 0) throw new NotFoundException('Message not found');
    // The re-read below carries the refs as stored: the new body's on
    // success, none after a failed sync (which clears them to match).
    await this.documentRefs.sync(messageId, channel, text);
    // Never throws; the re-read below carries the previews already cached.
    await this.unfurls.schedule({
      id: messageId,
      channelId: channel.id,
      body: text,
    });
    await recordSentEmoji(this.prisma, userId, text, message.body);
    const updated = await this.prisma.chatMessage.findUniqueOrThrow({
      where: { id: messageId },
      include: MESSAGE_INCLUDE,
    });
    await this.announceUpdate(message, channel);
    // Through `toDtos`: the client lays this answer over its cached row,
    // and one without reactions would wipe the message's chips.
    const [dto] = await this.toDtos([updated], userId);
    await this.afterEdit(dto, channel, ctx);
    return dto;
  }

  /**
   * Soft delete: the row stays so its `seq` keeps the channel gap-free and a
   * thread root keeps its replies reachable. The body is cleared, and so are
   * the bell rows that quote it — a `chat_mention`, `chat_thread_reply` or
   * `chat_dm` carries a preview of the message in `commentId` — so the text
   * is gone from the database and not merely hidden. A deleted reply no longer
   * counts on its root: `replyCount` is recounted from the replies still
   * standing and `lastReplyAt` falls back to the newest of them.
   *
   * The author may delete their message; so may a workspace owner who can
   * read the channel, which is how a report is acted on in the workspace
   * (docs/design/report-and-block.md). An owner's delete is moderation, so
   * it is allowed in an archived channel too and closes the open reports
   * about the message as actioned. Anyone else gets the same 404 as for a
   * message that does not exist.
   */
  async remove(
    userId: number,
    messageId: string,
    workspaceIdOrSlug?: string,
  ): Promise<void> {
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
    });
    if (!message || message.deletedAt) {
      throw new NotFoundException('Message not found');
    }
    const { channel, ctx } = await this.channels.resolve(
      userId,
      message.channelId,
      workspaceIdOrSlug,
    );
    const isAuthor = message.authorId === userId;
    if (isAuthor && canPost(ctx)) {
      await this.softDelete(message, channel, null);
      return;
    }
    // Owner authority before the author-only archive rule, so an owner can
    // still remove their own message from an archived channel, as they can
    // anyone else's there.
    const member = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: { workspaceId: channel.workspaceId, userId },
      },
      select: { role: true },
    });
    if (member?.role === 'owner') {
      await this.softDelete(message, channel, { moderatorId: userId });
      return;
    }
    if (isAuthor) throw new ConflictException('Channel is archived');
    throw new NotFoundException('Message not found');
  }

  /**
   * A moderator removes a reported message from the queue
   * (`/admin/reports`). Moderators belong to no workspace, so there is no
   * channel access to check: the moderator allowlist is the authority, and
   * the route's guard enforces it. False when the message is already gone.
   *
   * The delete and the closing of every open report about the message are
   * one transaction (`softDelete`), so a failed delete leaves the reports
   * open for a retry rather than closed over a message still visible.
   * `note` is the moderator's resolution note for those reports.
   */
  async removeAsModerator(
    messageId: string,
    moderatorId: number,
    note?: string | null,
  ): Promise<boolean> {
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      include: { channel: true },
    });
    if (!message || message.deletedAt) return false;
    const { channel, ...row } = message;
    try {
      await this.softDelete(row, channel, { moderatorId, note });
    } catch (err) {
      if (err instanceof NotFoundException) return false;
      throw err;
    }
    return true;
  }

  /**
   * The delete itself, for the author (`moderation` null) or a moderator: a
   * workspace owner or a queue moderator. A moderator's delete also closes
   * every open report about the message, inside the same transaction, so the
   * queue never shows a removed message as still waiting, and never a report
   * closed over a message that is still there.
   */
  private async softDelete(
    message: ChatMessage,
    channel: ChatChannel,
    moderation: { moderatorId: number; note?: string | null } | null,
  ): Promise<void> {
    const messageId = message.id;
    await this.prisma.$transaction(async (tx) => {
      // `deletedAt: null` under the write, so of two racing deletes only
      // one goes on to touch the root.
      const { count } = await tx.chatMessage.updateMany({
        where: { id: messageId, deletedAt: null },
        data: { body: '', deletedAt: new Date() },
      });
      if (count === 0) throw new NotFoundException('Message not found');
      if (moderation !== null) {
        await tx.contentReport.updateMany({
          where: {
            targetType: 'chat_message',
            targetId: messageId,
            status: 'open',
          },
          data: {
            status: 'actioned',
            resolvedBy: moderation.moderatorId,
            resolvedAt: new Date(),
            resolutionNote: moderation.note?.trim() || 'Message deleted',
          },
        });
      }
      await tx.chatDocumentRef.deleteMany({ where: { messageId } });
      await tx.chatMessageUnfurl.deleteMany({ where: { messageId } });
      // Gone from the database, not hidden, as the body is.
      await tx.chatMessageReaction.deleteMany({ where: { messageId } });
      await tx.notification.deleteMany({
        where: {
          commentId: messageId,
          type: { in: ['chat_mention', 'chat_thread_reply', 'chat_dm'] },
        },
      });
      if (message.threadRootId !== null) {
        // Lock the root first, in its own statement: a racing reply holds
        // this lock from its `replyCount` bump until it commits, and under
        // READ COMMITTED only a statement started after the lock is granted
        // sees that reply. A recount inside the locking UPDATE itself would
        // read the older snapshot and miss it.
        await tx.$queryRaw`
          SELECT 1 FROM "ChatMessage"
          WHERE id = ${message.threadRootId} FOR UPDATE`;
        // A recount, not a decrement, so a count that ever drifted heals
        // here rather than being carried forward.
        await tx.$executeRaw`
          UPDATE "ChatMessage" r
          SET "replyCount" = (
                SELECT count(*) FROM "ChatMessage" x
                WHERE x."threadRootId" = r.id AND x."deletedAt" IS NULL),
              "lastReplyAt" = (
                SELECT max(x."createdAt") FROM "ChatMessage" x
                WHERE x."threadRootId" = r.id AND x."deletedAt" IS NULL)
          WHERE r.id = ${message.threadRootId}`;
      }
    });
    await this.announceUpdate(message, channel);
  }

  /**
   * Map rows read with `MESSAGE_INCLUDE` to DTOs for `viewerId`, with their
   * reactions. Every read that returns messages goes through here, so none
   * can forget a field: two queries for the reactions however many rows
   * there are (`reactionSummaries`), none for a deleted message, which
   * shows no reactions.
   */
  async toDtos(
    rows: MessageRow[],
    viewerId: number,
  ): Promise<ChatMessageDto[]> {
    const dtos = rows.map(toDto);
    if (!this.unfurls.enabled) for (const dto of dtos) dto.unfurls = [];
    const live = dtos.filter((d) => !d.deleted);
    const liveIds = live.map((d) => d.id);
    const authorIds = live.flatMap((d) => (d.author ? [d.author.id] : []));
    // The viewer's filters (docs/design/report-and-block.md): what they
    // reported and whom they blocked, one query each per page.
    const [reactions, reported, blocked] = await Promise.all([
      reactionSummaries(this.prisma, liveIds, viewerId),
      this.reportedBy(viewerId, liveIds),
      blockedByViewer(this.prisma, viewerId, authorIds),
    ]);
    for (const dto of dtos) {
      dto.reactions = reactions.get(dto.id) ?? [];
      dto.reportedByMe = reported.has(dto.id);
      dto.authorBlocked = !!dto.author && blocked.has(dto.author.id);
    }
    return dtos;
  }

  /** Of `messageIds`, the ones `viewerId` has reported. */
  private async reportedBy(
    viewerId: number,
    messageIds: string[],
  ): Promise<Set<string>> {
    if (messageIds.length === 0) return new Set();
    const rows = await this.prisma.contentReport.findMany({
      where: {
        reporterId: viewerId,
        targetType: 'chat_message',
        targetId: { in: messageIds },
      },
      select: { targetId: true },
    });
    return new Set(rows.map((r) => r.targetId));
  }

  /**
   * Remove one link preview from one's own message
   * (docs/design/chat-link-previews.md § Wire shape). `url` is the link as
   * written, or any spelling that normalizes the same. Who may do it is who
   * may edit (`ownMessage`): anyone else, and a link the message does not
   * carry, get a 404. The dismissal sticks across edits.
   */
  async dismissUnfurl(
    userId: number,
    messageId: string,
    url: string,
    workspaceIdOrSlug?: string,
  ): Promise<void> {
    const { message, channel } = await this.ownMessage(
      userId,
      messageId,
      workspaceIdOrSlug,
    );
    if (!(await this.unfurls.dismiss(messageId, url))) {
      throw new NotFoundException('Preview not found');
    }
    await this.announceUpdate(message, channel);
  }

  /**
   * Advance the caller's read position. `GREATEST` keeps it from moving
   * backwards when two tabs report out of order, and it is capped at the
   * channel's last allocated `seq` so a client cannot pre-read messages that
   * do not exist yet. A public channel the caller has not joined has no read
   * position, so there is nothing to move. In a DM, reading as far as the
   * message its bell row quotes clears that row (`readChatDm`).
   */
  async markRead(
    userId: number,
    channelId: string,
    seq: number,
  ): Promise<void> {
    const { channel } = await this.channels.resolve(userId, channelId);
    await this.prisma.$executeRaw`
      UPDATE "ChatChannelMember" m
      SET "lastReadSeq" = GREATEST(m."lastReadSeq", LEAST(${BigInt(seq)}, c."lastSeq"))
      FROM "ChatChannel" c
      WHERE c.id = m."channelId"
        AND m."channelId" = ${channelId}
        AND m."userId" = ${userId}`;
    if (channel.kind === 'dm') {
      // The read has committed; a bell that fails to follow must not
      // answer 500 and have the client undo it.
      try {
        await this.notifications.readChatDm(userId, channelId);
      } catch (err) {
        this.logger.warn(
          `chat dm bell read failed for ${channelId}: ${describeError(err)}`,
        );
      }
    }
  }

  private async ownMessage(
    userId: number,
    messageId: string,
    workspaceIdOrSlug?: string,
  ): Promise<{
    message: ChatMessage;
    channel: ChatChannel;
    ctx: AccessContext;
  }> {
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
    });
    if (!message || message.authorId !== userId || message.deletedAt) {
      throw new NotFoundException('Message not found');
    }
    const { channel, ctx } = await this.channels.resolve(
      userId,
      message.channelId,
      workspaceIdOrSlug,
    );
    if (!canPost(ctx)) throw new ConflictException('Channel is archived');
    return { message, channel, ctx };
  }

  /** `announceMessageUpdate` for this service's edits and deletes. */
  private async announceUpdate(
    message: ChatMessage,
    channel: ChatChannel,
  ): Promise<void> {
    await announceMessageUpdate(this.bus, this.logger, message, channel);
  }

  /**
   * The body as stored: every mention token rewritten to its target's real
   * username, so `@[ceo](42)` cannot dress user 42 up as somebody else. A
   * token whose id is not a member of the workspace is flattened to plain
   * `@name` — it names nobody who could be notified or rendered as a chip.
   * So is a token naming somebody who cannot read the channel (outside a
   * private channel or a DM): a chip would offer them a link to a channel
   * they cannot open, and the mention could never notify them anyway.
   * `canonicalMentions` repeats that to a fixpoint, so a flattened token
   * cannot hand its brackets to the text around it and re-form a token
   * nobody resolved. The result is checked again, since a longer real
   * username can push a body past the cap.
   */
  private async canonicalBody(
    raw: string,
    channel: ChatChannel,
    origin: BroadcastOrigin,
  ): Promise<string> {
    const ids = [
      ...new Set(
        chatMentionIds(raw)
          .filter((id) => /^[1-9]\d*$/.test(id))
          .map(Number)
          .filter((id) => Number.isSafeInteger(id)),
      ),
    ];
    const users =
      ids.length === 0
        ? []
        : await this.prisma.user.findMany({
            where: {
              id: { in: ids },
              workspaceMembers: { some: { workspaceId: channel.workspaceId } },
              ...(channel.kind === 'public'
                ? {}
                : { chatMemberships: { some: { channelId: channel.id } } }),
            },
            select: { id: true, username: true },
          });
    const names = new Map(users.map((u) => [String(u.id), u.username]));
    // A broadcast stays a token only where `mayBroadcast` allows it, under
    // its fixed name; anywhere else it flattens like an unresolved mention.
    for (const kind of await this.allowedBroadcasts(raw, channel, origin)) {
      names.set(BROADCAST_IDS[kind], kind);
    }
    const body = canonicalMentions(raw, names);
    if (body === null) {
      throw new BadRequestException('Message body has malformed mentions');
    }
    return checkBody(body);
  }

  /**
   * The broadcasts `raw` asks for that `mayBroadcast` allows. The facts it
   * needs cost two queries, so they are read only for a body that asks.
   */
  private async allowedBroadcasts(
    raw: string,
    channel: ChatChannel,
    origin: BroadcastOrigin,
  ): Promise<BroadcastKind[]> {
    const requested = [...broadcastsIn(raw)];
    if (requested.length === 0) return [];
    if (channel.kind !== 'public' && channel.kind !== 'private') return [];
    const [author, personMembers] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: origin.authorId },
        select: { kind: true },
      }),
      this.prisma.chatChannelMember.count({
        where: { channelId: channel.id, user: personInWorkspace(channel) },
      }),
    ]);
    const ctx: BroadcastContext = {
      kind: channel.kind as ChannelKind,
      threadRootId: origin.threadRootId,
      alsoInChannel: origin.alsoInChannel,
      authorKind: (author?.kind ?? 'bot') as UserKind,
      apiKeyId: origin.apiKeyId,
      viaToken: origin.viaToken === true,
      mode: origin.mode,
      stored: broadcastsIn(origin.stored ?? ''),
      personMembers,
    };
    return requested.filter((kind) => mayBroadcast(ctx, kind));
  }

  /**
   * Who a broadcast in a stored body reaches (chat-presence.md §
   * Notification fan-out): `@channel` every person member of the channel
   * who is still a workspace member, `@here` those of them active right now,
   * the author never. Bots are never recipients. The stored body holds a
   * token only where `mayBroadcast` allowed it, so detection is enough.
   */
  private async broadcastRecipients(
    body: string,
    channel: ChatChannel,
    actorId: number,
  ): Promise<number[]> {
    const broadcasts = broadcastsIn(body);
    if (broadcasts.size === 0) return [];
    const rows = await this.prisma.chatChannelMember.findMany({
      where: {
        channelId: channel.id,
        userId: { not: actorId },
        user: personInWorkspace(channel),
      },
      select: { userId: true },
      take: BROADCAST_MAX_RECIPIENTS,
    });
    const everyone = rows.map((r) => r.userId);
    if (broadcasts.has('channel')) return everyone;
    const active = await this.presence.activeAmong(everyone);
    return everyone.filter((id) => active.has(id));
  }

  /**
   * Runs after a post has committed and been announced: mentions and thread
   * replies reach the bell, and a message addressed to a bot becomes its
   * task (`ChatAgentTaskTrigger`, which logs and swallows its own failures,
   * so a broken bell never costs a task nor the other way round). Each mentioned user is classified with
   * `mentionOutcome` against their own access, so a private channel or a DM
   * never leaks to somebody outside it. A notification failure is logged and
   * swallowed — the message is already posted, and failing the request would
   * invite a retry that posts it twice.
   */
  private async afterPost(
    message: ChatMessageDto,
    channel: ChatChannel,
    ctx: AccessContext,
  ): Promise<void> {
    const actorId = message.author?.id;
    if (actorId === undefined) return;
    try {
      // Whoever blocked the author hears nothing from them through the bell
      // (docs/design/report-and-block.md). Dropped from every list here, and
      // excluded from the thread-reply fan-out the service computes itself.
      const blockers = await blockersOf(this.prisma, actorId);
      const reachable = (ids: number[]) =>
        ids.filter((id) => !blockers.has(id));
      const mentions = await this.mentionRecipients(
        message.body,
        channel,
        ctx,
        actorId,
      );
      const mentioned = reachable(mentions.mentioned);
      const recipients = reachable(mentions.recipients);
      const broadcast = reachable(
        await this.broadcastRecipients(message.body, channel, actorId),
      );
      if (mentioned.length > 0 || broadcast.length > 0) {
        await this.notifications.createChatMention({
          workspaceId: channel.workspaceId,
          actorId,
          channelId: channel.id,
          messageId: message.id,
          threadRootId: message.threadRootId,
          // The direct mentions keep their own cap; a person both named
          // and broadcast to gets one row (the unique key absorbs it).
          recipients:
            broadcast.length > 0
              ? [...recipients.slice(0, MAX_RECIPIENTS), ...broadcast]
              : recipients,
          // Raw body: the service flattens mention tokens and sanitizes.
          preview: message.body,
          broadcast: broadcast.length > 0,
        });
      }
      // A message in a DM's own flow is addressed to everyone in it; a
      // thread-only reply there is a thread's business, as anywhere.
      const inDmFlow =
        channel.kind === 'dm' &&
        (message.threadRootId === null || message.alsoInChannel);
      if (inDmFlow) {
        await this.notifications.createChatDm({
          workspaceId: channel.workspaceId,
          actorId,
          channelId: channel.id,
          messageId: message.id,
          preview: message.body,
          // One message, one row: whoever a mention reached has one. A
          // block refuses the post itself; this covers one made since.
          excludeUserIds: [...mentioned, ...broadcast, ...blockers],
        });
        // Posting read the DM to here (`post`), so the poster's own row,
        // quoting an earlier message, is read as well.
        await this.notifications.readChatDm(actorId, channel.id);
      } else if (message.threadRootId !== null) {
        await this.notifications.createChatThreadReply({
          workspaceId: channel.workspaceId,
          actorId,
          channelId: channel.id,
          messageId: message.id,
          threadRootId: message.threadRootId,
          preview: message.body,
          // One message, one row: a broadcast's recipients got a mention.
          excludeUserIds: [...mentioned, ...broadcast, ...blockers],
        });
      }
    } catch (err) {
      // The class and code only: the failed call carried the body as preview.
      this.logger.warn(
        `chat notify failed for ${message.id}: ${describeError(err)}`,
      );
    }
    await this.agentTasks.onPosted(message, channel);
  }

  /**
   * After an edit has committed: the bell rows quoting this message are
   * brought in line with its new text (`NotificationService.syncChatMessage`)
   * — previews rewritten, a mention edited out dropped, a mention edited in
   * notified. Logged and swallowed like `afterPost`: the edit stands.
   */
  private async afterEdit(
    message: ChatMessageDto,
    channel: ChatChannel,
    ctx: AccessContext,
  ): Promise<void> {
    const actorId = message.author?.id;
    if (actorId === undefined) return;
    try {
      const [mentions, blockers] = await Promise.all([
        this.mentionRecipients(message.body, channel, ctx, actorId),
        blockersOf(this.prisma, actorId),
      ]);
      // As in `afterPost`: an edit cannot mention somebody who blocked you.
      const recipients = mentions.recipients.filter((id) => !blockers.has(id));
      await this.notifications.syncChatMessage({
        workspaceId: channel.workspaceId,
        actorId,
        channelId: channel.id,
        messageId: message.id,
        threadRootId: message.threadRootId,
        recipients,
        preview: message.body,
        // An edit that keeps its broadcast keeps every row it created;
        // one that removes it retracts all but the direct mentions.
        ...(broadcastsIn(message.body).size > 0 && { keepExisting: true }),
      });
    } catch (err) {
      // The class and code only: the failed call carried the body as preview.
      this.logger.warn(
        `chat edit notify failed for ${message.id}: ${describeError(err)}`,
      );
    }
  }

  /**
   * Who a body mentions outside code (`mentioned`, the author excluded) and
   * which of them a mention may reach (`recipients`): each is classified with
   * `mentionOutcome` against their own access, so a private channel or a DM
   * never leaks to somebody outside it.
   */
  private async mentionRecipients(
    body: string,
    channel: ChatChannel,
    ctx: AccessContext,
    actorId: number,
  ): Promise<{ mentioned: number[]; recipients: number[] }> {
    const mentioned = [
      ...new Set(
        chatMentionIds(body)
          .map(Number)
          .filter((id) => Number.isSafeInteger(id) && id > 0)
          .filter((id) => id !== actorId),
      ),
    ];
    if (mentioned.length === 0) return { mentioned, recipients: [] };
    const [workspaceMembers, channelMembers] = await Promise.all([
      this.prisma.workspaceMember.findMany({
        where: {
          workspaceId: channel.workspaceId,
          userId: { in: mentioned },
        },
        select: { userId: true },
      }),
      this.prisma.chatChannelMember.findMany({
        where: { channelId: channel.id, userId: { in: mentioned } },
        select: { userId: true },
      }),
    ]);
    const inWorkspace = new Set(workspaceMembers.map((m) => m.userId));
    const inChannel = new Set(channelMembers.map((m) => m.userId));
    // 'notify' and 'notify-preview' both produce a chat_mention row.
    const recipients = mentioned.filter(
      (id) =>
        mentionOutcome({
          kind: ctx.kind,
          archived: ctx.archived,
          isWorkspaceMember: inWorkspace.has(id),
          isChannelMember: inChannel.has(id),
        }) !== 'none',
    );
    return { mentioned, recipients };
  }
}
