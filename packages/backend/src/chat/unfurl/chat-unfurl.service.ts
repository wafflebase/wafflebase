import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { ImageService } from '../../image/image.service';
import { announceMessageUpdate } from '../chat-announce';
import { ChatBus } from '../chat-bus';
import { describeError, frontendOrigin } from '../chat-document-refs';
import { ChatUnfurlDto } from '../chat.types';
import { fetchLinkPreview, LinkPreviewResult } from './fetch-preview';
import {
  loadUnfurlConfig,
  UNFURL_CONCURRENCY,
  UNFURL_FAILED_TTL_MS,
  UNFURL_TTL_MS,
  UnfurlConfig,
} from './unfurl-config';
import {
  normalizeUnfurlUrl,
  pickUnfurlLinks,
  unfurlUrlHash,
} from './unfurl-links';

/** Jobs waiting beyond this many are dropped; the next post retries them. */
const MAX_PENDING = 1000;
/** A placeholder row's `expiresAt`: stale from the start, so it is fetched. */
const NEVER_FETCHED = new Date(0);

/** The unfurl relation a message read includes: undismissed, body order. */
export const UNFURLS_INCLUDE = {
  where: { dismissed: false },
  orderBy: { position: 'asc' },
  select: {
    url: true,
    preview: {
      select: {
        status: true,
        kind: true,
        title: true,
        description: true,
        siteName: true,
        imageId: true,
        imageWidth: true,
        imageHeight: true,
      },
    },
  },
} satisfies Prisma.ChatMessage$unfurlsArgs;

export type UnfurlRow = {
  url: string;
  preview: {
    status: string;
    kind: string | null;
    title: string | null;
    description: string | null;
    siteName: string | null;
    imageId: string | null;
    imageWidth: number | null;
    imageHeight: number | null;
  };
};

/**
 * Previews as the DTO carries them: only rows whose cached preview is `ok`.
 * A stale `ok` row still shows — the TTL governs refetch, not display. The
 * image is served by `GET /images/:id` from the bucket root.
 */
export function toUnfurlDtos(rows: UnfurlRow[] | undefined): ChatUnfurlDto[] {
  return (rows ?? [])
    .filter((r) => r.preview.status === 'ok')
    .map(({ url, preview: p }) => ({
      url,
      kind: p.kind === 'image' ? 'image' : 'link',
      title: p.title,
      description: p.description,
      siteName: p.siteName,
      imageUrl: p.imageId ? `/images/${p.imageId}` : null,
      imageWidth: p.imageId ? p.imageWidth : null,
      imageHeight: p.imageId ? p.imageHeight : null,
    }));
}

interface Job {
  urlHash: string;
  normalized: string;
  host: string;
}

/**
 * External link previews (docs/design/chat-link-previews.md § Async fetch).
 * `schedule` keeps a message's `ChatMessageUnfurl` rows in step with its body
 * and queues the links without a fresh `LinkPreview`. The queue is in
 * process and best effort: concurrency `UNFURL_CONCURRENCY`, one fetch per
 * host at a time, one per URL however many messages wait on it. A replica
 * restart drops it; the next edit or post of the link retries.
 */
@Injectable()
export class ChatUnfurlService implements OnModuleDestroy {
  private readonly logger = new Logger(ChatUnfurlService.name);
  private readonly config: UnfurlConfig;
  private readonly origin: string | undefined;

