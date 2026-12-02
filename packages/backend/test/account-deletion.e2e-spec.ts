import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { AppModule } from 'src/app.module';
import { PrismaService } from 'src/database/prisma.service';
import { YorkieService } from 'src/yorkie/yorkie.service';
import { YorkieAdminService } from 'src/yorkie/yorkie-admin.service';
import { FileService } from 'src/file/file.service';
import {
  applyGlobalBootstrap,
  clearDatabase,
  createUserFactory,
  createWorkspace,
  describeDb,
  setAuthEnvDefaults,
  setIntegrationEnvDefaults,
} from './helpers/integration-helpers';

/**
 * `DELETE /users/me` against a real database: what happens to each relation
 * that points at the deleted user. The foreign keys are the point — a
 * `Restrict` the service forgot is a 500 here, not in a mock.
 */
describeDb('Account deletion (DELETE /users/me)', () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let jwtService: JwtService;
  let createUser: ReturnType<typeof createUserFactory>;
  const deletedBlobs: string[] = [];

  function authCookie(user: { id: number; username: string; email: string }) {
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
    return `wafflebase_session=${token}`;
  }

  function deleteAccount(
    user: { id: number; username: string; email: string },
    confirmation = user.email,
  ) {
    return request(app.getHttpServer())
      .delete('/users/me')
      .set('Cookie', authCookie(user))
      .send({ confirmation });
  }

  async function addMember(workspaceId: string, userId: number, role: string) {
    await prisma.workspaceMember.create({
      data: { workspaceId, userId, role },
    });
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
      .overrideProvider(FileService)
      .useValue({
        onModuleInit: () => Promise.resolve(),
        delete: (id: string) => {
          deletedBlobs.push(id);
          return Promise.resolve();
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    applyGlobalBootstrap(app);
    await app.init();

    prisma = moduleRef.get(PrismaService);
    jwtService = moduleRef.get(JwtService);
    createUser = createUserFactory(prisma, 'acctdel');
    await prisma.$connect();
  });

  beforeEach(async () => {
    deletedBlobs.length = 0;
    await prisma.webhook.deleteMany();
    await prisma.templateListing.deleteMany();
    await prisma.folder.deleteMany();
    await clearDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.webhook.deleteMany();
    await prisma.templateListing.deleteMany();
    await prisma.folder.deleteMany();
    await clearDatabase(prisma);
    await app.close();
    await moduleRef.close();
  });

  it('refuses a wrong confirmation and keeps the account', async () => {
    const ada = await createUser();
    await createWorkspace(prisma, ada.id);

    await deleteAccount(ada, 'not-my-email').expect(400);
    await request(app.getHttpServer())
      .delete('/users/me')
      .set('Cookie', authCookie(ada))
      .send({})
      .expect(400);

    expect(await prisma.user.findUnique({ where: { id: ada.id } })).not.toBe(
      null,
    );
  });

  it('refuses while a solely owned workspace has other members', async () => {
    const ada = await createUser();
    const bob = await createUser();
    const team = await createWorkspace(prisma, ada.id, 'Team');
    await addMember(team.id, bob.id, 'member');

    const preview = await request(app.getHttpServer())
      .get('/users/me/deletion')
      .set('Cookie', authCookie(ada))
      .expect(200);
    expect(preview.body.blockingWorkspaces).toEqual([
      { id: team.id, name: 'Team', slug: team.slug },
    ]);

    const res = await deleteAccount(ada).expect(409);
    expect(res.body.blockingWorkspaces).toEqual([
      { id: team.id, name: 'Team', slug: team.slug },
    ]);
    expect(res.body.message).toContain('Team');
    expect(res.headers['set-cookie']).toBeUndefined();

    expect(await prisma.user.findUnique({ where: { id: ada.id } })).not.toBe(
      null,
    );
    expect(await prisma.workspaceMember.count()).toBe(2);
  });

  it('deletes a workspace only the user is in, with its documents and bots', async () => {
    const ada = await createUser();
    const solo = await createWorkspace(prisma, ada.id, 'Solo');
    const blob = '11111111-1111-4111-8111-111111111111.pdf';
    await prisma.document.createMany({
      data: [
        { title: 'Sheet', workspaceId: solo.id, authorID: ada.id },
        {
          title: 'Paper',
          type: 'pdf',
          fileId: blob,
          workspaceId: solo.id,
          authorID: ada.id,
        },
      ],
    });
    const bot = await prisma.user.create({
      data: {
        authProvider: 'bot',
        username: 'helper',
        email: 'helper@bots.invalid',
        kind: 'bot',
        botOwnerId: ada.id,
        botWorkspaceId: solo.id,
      },
    });
    await addMember(solo.id, bot.id, 'member');
    await prisma.apiKey.create({
      data: {
        name: 'host',
        prefix: 'wb_b',
        hashedKey: 'bot-key-hash',
        workspaceId: solo.id,
        createdBy: bot.id,
      },
    });
    await prisma.workspaceInvite.create({
      data: { workspaceId: solo.id, createdBy: ada.id, role: 'member' },
    });
    await prisma.dataSource.create({
      data: {
        name: 'pg',
        host: 'localhost',
        database: 'db',
        username: 'u',
        password: 'p',
        authorID: ada.id,
        workspaceId: solo.id,
      },
    });

    const preview = await request(app.getHttpServer())
      .get('/users/me/deletion')
      .set('Cookie', authCookie(ada))
      .expect(200);
    expect(preview.body.deleteWorkspaces).toEqual([
      { id: solo.id, name: 'Solo', slug: solo.slug },
    ]);

    const res = await deleteAccount(ada).expect(204);
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    expect(
      cookies.some(
        (c) => /^wafflebase_session=;/.test(c) && /Expires=/.test(c),
      ),
    ).toBe(true);

    expect(await prisma.user.findUnique({ where: { id: ada.id } })).toBe(null);
    expect(await prisma.workspace.findUnique({ where: { id: solo.id } })).toBe(
      null,
    );
    expect(await prisma.document.count()).toBe(0);
    expect(await prisma.user.findUnique({ where: { id: bot.id } })).toBe(null);
    expect(await prisma.apiKey.count()).toBe(0);
    expect(await prisma.workspaceInvite.count()).toBe(0);
    expect(await prisma.dataSource.count()).toBe(0);
    expect(deletedBlobs).toEqual([blob]);
  });

  it('leaves a shared workspace and hands its rows to a remaining owner', async () => {
    const ada = await createUser();
    const bob = await createUser();
    const carol = await createUser();
    const shared = await createWorkspace(prisma, bob.id, 'Shared');
    await addMember(shared.id, ada.id, 'member');
    await addMember(shared.id, carol.id, 'member');

    const doc = await prisma.document.create({
      data: { title: 'Plan', workspaceId: shared.id, authorID: ada.id },
    });
    const folder = await prisma.folder.create({
      data: { name: 'Mine', workspaceId: shared.id, authorID: ada.id },
    });
    const link = await prisma.shareLink.create({
      data: { documentId: doc.id, createdBy: ada.id },
    });
    const listing = await prisma.templateListing.create({
      data: {
        documentId: doc.id,
        workspaceId: shared.id,
        createdBy: ada.id,
        title: 'Plan template',
      },
    });
    const source = await prisma.dataSource.create({
      data: {
        name: 'pg',
        host: 'localhost',
        database: 'db',
        username: 'u',
        password: 'p',
        authorID: ada.id,
        workspaceId: shared.id,
      },
    });
    await prisma.apiKey.create({
      data: {
        name: 'cli',
        prefix: 'wb_a',
        hashedKey: 'ada-key-hash',
        workspaceId: shared.id,
        createdBy: ada.id,
      },
    });
    await prisma.workspaceInvite.create({
      data: { workspaceId: shared.id, createdBy: ada.id, role: 'member' },
    });
    const hook = await prisma.webhook.create({
      data: {
        workspaceId: shared.id,
        createdBy: ada.id,
        name: 'export',
        url: 'https://example.com/hook',
        secretEnc: 'secret',
      },
    });
    const channel = await prisma.chatChannel.create({
      data: { workspaceId: shared.id, kind: 'public', name: 'general' },
    });
    await prisma.chatChannelMember.createMany({
      data: [
        { channelId: channel.id, userId: ada.id },
        { channelId: channel.id, userId: bob.id },
      ],
    });
    const message = await prisma.chatMessage.create({
      data: { channelId: channel.id, seq: 1, authorId: ada.id, body: 'hi' },
    });
    await prisma.notification.createMany({
      data: [
        {
          type: 'workspace_member_joined',
          recipientId: ada.id,
          actorId: bob.id,
          workspaceId: shared.id,
        },
        {
          type: 'workspace_member_joined',
          recipientId: bob.id,
          actorId: ada.id,
          workspaceId: shared.id,
        },
      ],
    });

    const preview = await request(app.getHttpServer())
      .get('/users/me/deletion')
      .set('Cookie', authCookie(ada))
      .expect(200);
    expect(preview.body.leaveWorkspaces).toEqual([
      { id: shared.id, name: 'Shared', slug: shared.slug },
    ]);

    await deleteAccount(ada).expect(204);

    expect(await prisma.user.findUnique({ where: { id: ada.id } })).toBe(null);
    expect(
      await prisma.workspace.findUnique({ where: { id: shared.id } }),
    ).not.toBe(null);
    expect(
      (
        await prisma.workspaceMember.findMany({
          where: { workspaceId: shared.id },
        })
      )
        .map((m) => m.userId)
        .sort(),
    ).toEqual([bob.id, carol.id].sort());

    // Authored content stays, unattributed.
    const keptDoc = await prisma.document.findUnique({ where: { id: doc.id } });
    expect(keptDoc?.authorID).toBe(null);
    const keptFolder = await prisma.folder.findUnique({
      where: { id: folder.id },
    });
    expect(keptFolder?.authorID).toBe(null);
    const keptMessage = await prisma.chatMessage.findUnique({
      where: { id: message.id },
    });
    expect(keptMessage?.authorId).toBe(null);
    expect(keptMessage?.body).toBe('hi');

    // Required-creator rows pass to the remaining owner, not a member.
    expect(
      (await prisma.shareLink.findUnique({ where: { id: link.id } }))
        ?.createdBy,
    ).toBe(bob.id);
    expect(
      (await prisma.templateListing.findUnique({ where: { id: listing.id } }))
        ?.createdBy,
    ).toBe(bob.id);
    expect(
      (await prisma.dataSource.findUnique({ where: { id: source.id } }))
        ?.authorID,
    ).toBe(bob.id);

    // Personal rows go; their webhook is disabled as on any removal.
    expect(await prisma.apiKey.count()).toBe(0);
    expect(await prisma.workspaceInvite.count()).toBe(0);
    const keptHook = await prisma.webhook.findUnique({
      where: { id: hook.id },
    });
    expect(keptHook).toMatchObject({
      status: 'disabled',
      disabledReason: 'creator_removed',
      createdBy: null,
    });
    expect(
      await prisma.chatChannelMember.count({ where: { userId: ada.id } }),
    ).toBe(0);
    expect(
      await prisma.notification.count({ where: { recipientId: ada.id } }),
    ).toBe(0);
    const bobsBell = await prisma.notification.findFirst({
      where: { recipientId: bob.id },
    });
    expect(bobsBell?.actorId).toBe(null);
  });

  it('revokes the session: the old token no longer authenticates', async () => {
    const ada = await createUser();
    await createWorkspace(prisma, ada.id);
    const cookie = authCookie(ada);

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', cookie)
      .expect(200);
    await deleteAccount(ada).expect(204);
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Cookie', cookie)
      .expect(401);
    await request(app.getHttpServer())
      .get('/workspaces')
      .set('Cookie', cookie)
      .expect(401);
  });

  it('a co-owner can delete their account; the workspace keeps its owner', async () => {
    const ada = await createUser();
    const bob = await createUser();
    const shared = await createWorkspace(prisma, ada.id, 'Co');
    await addMember(shared.id, bob.id, 'owner');

    await deleteAccount(ada).expect(204);

    const members = await prisma.workspaceMember.findMany({
      where: { workspaceId: shared.id },
    });
    expect(members).toEqual([
      expect.objectContaining({ userId: bob.id, role: 'owner' }),
    ]);
  });
});
