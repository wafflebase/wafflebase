import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AppModule } from 'src/app.module';
import { PrismaService } from 'src/database/prisma.service';
import { APNS_CLIENT } from 'src/push/push.service';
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

const TOKEN = 'ab'.repeat(32);

/**
 * Device registration against a real database, and the fan-out from a
 * notification the HTTP API creates to the (faked) APNs sender: the upsert,
 * the user cascade and `createManyAndReturn` only prove out on Postgres.
 */
describeDb('Push HTTP integration', () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let jwtService: JwtService;
  let createUser: ReturnType<typeof createUserFactory>;
  const apns = { send: jest.fn(), close: jest.fn() };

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

  /** Resolves once the fire-and-forget fan-out has called APNs `n` times. */
  async function sends(n: number) {
    for (let i = 0; i < 100 && apns.send.mock.calls.length < n; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return apns.send.mock.calls.map(([arg]) => arg as Record<string, unknown>);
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
      .overrideProvider(APNS_CLIENT)
      .useValue(apns)
      .compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    applyGlobalBootstrap(app);
    await app.init();

    prisma = moduleRef.get(PrismaService);
    jwtService = moduleRef.get(JwtService);
    createUser = createUserFactory(prisma, 'push');
    await prisma.$connect();
  });

  beforeEach(async () => {
    await clearDatabase(prisma);
    apns.send.mockReset().mockResolvedValue({ ok: true });
  });

  afterAll(async () => {
    await clearDatabase(prisma);
    await app.close();
    await moduleRef.close();
  });

  function register(user: { id: number; username: string; email: string }) {
    return request(app.getHttpServer())
      .post('/push/devices')
      .set('Cookie', authCookie(user))
      .send({ token: TOKEN, platform: 'ios', environment: 'production' });
  }

  it('rejects an unauthenticated registration', async () => {
    await request(app.getHttpServer())
      .post('/push/devices')
      .send({ token: TOKEN, platform: 'ios', environment: 'production' })
      .expect(401);
    await request(app.getHttpServer())
      .delete(`/push/devices/${TOKEN}`)
      .expect(401);
  });

  it('registers idempotently and moves a token to whoever registers it last', async () => {
    const alice = await createUser();
    const bob = await createUser();

    await register(alice).expect(204);
    await register(alice).expect(204);
    expect(await prisma.pushDevice.count()).toBe(1);

    await register(bob).expect(204);
    const devices = await prisma.pushDevice.findMany();
    expect(devices).toHaveLength(1);
    expect(devices[0].userId).toBe(bob.id);
  });

  it('unregisters only the caller’s own token', async () => {
    const alice = await createUser();
    const bob = await createUser();
    await register(alice).expect(204);

    await request(app.getHttpServer())
      .delete(`/push/devices/${TOKEN}`)
      .set('Cookie', authCookie(bob))
      .expect(204);
    expect(await prisma.pushDevice.count()).toBe(1);

    await request(app.getHttpServer())
      .delete(`/push/devices/${TOKEN}`)
      .set('Cookie', authCookie(alice))
      .expect(204);
    // Again: idempotent.
    await request(app.getHttpServer())
      .delete(`/push/devices/${TOKEN}`)
      .set('Cookie', authCookie(alice))
      .expect(204);
    expect(await prisma.pushDevice.count()).toBe(0);
  });

  it('cascades a device away with its user', async () => {
    const alice = await createUser();
    await register(alice).expect(204);

    await prisma.user.delete({ where: { id: alice.id } });

    expect(await prisma.pushDevice.count()).toBe(0);
  });

  it('pushes a new notification to the recipient’s device, once', async () => {
    const author = await createUser();
    const peer = await createUser();
    const workspace = await createWorkspace(prisma, author.id);
    await prisma.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: peer.id, role: 'member' },
    });
    const document = await prisma.document.create({
      data: { title: 'Notes', authorID: author.id, workspaceId: workspace.id },
    });
    await register(peer).expect(204);

    const report = {
      type: 'comment_mention',
      documentId: document.id,
      threadId: 'thread-1',
      commentId: 'comment-1',
      recipientUserIds: [peer.id],
      preview: 'take a look',
    };
    await request(app.getHttpServer())
      .post('/notifications/comment')
      .set('Cookie', authCookie(author))
      .send(report)
      .expect(201);

    const [sent] = await sends(1);
    expect(sent).toMatchObject({
      token: TOKEN,
      environment: 'production',
      payload: {
        aps: {
          alert: {
            title: `${author.username} mentioned you in Notes`,
            body: 'take a look',
          },
        },
        path: `/s/${document.id}`,
      },
    });

    // The same report again is absorbed by the unique index: no new row,
    // so no second push.
    await request(app.getHttpServer())
      .post('/notifications/comment')
      .set('Cookie', authCookie(author))
      .send(report)
      .expect(201);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(apns.send).toHaveBeenCalledTimes(1);
  });

  it('forgets a device APNs reports gone', async () => {
    const author = await createUser();
    const peer = await createUser();
    const workspace = await createWorkspace(prisma, author.id);
    await prisma.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: peer.id, role: 'member' },
    });
    const document = await prisma.document.create({
      data: { title: 'Notes', authorID: author.id, workspaceId: workspace.id },
    });
    await register(peer).expect(204);
    apns.send.mockResolvedValue({
      ok: false,
      status: 400,
      reason: 'BadDeviceToken',
      unregistered: true,
      unregisteredAt: null,
    });

    await request(app.getHttpServer())
      .post('/notifications/comment')
      .set('Cookie', authCookie(author))
      .send({
        type: 'comment_mention',
        documentId: document.id,
        threadId: 'thread-1',
        commentId: 'comment-1',
        recipientUserIds: [peer.id],
        preview: 'hi',
      })
      .expect(201);
    await sends(1);

    for (let i = 0; i < 100 && (await prisma.pushDevice.count()) > 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(await prisma.pushDevice.count()).toBe(0);
  });
});
