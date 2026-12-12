import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  PipeTransform,
} from '@nestjs/common';
import {
  buildEmojiIndex,
  customEmojiId,
  emojiFromCode,
  emojiInText,
  isCustomEmojiKey,
  normalizeEmoji,
  type EmojiEntry,
  type EmojiIndex,
} from '@wafflebase/core/emoji';
import { maskChatCode } from '@wafflebase/core/chat-markdown';
import { readFileSync } from 'fs';
import { PrismaService } from '../database/prisma.service';
import { canPost } from './chat-access';
import { ChatBus } from './chat-bus';
import { ChatChannelService } from './chat-channel.service';
import { toUserSummary, USER_SUMMARY_SELECT } from './chat-user';
import { ChatReactionDto, ChatUserSummary } from './chat.types';

/**
 * Message reactions (`docs/design/chat-reactions.md`). A reaction is a row
 * `(message, emoji, user)`, never a message: it moves no `seq`, no unread
 * count, no `lastMessageAt`, and rings no bell. Readers hear of one through
 * the ids-only `rct` bus kind and refetch the summary.
 */

/** Distinct emoji one message may carry; past it a new kind is a 409. */
export const MAX_REACTION_KINDS = 20;
/** Recents kept per user, newest first. */
export const MAX_EMOJI_RECENTS = 40;
/**
 * Reactors named per emoji in a summary, oldest first (for the tooltip).
 * Written into the aggregate's array slice as a literal: a bound parameter
 * there would arrive as a bigint, which Postgres refuses as a subscript.
 */
export const SUMMARY_USERS = 5;
/** Reactors listed by the "who reacted" read. */
export const MAX_REACTORS = 500;

const ARCHIVED = 'Channel is archived';
const UNKNOWN_EMOJI = 'Unknown emoji';
const DELETED = 'That message was deleted';
const TOO_MANY_KINDS =
  'This message has as many kinds of reaction as it can take';

/** Kind-cap checks and inserts queue on the message's row lock. */
const REACTION_TRANSACTION = { maxWait: 10_000, timeout: 10_000 };

let index: EmojiIndex | null = null;

/**
 * The allowlist: every sequence of the pinned `emojibase-data`, built once.
 * Read through `fs` rather than a JSON import, which the backend's CommonJS
 * build would need `resolveJsonModule` for.
 */
export function emojiIndex(): EmojiIndex {
  if (!index) {
    const path = require.resolve('emojibase-data/en/compact.json');
    const entries = JSON.parse(readFileSync(path, 'utf8')) as EmojiEntry[];
    index = buildEmojiIndex(entries);
  }
  return index;
}

/**
 * `:code` in a reaction route: hex code points joined by `-` (`2764-fe0f`),
 * normalized to the canonical sequence, or a custom emoji key
 * (`custom:<uuid>`, chat-custom-emoji.md) as is — whether that emoji exists
 * is the service's check. Anything else is a 400.
 */
@Injectable()
export class ParseEmojiCodePipe implements PipeTransform<string, string> {
  transform(code: string): string {
    if (typeof code === 'string' && isCustomEmojiKey(code)) return code;
    const raw = typeof code === 'string' ? emojiFromCode(code) : null;
    const emoji = raw === null ? null : normalizeEmoji(raw, emojiIndex());
    if (emoji === null) throw new BadRequestException(UNKNOWN_EMOJI);
    return emoji;
  }
}

interface SummaryRow {
  messageId: string;
  emoji: string;
  count: number;
  me: boolean;
  userIds: number[];
}

/** What a reaction summary query reads from. */
type ReactionReader = Pick<PrismaService, '$queryRaw'> & {
  user: Pick<PrismaService['user'], 'findMany'>;
};

/**
 * The reaction summaries of a set of messages, for `viewerId`: two queries
 * whatever the number of messages — one aggregate over the reactions, then
 * one read of the users the summaries name. Each message's emoji come in
 * order of their first reaction. Messages without any are absent.
 */
export async function reactionSummaries(
  prisma: ReactionReader,
  messageIds: string[],
  viewerId: number,
): Promise<Map<string, ChatReactionDto[]>> {
  const out = new Map<string, ChatReactionDto[]>();
  if (messageIds.length === 0) return out;
  const rows = await prisma.$queryRaw<SummaryRow[]>`
    SELECT r."messageId", r.emoji,
           count(*)::int AS count,
           bool_or(r."userId" = ${viewerId}) AS me,
           (array_agg(r."userId" ORDER BY r."createdAt", r."userId"))[1:5] AS "userIds"
    FROM "ChatMessageReaction" r
    WHERE r."messageId" = ANY(${messageIds}::text[])
    GROUP BY r."messageId", r.emoji
    ORDER BY r."messageId", min(r."createdAt"), r.emoji`;
  if (rows.length === 0) return out;
  const ids = [...new Set(rows.flatMap((r) => r.userIds))];
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: USER_SUMMARY_SELECT,
  });
  const byId = new Map(users.map((u) => [u.id, toUserSummary(u)]));
  for (const row of rows) {
    const list = out.get(row.messageId) ?? [];
    list.push({
      emoji: row.emoji,
      count: row.count,
      me: row.me,
      users: row.userIds.flatMap((id) => {
        const user = byId.get(id);
        return user ? [user] : [];
      }),
    });
    out.set(row.messageId, list);
  }
  return out;
}

