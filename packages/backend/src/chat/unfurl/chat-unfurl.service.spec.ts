import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { ImageService } from '../../image/image.service';
import { ChatBus } from '../chat-bus';
import { ChatUnfurlService, toUnfurlDtos } from './chat-unfurl.service';
import { fetchLinkPreview, LinkPreviewResult } from './fetch-preview';
import { unfurlUrlHash } from './unfurl-links';

jest.mock('./fetch-preview', () => ({ fetchLinkPreview: jest.fn() }));
const fetchMock = fetchLinkPreview as jest.MockedFunction<
  typeof fetchLinkPreview
>;

const HOUR = 60 * 60 * 1000;
const A = 'https://a.example/post';
const B = 'https://b.example/page';
const hashA = unfurlUrlHash(A);
const hashB = unfurlUrlHash(B);

type Preview = {
  urlHash: string;
  url: string;
  status: string;
  kind: string | null;
  title: string | null;
  description: string | null;
  siteName: string | null;
  imageId: string | null;
  imageWidth: number | null;
  imageHeight: number | null;
  fetchedAt: Date;
  expiresAt: Date;
};
type Unfurl = {
  messageId: string;
  urlHash: string;
  url: string;
  position: number;
  channelId: string;
  dismissed: boolean;
};
type Message = { id: string; threadRootId: string | null; deleted: boolean };

const OK: LinkPreviewResult = {
  status: 'ok',
  kind: 'link',
  title: 'A post',
  description: 'About it',
  siteName: 'A',
  image: {
    bytes: Buffer.from('png'),
    mime: 'image/png',
    width: 1200,
    height: 630,
  },
};

/** Just enough Prisma over two in-memory tables for the service's calls. */
function fakePrisma() {
  const previews = new Map<string, Preview>();
  const unfurls = new Map<string, Unfurl>();
  const messages = new Map<string, Message>();
  const key = (m: string, h: string) => `${m}|${h}`;
  const withPreview = (u: Unfurl) => ({
    ...u,
    preview: previews.get(u.urlHash)!,
  });
  const prisma = {
    previews,
    unfurls,
    messages,
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    linkPreview: {
      findUnique: jest.fn(({ where }: { where: { urlHash: string } }) => {
        const p = previews.get(where.urlHash);
        return Promise.resolve(p ? { ...p } : null);
      }),
      createMany: jest.fn(
        ({
          data,
        }: {
          data: Pick<
            Preview,
            'urlHash' | 'url' | 'status' | 'fetchedAt' | 'expiresAt'
          >[];
        }): Promise<unknown> => {
          for (const d of data) {
            if (previews.has(d.urlHash)) continue;
            previews.set(d.urlHash, {
              kind: null,
              title: null,
              description: null,
              siteName: null,
              imageId: null,
              imageWidth: null,
              imageHeight: null,
              ...d,
            });
          }
          return Promise.resolve({ count: data.length });
        },
      ),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: { urlHash: string; status: string };
          data: Partial<Preview>;
        }) => {
          const p = previews.get(where.urlHash);
          if (!p || p.status !== where.status) {
            return Promise.resolve({ count: 0 });
          }
          Object.assign(p, data);
          return Promise.resolve({ count: 1 });
        },
      ),
      upsert: jest.fn(
        ({
          where,
          create,
          update,
        }: {
          where: { urlHash: string };
          create: Preview;
          update: Partial<Preview>;
        }) => {
          const p = previews.get(where.urlHash);
          if (p) Object.assign(p, update);
          else previews.set(where.urlHash, { ...create });
          return Promise.resolve(previews.get(where.urlHash));
        },
      ),
    },
    chatMessageUnfurl: {
      deleteMany: jest.fn(
        ({
          where,
        }: {
          where: { messageId: string; urlHash?: { notIn: string[] } };
        }) => {
          for (const [k, u] of unfurls) {
            if (u.messageId !== where.messageId) continue;
            if (where.urlHash?.notIn.includes(u.urlHash)) continue;
            unfurls.delete(k);
          }
          return Promise.resolve({ count: 0 });
        },
      ),
      upsert: jest.fn(
        ({
          where,
          create,
          update,
        }: {
          where: { messageId_urlHash: { messageId: string; urlHash: string } };
          create: Omit<Unfurl, 'dismissed'>;
          update: Partial<Unfurl>;
        }) => {
          const { messageId, urlHash } = where.messageId_urlHash;
          const u = unfurls.get(key(messageId, urlHash));
          if (u) Object.assign(u, update);
          else {
            unfurls.set(key(messageId, urlHash), {
              ...create,
              dismissed: false,
            });
          }
          return Promise.resolve(unfurls.get(key(messageId, urlHash)));
        },
      ),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: {
            messageId: string;
            OR: Array<{ url?: string; urlHash?: string }>;
          };
          data: Partial<Unfurl>;
        }) => {
          let count = 0;
          for (const u of unfurls.values()) {
            if (u.messageId !== where.messageId) continue;
            const hit = where.OR.some(
              (o) =>
                (o.url !== undefined && o.url === u.url) ||
                (o.urlHash !== undefined && o.urlHash === u.urlHash),
            );
            if (!hit) continue;
            Object.assign(u, data);
            count++;
          }
          return Promise.resolve({ count });
        },
      ),
      findMany: jest.fn(
        ({
          where,
        }: {
          where: {
            messageId?: string | { in: string[] };
            urlHash?: string;
            dismissed: boolean;
            message?: { deletedAt: null };
          };
        }) => {
          const rows = [...unfurls.values()]
            .filter((u) => u.dismissed === where.dismissed)
            .filter((u) =>
              typeof where.messageId === 'string'
                ? u.messageId === where.messageId
                : where.messageId
                  ? where.messageId.in.includes(u.messageId)
                  : true,
            )
            .filter((u) => !where.urlHash || u.urlHash === where.urlHash)
            .sort((x, y) => x.position - y.position);
          if (!where.message) return Promise.resolve(rows.map(withPreview));
          // The announce read: live messages only, with their channel.
          return Promise.resolve(
            rows
              .filter((u) => !messages.get(u.messageId)?.deleted)
              .map((u) => ({
                message: {
                  id: u.messageId,
                  threadRootId: messages.get(u.messageId)?.threadRootId ?? null,
                  channel: { id: u.channelId, workspaceId: 'w1' },
                },
              })),
          );
        },
      ),
    },
  };
  return prisma;
}

