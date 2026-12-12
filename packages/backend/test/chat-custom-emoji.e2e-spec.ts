import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { filter, firstValueFrom, timeout } from 'rxjs';
import * as request from 'supertest';
import { AppModule } from 'src/app.module';
import { ChatChannelService } from 'src/chat/chat-channel.service';
import { CustomEmojiDto } from 'src/chat/chat-emoji';
import { ChatHub } from 'src/chat/chat-hub';
import { ChatMessageService } from 'src/chat/chat-message.service';
import { ChatReactionService } from 'src/chat/chat-reactions';
import { PrismaService } from 'src/database/prisma.service';
import { YorkieAdminService } from 'src/yorkie/yorkie-admin.service';
import { YorkieService } from 'src/yorkie/yorkie.service';
import {
  applyGlobalBootstrap,
  clearDatabase,
  createUserFactory,
  createWorkspace,
  describeDb,
  setAuthEnvDefaults,
  setIntegrationEnvDefaults,
} from './helpers/integration-helpers';

type TestUser = {
  id: number;
  username: string;
  email: string;
  photo: string | null;
};

/** A 1×1 transparent PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

/**
 * Workspace custom emoji against a real database and image store
 * (`docs/design/chat-custom-emoji.md`): the routes, the unique name, the
 * reaction gate's share lock, the delete sweep, and the `emj` NOTIFY.
 * Needs MinIO (`docker compose up -d`) for the image upload.
 */