/** What a recents write runs on: the client or a transaction. */
type RecentsWriter = Pick<PrismaService, '$executeRaw'>;

/**
 * Move `emojis` (distinct, canonical) to the front of the user's recents,
 * the last one newest, and trim to `MAX_EMOJI_RECENTS`. `usedAt` is spaced
 * a millisecond apart (the column's precision) so one message's emoji keep
 * their order.
 */
async function touchEmojiRecents(
  tx: RecentsWriter,
  userId: number,
  emojis: string[],
): Promise<void> {
  await tx.$executeRaw`
    INSERT INTO "ChatEmojiRecent" ("userId", emoji, "usedAt")
    SELECT ${userId}, t.emoji,
           clock_timestamp() AT TIME ZONE 'UTC'
             - (${emojis.length}::int - t.n) * interval '1 millisecond'
    FROM unnest(${emojis}::text[]) WITH ORDINALITY AS t(emoji, n)
    ON CONFLICT ("userId", emoji) DO UPDATE SET "usedAt" = EXCLUDED."usedAt"`;
  await tx.$executeRaw`
    DELETE FROM "ChatEmojiRecent"
    WHERE "userId" = ${userId} AND emoji NOT IN (
      SELECT emoji FROM "ChatEmojiRecent"
      WHERE "userId" = ${userId}
      ORDER BY "usedAt" DESC, emoji
      LIMIT ${MAX_EMOJI_RECENTS})`;
}

/** Most emoji one sent message moves into recents. */
export const MAX_SENT_EMOJI = 10;

const recentsLogger = new Logger('ChatEmojiRecents');

/**
 * Sent emoji count as used (chat-reactions.md § Composer, R3): the emoji a
 * posted or edited body holds go to the front of the author's recents, so
 * "recently used" means reacted *or* sent. Code is skipped, as it is for
 * mentions; an edit counts only what it added over `previous`. Best effort:
 * the message is already stored, so a failure is logged, never thrown.
 */
export async function recordSentEmoji(
  prisma: Pick<PrismaService, '$transaction'>,
  userId: number,
  body: string,
  previous?: string,
): Promise<void> {
  // Everything is inside the try, the index load included: the post is
  // already committed, so nothing here may throw past its caller.
  try {
    const index = emojiIndex();
    const had = new Set(
      previous === undefined ? [] : emojiInText(maskChatCode(previous), index),
    );
    const emojis = emojiInText(maskChatCode(body), index)
      .filter((e) => !had.has(e))
      .slice(0, MAX_SENT_EMOJI);
    if (emojis.length === 0) return;
    await prisma.$transaction((tx) => touchEmojiRecents(tx, userId, emojis));
  } catch (err) {
    recentsLogger.warn(
      `sent emoji recents failed for ${userId}: ${String(err)}`,
    );
  }
}

/**
 * Adding, removing and reading reactions. Access is the message's channel,
 * through `ChatChannelService.resolve`: unreadable is 404, archived is 409
 * for writes. Reacting in a public channel does not join it — a reaction is
 * lighter than a post, and putting a channel in somebody's sidebar because
 * they 👍'd a linked message would surprise them.
 */
@Injectable()
export class ChatReactionService {
  private readonly logger = new Logger(ChatReactionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChatChannelService,
    private readonly bus: ChatBus,
  ) {}