function setup(env: Record<string, string> = {}) {
  const prisma = fakePrisma();
  const images = {
    upload: jest
      .fn()
      .mockResolvedValue({ id: 'img-1.png', url: '/images/img-1.png' }),
    delete: jest.fn().mockResolvedValue(undefined),
  };
  const bus = { notifyUpdate: jest.fn().mockResolvedValue(undefined) };
  const config = {
    get: (k: string) =>
      ({
        WAFFLEBASE_CHAT_UNFURL_ENABLED: 'true',
        FRONTEND_URL: 'https://wafflebase.test',
        ...env,
      })[k],
  };
  const service = new ChatUnfurlService(
    prisma as unknown as PrismaService,
    images as unknown as ImageService,
    bus as unknown as ChatBus,
    config as unknown as ConfigService,
  );
  const post = (
    id: string,
    body: string,
    threadRootId: string | null = null,
  ) => {
    prisma.messages.set(id, { id, threadRootId, deleted: false });
    return service.schedule({ id, channelId: 'c1', body });
  };
  return { service, prisma, images, bus, post };
}

/** A fetch that resolves when the test says so. */
function deferred() {
  let resolve!: (r: LinkPreviewResult) => void;
  const promise = new Promise<LinkPreviewResult>((r) => (resolve = r));
  return { promise, resolve };
}

describe('toUnfurlDtos', () => {
  it('maps only ok previews, with the image as a /images path', () => {
    const preview = {
      status: 'ok',
      kind: 'image',
      title: null,
      description: null,
      siteName: null,
      imageId: 'x.png',
      imageWidth: 10,
      imageHeight: 20,
    };
    expect(
      toUnfurlDtos([
        { url: A, preview },
        { url: B, preview: { ...preview, status: 'pending' } },
      ]),
    ).toEqual([
      {
        url: A,
        kind: 'image',
        title: null,
        description: null,
        siteName: null,
        imageUrl: '/images/x.png',
        imageWidth: 10,
        imageHeight: 20,
      },
    ]);
    expect(toUnfurlDtos(undefined)).toEqual([]);
  });
});

