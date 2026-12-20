import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from 'src/app.module';
import { ChatMessageService } from 'src/chat/chat-message.service';
import { ChatUnfurlService } from 'src/chat/unfurl/chat-unfurl.service';
import {
  fetchLinkPreview,
  LinkPreviewResult,
} from 'src/chat/unfurl/fetch-preview';
import {
  normalizeUnfurlUrl,
  unfurlUrlHash,
} from 'src/chat/unfurl/unfurl-links';
import { PrismaService } from 'src/database/prisma.service';
import { ImageService } from 'src/image/image.service';
import { YorkieAdminService } from 'src/yorkie/yorkie-admin.service';
import { YorkieService } from 'src/yorkie/yorkie.service';
import {
  clearDatabase,
  createUserFactory,
  createWorkspace,
  describeDb,
  setAuthEnvDefaults,
  setIntegrationEnvDefaults,
} from './helpers/integration-helpers';

// Only the network is stubbed: the fetch and the image bucket. Every query
// of `ChatUnfurlService` and `MESSAGE_INCLUDE` runs against Postgres.
jest.mock('../src/chat/unfurl/fetch-preview', () => ({
  fetchLinkPreview: jest.fn(),
}));
const fetchMock = fetchLinkPreview as jest.MockedFunction<
  typeof fetchLinkPreview
>;

const A = 'https://a.example/post';
const B = 'https://b.example/page';
const C = 'https://c.example/';
const hashOf = (url: string) => unfurlUrlHash(normalizeUnfurlUrl(url)!);

function card(title: string): LinkPreviewResult {
  return {
    status: 'ok',
    kind: 'link',
    title,
    description: `about ${title}`,
    siteName: 'Example',
    image: {
      bytes: Buffer.from('png'),
      mime: 'image/png',
      width: 1200,
      height: 630,
    },
  };
}

/**
 * Link previews against a real database
 * (docs/design/chat-link-previews.md): `schedule` keeps a message's
 * `ChatMessageUnfurl` rows in step with its body over a shared
 * `LinkPreview` cache, a dismissal survives edits, a read maps only `ok`
 * previews, and the rows go with a soft or hard delete.
 */
