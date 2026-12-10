import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { chatPlainText } from '@wafflebase/core/chat-markdown';
import { PrismaService } from '../database/prisma.service';
import { ChatChannelService } from './chat-channel.service';
import {
  ChatSearchResultDto,
  ChatSystemKind,
  ChatUserSummary,
} from './chat.types';
import { toUserSummary, USER_SUMMARY_SELECT } from './chat-user';

export const SEARCH_MIN_LENGTH = 2;
const SEARCH_DEFAULT_LIMIT = 20;
const SEARCH_MAX_LIMIT = 50;
/** Characters of context kept around a match in a result's snippet. */
const SNIPPET_LENGTH = 160;
const SNIPPET_LEAD = 50;

/**
 * `q` as an `ILIKE … ESCAPE '\'` pattern that matches it anywhere, with its
 * own `%`, `_` and `\` taken literally: searching "100%" finds "100%", not
 * every message with "100" in it.
 */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Moves a cut off the second half of a surrogate pair. */
function codePointBoundary(text: string, i: number): number {
  const c = text.charCodeAt(i);
  return c >= 0xdc00 && c <= 0xdfff ? i - 1 : i;
}

/**
 * What a result shows of its message: the plain text (`chatPlainText`, so
 * markers are gone and a mention reads `@name`) on one line, cut to a
 * window that starts a little before the first match. A body that matched
 * only inside its markup (a mention's user id, a link's url) shows from the
 * start.
 */
export function searchSnippet(body: string, q: string): string {
  const text = chatPlainText(body).replace(/\s+/g, ' ').trim();
  if (text.length <= SNIPPET_LENGTH) return text;
  const at = text.toLowerCase().indexOf(q.toLowerCase());
  const start =
    at <= SNIPPET_LEAD
      ? 0
      : codePointBoundary(
          text,
          Math.min(at - SNIPPET_LEAD, text.length - SNIPPET_LENGTH),
        );
  const end = codePointBoundary(text, start + SNIPPET_LENGTH);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

/**
 * Message search (docs/design/chat.md § Search): a case-insensitive
 * substring over the bodies of messages in the channels the caller is a
 * member of — public channels they have not joined are left out, as the
 * design scopes it — newest first. The `pg_trgm` GIN index on
 * `ChatMessage.body` serves the `ILIKE`; `tsvector` is not used because the
 * stock configurations do not segment Korean.
 */
@Injectable()
export class ChatSearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChatChannelService,
  ) {}

  /**
   * One page of results. `before` is the previous page's `cursor`: the id
   * of its last result, which is looked up within the same scope, so a
   * cursor naming a message the caller cannot read ends the list rather
   * than saying anything about that message.
   */
  async search(
    userId: number,
    workspaceIdOrSlug: string,
    query: { q: string; limit?: number; before?: string },
  ): Promise<{ results: ChatSearchResultDto[]; cursor: string | null }> {
    const q = query.q.trim();
    if (q.length < SEARCH_MIN_LENGTH) {
      throw new BadRequestException(
        `Search for at least ${SEARCH_MIN_LENGTH} characters`,
      );
    }
    const { workspaceId } = await this.channels.assertWorkspaceMember(
      userId,
      workspaceIdOrSlug,
    );
    const limit = Math.min(
      Math.max(query.limit ?? SEARCH_DEFAULT_LIMIT, 1),
      SEARCH_MAX_LIMIT,
    );
    const after = query.before
      ? Prisma.sql`AND (m."createdAt", m.id) < (
          SELECT b."createdAt", b.id FROM "ChatMessage" b
          JOIN "ChatChannelMember" bm
            ON bm."channelId" = b."channelId" AND bm."userId" = ${userId}
          WHERE b.id = ${query.before})`
      : Prisma.empty;
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        channelId: string;
        seq: bigint;
        threadRootId: string | null;
        authorId: number | null;
        systemKind: string | null;
        body: string;
        createdAt: Date;
      }[]
    >`
      SELECT m.id, m."channelId", m.seq, m."threadRootId", m."authorId",
        m."systemKind", m.body, m."createdAt"
      FROM "ChatMessage" m
      JOIN "ChatChannelMember" cm
        ON cm."channelId" = m."channelId" AND cm."userId" = ${userId}
      JOIN "ChatChannel" c ON c.id = m."channelId"
      WHERE c."workspaceId" = ${workspaceId}
        AND m."deletedAt" IS NULL
        AND m.body ILIKE ${likePattern(q)} ESCAPE '\\'
        ${after}
      ORDER BY m."createdAt" DESC, m.id DESC
      LIMIT ${limit + 1}`;
    const page = rows.slice(0, limit);

    const authorIds = [
      ...new Set(
        page.flatMap((r) => (r.authorId === null ? [] : [r.authorId])),
      ),
    ];
    const authors =
      authorIds.length === 0
        ? []
        : await this.prisma.user.findMany({
            where: { id: { in: authorIds } },
            select: USER_SUMMARY_SELECT,
          });
    const byId = new Map<number, ChatUserSummary>(
      authors.map((a) => [a.id, toUserSummary(a)]),
    );
    const results = page.map((r) => ({
      messageId: r.id,
      channelId: r.channelId,
      seq: Number(r.seq),
      threadRootId: r.threadRootId,
      author: r.authorId === null ? null : (byId.get(r.authorId) ?? null),
      // Without it a system message (no author) reads as a deleted user's.
      systemKind: (r.systemKind as ChatSystemKind | null) ?? null,
      createdAt: r.createdAt.toISOString(),
      snippet: searchSnippet(r.body, q),
    }));
    return {
      results,
      cursor: rows.length > limit ? page[page.length - 1].id : null,
    };
  }
}
