import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { firstValueFrom, filter, take, timeout, toArray } from 'rxjs';
import * as request from 'supertest';
import { AppModule } from 'src/app.module';
import { ChatBus } from 'src/chat/chat-bus';
import { ChatHub } from 'src/chat/chat-hub';
import { ChatMessageService } from 'src/chat/chat-message.service';
import {
  ChatPresenceService,
  LOC_WORKSPACES_PER_FRAME,
} from 'src/chat/chat-presence.service';
import { ChatHubEvent } from 'src/chat/chat.types';
import { PrismaService } from 'src/database/prisma.service';
import { NotificationBus } from 'src/notification/notification-bus';
import { NotificationHub } from 'src/notification/notification-hub';
import { NotificationService } from 'src/notification/notification.service';
import { PushService } from 'src/push/push.service';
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

type TestUser = { id: number; username: string; email: string };

/**
 * Presence, typing and broadcast mentions against a real database
 * (`docs/design/chat-presence.md` § Testing, DB lane). The app is replica A;
 * a second `ChatBus`/`ChatHub` and `NotificationService` on their own Prisma
 * client stand in for replica B, so every cross-replica claim round-trips
 * through Postgres `LISTEN/NOTIFY`.
 */
describeDb('Chat presence integration', () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let jwtService: JwtService;
  let messages: ChatMessageService;
  let presence: ChatPresenceService;
  let createUser: ReturnType<typeof createUserFactory>;
  // Replica B.
  let prismaB: PrismaService;
  let busB: ChatBus;
  let hubB: ChatHub;
  let presenceB: ChatPresenceService;
  let notificationHubB: NotificationHub;
  let notificationBusB: NotificationBus;
  let notificationsB: NotificationService;

  function as(user: TestUser) {
    const token = jwtService.sign(
      {
        tokenType: 'access',
        sub: user.id,
        username: user.username,
        email: user.email,
        photo: null,
      },
      { secret: process.env.JWT_SECRET!, expiresIn: '1h' },
    );
    const cookie = `wafflebase_session=${token}`;
    const server = app.getHttpServer();
    return {
      get: (url: string) => request(server).get(url).set('Cookie', cookie),
      post: (url: string) => request(server).post(url).set('Cookie', cookie),
      put: (url: string) => request(server).put(url).set('Cookie', cookie),
      patch: (url: string) => request(server).patch(url).set('Cookie', cookie),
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
    messages = moduleRef.get(ChatMessageService);
    presence = moduleRef.get(ChatPresenceService);
    createUser = createUserFactory(prisma, 'presence');

    prismaB = new PrismaService();
    await prismaB.$connect();
    busB = new ChatBus(prismaB);
    hubB = new ChatHub(busB, prismaB);
    presenceB = new ChatPresenceService(prismaB);
    notificationHubB = new NotificationHub();
    notificationBusB = new NotificationBus(prismaB);
    notificationsB = new NotificationService(
      prismaB,
      notificationHubB,
      { notifyCreated: () => Promise.resolve() } as unknown as PushService,
      notificationBusB,
    );
    await busB.onModuleInit();
    hubB.onModuleInit();
    await notificationBusB.onModuleInit();
    notificationsB.onModuleInit();
  });

  beforeEach(async () => {
    await clearDatabase(prisma);
  });

  afterAll(async () => {
    notificationsB?.onModuleDestroy();
    await notificationBusB?.onModuleDestroy();
    hubB?.onModuleDestroy();
    await busB?.onModuleDestroy();
    await prismaB?.$disconnect();
    await clearDatabase(prisma);
    await app.close();
    await moduleRef.close();
  });

  /** An owner and `extra` members, all in one public channel. */
  async function team(extra: number) {
    const owner = await createUser();
    const workspace = await createWorkspace(prisma, owner.id);
    const members: TestUser[] = [];
    for (let i = 0; i < extra; i += 1) {
      const user = await createUser();
      await prisma.workspaceMember.create({
        data: { workspaceId: workspace.id, userId: user.id, role: 'member' },
      });
      members.push(user);
    }
    const channel = await prisma.chatChannel.create({
      data: {
        workspaceId: workspace.id,
        kind: 'public',
        name: 'q4-planning',
        createdBy: owner.id,
        members: {
          create: [owner, ...members].map((u) => ({ userId: u.id })),
        },
      },
    });
    return { owner, members, workspace, channel };
  }

  const base = (workspaceId: string) => `/workspaces/${workspaceId}/chat`;

  async function mentionRows(messageId: string) {
    return (
      await prisma.notification.findMany({
        where: { commentId: messageId, type: 'chat_mention' },
        select: { recipientId: true },
        orderBy: { recipientId: 'asc' },
      })
    ).map((n) => n.recipientId);
  }

  function nextFrame(
    userId: number,
    predicate: (e: ChatHubEvent) => boolean,
    ms = 3_000,
  ): Promise<ChatHubEvent> {
    return firstValueFrom(
      hubB.subscribe(userId).pipe(filter(predicate), timeout(ms)),
    );
  }

  /**
   * Connect `userId` and wait until replica B has delivered the resulting
   * `active` frame to `observerId`. NOTIFY reaches B's listener
   * asynchronously, so a test that subscribes for the *next* frame right after
   * `connect` returns can otherwise receive this one instead.
   */
  async function connectSeen(
    userId: number,
    observerId: number,
    connectionId: string,
  ): Promise<void> {
    const joined = nextFrame(
      observerId,
      (e) => e.t === 'prs' && e.u === userId && e.s === 'active',
    );
    await presence.connect(userId, connectionId, 'active');
    await joined;
  }

  describe('broadcast mentions', () => {
    it('@channel notifies every person member once, author excluded', async () => {
      const { owner, members, workspace, channel } = await team(2);
      const bot = await prisma.user.create({
        data: {
          authProvider: 'bot',
          username: 'helper',
          email: 'helper@bots.invalid',
          kind: 'bot',
          botWorkspaceId: workspace.id,
        },
      });
      await prisma.workspaceMember.create({
        data: { workspaceId: workspace.id, userId: bot.id, role: 'member' },
      });
      await prisma.chatChannelMember.create({
        data: { channelId: channel.id, userId: bot.id },
      });

      const res = await as(owner)
        .post(`${base(workspace.id)}/channels/${channel.id}/messages`)
        .send({
          body: `@[channel](!channel) and @[${members[0].username}](${members[0].id})`,
        })
        .expect(201);
      expect(res.body.body).toBe(
        `@[channel](!channel) and @[${members[0].username}](${members[0].id})`,
      );
      expect(await mentionRows(res.body.id)).toEqual(
        members.map((m) => m.id).sort((a, b) => a - b),
      );
      expect(await prisma.agentTask.count()).toBe(0);
    });

    it('@here notifies only the members active when it is sent', async () => {
      const { owner, members, workspace, channel } = await team(3);
      await presence.connect(members[0].id, 'c-active', 'active');
      await presence.connect(members[1].id, 'c-away', 'away');
      await presence.connect(members[2].id, 'c-manual', 'active');
      await presence.setAway(members[2].id, true);

      const res = await as(owner)
        .post(`${base(workspace.id)}/channels/${channel.id}/messages`)
        .send({ body: '@[here](!here) standup' })
        .expect(201);
      expect(await mentionRows(res.body.id)).toEqual([members[0].id]);
    });

    it('allows two broadcasts per 10 minutes, then 429 without a seq', async () => {
      const { owner, workspace, channel } = await team(1);
      const url = `${base(workspace.id)}/channels/${channel.id}/messages`;
      await as(owner)
        .post(url)
        .send({ body: '@[channel](!channel) 1' })
        .expect(201);
      await as(owner).post(url).send({ body: '@[here](!here) 2' }).expect(201);
      const before = await prisma.chatChannel.findUniqueOrThrow({
        where: { id: channel.id },
      });
      const refused = await as(owner)
        .post(url)
        .send({ body: '@[channel](!channel) 3' })
        .expect(429);
      expect(refused.body).toMatchObject({
        code: 'broadcast_rate_limited',
        message: expect.stringContaining('#q4-planning') as unknown,
      });
      const after = await prisma.chatChannel.findUniqueOrThrow({
        where: { id: channel.id },
      });
      expect(after.lastSeq).toBe(before.lastSeq);
      // A plain message is not limited.
      await as(owner).post(url).send({ body: 'plain' }).expect(201);
    });

    it('serializes the limit across concurrent posts: exactly one 429', async () => {
      const { owner, channel } = await team(1);
      await messages.post(owner.id, channel.id, {
        body: '@[channel](!channel)',
      });
      const results = await Promise.allSettled([
        messages.post(owner.id, channel.id, { body: '@[channel](!channel) a' }),
        messages.post(owner.id, channel.id, { body: '@[channel](!channel) b' }),
      ]);
      const refused = results.filter((r) => r.status === 'rejected');
      expect(refused).toHaveLength(1);
      expect((refused[0] as PromiseRejectedResult).reason).toMatchObject({
        status: 429,
      });
    });

    it('an edit keeps the rows of a kept broadcast and retracts a removed one', async () => {
      const { owner, members, workspace, channel } = await team(2);
      const posted = await messages.post(owner.id, channel.id, {
        body: '@[channel](!channel) v1',
      });
      expect(await mentionRows(posted.id)).toHaveLength(2);
      const url = `${base(workspace.id)}/messages/${posted.id}`;

      await as(owner)
        .patch(url)
        .send({ body: '@[channel](!channel) v2' })
        .expect(200);
      expect(await mentionRows(posted.id)).toHaveLength(2);

      await as(owner)
        .patch(url)
        .send({ body: `v3 for @[${members[1].username}](${members[1].id})` })
        .expect(200);
      expect(await mentionRows(posted.id)).toEqual([members[1].id]);

      // Putting it back in is an edit introducing a broadcast: flattened.
      const back = await as(owner)
        .patch(url)
        .send({ body: '@[channel](!channel) v4' })
        .expect(200);
      expect(back.body.body).toBe('@channel v4');
    });

    it('counts @channel for every member and @here only where it notified', async () => {
      const { owner, members, workspace, channel } = await team(2);
      await presence.connect(members[0].id, 'c-0', 'active');
      await messages.post(owner.id, channel.id, {
        body: '@[channel](!channel)',
      });
      await messages.post(owner.id, channel.id, { body: '@[here](!here)' });

      const count = async (user: TestUser) => {
        const res = await as(user)
          .get(`${base(workspace.id)}/channels`)
          .expect(200);
        return (res.body as { id: string; mentionCount: number }[]).find(
          (c) => c.id === channel.id,
        )!.mentionCount;
      };
      expect(await count(members[0])).toBe(2);
      expect(await count(members[1])).toBe(1);
    });
  });

  describe('bell latency', () => {
    it('raises a badge on replica B within a second of a mention on A', async () => {
      const { owner, members, channel } = await team(1);
      const recipient = members[0].id;
      const summary = firstValueFrom(
        notificationHubB.subscribe(recipient).pipe(
          filter((s) => s.unreadCount > 0),
          timeout(1_000),
        ),
      );
      await messages.post(owner.id, channel.id, {
        body: `hi @[${members[0].username}](${recipient})`,
      });
      expect((await summary).unreadCount).toBe(1);
    });
  });

  describe('presence', () => {
    async function aggregate(userId: number) {
      const rows = await presence.snapshot(
        (await prisma.workspaceMember.findFirstOrThrow({ where: { userId } }))
          .workspaceId,
      );
      return rows.find((r) => r.userId === userId)?.state ?? 'offline';
    }

    it('aggregates connections: any active, all away, manual away, expired', async () => {
      const { members } = await team(1);
      const u = members[0].id;
      expect(await aggregate(u)).toBe('offline');
      await presence.connect(u, 'tab-1', 'away');
      expect(await aggregate(u)).toBe('away');
      await presence.connect(u, 'tab-2', 'active');
      expect(await aggregate(u)).toBe('active');
      await presence.setAway(u, true);
      expect(await aggregate(u)).toBe('away');
      await presence.setAway(u, false);
      await prisma.$executeRaw`
        UPDATE "ChatPresence" SET "seenAt" = "seenAt" - interval '10 minutes'
        WHERE "connectionId" = 'tab-2'`;
      expect(await aggregate(u)).toBe('away');
      await presence.disconnect(u, 'tab-1');
      expect(await aggregate(u)).toBe('offline');
    });

    it("reaches a co-member on replica B when A's connection goes away", async () => {
      const { owner, members } = await team(1);
      await connectSeen(owner.id, members[0].id, 'tab-a');
      const frame = nextFrame(members[0].id, (e) => e.t === 'prs');
      await presence.report(owner.id, 'tab-a', 'away');
      expect(await frame).toEqual({ t: 'prs', u: owner.id, s: 'away' });
    });

    it('sends nothing for a heartbeat with an unchanged state', async () => {
      const { owner, members } = await team(1);
      await connectSeen(owner.id, members[0].id, 'tab-a');
      const frames = hubB.subscribe(members[0].id).pipe(
        filter((e) => e.t === 'prs'),
        take(1),
        timeout(700),
        toArray(),
      );
      const seen = firstValueFrom(frames).catch(() => []);
      await presence.report(owner.id, 'tab-a', 'active');
      expect(await seen).toEqual([]);
    });

    it('404s a heartbeat for somebody else’s connection', async () => {
      const { owner, members } = await team(1);
      await presence.connect(
        owner.id,
        '00000000-0000-4000-8000-000000000001',
        'active',
      );
      await as(members[0])
        .put('/chat/presence')
        .send({
          connectionId: '00000000-0000-4000-8000-000000000001',
          state: 'away',
        })
        .expect(404);
    });

    it('re-registers a live tab whose row was swept', async () => {
      // A tab that missed heartbeats past the TTL (a sleeping laptop whose
      // stream survived) must come back online on its next heartbeat rather
      // than stay offline until the stream reconnects.
      const { owner, members } = await team(1);
      const id = '00000000-0000-4000-8000-000000000002';
      await connectSeen(owner.id, members[0].id, id);
      await prisma.chatPresence.deleteMany({ where: { connectionId: id } });
      const back = nextFrame(
        members[0].id,
        (e) => e.t === 'prs' && e.u === owner.id && e.s === 'active',
      );
      await as(owner)
        .put('/chat/presence')
        .send({ connectionId: id, state: 'active' })
        .expect(204);
      await back;
      expect(
        await prisma.chatPresence.findUnique({ where: { connectionId: id } }),
      ).toMatchObject({ userId: owner.id, state: 'active' });
    });

    it('sweeps a crashed replica’s rows with exactly one offline frame', async () => {
      const { owner, members } = await team(1);
      await presence.connect(owner.id, 'tab-crashed', 'active');
      await prisma.$executeRaw`
        UPDATE "ChatPresence" SET "seenAt" = "seenAt" - interval '10 minutes'`;
      const collected: ChatHubEvent[] = [];
      const sub = hubB
        .subscribe(members[0].id)
        .pipe(filter((e) => e.t === 'prs'))
        .subscribe((e) => collected.push(e));
      await Promise.all([presence.sweep(), presenceB.sweep()]);
      await new Promise((r) => setTimeout(r, 800));
      sub.unsubscribe();
      expect(collected).toEqual([{ t: 'prs', u: owner.id, s: 'offline' }]);
      expect(await prisma.chatPresence.count()).toBe(0);
    });

    it('ends in the state the last commit computed under interleaving', async () => {
      const { owner } = await team(0);
      await presence.connect(owner.id, 'tab-a', 'active');
      await presenceB.connect(owner.id, 'tab-b', 'active');
      await Promise.all([
        presence.report(owner.id, 'tab-a', 'away'),
        presenceB.report(owner.id, 'tab-b', 'away'),
        presence.report(owner.id, 'tab-a', 'active'),
      ]);
      const rows = await prisma.chatPresence.findMany({
        where: { userId: owner.id },
      });
      const expected = rows.some((r) => r.state === 'active')
        ? 'active'
        : 'away';
      expect(await aggregate(owner.id)).toBe(expected);
    });

    it('serves the snapshot to members only, without timestamps', async () => {
      const { owner, workspace } = await team(0);
      const outsider = await createUser();
      await presence.connect(owner.id, 'tab-a', 'active');
      const res = await as(owner)
        .get(`${base(workspace.id)}/presence`)
        .expect(200);
      expect(res.body).toEqual({
        users: [{ userId: owner.id, state: 'active' }],
      });
      await as(outsider)
        .get(`${base(workspace.id)}/presence`)
        .expect(404);
    });

    it('sets and reads "Set yourself away"', async () => {
      const { owner } = await team(0);
      await as(owner)
        .put('/chat/presence/away')
        .send({ away: true })
        .expect(200, { away: true });
      await as(owner).get('/chat/presence/away').expect(200, { away: true });
    });
  });

  describe('location', () => {
    const conn = (n: number) => `00000000-0000-4000-8000-00000000010${n}`;

    async function doc(workspaceId: string, title = 'Q4 plan') {
      return prisma.document.create({
        data: { workspaceId, title, type: 'doc' },
      });
    }

    function locationOf(viewer: TestUser, workspaceId: string, userId: number) {
      return as(viewer)
        .get(`${base(workspaceId)}/presence/${userId}/location`)
        .expect(200)
        .then((res) => (res.body as { location: unknown }).location);
    }

    it('names a live document of the workspace, else none', async () => {
      const { owner, members, workspace } = await team(1);
      const d = await doc(workspace.id);
      await presence.connect(owner.id, conn(1), 'active');
      expect(await locationOf(members[0], workspace.id, owner.id)).toEqual({
        kind: 'none',
      });
      await as(owner)
        .put('/chat/presence')
        .send({ connectionId: conn(1), state: 'active', documentId: d.id })
        .expect(204);
      expect(await locationOf(members[0], workspace.id, owner.id)).toEqual({
        kind: 'document',
        id: d.id,
        type: 'doc',
        title: 'Q4 plan',
      });
      // Away does not hide it.
      await presence.setAway(owner.id, true);
      await presence.report(owner.id, conn(1), 'away', d.id);
      expect(await locationOf(members[0], workspace.id, owner.id)).toEqual(
        expect.objectContaining({ kind: 'document', id: d.id }),
      );
    });

    it('is restricted for another workspace’s, a trashed or a missing document', async () => {
      const { owner, members, workspace } = await team(1);
      const elsewhere = await createWorkspace(prisma, owner.id);
      const foreign = await doc(elsewhere.id, 'Secret');
      const trashed = await doc(workspace.id, 'Old');
      await prisma.document.update({
        where: { id: trashed.id },
        data: { deletedAt: new Date() },
      });
      await presence.connect(owner.id, conn(1), 'active');
      for (const id of [foreign.id, trashed.id, 'no-such-document']) {
        await presence.report(owner.id, conn(1), 'active', id);
        expect(await locationOf(members[0], workspace.id, owner.id)).toEqual({
          kind: 'restricted',
        });
      }
    });

    it('picks an active tab, then one on a document, then the last moved', async () => {
      const { owner, members, workspace } = await team(1);
      const [a, b] = [
        await doc(workspace.id, 'A'),
        await doc(workspace.id, 'B'),
      ];
      await presence.connect(owner.id, conn(1), 'away');
      await presence.report(owner.id, conn(1), 'away', a.id);
      await presence.connect(owner.id, conn(2), 'active');
      // The active tab wins although it shows no document.
      expect(await locationOf(members[0], workspace.id, owner.id)).toEqual({
        kind: 'none',
      });
      await presence.report(owner.id, conn(2), 'away');
      // Both away: the one on a document wins.
      expect(await locationOf(members[0], workspace.id, owner.id)).toEqual(
        expect.objectContaining({ id: a.id }),
      );
      await presence.report(owner.id, conn(2), 'away', b.id);
      // Both away on a document: the one that moved last wins, and a later
      // heartbeat from the other does not take it back.
      expect(await locationOf(members[0], workspace.id, owner.id)).toEqual(
        expect.objectContaining({ id: b.id }),
      );
      await presence.report(owner.id, conn(1), 'away', a.id);
      expect(await locationOf(members[0], workspace.id, owner.id)).toEqual(
        expect.objectContaining({ id: b.id }),
      );
    });

    it('prefers a document the workspace can open over one it cannot', async () => {
      const { owner, members, workspace } = await team(1);
      const elsewhere = await createWorkspace(prisma, owner.id);
      const foreign = await doc(elsewhere.id, 'Secret');
      const here = await doc(workspace.id, 'Here');
      await presence.connect(owner.id, conn(1), 'active');
      await presence.report(owner.id, conn(1), 'active', here.id);
      await presence.connect(owner.id, conn(2), 'active');
      await presence.report(owner.id, conn(2), 'active', foreign.id);
      expect(await locationOf(members[0], workspace.id, owner.id)).toEqual(
        expect.objectContaining({ id: here.id }),
      );
    });

    it('is null for an offline person, a non-member, or one who hides it', async () => {
      const { owner, members, workspace } = await team(1);
      const outsider = await createUser();
      const d = await doc(workspace.id);
      expect(await locationOf(members[0], workspace.id, owner.id)).toBeNull();
      await presence.connect(outsider.id, conn(9), 'active');
      expect(
        await locationOf(members[0], workspace.id, outsider.id),
      ).toBeNull();
      await presence.connect(owner.id, conn(1), 'active');
      await presence.report(owner.id, conn(1), 'active', d.id);
      await as(owner)
        .put('/chat/presence/show-document')
        .send({ show: false })
        .expect(200, { show: false });
      expect(await locationOf(members[0], workspace.id, owner.id)).toBeNull();
      // A non-member caller gets the snapshot's 404.
      await as(outsider)
        .get(`${base(workspace.id)}/presence/${owner.id}/location`)
        .expect(404);
    });

    it('hiding clears every row; reports store null until shown again', async () => {
      const { owner, workspace } = await team(0);
      const d = await doc(workspace.id);
      await presence.connect(owner.id, conn(1), 'active');
      await presence.connect(owner.id, conn(2), 'active');
      await presence.report(owner.id, conn(1), 'active', d.id);
      await presence.report(owner.id, conn(2), 'active', d.id);
      await presence.setShowDocument(owner.id, false);
      const rows = () =>
        prisma.chatPresence.findMany({
          where: { userId: owner.id },
          select: { documentId: true },
        });
      expect(await rows()).toEqual([
        { documentId: null },
        { documentId: null },
      ]);
      await presence.report(owner.id, conn(1), 'active', d.id);
      expect(await rows()).toEqual([
        { documentId: null },
        { documentId: null },
      ]);
      await as(owner)
        .get('/chat/presence/show-document')
        .expect(200, { show: false });
      await presence.setShowDocument(owner.id, true);
      await presence.report(owner.id, conn(1), 'active', d.id);
      expect(
        await prisma.chatPresence.findUniqueOrThrow({
          where: { connectionId: conn(1) },
        }),
      ).toMatchObject({ documentId: d.id });
    });

    it('sends loc when the answer can change, never on a plain heartbeat', async () => {
      const { owner, members, workspace } = await team(1);
      const d = await doc(workspace.id);
      const settle = () => new Promise((r) => setTimeout(r, 500));
      await connectSeen(owner.id, members[0].id, conn(1));
      // The connect's own loc lands before the count starts.
      await settle();
      const collected: ChatHubEvent[] = [];
      const sub = hubB
        .subscribe(members[0].id)
        .pipe(filter((e) => e.t === 'loc'))
        .subscribe((e) => collected.push(e));

      await presence.report(owner.id, conn(1), 'active', d.id);
      await settle();
      expect(collected).toEqual([{ t: 'loc', u: owner.id, w: [workspace.id] }]);

      // Unchanged state and document: the fast path, silent.
      await presence.report(owner.id, conn(1), 'active', d.id);
      await settle();
      expect(collected).toHaveLength(1);
      // A state change that leaves the answer as it was: silent too.
      await presence.report(owner.id, conn(1), 'away', d.id);
      await settle();
      expect(collected).toHaveLength(1);

      await presence.setShowDocument(owner.id, false);
      await settle();
      expect(collected).toHaveLength(2);

      await presence.setShowDocument(owner.id, true);
      await presence.report(owner.id, conn(1), 'away', d.id);
      await settle();
      collected.length = 0;
      await presence.disconnect(owner.id, conn(1));
      await settle();
      sub.unsubscribe();
      expect(collected).toEqual([{ t: 'loc', u: owner.id, w: [workspace.id] }]);
    });

    it('sends loc when a tab without a document leaves and another speaks', async () => {
      const { owner, members, workspace } = await team(1);
      const d = await doc(workspace.id);
      await presence.connect(owner.id, conn(1), 'away');
      await presence.report(owner.id, conn(1), 'away', d.id);
      await presence.connect(owner.id, conn(2), 'active');
      // The active tab without a document speaks: none.
      expect(await locationOf(members[0], workspace.id, owner.id)).toEqual({
        kind: 'none',
      });
      const collected: ChatHubEvent[] = [];
      const sub = hubB
        .subscribe(members[0].id)
        .pipe(filter((e) => e.t === 'loc'))
        .subscribe((e) => collected.push(e));
      await presence.disconnect(owner.id, conn(2));
      await new Promise((r) => setTimeout(r, 500));
      sub.unsubscribe();
      expect(collected).toEqual([{ t: 'loc', u: owner.id, w: [workspace.id] }]);
      expect(await locationOf(members[0], workspace.id, owner.id)).toEqual(
        expect.objectContaining({ id: d.id }),
      );
    });

    it('tells no one outside a workspace about moves within it', async () => {
      const { owner, members, workspace } = await team(1);
      const elsewhere = await createWorkspace(prisma, owner.id);
      const [x, y] = [
        await doc(elsewhere.id, 'X'),
        await doc(elsewhere.id, 'Y'),
      ];
      await presence.connect(owner.id, conn(1), 'active');
      await presence.report(owner.id, conn(1), 'active', x.id);
      await new Promise((r) => setTimeout(r, 500));
      const collected: ChatHubEvent[] = [];
      const sub = hubB
        .subscribe(members[0].id)
        .pipe(filter((e) => e.t === 'loc'))
        .subscribe((e) => collected.push(e));
      // Restricted before and after for the shared workspace: silent there.
      await presence.report(owner.id, conn(1), 'active', y.id);
      await new Promise((r) => setTimeout(r, 500));
      sub.unsubscribe();
      expect(collected).toEqual([]);
      expect(await locationOf(members[0], workspace.id, owner.id)).toEqual({
        kind: 'restricted',
      });
    });

    it('splits loc across frames for a person in many workspaces', async () => {
      const { owner, workspace } = await team(1);
      for (let i = 0; i < LOC_WORKSPACES_PER_FRAME; i++) {
        await createWorkspace(prisma, owner.id);
      }
      await presence.connect(owner.id, conn(1), 'active');
      await new Promise((r) => setTimeout(r, 500));
      const collected: ChatHubEvent[] = [];
      const sub = hubB
        .subscribe(owner.id)
        .pipe(filter((e) => e.t === 'loc'))
        .subscribe((e) => collected.push(e));
      // Leaving the connection changes the answer in every workspace.
      await presence.disconnect(owner.id, conn(1));
      await new Promise((r) => setTimeout(r, 800));
      sub.unsubscribe();
      expect(collected).toHaveLength(2);
      const named = collected.flatMap((e) => (e.t === 'loc' ? e.w : []));
      expect(new Set(named).size).toBe(LOC_WORKSPACES_PER_FRAME + 1);
      expect(named).toContain(workspace.id);
    });

    it('sweeps an expired row on a document with one loc', async () => {
      const { owner, members, workspace } = await team(1);
      const d = await doc(workspace.id);
      await presence.connect(owner.id, conn(1), 'active');
      await presence.report(owner.id, conn(1), 'active', d.id);
      await prisma.$executeRaw`
        UPDATE "ChatPresence" SET "seenAt" = "seenAt" - interval '10 minutes'`;
      const collected: ChatHubEvent[] = [];
      const sub = hubB
        .subscribe(members[0].id)
        .pipe(filter((e) => e.t === 'loc'))
        .subscribe((e) => collected.push(e));
      await Promise.all([presence.sweep(), presenceB.sweep()]);
      await new Promise((r) => setTimeout(r, 800));
      sub.unsubscribe();
      expect(collected).toEqual([{ t: 'loc', u: owner.id, w: [workspace.id] }]);
    });
  });

  describe('typing', () => {
    it('relays a member’s typing to the other members on replica B', async () => {
      const { owner, members, workspace, channel } = await team(1);
      const frame = nextFrame(members[0].id, (e) => e.t === 'typ');
      await as(owner)
        .post(`${base(workspace.id)}/channels/${channel.id}/typing`)
        .send({})
        .expect(204);
      expect(await frame).toEqual({
        t: 'typ',
        c: channel.id,
        w: workspace.id,
        u: owner.id,
        r: null,
      });
    });

    it('404s a previewer of a public channel', async () => {
      const { workspace, channel } = await team(0);
      const previewer = await createUser();
      await prisma.workspaceMember.create({
        data: {
          workspaceId: workspace.id,
          userId: previewer.id,
          role: 'member',
        },
      });
      await as(previewer)
        .post(`${base(workspace.id)}/channels/${channel.id}/typing`)
        .send({})
        .expect(404);
    });
  });
});