describeDb('Chat custom emoji integration', () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let jwtService: JwtService;
  let channels: ChatChannelService;
  let messages: ChatMessageService;
  let reactions: ChatReactionService;
  let hub: ChatHub;
  let createUser: ReturnType<typeof createUserFactory>;

  function as(user: TestUser) {
    const token = jwtService.sign(
      {
        tokenType: 'access',
        sub: user.id,
        username: user.username,
        email: user.email,
        photo: user.photo,
      },
      { secret: process.env.JWT_SECRET!, expiresIn: '1h' },
    );
    const cookie = `wafflebase_session=${token}`;
    const server = app.getHttpServer();
    return {
      get: (url: string) => request(server).get(url).set('Cookie', cookie),
      post: (url: string) => request(server).post(url).set('Cookie', cookie),
      put: (url: string) => request(server).put(url).set('Cookie', cookie),
      delete: (url: string) =>
        request(server).delete(url).set('Cookie', cookie),
    };
  }

  beforeAll(async () => {
    setIntegrationEnvDefaults();
    setAuthEnvDefaults();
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
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    applyGlobalBootstrap(app);
    await app.init();
    prisma = moduleRef.get(PrismaService);
    jwtService = moduleRef.get(JwtService);
    channels = moduleRef.get(ChatChannelService);
    messages = moduleRef.get(ChatMessageService);
    reactions = moduleRef.get(ChatReactionService);
    hub = moduleRef.get(ChatHub);
    createUser = createUserFactory(prisma, 'emoji');
    await prisma.$connect();
  });

  beforeEach(async () => {
    await clearDatabase(prisma);
  });

  afterAll(async () => {
    await clearDatabase(prisma);
    await app.close();
    await moduleRef.close();
  });

  /** An owner, two members, and a message in a public channel. */
  async function scene() {
    const owner = await createUser();
    const peer = await createUser();
    const third = await createUser();
    const workspace = await createWorkspace(prisma, owner.id);
    for (const user of [peer, third]) {
      await prisma.workspaceMember.create({
        data: { workspaceId: workspace.id, userId: user.id, role: 'member' },
      });
    }
    const channel = await channels.create(owner.id, workspace.id, {
      kind: 'public',
      name: `room-${Date.now()}`,
    });
    const message = await messages.post(owner.id, channel.id, {
      body: 'Ship it?',
    });
    const base = `/workspaces/${workspace.id}/chat/emoji`;
    return { owner, peer, third, workspace, channel, message, base };
  }

  async function upload(
    user: TestUser,
    base: string,
    name: string,
  ): Promise<CustomEmojiDto> {
    const res = await as(user)
      .post(base)
      .field('name', name)
      .attach('file', PNG, { filename: `${name}.png` })
      .expect(201);
    return res.body as CustomEmojiDto;
  }

  it('uploads, lists by name and serves the image to members', async () => {
    const { owner, peer, workspace, base } = await scene();

    const zed = await upload(peer, base, 'zed');
    const shipit = await upload(owner, base, 'shipit');
    expect(shipit).toEqual({
      id: expect.any(String),
      name: 'shipit',
      url: `/workspaces/${workspace.id}/chat/emoji/${shipit.id}/image`,
      createdBy: { id: owner.id, username: owner.username },
      createdAt: expect.any(String),
    });

    const list = await as(peer).get(base).expect(200);
    expect((list.body.emoji as CustomEmojiDto[]).map((e) => e.name)).toEqual([
      'shipit',
      'zed',
    ]);
    expect(zed.createdBy?.id).toBe(peer.id);

    const image = await as(peer).get(shipit.url).expect(200);
    expect(image.headers['content-type']).toContain('image/png');
    expect(image.headers['cache-control']).toBe(
      'private, max-age=31536000, immutable',
    );
    expect(image.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.from(image.body as Buffer).equals(PNG)).toBe(true);

    // Stored under `<workspace>/emoji/`, out of the generic routes' reach.
    const row = await prisma.workspaceEmoji.findUniqueOrThrow({
      where: { id: shipit.id },
    });
    await as(peer)
      .get(`/api/v1/workspaces/${workspace.id}/images/${row.imageId}`)
      .expect(404);

    const stranger = await createUser();
    await as(stranger).get(shipit.url).expect(404);
    // Another workspace's route does not reach it either.
    const elsewhere = await createWorkspace(prisma, peer.id, 'elsewhere');
    await as(peer)
      .get(`/workspaces/${elsewhere.id}/chat/emoji/${shipit.id}/image`)
      .expect(404);
  });

  it("keeps the generic image delete away from a member's emoji", async () => {
    const { peer, third, workspace, base } = await scene();
    const shipit = await upload(peer, base, 'shipit');
    const { imageId } = await prisma.workspaceEmoji.findUniqueOrThrow({
      where: { id: shipit.id },
    });

    // The generic route is open to any member and keys `<workspace>/<imageId>`,
    // which holds nothing, so its 200 leaves the emoji's image in place.
    await as(third)
      .delete(`/api/v1/workspaces/${workspace.id}/images/${imageId}`)
      .expect(200);
    await as(third).get(shipit.url).expect(200);
  });

  it('refuses an image past the dimension cap', async () => {
    const { peer, base } = await scene();
    const wide = Buffer.from(PNG);
    wide.writeUInt32BE(1025, 16);
    await as(peer)
      .post(base)
      .field('name', 'wide')
      .attach('file', wide, { filename: 'wide.png' })
      .expect(400);
    expect(await prisma.workspaceEmoji.count()).toBe(0);
  });

  it('refuses a taken name, a standard shortcode and a non-image', async () => {
    const { owner, peer, base } = await scene();
    await upload(owner, base, 'shipit');

    await as(peer)
      .post(base)
      .field('name', 'shipit')
      .attach('file', PNG, { filename: 'x.png' })
      .expect(409);
    await as(peer)
      .post(base)
      .field('name', 'smile')
      .attach('file', PNG, { filename: 'x.png' })
      .expect(400);
    await as(peer)
      .post(base)
      .field('name', 'notanimage')
      .attach('file', Buffer.from('<svg/>'), {
        filename: 'x.png',
        contentType: 'image/png',
      })
      .expect(400);
    expect(await prisma.workspaceEmoji.count()).toBe(1);
  });

  it('is 404 for a non-member', async () => {
    const { base } = await scene();
    const stranger = await createUser();
    await as(stranger).get(base).expect(404);
  });

  it('reacts with a custom emoji, and refuses another workspace or an unknown one', async () => {
    const { owner, peer, workspace, message, base } = await scene();
    const shipit = await upload(owner, base, 'shipit');
    const key = `custom:${shipit.id}`;
    const at = `/workspaces/${workspace.id}/chat/messages/${message.id}/reactions`;

    const put = await as(peer).put(`${at}/${key}`).expect(200);
    expect(put.body).toEqual([
      expect.objectContaining({ emoji: key, count: 1, me: true }),
    ]);
    const recent = await as(peer).get('/chat/emoji/recent').expect(200);
    expect(recent.body).toEqual({ emoji: [key] });
    const who = await as(owner).get(`${at}/${key}`).expect(200);
    expect(who.body.users.map((u: { id: number }) => u.id)).toEqual([peer.id]);

    // An emoji of another workspace is unknown here.
    const elsewhere = await createWorkspace(prisma, owner.id, 'elsewhere');
    const foreign = await upload(
      owner,
      `/workspaces/${elsewhere.id}/chat/emoji`,
      'foreign',
    );
    await as(peer).put(`${at}/custom:${foreign.id}`).expect(400);
    await as(peer)
      .put(`${at}/custom:00000000-0000-4000-8000-000000000000`)
      .expect(400);

    await as(peer).delete(`${at}/${key}`).expect(200);
    expect(await prisma.chatMessageReaction.count()).toBe(0);
  });

  it('deletes for the uploader or the owner only, sweeping reactions and recents', async () => {
    const { owner, peer, third, message, base } = await scene();
    const shipit = await upload(peer, base, 'shipit');
    const key = `custom:${shipit.id}`;
    await reactions.add(owner.id, message.id, key);
    await reactions.add(third.id, message.id, key);
    await reactions.add(third.id, message.id, '👍');

    await as(third).delete(`${base}/${shipit.id}`).expect(403);
    await as(owner).delete(`${base}/${shipit.id}`).expect(204);
    await as(owner).delete(`${base}/${shipit.id}`).expect(404);

    expect(await prisma.workspaceEmoji.count()).toBe(0);
    expect(
      await prisma.chatMessageReaction.findMany({ select: { emoji: true } }),
    ).toEqual([{ emoji: '👍' }]);
    expect(await prisma.chatEmojiRecent.count({ where: { emoji: key } })).toBe(
      0,
    );
    await as(owner).get(shipit.url).expect(404);

    const mine = await upload(peer, base, 'mine');
    await as(peer).delete(`${base}/${mine.id}`).expect(204);
  });

  it('streams emj to every workspace member on upload and delete', async () => {
    const { owner, peer, workspace, base } = await scene();
    const next = () =>
      firstValueFrom(
        hub.subscribe(peer.id).pipe(
          filter((e) => e.t === 'emj'),
          timeout(5_000),
        ),
      );

    const added = next();
    const emoji = await upload(owner, base, 'shipit');
    await expect(added).resolves.toEqual({ t: 'emj', w: workspace.id });

    const removed = next();
    await as(owner).delete(`${base}/${emoji.id}`).expect(204);
    await expect(removed).resolves.toEqual({ t: 'emj', w: workspace.id });
  });
});