describeDb('Chat link previews integration', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let messages: ChatMessageService;
  let unfurls: ChatUnfurlService;
  let createUser: ReturnType<typeof createUserFactory>;
  let uploads = 0;

  beforeAll(async () => {
    setIntegrationEnvDefaults();
    setAuthEnvDefaults();
    process.env.WAFFLEBASE_CHAT_UNFURL_ENABLED = 'true';

    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(YorkieService)
      .useValue({
        onModuleInit: () => Promise.resolve(),
        onModuleDestroy: () => Promise.resolve(),
        withDocument: () => Promise.resolve(null),
      })
      .overrideProvider(YorkieAdminService)
      .useValue({
        getEditors: async () => new Map(),
        getSummaries: async () => new Map(),
      })
      .compile();
    await moduleRef.init();

    prisma = moduleRef.get(PrismaService);
    messages = moduleRef.get(ChatMessageService);
    unfurls = moduleRef.get(ChatUnfurlService);
    createUser = createUserFactory(prisma, 'unfurl');
    const images = moduleRef.get(ImageService);
    jest
      .spyOn(images, 'upload')
      .mockImplementation(async () => ({ id: `img-${++uploads}`, url: '' }));
    jest.spyOn(images, 'delete').mockResolvedValue();
    await prisma.$connect();
  });

  beforeEach(async () => {
    await clearDatabase(prisma);
    // The cache outlives channels; clearDatabase does not reach it.
    await prisma.linkPreview.deleteMany();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url) => card(new URL(url).host));
  });

  afterAll(async () => {
    await unfurls.drain();
    await prisma.linkPreview.deleteMany();
    await clearDatabase(prisma);
    await moduleRef.close();
    delete process.env.WAFFLEBASE_CHAT_UNFURL_ENABLED;
  });

  async function setup() {
    const owner = await createUser();
    const workspace = await createWorkspace(prisma, owner.id);
    const channel = await prisma.chatChannel.create({
      data: {
        workspaceId: workspace.id,
        kind: 'public',
        name: 'general',
        createdBy: owner.id,
        members: { create: { userId: owner.id } },
      },
    });
    return { owner, channel };
  }

  const unfurlRows = (messageId: string) =>
    prisma.chatMessageUnfurl.findMany({
      where: { messageId },
      orderBy: { position: 'asc' },
    });

  it('syncs rows with pending placeholders, then reads the landed card', async () => {
    const { owner, channel } = await setup();
    let land!: () => void;
    const gate = new Promise<void>((resolve) => (land = resolve));
    fetchMock.mockImplementation(async (url) => {
      await gate;
      return card(new URL(url).host);
    });

    const posted = await messages.post(owner.id, channel.id, {
      body: `see ${A} and ${B}`,
    });
    // Nothing cached yet: the post answers no card.
    expect(posted.unfurls).toEqual([]);

    const rows = await unfurlRows(posted.id);
    expect(rows).toEqual([
      expect.objectContaining({
        url: A,
        urlHash: hashOf(A),
        position: 0,
        channelId: channel.id,
        dismissed: false,
      }),
      expect.objectContaining({ url: B, urlHash: hashOf(B), position: 1 }),
    ]);
    const placeholders = await prisma.linkPreview.findMany();
    expect(placeholders).toHaveLength(2);
    for (const p of placeholders) {
      expect(p.status).toBe('pending');
      expect(p.expiresAt.getTime()).toBe(0);
    }

    land();
    await unfurls.drain();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const landed = await prisma.linkPreview.findUniqueOrThrow({
      where: { urlHash: hashOf(A) },
    });
    expect(landed.status).toBe('ok');
    expect(landed.expiresAt.getTime()).toBeGreaterThan(Date.now());

    const read = await messages.get(owner.id, posted.id);
    expect(read.unfurls).toEqual([
      {
        url: A,
        kind: 'link',
        title: 'a.example',
        description: 'about a.example',
        siteName: 'Example',
        imageUrl: expect.stringMatching(/^\/images\/img-\d+$/),
        imageWidth: 1200,
        imageHeight: 630,
      },
      expect.objectContaining({ url: B, title: 'b.example' }),
    ]);
    const [paged] = await messages.page(owner.id, channel.id, {});
    expect(paged.unfurls).toEqual(read.unfurls);

    // A second message with the same link reuses the fresh cache row.
    const again = await messages.post(owner.id, channel.id, { body: A });
    expect(again.unfurls).toEqual([read.unfurls[0]]);
    await unfurls.drain();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps a dismissed preview across edits and drops removed links', async () => {
    const { owner, channel } = await setup();
    const posted = await messages.post(owner.id, channel.id, {
      body: `${A} ${B} ${C}`,
    });
    await unfurls.drain();

    await messages.dismissUnfurl(owner.id, posted.id, B);
    const afterDismiss = await messages.get(owner.id, posted.id);
    expect(afterDismiss.unfurls.map((u) => u.url)).toEqual([A, C]);

    // The edit takes A and C out and moves B first.
    const edited = await messages.edit(owner.id, posted.id, `only ${B}`);
    expect(edited.unfurls).toEqual([]);
    const rows = await unfurlRows(posted.id);
    expect(rows).toEqual([
      expect.objectContaining({ url: B, position: 0, dismissed: true }),
    ]);
    // The cache is shared, so it keeps the previews of the removed links.
    expect(await prisma.linkPreview.count()).toBe(3);

    // A link put back comes back undismissed; the dismissal still sticks.
    const restored = await messages.edit(owner.id, posted.id, `${A} ${B}`);
    expect(restored.unfurls.map((u) => u.url)).toEqual([A]);
    expect(await unfurlRows(posted.id)).toEqual([
      expect.objectContaining({ url: A, position: 0, dismissed: false }),
      expect.objectContaining({ url: B, position: 1, dismissed: true }),
    ]);
  });

  it('reads no card for a preview that is not ok', async () => {
    const { owner, channel } = await setup();
    fetchMock.mockImplementation(async (url) =>
      url.startsWith('https://a.example')
        ? { status: 'none' }
        : { status: 'failed', reason: 'timeout' },
    );
    const posted = await messages.post(owner.id, channel.id, {
      body: `${A} ${B}`,
    });
    await unfurls.drain();
    const statuses = await prisma.linkPreview.findMany({
      select: { urlHash: true, status: true },
    });
    expect(Object.fromEntries(statuses.map((s) => [s.urlHash, s.status])))
      .toEqual({ [hashOf(A)]: 'none', [hashOf(B)]: 'failed' });
    expect((await messages.get(owner.id, posted.id)).unfurls).toEqual([]);
  });

  it('removes the rows on a soft delete', async () => {
    const { owner, channel } = await setup();
    const posted = await messages.post(owner.id, channel.id, {
      body: `${A} ${B}`,
    });
    await unfurls.drain();
    expect(await unfurlRows(posted.id)).toHaveLength(2);

    await messages.remove(owner.id, posted.id);
    expect(await unfurlRows(posted.id)).toEqual([]);
    expect(await prisma.linkPreview.count()).toBe(2);
  });

  it('cascades the rows from a hard-deleted message', async () => {
    const { owner, channel } = await setup();
    const posted = await messages.post(owner.id, channel.id, { body: A });
    await unfurls.drain();
    expect(await unfurlRows(posted.id)).toHaveLength(1);

    await prisma.chatMessage.delete({ where: { id: posted.id } });
    expect(await unfurlRows(posted.id)).toEqual([]);
  });
});
