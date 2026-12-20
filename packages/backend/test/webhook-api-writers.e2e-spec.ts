import { PrismaService } from 'src/database/prisma.service';
import { MAX_CLIENT_NAME_LENGTH } from 'src/oauth/oauth-token.types';
import {
  loadWebhookConfig,
  MAX_API_WRITERS,
  MAX_OAUTH_WRITERS,
} from 'src/webhook/webhook-config';
import {
  type ApiWriterIdentity,
  WebhookEventService,
} from 'src/webhook/webhook-event.service';
import {
  createUserFactory,
  createWorkspace,
  describeDb,
  setIntegrationEnvDefaults,
} from './helpers/integration-helpers';

type StoredWriter = {
  api_key_id?: string;
  oauth_client_id?: string;
  oauth_client_name?: string;
  user_id: number;
  at: string;
};

/**
 * `WebhookEventService.noteApiWrite` against a real Postgres: the upsert's
 * per-writer dedupe and per-kind caps (`MAX_API_WRITERS`,
 * `MAX_OAUTH_WRITERS`) are SQL the unit spec can only read, not run.
 * Writes only its own workspace's rows and deletes them afterwards.
 */
describeDb('WebhookEventService.noteApiWrite integration', () => {
  let prisma: PrismaService;
  let service: WebhookEventService;
  let workspaceId: string;
  let userId: number;
  let otherUserId: number;

  const base = Date.UTC(2026, 11, 20, 0, 0, 0);
  /** A strictly increasing write time, so "newest" is unambiguous. */
  const at = (i: number) => new Date(base + i * 1000);

  beforeAll(async () => {
    setIntegrationEnvDefaults();
    prisma = new PrismaService();
    await prisma.$connect();
    service = new WebhookEventService(
      loadWebhookConfig({ WAFFLEBASE_WEBHOOKS_ENABLED: 'true' }),
      prisma,
    );
    const makeUser = createUserFactory(prisma, `whw-${Date.now()}`);
    const user = await makeUser();
    userId = user.id;
    otherUserId = (await makeUser()).id;
    workspaceId = (await createWorkspace(prisma, userId, 'whw')).id;
    // Intake writes nothing unless an active webhook takes content_updated.
    await prisma.webhook.create({
      data: {
        workspaceId,
        createdBy: userId,
        name: 'content',
        url: 'https://receiver.example/hook',
        events: ['document.content_updated'],
        documentTypes: [],
        folderIds: [],
        secretEnc: 'unused',
      },
    });
  });

  afterAll(async () => {
    if (workspaceId) {
      await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    }
    await prisma.user.deleteMany({
      where: { id: { in: [userId, otherUserId].filter(Boolean) } },
    });
    await prisma?.$disconnect();
  });

  async function newDocument() {
    return prisma.document.create({
      data: { title: 'doc', type: 'sheet', workspaceId, authorID: userId },
    });
  }

  async function writers(documentId: string): Promise<StoredWriter[]> {
    const row = await prisma.webhookContentPending.findUnique({
      where: { documentId },
    });
    return (row?.apiWriters ?? []) as StoredWriter[];
  }

  const key = (id: string): ApiWriterIdentity => ({ apiKeyId: id, userId });
  const app = (id: string, name = 'App', uid = userId): ApiWriterIdentity => ({
    oauthClient: { id, name },
    userId: uid,
  });

  it('collapses repeated writes by one key, or one app and user, to the newest', async () => {
    const { id } = await newDocument();
    await service.noteApiWrite(id, key('k1'), at(1));
    await service.noteApiWrite(id, app('claude'), at(2));
    await service.noteApiWrite(id, key('k1'), at(3));
    await service.noteApiWrite(id, app('claude'), at(4));
    // Same app, another user: a separate writer.
    await service.noteApiWrite(id, app('claude', 'App', otherUserId), at(5));

    expect(await writers(id)).toEqual([
      { api_key_id: 'k1', user_id: userId, at: at(3).toISOString() },
      {
        oauth_client_id: 'claude',
        oauth_client_name: 'App',
        user_id: userId,
        at: at(4).toISOString(),
      },
      {
        oauth_client_id: 'claude',
        oauth_client_name: 'App',
        user_id: otherUserId,
        at: at(5).toISOString(),
      },
    ]);
  });

  it('keeps only the newest writers of each kind', async () => {
    const { id } = await newDocument();
    const keys = MAX_API_WRITERS + 5;
    const apps = MAX_OAUTH_WRITERS + 5;
    for (let i = 0; i < keys; i++) {
      await service.noteApiWrite(id, key(`k${i}`), at(i));
    }
    for (let i = 0; i < apps; i++) {
      await service.noteApiWrite(id, app(`c${i}`), at(100 + i));
    }

    const stored = await writers(id);
    const apiIds = stored.flatMap((w) => w.api_key_id ?? []);
    const appIds = stored.flatMap((w) => w.oauth_client_id ?? []);
    expect(apiIds).toEqual(
      Array.from({ length: MAX_API_WRITERS }, (_, i) => `k${i + 5}`),
    );
    expect(appIds).toEqual(
      Array.from({ length: MAX_OAUTH_WRITERS }, (_, i) => `c${i + 5}`),
    );
    // Stored in time order.
    const times = stored.map((w) => w.at);
    expect([...times].sort()).toEqual(times);
  });

  it('does not let an OAuth flood evict API-key entries', async () => {
    const { id } = await newDocument();
    await service.noteApiWrite(id, key('loop-guard'), at(0));
    for (let i = 0; i < 50; i++) {
      await service.noteApiWrite(id, app(`flood-${i}`), at(1 + i));
    }

    const stored = await writers(id);
    expect(stored.filter((w) => w.api_key_id)).toEqual([
      { api_key_id: 'loop-guard', user_id: userId, at: at(0).toISOString() },
    ]);
    expect(stored.filter((w) => w.oauth_client_id)).toHaveLength(
      MAX_OAUTH_WRITERS,
    );
  });

  it('truncates a long client name to the cap', async () => {
    const { id } = await newDocument();
    // First write takes the INSERT path, the second the ON CONFLICT path.
    await service.noteApiWrite(id, app('long-1', 'x'.repeat(5000)), at(1));
    await service.noteApiWrite(id, app('long-2', 'y'.repeat(5000)), at(2));

    const names = (await writers(id)).map((w) => w.oauth_client_name);
    expect(names).toEqual([
      'x'.repeat(MAX_CLIENT_NAME_LENGTH),
      'y'.repeat(MAX_CLIENT_NAME_LENGTH),
    ]);
  });
});