  /**
   * Add the caller's reaction. Idempotent: an existing one changes nothing
   * and tells nobody. Serialized on the message's row lock against `remove`
   * (a reaction that waited behind a delete sees `deletedAt` and is
   * refused, so none outlives the delete's cleanup) and against other adds
   * (so the kind cap is exact).
   */
  async add(
    userId: number,
    messageId: string,
    emoji: string,
    workspaceIdOrSlug?: string,
  ): Promise<ChatReactionDto[]> {
    const target = await this.writable(userId, messageId, workspaceIdOrSlug);
    const written = await this.prisma.$transaction(async (tx) => {
      const live = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM "ChatMessage"
        WHERE id = ${messageId} AND "deletedAt" IS NULL
        FOR UPDATE`;
      if (live.length === 0) throw new ConflictException(DELETED);
      // A custom emoji must be a live one of the message's workspace. The
      // share lock holds off its delete, which removes the row first, until
      // this reaction commits and can be swept with the rest.
      const customId = customEmojiId(emoji);
      if (customId !== null) {
        const found = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM "WorkspaceEmoji"
          WHERE id = ${customId} AND "workspaceId" = ${target.channel.workspaceId}
          FOR SHARE`;
        if (found.length === 0) throw new BadRequestException(UNKNOWN_EMOJI);
      }
      const kinds = await tx.$queryRaw<{ emoji: string }[]>`
        SELECT DISTINCT emoji FROM "ChatMessageReaction"
        WHERE "messageId" = ${messageId}`;
      if (
        kinds.length >= MAX_REACTION_KINDS &&
        !kinds.some((k) => k.emoji === emoji)
      ) {
        throw new ConflictException(TOO_MANY_KINDS);
      }
      const inserted = await tx.$executeRaw`
        INSERT INTO "ChatMessageReaction" ("messageId", emoji, "userId", "createdAt")
        VALUES (${messageId}, ${emoji}, ${userId}, clock_timestamp() AT TIME ZONE 'UTC')
        ON CONFLICT DO NOTHING`;
      await touchEmojiRecents(tx, userId, [emoji]);
      return inserted > 0;
    }, REACTION_TRANSACTION);
    if (written) await this.announce(target);
    return this.summary(messageId, userId);
  }

  /**
   * Remove the caller's own reaction. Idempotent: an absent one is no
   * change and no event. No lock — it cannot breach the cap, and a delete
   * after a delete is a no-op.
   */
  async remove(
    userId: number,
    messageId: string,
    emoji: string,
    workspaceIdOrSlug?: string,
  ): Promise<ChatReactionDto[]> {
    const target = await this.writable(userId, messageId, workspaceIdOrSlug);
    const { count } = await this.prisma.chatMessageReaction.deleteMany({
      where: { messageId, emoji, userId },
    });
    if (count > 0) await this.announce(target);
    return this.summary(messageId, userId);
  }

  /** The message's reaction summary, as `toDtos` builds it. */
  async list(
    userId: number,
    messageId: string,
    workspaceIdOrSlug?: string,
  ): Promise<ChatReactionDto[]> {
    await this.readable(userId, messageId, workspaceIdOrSlug);
    return this.summary(messageId, userId);
  }

  /** Everyone who reacted with `emoji`, oldest first. */
  async who(
    userId: number,
    messageId: string,
    emoji: string,
    workspaceIdOrSlug?: string,
  ): Promise<ChatUserSummary[]> {
    await this.readable(userId, messageId, workspaceIdOrSlug);
    const rows = await this.prisma.chatMessageReaction.findMany({
      where: { messageId, emoji },
      orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
      take: MAX_REACTORS,
      select: { user: { select: USER_SUMMARY_SELECT } },
    });
    return rows.map((r) => toUserSummary(r.user));
  }

  /** The caller's recently used emoji, newest first. */
  async recents(userId: number): Promise<string[]> {
    const rows = await this.prisma.chatEmojiRecent.findMany({
      where: { userId },
      orderBy: [{ usedAt: 'desc' }, { emoji: 'asc' }],
      take: MAX_EMOJI_RECENTS,
      select: { emoji: true },
    });
    return rows.map((r) => r.emoji);
  }

  private async summary(
    messageId: string,
    viewerId: number,
  ): Promise<ChatReactionDto[]> {
    const all = await reactionSummaries(this.prisma, [messageId], viewerId);
    return all.get(messageId) ?? [];
  }

  /** The message and its channel, or 404 when the caller cannot read it. */
  private async readable(
    userId: number,
    messageId: string,
    workspaceIdOrSlug?: string,
  ) {
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      select: { id: true, channelId: true, threadRootId: true },
    });
    if (!message) throw new NotFoundException('Message not found');
    const { channel, ctx } = await this.channels.resolve(
      userId,
      message.channelId,
      workspaceIdOrSlug,
    );
    return { message, channel, ctx };
  }

  /** `readable`, and 409 on an archived channel: removes included. */
  private async writable(
    userId: number,
    messageId: string,
    workspaceIdOrSlug?: string,
  ) {
    const target = await this.readable(userId, messageId, workspaceIdOrSlug);
    if (!canPost(target.ctx)) throw new ConflictException(ARCHIVED);
    return target;
  }

  /**
   * Tell the channel's readers that the message's reactions changed, after
   * the write committed. Logged, never thrown: the reaction stands, and a
   * reader that missed it heals on its next `ready`.
   */
  private async announce(target: {
    message: { id: string; threadRootId: string | null };
    channel: { id: string; workspaceId: string };
  }): Promise<void> {
    try {
      await this.bus.notifyReaction({
        t: 'rct',
        c: target.channel.id,
        w: target.channel.workspaceId,
        id: target.message.id,
        r: target.message.threadRootId,
      });
    } catch (err) {
      this.logger.warn(
        `chat reaction notify failed for ${target.message.id}: ${String(err)}`,
      );
    }
  }
}