describe('ChatUnfurlService', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('does nothing while disabled', async () => {
    const { service, prisma, post } = setup({
      WAFFLEBASE_CHAT_UNFURL_ENABLED: 'yes',
    });
    expect(service.enabled).toBe(false);
    await expect(post('m1', `see ${A}`)).resolves.toEqual([]);
    await service.drain();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fetches a new link, re-hosts its image and announces the message', async () => {
    fetchMock.mockResolvedValue(OK);
    const { service, prisma, images, bus, post } = setup();
    // Pending: nothing to show yet.
    await expect(post('m1', `see ${A}`, 'root')).resolves.toEqual([]);
    await service.drain();
    expect(fetchMock).toHaveBeenCalledWith(A, {
      allowHttp: false,
      allowedCidrs: [],
    });
    expect(images.upload).toHaveBeenCalledWith(
      OK.status === 'ok' ? OK.image!.bytes : null,
      'image/png',
      '',
    );
    const p = prisma.previews.get(hashA)!;
    expect(p).toMatchObject({ status: 'ok', imageId: 'img-1.png' });
    expect(p.expiresAt.getTime() - p.fetchedAt.getTime()).toBe(24 * HOUR);
    expect(bus.notifyUpdate).toHaveBeenCalledWith({
      t: 'upd',
      c: 'c1',
      w: 'w1',
      id: 'm1',
      r: 'root',
    });
  });

  it('answers a fresh cached preview at once, without a fetch', async () => {
    fetchMock.mockResolvedValue(OK);
    const { service, bus, post } = setup();
    await post('m1', A);
    await service.drain();
    fetchMock.mockClear();
    bus.notifyUpdate.mockClear();

    const dtos = await post('m2', `again ${A}`);
    await service.drain();
    expect(dtos).toEqual([
      expect.objectContaining({
        url: A,
        title: 'A post',
        imageUrl: '/images/img-1.png',
        imageWidth: 1200,
      }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(bus.notifyUpdate).not.toHaveBeenCalled();
  });

  it('syncs rows on edit: adds new, removes gone, keeps a dismissal', async () => {
    fetchMock.mockResolvedValue({ status: 'none' });
    const { service, prisma, post } = setup();
    await post('m1', `${A} ${B}`);
    await expect(service.dismiss('m1', A)).resolves.toBe(true);
    await post('m1', `${A} and https://c.example/`);
    await service.drain();
    const rows = [...prisma.unfurls.values()].map((u) => [u.url, u.dismissed]);
    expect(rows).toEqual([
      [A, true],
      ['https://c.example/', false],
    ]);
  });

  it('dismisses by a spelling that normalizes the same, else answers false', async () => {
    fetchMock.mockResolvedValue({ status: 'none' });
    const { service, prisma, post } = setup();
    await post('m1', A);
    await expect(
      service.dismiss('m1', 'HTTPS://A.EXAMPLE/post#x'),
    ).resolves.toBe(true);
    expect(prisma.unfurls.get(`m1|${hashA}`)!.dismissed).toBe(true);
    await expect(service.dismiss('m1', B)).resolves.toBe(false);
    await service.drain();
  });

  it('announces nothing for a message deleted, or edited away, meanwhile', async () => {
    const first = deferred();
    const second = deferred();
    fetchMock
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { service, prisma, bus, post } = setup();
    await post('m1', A);
    await post('m2', B);
    prisma.messages.get('m1')!.deleted = true;
    await post('m2', 'no links now');
    first.resolve(OK);
    second.resolve(OK);
    await service.drain();
    expect(bus.notifyUpdate).not.toHaveBeenCalled();
    // The cache is written anyway, for the next post of the link.
    expect(prisma.previews.get(hashA)!.status).toBe('ok');
    expect(prisma.previews.get(hashB)!.status).toBe('ok');
  });

  it('fetches a URL once however many messages wait, and tells each', async () => {
    const d = deferred();
    fetchMock.mockReturnValue(d.promise);
    const { service, bus, post } = setup();
    await post('m1', A);
    await post('m2', A);
    d.resolve(OK);
    await service.drain();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const ids = (bus.notifyUpdate.mock.calls as Array<[{ id: string }]>).map(
      ([e]) => e.id,
    );
    expect(ids.sort()).toEqual(['m1', 'm2']);
  });

  it('keeps one fetch in flight per host', async () => {
    const first = deferred();
    fetchMock
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue({ status: 'none' });
    const { service, post } = setup();
    await post('m1', `${A} https://a.example/other ${B}`);
    // a.example's second link waits; b.example goes alongside.
    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual([A, B]);
    first.resolve({ status: 'none' });
    await service.drain();
    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual([
      A,
      B,
      'https://a.example/other',
    ]);
  });

  it('logs a failed or empty fetch by host only, never the URL', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn');
    const log = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    const secret = 'https://a.example/post?token=s3cret';
    fetchMock
      .mockResolvedValueOnce({ status: 'failed', reason: 'http 403' })
      .mockResolvedValueOnce({ status: 'none' })
      .mockResolvedValueOnce({
        status: 'ok',
        kind: 'image',
        title: null,
        description: null,
        siteName: null,
        image: null,
      });
    const { service, post } = setup();
    await post('m1', `${secret} ${B} https://c.example/i.png`);
    await service.drain();
    const lines = [...warn.mock.calls, ...log.mock.calls].map(([m]) =>
      String(m),
    );
    expect(lines).toEqual(
      expect.arrayContaining([
        'chat unfurl for a.example failed: http 403',
        'chat unfurl for b.example: no title or image',
        'chat unfurl for c.example: image not usable',
      ]),
    );
    expect(lines.join('\n')).not.toMatch(/s3cret|\/post|\/page|i\.png/);
  });

  it('caches a failure for an hour but keeps an earlier good card', async () => {
    fetchMock.mockResolvedValueOnce({ status: 'failed', reason: 'timeout' });
    const { service, prisma, post } = setup();
    await post('m1', A);
    await service.drain();
    let p = prisma.previews.get(hashA)!;
    expect(p.status).toBe('failed');
    expect(p.expiresAt.getTime() - p.fetchedAt.getTime()).toBe(HOUR);

    // A good card that has gone stale, then a failed refetch.
    Object.assign(p, {
      status: 'ok',
      title: 'Old',
      expiresAt: new Date(Date.now() - 1),
    });
    fetchMock.mockResolvedValueOnce({ status: 'failed', reason: 'timeout' });
    const shown = await post('m2', A);
    await service.drain();
    expect(shown).toEqual([expect.objectContaining({ title: 'Old' })]);
    p = prisma.previews.get(hashA)!;
    expect(p.status).toBe('ok');
    expect(p.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('deletes the image a refetch replaced', async () => {
    fetchMock.mockResolvedValue(OK);
    const { service, prisma, images, post } = setup();
    await post('m1', A);
    await service.drain();
    expect(images.delete).not.toHaveBeenCalled();

    // Stale: the refetch re-hosts under a new id and drops the old one.
    prisma.previews.get(hashA)!.expiresAt = new Date(Date.now() - 1);
    images.upload.mockResolvedValueOnce({
      id: 'img-2.png',
      url: '/images/img-2.png',
    });
    await post('m2', A);
    await service.drain();
    expect(prisma.previews.get(hashA)!.imageId).toBe('img-2.png');
    expect(images.delete).toHaveBeenCalledWith('img-1.png');
  });

  it('treats an upload failure as transient, keeping an earlier card', async () => {
    fetchMock.mockResolvedValue(OK);
    const { service, prisma, images, post } = setup();
    images.upload.mockRejectedValueOnce(new Error('s3 down'));
    await post('m1', A);
    await service.drain();
    let p = prisma.previews.get(hashA)!;
    expect(p.status).toBe('failed');
    expect(p.expiresAt.getTime() - p.fetchedAt.getTime()).toBe(HOUR);

    // The retry lands a good card; its later refetch hits an outage.
    p.expiresAt = new Date(Date.now() - 1);
    await post('m2', A);
    await service.drain();
    p = prisma.previews.get(hashA)!;
    expect(p).toMatchObject({ status: 'ok', imageId: 'img-1.png' });
    images.upload.mockRejectedValueOnce(new Error('s3 down'));
    p.expiresAt = new Date(Date.now() - 1);
    await post('m3', A);
    await service.drain();
    expect(prisma.previews.get(hashA)).toMatchObject({
      status: 'ok',
      imageId: 'img-1.png',
    });
    expect(prisma.previews.get(hashA)!.expiresAt.getTime()).toBeGreaterThan(
      Date.now(),
    );
    expect(images.delete).not.toHaveBeenCalled();
  });

  it('never throws to the caller', async () => {
    const { prisma, post } = setup();
    prisma.$transaction.mockRejectedValue(new Error('db down'));
    await expect(post('m1', A)).resolves.toEqual([]);
  });

  it('stops taking work once the module is destroyed', async () => {
    fetchMock.mockResolvedValue(OK);
    const { service, post } = setup();
    service.onModuleDestroy();
    await post('m1', A);
    await service.drain();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
