import { ConflictException, INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { filter, firstValueFrom, timeout } from 'rxjs';
import * as request from 'supertest';
import { AppModule } from 'src/app.module';
import { ChatChannelService } from 'src/chat/chat-channel.service';
import { ChatHub } from 'src/chat/chat-hub';
import { ChatMessageService } from 'src/chat/chat-message.service';
import {
  ChatReactionService,
  MAX_EMOJI_RECENTS,
  MAX_REACTION_KINDS,
} from 'src/chat/chat-reactions';
import { ChatReactionDto } from 'src/chat/chat.types';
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

const THUMBS = '👍';
const HEART = '❤️';
/** Code points as the routes take them. */
const code = (emoji: string) =>
  [...emoji].map((c) => c.codePointAt(0)!.toString(16)).join('-');

/**
 * Message reactions against a real database (`docs/design/chat-reactions.md`):
 * the routes, the aggregate SQL, the row lock that serializes adds against a
 * delete and the kind cap, the recents trim, and the `rct` NOTIFY round trip.
 */
describeDb('Chat reactions integration', () => {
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
      put: (url: string) => request(server).put(url).set('Cookie', cookie),
      patch: (url: string) => request(server).patch(url).set('Cookie', cookie),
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
    createUser = createUserFactory(prisma, 'react');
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

  /** An owner, one member, and a public channel the owner posted in. */
  async function scene(kind: 'public' | 'private' = 'public') {
    const owner = await createUser();
    const peer = await createUser();
    const workspace = await createWorkspace(prisma, owner.id);
    await prisma.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: peer.id, role: 'member' },
    });
    const channel = await channels.create(owner.id, workspace.id, {
      kind,
      name: `room-${Date.now()}`,
    });
    const message = await messages.post(owner.id, channel.id, {
      body: 'Can you check these numbers?',
    });
    const at = (path = '') =>
      `/workspaces/${workspace.id}/chat/messages/${message.id}/reactions${path}`;
    return { owner, peer, workspace, channel, message, at };
  }

  it('reacts over HTTP and every read carries it', async () => {
    const { owner, peer, workspace, channel, message, at } = await scene();

    const put = await as(owner)
      .put(at(`/${code(THUMBS)}`))
      .expect(200);
    expect(put.body).toEqual([
      {
        emoji: THUMBS,
        count: 1,
        me: true,
        users: [expect.objectContaining({ id: owner.id })],
      },
    ]);
    // The bare heart normalizes to the fully-qualified sequence.
    await as(peer).put(at('/2764')).expect(200);

    const page = await as(peer)
      .get(`/workspaces/${workspace.id}/chat/channels/${channel.id}/messages`)
      .expect(200);
    const row = (
      page.body as { id: string; reactions: ChatReactionDto[] }[]
    ).find((m) => m.id === message.id)!;
    expect(row.reactions.map((r) => [r.emoji, r.count, r.me])).toEqual([
      [THUMBS, 1, false],
      [HEART, 1, true],
    ]);
    const single = await as(peer)
      .get(`/workspaces/${workspace.id}/chat/messages/${message.id}`)
      .expect(200);
    expect(single.body.reactions).toHaveLength(2);
    // A deep-link window (chat-message-links.md) carries them too.
    const window = await as(peer)
      .get(
        `/workspaces/${workspace.id}/chat/channels/${channel.id}/context?message=${message.id}`,
      )
      .expect(200);
    const windowRow = (
      window.body.messages as { id: string; reactions: ChatReactionDto[] }[]
    ).find((m) => m.id === message.id)!;
    expect(windowRow.reactions).toEqual(single.body.reactions);
    const summary = await as(peer).get(at()).expect(200);
    expect(summary.body).toEqual(single.body.reactions);
    const who = await as(peer)
      .get(at(`/${code(HEART)}`))
      .expect(200);
    expect(who.body.users.map((u: { id: number }) => u.id)).toEqual([peer.id]);
    const recent = await as(peer).get('/chat/emoji/recent').expect(200);
    expect(recent.body).toEqual({ emoji: [HEART] });
  });

  it('shows reactions in a thread and on an edit answer', async () => {
    const { owner, peer, workspace, channel, message, at } = await scene();
    const reply = await messages.post(peer.id, channel.id, {
      body: 'On it',
      threadRootId: message.id,
    });
    await reactions.add(owner.id, reply.id, THUMBS);
    await as(peer)
      .put(at(`/${code(THUMBS)}`))
      .expect(200);

    const thread = await as(owner)
      .get(
        `/workspaces/${workspace.id}/chat/channels/${channel.id}/messages?thread=${message.id}`,
      )
      .expect(200);
    expect(
      (thread.body as { reactions: ChatReactionDto[] }[]).map(
        (m) => m.reactions.length,
      ),
    ).toEqual([1, 1]);

    const edited = await as(owner)
      .patch(`/workspaces/${workspace.id}/chat/messages/${message.id}`)
      .send({ body: 'Fixed the numbers' })
      .expect(200);
    expect(edited.body.reactions).toEqual([
      expect.objectContaining({ emoji: THUMBS, count: 1, me: false }),
    ]);
  });

  it('is idempotent both ways', async () => {
    const { owner, message, at } = await scene();

    await as(owner)
      .put(at(`/${code(THUMBS)}`))
      .expect(200);
    await as(owner)
      .put(at(`/${code(THUMBS)}`))
      .expect(200);
    expect(
      await prisma.chatMessageReaction.count({
        where: { messageId: message.id },
      }),
    ).toBe(1);

    const gone = await as(owner)
      .delete(at(`/${code(THUMBS)}`))
      .expect(200);
    expect(gone.body).toEqual([]);
    await as(owner)
      .delete(at(`/${code(THUMBS)}`))
      .expect(200);
  });

  it('refuses an unknown emoji and a malformed code', async () => {
    const { owner, at } = await scene();

    await as(owner).put(at('/1f1e6')).expect(400);
    await as(owner).put(at('/1F44D')).expect(400);
    await as(owner).put(at('/hello')).expect(400);
  });

  it('enforces access: archived 409, private 404, preview without a join', async () => {
    const pub = await scene();
    // A workspace member who never joined the public channel.
    await prisma.chatChannelMember.deleteMany({
      where: { channelId: pub.channel.id, userId: pub.peer.id },
    });
    await as(pub.peer)
      .put(pub.at(`/${code(THUMBS)}`))
      .expect(200);
    expect(
      await prisma.chatChannelMember.findUnique({
        where: {
          channelId_userId: { channelId: pub.channel.id, userId: pub.peer.id },
        },
      }),
    ).toBeNull();

    await channels.update(pub.owner.id, pub.channel.id, { archived: true });
    await as(pub.owner)
      .put(pub.at(`/${code(HEART)}`))
      .expect(409);
    await as(pub.peer)
      .delete(pub.at(`/${code(THUMBS)}`))
      .expect(409);
    await as(pub.owner).get(pub.at()).expect(200);

    const priv = await scene('private');
    await as(priv.peer)
      .put(priv.at(`/${code(THUMBS)}`))
      .expect(404);
    await as(priv.peer).get(priv.at()).expect(404);

    // A message named under another workspace's path.
    const stranger = await createUser();
    const elsewhere = await createWorkspace(prisma, stranger.id);
    await as(stranger)
      .put(
        `/workspaces/${elsewhere.id}/chat/messages/${priv.message.id}/reactions/${code(THUMBS)}`,
      )
      .expect(404);
  });

  it('refuses a deleted message and clears reactions on delete', async () => {
    const { owner, peer, message, at } = await scene();
    await as(peer)
      .put(at(`/${code(THUMBS)}`))
      .expect(200);

    await messages.remove(owner.id, message.id);

    expect(
      await prisma.chatMessageReaction.count({
        where: { messageId: message.id },
      }),
    ).toBe(0);
    await as(peer)
      .put(at(`/${code(HEART)}`))
      .expect(409);
  });

  it('leaves no reaction on a message deleted in a race', async () => {
    for (let round = 0; round < 5; round += 1) {
      const { owner, peer, message } = await scene();
      await Promise.allSettled([
        reactions.add(peer.id, message.id, THUMBS),
        messages.remove(owner.id, message.id),
        reactions.add(owner.id, message.id, HEART),
      ]);
      expect(
        await prisma.chatMessageReaction.count({
          where: { messageId: message.id },
        }),
      ).toBe(0);
    }
  });

  it('lets exactly one of two racing new kinds take the last slot', async () => {
    const { owner, peer, message } = await scene();
    const taken = Array.from({ length: MAX_REACTION_KINDS - 1 }, (_, i) =>
      String.fromCodePoint(0x1f600 + i),
    );
    await prisma.chatMessageReaction.createMany({
      data: taken.map((emoji) => ({
        messageId: message.id,
        emoji,
        userId: owner.id,
      })),
    });

    const results = await Promise.allSettled([
      reactions.add(owner.id, message.id, THUMBS),
      reactions.add(peer.id, message.id, HEART),
    ]);

    const refused = results.filter((r) => r.status === 'rejected');
    expect(refused).toHaveLength(1);
    expect((refused[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      ConflictException,
    );
    // An existing kind still takes another person at the cap.
    await expect(
      reactions.add(peer.id, message.id, taken[0]),
    ).resolves.toBeDefined();
  });

  it('keeps the newest recents only', async () => {
    const { owner, message } = await scene();
    const many = Array.from({ length: MAX_EMOJI_RECENTS + 3 }, (_, i) =>
      String.fromCodePoint(0x1f600 + i),
    );
    for (const emoji of many) {
      await prisma.chatMessageReaction.deleteMany({
        where: { messageId: message.id },
      });
      await reactions.add(owner.id, message.id, emoji);
    }

    const recent = await reactions.recents(owner.id);
    expect(recent).toHaveLength(MAX_EMOJI_RECENTS);
    expect(recent[0]).toBe(many[many.length - 1]);
    expect(recent).not.toContain(many[0]);
  });

  it('counts sent emoji in recents, last in a body newest', async () => {
    const { owner, channel, message } = await scene();
    await reactions.add(owner.id, message.id, THUMBS);

    const sent = await messages.post(owner.id, channel.id, {
      body: 'ship 🎉 then 🚀 `🐛 in code`',
    });
    expect(await reactions.recents(owner.id)).toEqual(['🚀', '🎉', THUMBS]);

    // An edit counts only what it adds.
    await messages.edit(owner.id, sent.id, 'ship 🎉 then 🚀 and ❤️');
    expect(await reactions.recents(owner.id)).toEqual([
      HEART,
      '🚀',
      '🎉',
      THUMBS,
    ]);
  });

  it('removes a deleted user’s reactions', async () => {
    const { peer, message } = await scene();
    await reactions.add(peer.id, message.id, THUMBS);

    await prisma.user.delete({ where: { id: peer.id } });

    expect(
      await prisma.chatMessageReaction.count({
        where: { messageId: message.id },
      }),
    ).toBe(0);
  });

  it('streams a reaction event to a reader', async () => {
    const { owner, peer, workspace, channel, message } = await scene();
    const seen = firstValueFrom(
      hub.subscribe(peer.id).pipe(
        filter((e) => e.t === 'rct'),
        timeout(5_000),
      ),
    );

    await reactions.add(owner.id, message.id, THUMBS);

    await expect(seen).resolves.toEqual({
      t: 'rct',
      c: channel.id,
      w: workspace.id,
      id: message.id,
      r: null,
    });
  });
});
