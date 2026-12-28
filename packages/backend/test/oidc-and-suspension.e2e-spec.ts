import type { INestApplication } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as cookieParser from 'cookie-parser';
import { get as httpGet } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as request from 'supertest';
import { AgentTaskService } from 'src/agent/agent-task.service';
import { ApiKeyService } from 'src/api-key/api-key.service';
import { AppModule } from 'src/app.module';
import { AuthService } from 'src/auth/auth.service';
import { PrismaService } from 'src/database/prisma.service';
import { YorkieAuthController } from 'src/document/yorkie-auth.controller';
import { YorkieAdminService } from 'src/yorkie/yorkie-admin.service';
import { YorkieService } from 'src/yorkie/yorkie.service';
import {
  FakeOidcProvider,
  type FakeSignIn,
} from './helpers/fake-oidc-provider';
import {
  applyGlobalBootstrap,
  clearDatabase,
  createWorkspace,
  describeDb,
  setAuthEnvDefaults,
  setIntegrationEnvDefaults,
} from './helpers/integration-helpers';

const FRONTEND = 'http://localhost:5173';

describeDb('OIDC sign-in, sign-up limits and suspension', () => {
  const saved = { ...process.env };
  const provider = new FakeOidcProvider();
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let url: string;

  beforeAll(async () => {
    setIntegrationEnvDefaults();
    setAuthEnvDefaults();
    process.env.FRONTEND_URL = FRONTEND;
    await provider.start();
    provider.configure(process.env, 'http://localhost:3000/auth/oidc/callback');
    // The server must boot while the provider is unreachable.
    provider.down = true;
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(YorkieService)
      .useValue({
        onModuleInit: () => Promise.resolve(),
        onModuleDestroy: () => Promise.resolve(),
        withDocument: () => Promise.resolve(null),
      })
      .overrideProvider(YorkieAdminService)
      .useValue({
        getEditors: () => Promise.resolve(new Map()),
        getSummaries: () => Promise.resolve(new Map()),
      })
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: () =>
          Promise.resolve({
            totalHits: 1,
            timeToExpire: 1,
            isBlocked: false,
            timeToBlockExpire: 0,
          }),
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    applyGlobalBootstrap(app);
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    prisma = moduleRef.get(PrismaService);
  });

  beforeEach(async () => {
    await clearDatabase(prisma);
    provider.down = false;
    delete process.env.SIGNUP_MODE;
    delete process.env.SIGNUP_ALLOWED_DOMAINS;
    delete process.env.OIDC_TRUST_EMAIL;
  });

  afterAll(async () => {
    await clearDatabase(prisma);
    await app.close();
    await provider.stop();
    process.env = saved;
  });

  const cookiesOf = (res: request.Response) =>
    ((res.headers['set-cookie'] as unknown as string[]) ?? [])
      .map((c) => c.split(';')[0])
      .filter((c) => !c.endsWith('='));

  /** A whole browser login. Answers where it ended and its session cookies. */
  async function login(
    claims: FakeSignIn['claims'],
    { returnTo = '' } = {},
  ): Promise<{ location: string; cookies: string[] }> {
    const start = await request(url)
      .get(`/auth/oidc${returnTo && `?returnTo=${returnTo}`}`)
      .expect(302);
    const search = provider.signIn(start.headers.location, { claims });
    const end = await request(url)
      .get(`/auth/oidc/callback${search}`)
      .set('Cookie', cookiesOf(start));
    return {
      location: end.headers.location,
      cookies: cookiesOf(end).filter((c) => /_(session|refresh)=/.test(c)),
    };
  }
  const refusal = (code: string) => ({
    location: `${FRONTEND}/login?error=${code}`,
    cookies: [],
  });

  const ada = {
    sub: 'sub-ada',
    email: 'Ada@Example.com',
    email_verified: true,
    name: 'Ada',
  };

  describe('OIDC', () => {
    it('booted during an outage, and works once the provider is back', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      provider.down = true;
      // Metadata may be cached by an earlier test; an outage is then unseen.
      if (provider.discoveries === 0) {
        const res = await request(url).get('/auth/oidc').expect(302);
        expect(res.headers.location).toBe(
          `${FRONTEND}/login?error=oidc_unavailable`,
        );
      }
      await request(url).get('/auth/providers').expect(200);
      provider.down = false;
      warn.mockRestore();

      const { location, cookies } = await login(ada);
      expect(location).toBe(FRONTEND);
      const me = await request(url).get('/auth/me').set('Cookie', cookies);
      expect(me.body).toMatchObject({
        username: 'Ada',
        email: 'ada@example.com',
      });
      const identity = await prisma.userIdentity.findFirstOrThrow();
      expect(identity).toMatchObject({
        issuer: provider.issuer,
        subject: 'sub-ada',
        userId: me.body.id as number,
      });
    });

    it('finds the person by subject after their email changed', async () => {
      await login(ada);
      const { cookies } = await login({
        ...ada,
        email: 'lovelace@example.com',
        email_verified: false,
      });
      expect(cookies).toHaveLength(2);
      expect(await prisma.user.count()).toBe(1);
    });

    it('refuses a reassigned address to the next person who has it', async () => {
      await login(ada);
      await expect(login({ ...ada, sub: 'sub-new' })).resolves.toEqual(
        refusal('oidc_identity_conflict'),
      );
      expect(await prisma.userIdentity.count()).toBe(1);
    });

    it('links a proven account by verified email, whatever its case', async () => {
      const user = await prisma.user.create({
        data: {
          authProvider: 'github',
          username: 'ada',
          email: 'ADA@example.com',
          emailVerifiedAt: new Date(),
        },
      });
      await expect(login({ ...ada, email_verified: false })).resolves.toEqual(
        refusal('unverified_email'),
      );
      await expect(login({ sub: 'sub-ada' })).resolves.toEqual(
        refusal('no_email'),
      );
      expect((await login(ada)).cookies).toHaveLength(2);
      expect(await prisma.userIdentity.findFirst()).toMatchObject({
        userId: user.id,
      });
      expect(await prisma.user.count()).toBe(1);
    });

    it('does not guess between two accounts that differ only in case', async () => {
      for (const email of ['ADA@example.com', 'Ada@example.com']) {
        await prisma.user.create({
          data: {
            authProvider: 'github',
            username: email,
            email,
            emailVerifiedAt: new Date(),
          },
        });
      }
      await expect(login(ada)).resolves.toEqual(refusal('email_conflict'));
      expect(await prisma.userIdentity.count()).toBe(0);
    });

    it('does not treat _ in an address as a wildcard', async () => {
      await login({ ...ada, sub: 's1', email: 'aXb@example.com' });
      await login({ ...ada, sub: 's2', email: 'a_b@example.com' });
      expect(await prisma.user.count()).toBe(2);
    });

    it('leaves an account that never proved its address alone', async () => {
      await prisma.user.create({
        data: {
          authProvider: 'local',
          username: 'squatter',
          email: 'ada@example.com',
          emailVerifiedAt: null,
        },
      });
      await expect(login(ada)).resolves.toEqual(refusal('email_conflict'));
      expect(await prisma.userIdentity.count()).toBe(0);
    });

    it('makes one account of two racing first sign-ins', async () => {
      const [a, b] = await Promise.all([login(ada), login(ada)]);
      expect(a.cookies).toHaveLength(2);
      expect(b.cookies).toHaveLength(2);
      expect(await prisma.user.count()).toBe(1);
      expect(await prisma.userIdentity.count()).toBe(1);
      expect(await prisma.workspace.count()).toBe(1);
    });

    it('treats a deleted account’s return as a new sign-up', async () => {
      await login(ada);
      await prisma.workspaceMember.deleteMany();
      await prisma.user.deleteMany();
      expect(await prisma.userIdentity.count()).toBe(0);

      process.env.SIGNUP_MODE = 'invite';
      await expect(login(ada)).resolves.toEqual(refusal('signup_restricted'));
      delete process.env.SIGNUP_MODE;
      expect((await login(ada)).cookies).toHaveLength(2);
    });

    it('refuses a callback without the browser’s own cookie', async () => {
      const start = await request(url).get('/auth/oidc').expect(302);
      const search = provider.signIn(start.headers.location, { claims: ada });
      const end = await request(url).get(`/auth/oidc/callback${search}`);
      expect(end.headers.location).toBe(`${FRONTEND}/login?error=oauth_state`);
      expect(await prisma.user.count()).toBe(0);
    });
  });

  describe('sign-up limits', () => {
    it('admits a listed domain, and the holder of a live invite', async () => {
      await login({ ...ada, sub: 'host', email: 'host@example.com' });
      const host = await prisma.user.findFirstOrThrow();
      const { id: workspaceId } = await prisma.workspace.findFirstOrThrow();
      const invite = (token: string, expiresAt: Date | null) =>
        prisma.workspaceInvite.create({
          data: {
            token,
            workspaceId,
            createdBy: host.id,
            role: 'member',
            expiresAt,
          },
        });
      await invite('live-token', null);
      await invite('dead-token', new Date(1));
      process.env.SIGNUP_ALLOWED_DOMAINS = 'example.com';

      expect((await login(ada)).cookies).toHaveLength(2);
      const outsider = { ...ada, sub: 'out', email: 'out@elsewhere.test' };
      const refused = refusal('signup_restricted');
      await expect(login(outsider)).resolves.toEqual(refused);
      for (const token of ['dead-token', 'made-up']) {
        await expect(
          login(outsider, { returnTo: `/invite/${token}` }),
        ).resolves.toEqual(refused);
      }
      const invited = await login(outsider, {
        returnTo: '/invite/live-token',
      });
      expect(invited.cookies).toHaveLength(2);
      expect(invited.location).toBe(`${FRONTEND}/invite/live-token`);
      // Now an account like any other: no invite is needed again.
      expect((await login(outsider)).cookies).toHaveLength(2);
    });
  });

  describe('suspension', () => {
    /** Resolves when the server ends the stream. */
    function openStream(path: string, cookies: string[]) {
      let opened!: () => void;
      const open = new Promise<void>((done) => (opened = done));
      const ended = new Promise<void>((done, fail) => {
        httpGet(
          `${url}${path}`,
          { headers: { cookie: cookies.join('; ') } },
          (res) => {
            if (res.statusCode !== 200) {
              fail(new Error(`stream answered ${res.statusCode}`));
            }
            opened();
            res.resume();
            res.on('end', done);
          },
        ).on('error', fail);
      });
      return { open, ended };
    }

    it('stops every credential at once, and restores them', async () => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      const { cookies: admin } = await login({
        ...ada,
        sub: 'admin',
        email: 'admin@example.com',
      });
      const { cookies } = await login(ada);
      const person = await prisma.user.findUniqueOrThrow({
        where: { email: 'ada@example.com' },
      });
      const boss = await prisma.user.findUniqueOrThrow({
        where: { email: 'admin@example.com' },
      });
      const workspace = await createWorkspace(prisma, person.id);
      const bot = await prisma.user.create({
        data: {
          authProvider: 'bot',
          username: 'helper',
          email: 'helper@bots.invalid',
          kind: 'bot',
          botOwnerId: person.id,
          botWorkspaceId: workspace.id,
        },
      });
      await prisma.workspaceMember.create({
        data: { workspaceId: workspace.id, userId: bot.id, role: 'member' },
      });
      const keys = moduleRef.get(ApiKeyService);
      const own = await keys.create(person.id, workspace.id, 'own', ['read']);
      const bots = await keys.create(bot.id, workspace.id, 'bot', ['read']);
      const yorkieToken = moduleRef
        .get(AuthService)
        .issueYorkieUserToken(person.id);

      const statuses = async () => {
        const status = async (r: request.Test) => (await r).status;
        const api = `/api/v1/workspaces/${workspace.id}/documents`;
        return {
          session: await status(
            request(url).get('/auth/me').set('Cookie', cookies),
          ),
          refresh: await status(
            request(url)
              .post('/auth/refresh')
              .set('Cookie', cookies)
              .set('Origin', FRONTEND),
          ),
          key: await status(
            request(url).get(api).set('Authorization', `Bearer ${own.key}`),
          ),
          botKey: await status(
            request(url).get(api).set('Authorization', `Bearer ${bots.key}`),
          ),
          yorkie: (
            await moduleRef
              .get(YorkieAuthController, { strict: false })
              .decide({ method: 'ActivateClient', token: yorkieToken })
          ).status,
        };
      };
      const active = {
        session: 200,
        refresh: 200,
        key: 200,
        botKey: 200,
        yorkie: 200,
      };
      const refused = {
        session: 401,
        refresh: 401,
        key: 401,
        botKey: 401,
        yorkie: 401,
      };
      expect(await statuses()).toEqual(active);

      // Not an admin yet.
      const suspend = (id: number) =>
        request(url).post(`/admin/accounts/${id}/suspend`).set('Cookie', admin);
      await suspend(person.id).expect(403);
      process.env.WAFFLEBASE_ADMIN_IDS = String(boss.id);
      await suspend(boss.id).expect(400);
      await suspend(bot.id).expect(400);
      await suspend(999_999).expect(404);

      // One webhook where they stay an owner, one where they are removed later.
      const left = await createWorkspace(prisma, person.id);
      const hooks: { id: string }[] = [];
      for (const workspaceId of [workspace.id, left.id]) {
        hooks.push(
          await prisma.webhook.create({
            data: {
              workspaceId,
              createdBy: person.id,
              name: 'hook',
              url: 'https://example.com/hook',
              secretEnc: 'secret',
              deliveries: {
                create: { eventType: 'document.created', payload: {} },
              },
            },
          }),
        );
      }
      const hookStates = async () =>
        (
          await prisma.webhook.findMany({
            where: { id: { in: hooks.map((h) => h.id) } },
            orderBy: { createdAt: 'asc' },
          })
        ).map((h) => [h.status, h.disabledReason]);

      const chat = openStream('/chat/stream', cookies);
      const inbox = openStream('/notifications/stream', cookies);
      await Promise.all([chat.open, inbox.open]);

      const res = await suspend(person.id).expect(200);
      expect(res.body.disabledAt).toBeTruthy();
      await Promise.all([chat.ended, inbox.ended]);

      expect(await hookStates()).toEqual([
        ['disabled', 'creator_suspended'],
        ['disabled', 'creator_suspended'],
      ]);
      expect(
        await prisma.webhookDelivery.count({ where: { status: 'pending' } }),
      ).toBe(0);
      await prisma.workspaceMember.delete({
        where: {
          workspaceId_userId: { workspaceId: left.id, userId: person.id },
        },
      });

      expect(await statuses()).toEqual(refused);
      await expect(login(ada)).resolves.toEqual(refusal('account_suspended'));

      // A bot's poll was let in before its owner was suspended.
      const channel = await prisma.chatChannel.create({
        data: { workspaceId: workspace.id, name: 'c', kind: 'public' },
      });
      const message = await prisma.chatMessage.create({
        data: { channelId: channel.id, authorId: boss.id, body: 'hi', seq: 1 },
      });
      await prisma.agentTask.create({
        data: {
          workspaceId: workspace.id,
          botId: bot.id,
          invokerId: boss.id,
          channelId: channel.id,
          triggerMessageId: message.id,
          threadRootId: message.id,
        },
      });
      const claim = () =>
        (
          moduleRef.get(AgentTaskService) as unknown as {
            claim(botId: number, workspaceId: string): Promise<unknown>;
          }
        ).claim(bot.id, workspace.id);
      expect(await claim()).toBeNull();

      const listed = await request(url)
        .get('/admin/accounts')
        .set('Cookie', admin)
        .expect(200);
      expect(listed.body).toEqual([
        expect.objectContaining({ id: person.id, email: 'ada@example.com' }),
      ]);
      const found = await request(url)
        .get('/admin/accounts?q=EXAMPLE')
        .set('Cookie', admin);
      expect(found.body).toHaveLength(2);

      await request(url)
        .post(`/admin/accounts/${person.id}/restore`)
        .set('Cookie', admin)
        .expect(200);
      expect(await statuses()).toEqual(active);
      expect(await hookStates()).toEqual([
        ['active', null],
        ['disabled', 'creator_suspended'],
      ]);
      expect(await claim()).toBeTruthy();
      expect((await login(ada)).cookies).toHaveLength(2);
      log.mockRestore();
    });
  });
});
