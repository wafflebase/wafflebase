import { HttpException, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { chatMentionIds } from '@wafflebase/core/chat-markdown';

/**
 * Broadcast mentions: `@channel` and `@here` (`docs/design/chat-presence.md`
 * § Broadcast mentions). Each is an ordinary mention token whose id is
 * reserved and cannot be a user id (`!` never starts one), so the mention
 * grammar, previews and chip rendering handle them unchanged.
 */
export type BroadcastKind = 'channel' | 'here';

/** The reserved token id of each broadcast, as `@[name](id)` carries it. */
export const BROADCAST_IDS: Record<BroadcastKind, string> = {
  channel: '!channel',
  here: '!here',
};

/**
 * Above this many person members a channel's broadcast tokens are
 * flattened, which keeps one post's notification insert bounded. It is also
 * the cap `createChatMention` applies to a broadcast's rows.
 */
export const BROADCAST_MAX_RECIPIENTS = 1_000;

/** Broadcasts one author may send to one channel per window. */
export const BROADCAST_RATE_LIMIT = 2;
export const BROADCAST_RATE_WINDOW_MINUTES = 10;
/**
 * How far back the rate check scans a channel's tail by `seq`, through the
 * `(channelId, seq)` index. A channel busy enough to take more than this many
 * messages in ten minutes forgets older broadcasts, which errs toward
 * letting a broadcast through.
 */
const RATE_SCAN_SEQ = 500;

/** The stored-body pattern of a broadcast token, for SQL `~`. */
export const BROADCAST_TOKEN_SQL = {
  any: '@\\[[^]]*\\]\\(!(channel|here)\\)',
  channel: '@\\[[^]]*\\]\\(!channel\\)',
  here: '@\\[[^]]*\\]\\(!here\\)',
} as const;

/**
 * The broadcasts a body carries. The one place broadcast detection lives, so
 * it can read a code-masked body once chat-markdown lands
 * (`maskChatCode(body)`): `@channel` typed inside code is text.
 */
export function broadcastsIn(body: string): Set<BroadcastKind> {
  const found = new Set<BroadcastKind>();
  // Tokens inside code are text (chat-markdown.md): `@channel` typed in a code
  // span notifies no one.
  for (const id of chatMentionIds(body)) {
    if (id === BROADCAST_IDS.channel) found.add('channel');
    else if (id === BROADCAST_IDS.here) found.add('here');
  }
  return found;
}

/** The 429 a broadcast over the per-author rate answers with. */
export function broadcastRateLimited(
  channelName: string | null,
  kind: BroadcastKind,
): HttpException {
  const where = channelName ? `#${channelName}` : 'this channel';
  return new HttpException(
    {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      code: 'broadcast_rate_limited',
      message: `You've notified ${where} twice in ${BROADCAST_RATE_WINDOW_MINUTES} minutes. Remove @${kind} or try again later.`,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

/**
 * How many broadcasts `authorId` sent to the channel in the rate window.
 * Run inside the post transaction after the `lastSeq` bump, which holds the
 * channel's row lock, so concurrent posts on different replicas serialize
 * here and a limit of 2 admits exactly 2.
 */
export async function recentBroadcastCount(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  channelId: string,
  authorId: number,
  lastSeq: bigint,
): Promise<number> {
  const rows = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM "ChatMessage"
    WHERE "channelId" = ${channelId}
      AND seq > ${lastSeq - BigInt(RATE_SCAN_SEQ)}
      AND "authorId" = ${authorId}
      AND "createdAt" > (now() AT TIME ZONE 'UTC')
                        - make_interval(mins => ${BROADCAST_RATE_WINDOW_MINUTES}::int)
      AND "deletedAt" IS NULL
      AND body ~ ${BROADCAST_TOKEN_SQL.any}`;
  return rows[0]?.n ?? 0;
}
