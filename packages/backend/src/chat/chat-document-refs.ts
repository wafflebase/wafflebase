import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChatChannel, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  decodeAnchor,
  DOCUMENT_ID_SOURCE,
  DOCUMENT_PATH_SOURCE,
} from '@wafflebase/core/document-link';
import { chatLinks } from '@wafflebase/core/chat-markdown';
import {
  ChatDiscussedDocumentDto,
  ChatDocumentAnchor,
  ChatDocumentRefDto,
  ChatFileDto,
  ChatSharedInDto,
  ChatUserSummary,
} from './chat.types';
import { toUserSummary, USER_SUMMARY_SELECT } from './chat-user';
import { withThumbnail } from '../document/document-thumbnail';

/**
 * Document cards (`docs/design/chat.md` § Document Cards and Anchors): the
 * Wafflebase document URLs in a message body, stored as `ChatDocumentRef`
 * rows when — and only when — they name a live document of the channel's
 * own workspace. The URL carries no workspace, so the document is looked up;
 * a link to another workspace, a trashed document, or one that does not
 * exist stays a plain link.
 */

/** A body names at most this many cards; the rest stay plain links. */
export const MAX_REFS_PER_MESSAGE = 10;

export interface DocumentLink {
  documentId: string;
  /** The raw `?at=` value, undecoded; null when absent. */
  at: string | null;
}

/**
 * The frontend's public origin from `FRONTEND_URL`, or undefined when it is
 * unset or not http(s). Only the origin: CORS compares `FRONTEND_URL` with
 * the browser's `Origin` header (`main.ts`), so a working deployment never
 * sets a path there, and the router basename its links carry
 * (`VITE_FRONTEND_BASENAME`) is not known to the backend.
 */
