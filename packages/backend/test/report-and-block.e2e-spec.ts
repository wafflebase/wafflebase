import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AppModule } from 'src/app.module';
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

/**
 * Report and Block end to end (docs/design/report-and-block.md): the routes,
 * their permissions, and the enforcement in chat that only a real database
 * proves — the unique index, the cascade of a block into DMs, message
 * listing and the owner's delete.
 */
describeDb('Report and Block HTTP integration', () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let jwtService: JwtService;
  let createUser: ReturnType<typeof createUserFactory>;
  let moderator: TestUser;
  const previousAdmins = process.env.WAFFLEBASE_ADMIN_IDS;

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
    createUser = createUserFactory(prisma, 'rab');
    await prisma.$connect();
  });

  beforeEach(async () => {
    await clearDatabase(prisma);
    moderator = await createUser();
    // Read per request by `AdminGuard` and the report service.
    process.env.WAFFLEBASE_ADMIN_IDS = String(moderator.id);
  });

  afterAll(async () => {
    if (previousAdmins === undefined) {
      delete process.env.WAFFLEBASE_ADMIN_IDS;
    } else {
      process.env.WAFFLEBASE_ADMIN_IDS = previousAdmins;
    }
    await clearDatabase(prisma);
    await app.close();
    await moduleRef.close();
  });

  /** An owner and two members in one workspace, with a public channel. */
  async function team() {
    const owner = await createUser();
    const alice = await createUser();
    const bob = await createUser();
    const workspace = await createWorkspace(prisma, owner.id);
    await prisma.workspaceMember.createMany({
      data: [
        { workspaceId: workspace.id, userId: alice.id, role: 'member' },
        { workspaceId: workspace.id, userId: bob.id, role: 'member' },
      ],
    });
    const base = `/workspaces/${workspace.id}`;
    const channel = await as(owner)
      .post(`${base}/chat/channels`)
      .send({ kind: 'public', name: 'random' })
      .expect(201);
    for (const u of [alice, bob]) {
      await as(u)
        .post(`${base}/chat/channels/${channel.body.id}/members`)
        .send({})
        .expect(201);
    }
    return {
      owner,
      alice,
      bob,
      workspace,
      base,
      channelId: channel.body.id as string,
    };
  }

  async function post(
    user: TestUser,
    base: string,
    channelId: string,
    body: string,
  ) {
    const res = await as(user)
      .post(`${base}/chat/channels/${channelId}/messages`)
      .send({ body })
      .expect(201);
    return res.body as { id: string };
  }

  describe('report', () => {
    it('files a chat report once, hides it for the reporter, and tells owners and moderators', async () => {
      const { owner, alice, bob, base, channelId } = await team();
      const message = await post(bob, base, channelId, 'you are terrible');

      const first = await as(alice)
        .post(`${base}/reports`)
        .send({
          targetType: 'chat_message',
          targetId: message.id,
          reason: 'harassment',
        })
        .expect(201);
      // Idempotent per reporter and item: the same row, updated.
      const again = await as(alice)
        .post(`${base}/reports`)
        .send({
          targetType: 'chat_message',
          targetId: message.id,
          reason: 'hate',
          note: 'again',
        })
        .expect(201);
      expect(again.body.id).toBe(first.body.id);
      const rows = await prisma.contentReport.findMany();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        reason: 'hate',
        note: 'again',
        snapshot: 'you are terrible',
        targetAuthorId: bob.id,
        status: 'open',
      });

      const page = await as(alice)
        .get(`${base}/chat/channels/${channelId}/messages`)
        .expect(200);
      const seen = (
        page.body as Array<{ id: string; reportedByMe: boolean }>
      ).find((m) => m.id === message.id);
      expect(seen?.reportedByMe).toBe(true);
      const bobsView = await as(bob)
        .get(`${base}/chat/channels/${channelId}/messages`)
        .expect(200);
      expect(
        (bobsView.body as Array<{ id: string; reportedByMe: boolean }>).find(
          (m) => m.id === message.id,
        )?.reportedByMe,
      ).toBe(false);

      const bell = await prisma.notification.findMany({
        select: { type: true, recipientId: true, actorId: true, preview: true },
      });
      // Sorted here, not by the database, whose collation orders `_` and
      // `e` differently from code points.
      bell.sort((a, b) => (a.type < b.type ? -1 : 1));
      expect(bell).toEqual([
        {
          type: 'content_report_queued',
          recipientId: moderator.id,
          actorId: null,
          preview: 'Harassment or bullying',
        },
        {
          type: 'content_reported',
          recipientId: owner.id,
          actorId: null,
          preview: 'Harassment or bullying',
        },
      ]);
    });

    it('answers 404 for a message the reporter cannot read, and 400 for their own', async () => {
      const { alice, bob, base } = await team();
      const dm = await as(bob)
        .post(`${base}/chat/channels`)
        .send({ kind: 'dm', userIds: [alice.id] })
        .expect(201);
      const secret = await post(bob, base, dm.body.id, 'just us');
      const outsider = await createUser();
      await as(outsider)
        .post(`${base}/reports`)
        .send({
          targetType: 'chat_message',
          targetId: secret.id,
          reason: 'spam',
        })
        .expect(404);
      await as(bob)
        .post(`${base}/reports`)
        .send({
          targetType: 'chat_message',
          targetId: secret.id,
          reason: 'spam',
        })
        .expect(400);
    });

    it('files a comment report on the document route and lists it as mine', async () => {
      const { owner, alice, bob, workspace } = await team();
      const document = await prisma.document.create({
        data: { title: 'Plan', authorID: owner.id, workspaceId: workspace.id },
      });
      await as(alice)
        .post(`/documents/${document.id}/reports`)
        .send({
          targetType: 'comment',
          targetId: 'cm-1',
          threadId: 't-1',
          reason: 'sexual',
          snapshot: 'an awful comment',
          authorId: bob.id,
        })
        .expect(201);
      const mine = await as(alice)
        .get(`/documents/${document.id}/reports/mine`)
        .expect(200);
      expect(mine.body).toEqual({
        targets: [{ targetType: 'comment', targetId: 'cm-1' }],
      });
      // Only your own reports, so a stranger learns nothing: an empty list.
      const outsider = await createUser();
      const theirs = await as(outsider)
        .get(`/documents/${document.id}/reports/mine`)
        .expect(200);
      expect(theirs.body).toEqual({ targets: [] });
    });

    it('lets a signed-in share-link reader report a comment, and only with that link', async () => {
      const { owner, bob, workspace } = await team();
      const document = await prisma.document.create({
        data: { title: 'Plan', authorID: owner.id, workspaceId: workspace.id },
      });
      const other = await prisma.document.create({
        data: { title: 'Other', authorID: owner.id, workspaceId: workspace.id },
      });
      const link = await prisma.shareLink.create({
        data: { documentId: document.id, createdBy: owner.id },
      });
      const otherLink = await prisma.shareLink.create({
        data: { documentId: other.id, createdBy: owner.id },
      });
      const reader = await createUser();
      const body = {
        targetType: 'comment',
        targetId: 'cm-9',
        threadId: 't-9',
        reason: 'harassment',
        snapshot: 'go away',
        authorId: bob.id,
      };
      await as(reader)
        .post(`/documents/${document.id}/reports`)
        .send(body)
        .expect(404);
      await as(reader)
        .post(`/documents/${document.id}/reports`)
        .send({ ...body, shareToken: otherLink.token })
        .expect(404);
      await as(reader)
        .post(`/documents/${document.id}/reports`)
        .send({ ...body, shareToken: link.token })
        .expect(201);
      const mine = await as(reader)
        .get(`/documents/${document.id}/reports/mine`)
        .expect(200);
      expect(mine.body).toEqual({
        targets: [{ targetType: 'comment', targetId: 'cm-9' }],
      });
    });
  });

  describe('moderation', () => {
    it('lets a moderator list and remove a reported message, and nobody else', async () => {
      const { alice, bob, base, channelId } = await team();
      const message = await post(bob, base, channelId, 'spam spam spam');
      const report = await as(alice)
        .post(`${base}/reports`)
        .send({
          targetType: 'chat_message',
          targetId: message.id,
          reason: 'spam',
        })
        .expect(201);

      await as(alice).get('/admin/reports').expect(403);
      const queue = await as(moderator).get('/admin/reports').expect(200);
      expect(queue.body).toHaveLength(1);
      expect(queue.body[0]).toMatchObject({
        id: report.body.id,
        snapshot: 'spam spam spam',
        reporter: { id: alice.id },
        targetAuthor: { id: bob.id },
      });

      await as(moderator)
        .post(`/admin/reports/${report.body.id}`)
        .send({ outcome: 'actioned', removeContent: true })
        .expect(201);
      const gone = await prisma.chatMessage.findUniqueOrThrow({
        where: { id: message.id },
      });
      expect(gone.deletedAt).not.toBeNull();
      expect(gone.body).toBe('');
      const closed = await prisma.contentReport.findUniqueOrThrow({
        where: { id: report.body.id },
      });
      expect(closed).toMatchObject({
        status: 'actioned',
        resolvedBy: moderator.id,
      });
      expect(
        (await as(moderator).get('/admin/reports').expect(200)).body,
      ).toEqual([]);
    });

    it('tells only an admin that they are one, and what waits', async () => {
      const { alice, bob, base, channelId } = await team();
      const message = await post(bob, base, channelId, 'spam');
      await as(alice)
        .post(`${base}/reports`)
        .send({
          targetType: 'chat_message',
          targetId: message.id,
          reason: 'spam',
        })
        .expect(201);

      // `isAdmin` is display only; the summary route is the gated one.
      expect((await as(alice).get('/auth/me').expect(200)).body.isAdmin).toBe(
        false,
      );
      await as(alice).get('/admin/summary').expect(403);

      expect(
        (await as(moderator).get('/auth/me').expect(200)).body.isAdmin,
      ).toBe(true);
      const summary = await as(moderator).get('/admin/summary').expect(200);
      expect(summary.body).toEqual({
        templateReviews: 0,
        templateReports: 0,
        contentReports: 1,
      });
    });

    it("lets a workspace owner delete a member's message, closing its reports; not a member", async () => {
      const { owner, alice, bob, base, channelId } = await team();
      const message = await post(bob, base, channelId, 'rude');
      await as(alice)
        .post(`${base}/reports`)
        .send({
          targetType: 'chat_message',
          targetId: message.id,
          reason: 'harassment',
        })
        .expect(201);

      await as(alice).delete(`${base}/chat/messages/${message.id}`).expect(404);
      await as(owner).delete(`${base}/chat/messages/${message.id}`).expect(204);
      const report = await prisma.contentReport.findFirstOrThrow();
      expect(report).toMatchObject({
        status: 'actioned',
        resolvedBy: owner.id,
      });
    });
  });

  describe('block', () => {
    it('refuses DMs both ways, collapses messages for the blocker, and lists the block', async () => {
      const { alice, bob, base, channelId } = await team();
      const dm = await as(bob)
        .post(`${base}/chat/channels`)
        .send({ kind: 'dm', userIds: [alice.id] })
        .expect(201);
      const shared = await post(bob, base, channelId, 'hello all');

      await as(alice).put(`/users/me/blocks/${bob.id}`).expect(204);
      // Idempotent.
      await as(alice).put(`/users/me/blocks/${bob.id}`).expect(204);

      const refused = await as(bob)
        .post(`${base}/chat/channels/${dm.body.id}/messages`)
        .send({ body: 'are you there?' })
        .expect(403);
      expect(refused.body.message).toBe("You can't message this person.");
      await as(bob)
        .post(`${base}/chat/channels`)
        .send({ kind: 'dm', userIds: [alice.id] })
        .expect(403);
      const own = await as(alice)
        .post(`${base}/chat/channels/${dm.body.id}/messages`)
        .send({ body: 'hi' })
        .expect(403);
      expect(own.body.message).toMatch(/Unblock them in Settings/);

      const page = await as(alice)
        .get(`${base}/chat/channels/${channelId}/messages`)
        .expect(200);
      expect(
        (
          page.body as Array<{
            id: string;
            authorBlocked: boolean;
            body: string;
          }>
        ).find((m) => m.id === shared.id),
      ).toMatchObject({ authorBlocked: true, body: 'hello all' });

      const list = await as(alice).get('/users/me/blocks').expect(200);
      expect(list.body.blocks).toEqual([
        expect.objectContaining({
          user: expect.objectContaining({ id: bob.id, username: bob.username }),
        }),
      ]);

      await as(alice).delete(`/users/me/blocks/${bob.id}`).expect(204);
      await as(bob)
        .post(`${base}/chat/channels/${dm.body.id}/messages`)
        .send({ body: 'back again' })
        .expect(201);
    });

    it('does not reach a blocker through a mention', async () => {
      const { alice, bob, base, channelId } = await team();
      await as(alice).put(`/users/me/blocks/${bob.id}`).expect(204);
      await post(bob, base, channelId, `hey @[${alice.username}](${alice.id})`);
      expect(
        await prisma.notification.count({ where: { recipientId: alice.id } }),
      ).toBe(0);
    });

    it('answers 404 for a stranger and 400 for yourself', async () => {
      const { alice } = await team();
      const stranger = await createUser();
      await as(alice).put(`/users/me/blocks/${stranger.id}`).expect(404);
      await as(alice).put(`/users/me/blocks/${alice.id}`).expect(400);
    });
  });
});