  private readonly pending: Job[] = [];
  private readonly busyHosts = new Set<string>();
  /** Queued or in flight, by url hash: the messages that want the result. */
  private readonly waiters = new Map<string, Set<string>>();
  private active = 0;
  private closed = false;
  private idle: Array<() => void> = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly images: ImageService,
    private readonly bus: ChatBus,
    config: ConfigService,
  ) {
    this.config = loadUnfurlConfig({
      WAFFLEBASE_CHAT_UNFURL_ENABLED: config.get<string>(
        'WAFFLEBASE_CHAT_UNFURL_ENABLED',
      ),
      WAFFLEBASE_CHAT_UNFURL_ALLOW_HTTP: config.get<string>(
        'WAFFLEBASE_CHAT_UNFURL_ALLOW_HTTP',
      ),
    });
    this.origin = frontendOrigin(config.get<string>('FRONTEND_URL'));
  }

  get enabled(): boolean {
    return this.config.enabled;
  }

  onModuleDestroy(): void {
    this.closed = true;
    for (const job of this.pending.splice(0)) {
      this.waiters.delete(job.urlHash);
    }
    this.settle();
  }

  /**
   * Makes a message's unfurl rows match its body, run after a post or an
   * edit has committed: new links are added, gone ones removed, and a
   * dismissed one stays dismissed. Answers the previews already cached, for
   * the post or edit response; the rest are fetched in the background and
   * announced with an `update` when they land. Never throws: a failure is
   * logged (without the URL) and answers none.
   */
  async schedule(message: {
    id: string;
    channelId: string;
    body: string;
  }): Promise<ChatUnfurlDto[]> {
    if (!this.config.enabled) return [];
    const messageId = message.id;
    try {
      const links = pickUnfurlLinks(message.body, this.origin);
      const keep = links.map((l) => l.urlHash);
      await this.prisma.$transaction([
        // The row a message's link points at must exist; a placeholder
        // never displays (not `ok`) and is stale, so it is fetched.
        ...(links.length === 0
          ? []
          : [
              this.prisma.linkPreview.createMany({
                data: links.map((l) => ({
                  urlHash: l.urlHash,
                  url: l.normalized,
                  status: 'pending',
                  fetchedAt: new Date(),
                  expiresAt: NEVER_FETCHED,
                })),
                skipDuplicates: true,
              }),
            ]),
        this.prisma.chatMessageUnfurl.deleteMany({
          where:
            keep.length === 0
              ? { messageId }
              : { messageId, urlHash: { notIn: keep } },
        }),
        // `dismissed` is left out of the update, so it sticks across edits.
        ...links.map((l) =>
          this.prisma.chatMessageUnfurl.upsert({
            where: { messageId_urlHash: { messageId, urlHash: l.urlHash } },
            create: {
              messageId,
              urlHash: l.urlHash,
              url: l.url,
              position: l.position,
              channelId: message.channelId,
            },
            update: { url: l.url, position: l.position },
          }),
        ),
      ]);
      if (links.length === 0) return [];
      const rows = await this.prisma.chatMessageUnfurl.findMany({
        where: { messageId, dismissed: false },
        orderBy: { position: 'asc' },
        select: {
          url: true,
          urlHash: true,
          preview: {
            select: {
              ...UNFURLS_INCLUDE.select.preview.select,
              url: true,
              expiresAt: true,
            },
          },
        },
      });
      const now = Date.now();
      for (const r of rows) {
        if (r.preview.expiresAt.getTime() <= now) {
          this.enqueue(r.urlHash, r.preview.url, messageId);
        }
      }
      return toUnfurlDtos(rows);
    } catch (err) {
      this.logger.warn(
        `chat unfurl schedule failed for ${messageId}: ${describeError(err)}`,
      );
      return [];
    }
  }

  /**
   * Marks the preview of `url` on `messageId` dismissed. The caller has
   * checked that the requester authored the message. Matches the link as
   * written or, failing that, by its normalized form. False when the
   * message has no such link.
   */
  async dismiss(messageId: string, url: string): Promise<boolean> {
    const normalized = normalizeUnfurlUrl(url);
    const { count } = await this.prisma.chatMessageUnfurl.updateMany({
      where: {
        messageId,
        OR: [
          { url },
          ...(normalized ? [{ urlHash: unfurlUrlHash(normalized) }] : []),
        ],
      },
      data: { dismissed: true },
    });
    return count > 0;
  }

  /** Resolves once nothing is queued or in flight. For tests. */
  drain(): Promise<void> {
    if (this.active === 0 && this.pending.length === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => this.idle.push(resolve));
  }

  private enqueue(urlHash: string, normalized: string, messageId: string) {
    if (this.closed) return;
    let host: string;
    try {
      host = new URL(normalized).host;
    } catch {
      return;
    }
    const waiting = this.waiters.get(urlHash);
    if (waiting) {
      // Already queued or in flight: this message hears of it too.
      waiting.add(messageId);
      return;
    }
    if (this.pending.length >= MAX_PENDING) {
      this.logger.warn('chat unfurl queue full; dropping a fetch');
      return;
    }
    this.waiters.set(urlHash, new Set([messageId]));
    this.pending.push({ urlHash, normalized, host });
    this.pump();
  }

  private pump(): void {
    while (!this.closed && this.active < UNFURL_CONCURRENCY) {
      const i = this.pending.findIndex((j) => !this.busyHosts.has(j.host));
      if (i < 0) break;
      const [job] = this.pending.splice(i, 1);
      this.active++;
      this.busyHosts.add(job.host);
      void this.run(job).finally(() => {
        this.active--;
        this.busyHosts.delete(job.host);
        this.waiters.delete(job.urlHash);
        this.pump();
        this.settle();
      });
    }
  }

  private settle(): void {
    if (this.active > 0 || (this.pending.length > 0 && !this.closed)) return;
    for (const resolve of this.idle.splice(0)) resolve();
  }

  private async run(job: Job): Promise<void> {
    try {
      const result = await fetchLinkPreview(job.normalized, {
        allowHttp: this.config.allowHttp,
        allowedCidrs: [],
      });
      await this.store(job, result);
      // Read the waiters after the write: a message that joined while the
      // fetch ran is announced too.
      const messageIds = [...(this.waiters.get(job.urlHash) ?? [])];
      await this.announce(job.urlHash, messageIds);
    } catch (err) {
      this.logger.warn(`chat unfurl fetch failed: ${describeError(err)}`);
    }
  }

  /**
   * How a log line names a fetch: host and url hash (the `LinkPreview` key),
   * never the URL, whose path or query may carry a secret.
   */
  private subject(job: Job): string {
    return `${job.host} ${job.urlHash.slice(0, 12)}`;
  }

  /** Writes the cache row for a landed fetch, re-hosting its image. */
  private async store(job: Job, result: LinkPreviewResult): Promise<void> {
    const now = new Date();
    // A transient failure keeps an earlier good card; only its refetch is
    // pushed back.
    const fail = async () => {
      const expiresAt = new Date(now.getTime() + UNFURL_FAILED_TTL_MS);
      const kept = await this.prisma.linkPreview.updateMany({
        where: { urlHash: job.urlHash, status: 'ok' },
        data: { expiresAt },
      });
      if (kept.count > 0) return;
      await this.write(job, { status: 'failed', fetchedAt: now, expiresAt });
    };
    if (result.status === 'failed') {
      this.logger.warn(
        `chat unfurl ${this.subject(job)} failed: ${result.reason}`,
      );
      await fail();
      return;
    }
    const expiresAt = new Date(now.getTime() + UNFURL_TTL_MS);
    if (result.status === 'none') {
      this.logger.log(`chat unfurl ${this.subject(job)}: no title or image`);
      await this.write(job, { status: 'none', fetchedAt: now, expiresAt });
      return;
    }
    // A link to an image is nothing without the image.
    if (result.kind === 'image' && !result.image) {
      await this.write(job, { status: 'none', fetchedAt: now, expiresAt });
      return;
    }
    let image: { id: string; width: number | null; height: number | null } = {
      id: '',
      width: null,
      height: null,
    };
    if (result.image) {
      try {
        // At the bucket root, where `GET /images/:id` reads.
        const { id } = await this.images.upload(
          result.image.bytes,
          result.image.mime,
          '',
        );
        image = { id, width: result.image.width, height: result.image.height };
      } catch (err) {
        // Our storage failed, not the page: treat it as transient rather
        // than replace a good card (and its image) with a lesser one.
        this.logger.warn(
          `chat unfurl image upload failed: ${describeError(err)}`,
        );
        await fail();
        return;
      }
    }
    await this.write(job, {
      status: 'ok',
      kind: result.kind,
      title: result.title,
      description: result.description,
      siteName: result.siteName,
      imageId: image.id || null,
      imageWidth: image.width,
      imageHeight: image.height,
      fetchedAt: now,
      expiresAt,
    });
  }

  private async write(
    job: Job,
    data: {
      status: 'ok' | 'none' | 'failed';
      kind?: string;
      title?: string | null;
      description?: string | null;
      siteName?: string | null;
      imageId?: string | null;
      imageWidth?: number | null;
      imageHeight?: number | null;
      fetchedAt: Date;
      expiresAt: Date;
    },
  ): Promise<void> {
    const fields = {
      kind: null,
      title: null,
      description: null,
      siteName: null,
      imageId: null,
      imageWidth: null,
      imageHeight: null,
      ...data,
    };
    const before = await this.prisma.linkPreview.findUnique({
      where: { urlHash: job.urlHash },
      select: { imageId: true },
    });
    await this.prisma.linkPreview.upsert({
      where: { urlHash: job.urlHash },
      create: { urlHash: job.urlHash, url: job.normalized, ...fields },
      update: fields,
    });
    // A refetch re-hosts the image under a new id; the old one is no longer
    // read by any card.
    const stale = before?.imageId;
    if (stale && stale !== fields.imageId) {
      await this.images.delete(stale).catch((err: unknown) => {
        this.logger.warn(
          `chat unfurl image cleanup failed: ${describeError(err)}`,
        );
      });
    }
  }

  /**
   * Announce the landed preview to the messages that wait on it and still
   * show it: not deleted, and still carrying an undismissed row for it (an
   * edit may have taken the link out meanwhile).
   */
  private async announce(urlHash: string, messageIds: string[]) {
    if (messageIds.length === 0) return;
    const rows = await this.prisma.chatMessageUnfurl.findMany({
      where: {
        urlHash,
        messageId: { in: messageIds },
        dismissed: false,
        message: { deletedAt: null },
      },
      select: {
        message: {
          select: {
            id: true,
            threadRootId: true,
            channel: { select: { id: true, workspaceId: true } },
          },
        },
      },
    });
    for (const { message } of rows) {
      await announceMessageUpdate(
        this.bus,
        this.logger,
        message,
        message.channel,
      );
    }
  }
}