export function frontendOrigin(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * What may stand right before an absolute link: whitespace or an opening
 * quote or bracket. RFC 3986 leaves `"`, `<`, `[` and `{` out of a path, so
 * a match after one cannot be the tail of somebody else's URL; `(` is legal
 * in a path but is kept for the common `(see <link>)`, as before. `'`, `:`,
 * `=` and every other path or query character stay refused. The markdown
 * emphasis delimiters `*`, `_` and `~` open a link too: `*<link>*` renders
 * as a bold link, so it must card like one.
 */
const LINK_OPENER = /[\s(<[{"*_~]/;

/**
 * Document links in `body`, first occurrence of each document only, in body
 * order, at most `MAX_REFS_PER_MESSAGE`. The candidates are the links the
 * markdown renderer draws (`chatLinks`, which skips code and reads named
 * `[label](url)` links), so a card never appears for text that renders
 * unlinked, nor for a link inside code. Two shapes count: an absolute URL on
 * this deployment's frontend `origin`, under any path prefix (the router
 * basename, which the backend does not know), and a root-relative document
 * path. Any other origin is somebody else's site — its `/s/<id>` names
 * nothing here. A prefix accepts no more than an origin-only rule would: the
 * id is still looked up, in this workspace.
 */
export function extractDocumentLinks(
  body: string,
  origin: string | undefined,
): DocumentLink[] {
  // Whole path segments after the origin, so `:port`, `@host` or `.host`
  // right after it never pass, and the shortest prefix wins.
  const prefix = origin
    ? `(?:${escapeRegExp(origin)}(?:/[^\\s<>"?#/]+)*?)?`
    : '';
  const re = new RegExp(
    `^${prefix}${DOCUMENT_PATH_SOURCE}(?![0-9A-Za-z-])([?#][^\\s<>"]*)?`,
  );
  const out: DocumentLink[] = [];
  const seen = new Set<string>();
  for (const { start, url } of chatLinks(body)) {
    const match = re.exec(url);
    if (!match) continue;
    // Ids are stored lowercase (Prisma's `uuid()`); compare that way.
    const documentId = match[2].toLowerCase();
    if (seen.has(documentId)) continue;
    // A link the renderer starts mid-word (`foohttps://ours.test/s/…`) is
    // glued to the text before it; refuse it, as before.
    if (origin && start > 0 && url.startsWith(origin)) {
      if (!LINK_OPENER.test(body[start - 1])) continue;
    }
    seen.add(documentId);
    out.push({ documentId, at: atParam(match[3]) });
    if (out.length === MAX_REFS_PER_MESSAGE) break;
  }
  return out;
}

function atParam(tail: string | undefined): string | null {
  if (!tail || !tail.startsWith('?')) return null;
  const query = tail.slice(1).split('#')[0];
  // Trailing sentence punctuation is not part of the link.
  const params = new URLSearchParams(query.replace(/[.,!?;:'")\]}]+$/, ''));
  return params.get('at');
}

/**
 * The document columns a ref's thumbnail fields derive from: those
 * `withThumbnail` reads, so a ref's `thumbnailVersion` is the same token the
 * documents list hands `thumbnailUrl`.
 */
const THUMBNAIL_SELECT = {
  thumbnailSmId: true,
  thumbnailLgId: true,
  thumbnailHash: true,
  thumbnailAt: true,
  shareCardId: true,
  shareCardKey: true,
  shareCardAt: true,
} as const;

type ThumbnailRow = Prisma.DocumentGetPayload<{
  select: typeof THUMBNAIL_SELECT;
}>;

/** A ref's thumbnail fields, as the documents API derives them. */
function refThumbnail(doc: ThumbnailRow): {
  thumbnailVersion: string | null;
  thumbnailHash: string | null;
} {
  const { thumbnailVersion, thumbnailHash } = withThumbnail(doc);
  return { thumbnailVersion, thumbnailHash };
}

/** The ref relation a message read includes, live documents only. */
export const REFS_INCLUDE = {
  where: { document: { deletedAt: null } },
  orderBy: { createdAt: 'asc' },
  select: {
    documentId: true,
    anchor: true,
    document: {
      select: {
        type: true,
        title: true,
        workspaceId: true,
        ...THUMBNAIL_SELECT,
      },
    },
  },
} satisfies Prisma.ChatMessage$refsArgs;

export type RefRow = {
  documentId: string;
  anchor: Prisma.JsonValue;
  document: { type: string; title: string; workspaceId: string } & ThumbnailRow;
};

/**
 * Refs as the DTO carries them. A document moved to another workspace since
 * the message was posted drops out — its title is no longer this channel's
 * to show.
 */
export function toRefDtos(
  rows: RefRow[] | undefined,
  workspaceId: string,
): ChatDocumentRefDto[] {
  return (rows ?? [])
    .filter((r) => r.document.workspaceId === workspaceId)
    .map((r) => ({
      documentId: r.documentId,
      type: r.document.type,
      title: r.document.title,
      anchor: (r.anchor as ChatDocumentAnchor | null) ?? null,
      ...refThumbnail(r.document),
    }));
}

const FILES_DEFAULT_LIMIT = 50;
const FILES_MAX_LIMIT = 100;
/** More channels than a switcher would ever weigh. */
const SHARED_IN_LIMIT = 20;
/** How far back a reference still marks a document as being discussed. */
export const DISCUSSED_WINDOW_DAYS = 14;
/** More documents than a list marks at once; the newest references win. */
export const DISCUSSED_LIMIT = 500;
/**
 * The window's start as the zone-less UTC `timestamp(3)` Prisma stores. A
 * bound `Date` would be compared through the session time zone instead.
 */
const DISCUSSED_SINCE = Prisma.sql`(now() AT TIME ZONE 'UTC') - make_interval(days => ${DISCUSSED_WINDOW_DAYS}::int)`;

/**
 * The refs `userId` may see in `workspaceId`, as a `FROM … WHERE` fragment
 * aliased `r` (ref), `m` (message), `c` (channel) and `d` (document) for the
 * caller to extend with `AND …`. Membership is the whole gate past the
 * workspace check the caller makes: a public channel the user never joined
 * is not "theirs". Archived channels, deleted messages, and documents that
 * are trashed or not in `workspaceId` are left out, so an answer never says
 * more than a channel's own Files list would. `sharedIn` and `discussed`
 * share it so the two cannot drift.
 */
function visibleRefs(userId: number, workspaceId: string): Prisma.Sql {
  return Prisma.sql`
      FROM "ChatDocumentRef" r
      JOIN "ChatMessage" m
        ON m.id = r."messageId" AND m."channelId" = r."channelId"
      JOIN "ChatChannel" c ON c.id = r."channelId"
      JOIN "ChatChannelMember" cm
        ON cm."channelId" = c.id AND cm."userId" = ${userId}
      JOIN "Document" d ON d.id = r."documentId"
      WHERE c."workspaceId" = ${workspaceId}
        AND c."archivedAt" IS NULL
        AND m."deletedAt" IS NULL
        AND d."workspaceId" = ${workspaceId}
        AND d."deletedAt" IS NULL`;
}

@Injectable()
export class ChatDocumentRefService {
  private readonly logger = new Logger(ChatDocumentRefService.name);
  private readonly origin: string | undefined;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.origin = frontendOrigin(config.get<string>('FRONTEND_URL'));
  }

  /**
   * Makes a message's refs match its body: the links it names now, each to a
   * live document of `channel`'s workspace. Run after a post or an edit has
   * committed. A failure is logged and answers no refs — the message stands
   * and its links render as plain links, which is what a retry would not
   * improve on. The stored refs are cleared to match, best effort, so an
   * edit whose sync failed does not keep a card (or a Files entry) for a
   * link its new body may no longer name.
   */
  async sync(
    messageId: string,
    channel: Pick<ChatChannel, 'id' | 'workspaceId'>,
    body: string,
  ): Promise<ChatDocumentRefDto[]> {
    try {
      const links = extractDocumentLinks(body, this.origin);
      const docs =
        links.length === 0
          ? []
          : await this.prisma.document.findMany({
              where: {
                id: { in: links.map((l) => l.documentId) },
                workspaceId: channel.workspaceId,
                deletedAt: null,
              },
              select: {
                id: true,
                type: true,
                title: true,
                ...THUMBNAIL_SELECT,
              },
            });
      const byId = new Map(docs.map((d) => [d.id, d]));
      const refs = links.flatMap((link) => {
        const doc = byId.get(link.documentId);
        if (!doc) return [];
        // An `?at=` that is malformed, or not this type's shape, makes a
        // document-level card rather than a refused message.
        return [{ doc, anchor: decodeAnchor(link.at, doc.type) }];
      });
      const keep = refs.map((r) => r.doc.id);
      await this.prisma.$transaction([
        // An empty keep-list clears every row, said outright rather than
        // left to how an empty `notIn` compiles.
        this.prisma.chatDocumentRef.deleteMany({
          where:
            keep.length === 0
              ? { messageId }
              : { messageId, documentId: { notIn: keep } },
        }),
        // An edit that keeps a link keeps its `createdAt`, so the Files list
        // does not move a document to the top for a typo fix.
        ...refs.map(({ doc, anchor }) =>
          this.prisma.chatDocumentRef.upsert({
            where: { messageId_documentId: { messageId, documentId: doc.id } },
            create: {
              messageId,
              documentId: doc.id,
              channelId: channel.id,
              anchor: anchor ?? Prisma.DbNull,
            },
            update: { anchor: anchor ?? Prisma.DbNull },
          }),
        ),
      ]);
      return refs.map(({ doc, anchor }) => ({
        documentId: doc.id,
        type: doc.type,
        title: doc.title,
        anchor,
        ...refThumbnail(doc),
      }));
    } catch (err) {
      // The class and code only: a Prisma validation error renders the
      // arguments it was given, and those carry the anchor — a doc excerpt
      // of up to 200 characters of document content.
      this.logger.warn(
        `chat refs sync failed for ${messageId}: ${describeError(err)}`,
      );
      try {
        await this.prisma.chatDocumentRef.deleteMany({ where: { messageId } });
      } catch (clearErr) {
        this.logger.warn(
          `chat refs clear failed for ${messageId}: ${describeError(clearErr)}`,
        );
      }
      return [];
    }
  }

  /**
   * A channel's Files: each live document of its workspace that a visible
   * message names, once, at its most recent share, newest first. The caller
   * must already have passed `ChatChannelService.resolve` for the channel.
   * `before` is the `cursor` of the previous page's last row.
   */
  async files(
    channel: Pick<ChatChannel, 'id' | 'workspaceId'>,
    query: { limit?: number; before?: string },
  ): Promise<{ files: ChatFileDto[]; cursor: string | null }> {
    const limit = Math.min(
      Math.max(query.limit ?? FILES_DEFAULT_LIMIT, 1),
      FILES_MAX_LIMIT,
    );
    const cursor = parseCursor(query.before);
    const after = cursor
      ? Prisma.sql`WHERE (x."createdAt", x."documentId") < (${cursor.at}, ${cursor.documentId})`
      : Prisma.empty;
    const rows = await this.prisma.$queryRaw<
      ({
        documentId: string;
        messageId: string;
        anchor: Prisma.JsonValue;
        createdAt: Date;
        authorId: number | null;
        title: string;
        type: string;
      } & ThumbnailRow)[]
    >`
      SELECT * FROM (
        SELECT DISTINCT ON (r."documentId")
          r."documentId", r."messageId", r.anchor, r."createdAt",
          m."authorId", d.title, d.type,
          d."thumbnailSmId", d."thumbnailLgId", d."thumbnailHash",
          d."thumbnailAt", d."shareCardId", d."shareCardKey", d."shareCardAt"
        FROM "ChatDocumentRef" r
        JOIN "ChatMessage" m
          ON m.id = r."messageId" AND m."channelId" = r."channelId"
        JOIN "Document" d ON d.id = r."documentId"
        WHERE r."channelId" = ${channel.id}
          AND m."deletedAt" IS NULL
          AND d."deletedAt" IS NULL
          AND d."workspaceId" = ${channel.workspaceId}
        ORDER BY r."documentId", r."createdAt" DESC
      ) x
      ${after}
      ORDER BY x."createdAt" DESC, x."documentId" DESC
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
    const files = page.map((r) => ({
      documentId: r.documentId,
      type: r.type,
      title: r.title,
      anchor: (r.anchor as ChatDocumentAnchor | null) ?? null,
      ...refThumbnail(r),
      messageId: r.messageId,
      sharedBy: r.authorId === null ? null : (byId.get(r.authorId) ?? null),
      sharedAt: r.createdAt.toISOString(),
    }));
    const last = page[page.length - 1];
    return {
      files,
      cursor:
        rows.length > limit && last
          ? `${last.createdAt.toISOString()}_${last.documentId}`
          : null,
    };
  }

  /**
   * The channels `documentId` was shared in that `userId` belongs to, each at
   * its latest share, most recent first: a channel member can read it, so the
   * panel may open on it. Archived channels are left out — the panel cannot
   * post in them. The gate is `visibleRefs`.
   */
  async sharedIn(
    userId: number,
    workspaceId: string,
    documentId: string,
  ): Promise<ChatSharedInDto[]> {
    const rows = await this.prisma.$queryRaw<
      { channelId: string; sharedAt: Date }[]
    >`
      SELECT r."channelId", MAX(r."createdAt") AS "sharedAt"
      ${visibleRefs(userId, workspaceId)}
        AND r."documentId" = ${documentId}
      GROUP BY r."channelId"
      ORDER BY "sharedAt" DESC, r."channelId"
      LIMIT ${SHARED_IN_LIMIT}`;
    return rows.map((r) => ({
      channelId: r.channelId,
      sharedAt: r.sharedAt.toISOString(),
    }));
  }

  /**
   * Every document referenced in the last `DISCUSSED_WINDOW_DAYS` in a
   * channel `userId` can see (`visibleRefs`, the same gate as `sharedIn`),
   * once, at its newest reference, newest first, at most `DISCUSSED_LIMIT`.
   * The scan rides the `(channelId, createdAt)` index over the caller's
   * channels. Workspace-wide on purpose: one cached answer serves every
   * folder the documents list shows.
   *
   * `seq` is the reference's place in the channel's flow, for the client to
   * compare with `lastReadSeq`: the message's own, or for a thread-only
   * reply its root's. `lastReadSeq` only moves with the flow (and a
   * thread-only reply does not move its author's), so a reply's own seq
   * would stay "unread" after the channel is read.
   */
  async discussed(
    userId: number,
    workspaceId: string,
  ): Promise<ChatDiscussedDocumentDto[]> {
    // DISTINCT ON keeps one row per document but orders by its id; the outer
    // sort makes the limit drop the oldest references, not arbitrary ids.
    const rows = await this.prisma.$queryRaw<
      { documentId: string; channelId: string; sharedAt: Date; seq: bigint }[]
    >`
      SELECT x."documentId", x."channelId", x."sharedAt",
             COALESCE(root.seq, x.seq) AS seq
      FROM (
        SELECT DISTINCT ON (r."documentId")
          r."documentId", r."channelId", r."createdAt" AS "sharedAt",
          m.seq, m."threadRootId", m."alsoInChannel"
        ${visibleRefs(userId, workspaceId)}
          AND r."createdAt" >= ${DISCUSSED_SINCE}
        ORDER BY r."documentId", r."createdAt" DESC, r."channelId"
      ) x
      LEFT JOIN "ChatMessage" root
        ON root.id = x."threadRootId" AND NOT x."alsoInChannel"
      ORDER BY x."sharedAt" DESC, x."documentId"
      LIMIT ${DISCUSSED_LIMIT}`;
    return rows.map((r) => ({
      documentId: r.documentId,
      channelId: r.channelId,
      sharedAt: r.sharedAt.toISOString(),
      seq: r.seq.toString(),
    }));
  }
}

/** An error's class, plus its `code` when it has one — never its message. */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return typeof err;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? `${err.name} ${code}` : err.name;
}

const DOCUMENT_ID = new RegExp(`^${DOCUMENT_ID_SOURCE}$`);

/**
 * The instant shape `Date.toISOString` issues for a four-digit year. A cursor
 * is only ever one the server wrote, and the bound matters: JS dates reach
 * years Postgres's `timestamp` refuses, which would answer a 500.
 */
const CURSOR_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** `<ISO time>_<documentId>`, or undefined when absent or malformed. */
export function parseCursor(
  raw: string | undefined,
): { at: Date; documentId: string } | undefined {
  if (!raw) return undefined;
  const i = raw.indexOf('_');
  if (i <= 0) return undefined;
  if (!CURSOR_TIME.test(raw.slice(0, i))) return undefined;
  const at = new Date(raw.slice(0, i));
  const documentId = raw.slice(i + 1);
  if (Number.isNaN(at.getTime()) || !DOCUMENT_ID.test(documentId)) {
    return undefined;
  }
  return { at, documentId };
}
