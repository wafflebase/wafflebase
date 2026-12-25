import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AppModule } from 'src/app.module';
import {
  CHAT_DISABLED_CODE,
  CHAT_DISABLED_MESSAGE,
  ChatDisabledException,
} from 'src/chat/chat-enabled';
import { PrismaService } from 'src/database/prisma.service';
import { TOOLS, runTool } from 'src/mcp/tools';
import { V1Client } from 'src/mcp/v1-client';
import { NotificationService } from 'src/notification/notification.service';
import { ShareService } from 'src/share/share.service';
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
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

const DISABLED_BODY = {
  statusCode: 403,
  message: CHAT_DISABLED_MESSAGE,
  error: { code: CHAT_DISABLED_CODE, message: CHAT_DISABLED_MESSAGE },
};

const THUMBS_UP = '1f44d';

/** Every workspace-scoped chat route, with an input its validation accepts. */
const ROUTES: Array<{
  route: string;
  query?: string;
  body?: Record<string, unknown>;
}> = [
  { route: 'GET /channels' },
  { route: 'POST /channels', body: { kind: 'public', name: 'new' } },
  { route: 'PATCH /channels/:channelId', body: { topic: 'x' } },
  { route: 'GET /channels/:channelId/members' },
  { route: 'POST /channels/:channelId/members', body: {} },
  { route: 'DELETE /channels/:channelId/members/me' },
  { route: 'DELETE /channels/:channelId/members/:userId' },
  { route: 'GET /channels/:channelId/messages' },
  { route: 'POST /channels/:channelId/messages', body: { body: 'hi' } },
  { route: 'GET /channels/:channelId/context', query: 'around=1' },
  { route: 'GET /channels/:channelId/files' },
  { route: 'POST /channels/:channelId/read', body: { seq: 1 } },
  { route: 'POST /channels/:channelId/unread', body: { seq: 1 } },
  { route: 'POST /channels/:channelId/typing', body: {} },
  { route: 'GET /documents/:documentId/channels' },
  { route: 'GET /documents/discussed' },
  { route: 'GET /messages/:messageId' },
  { route: 'PATCH /messages/:messageId', body: { body: 'edited' } },
  { route: 'DELETE /messages/:messageId' },
  {
    route: 'DELETE /messages/:messageId/unfurls',
    query: 'url=https%3A%2F%2Fexample.com',
  },
  { route: 'GET /messages/:messageId/reactions' },
  { route: 'GET /messages/:messageId/reactions/:code' },
  { route: 'PUT /messages/:messageId/reactions/:code' },
  { route: 'DELETE /messages/:messageId/reactions/:code' },
  { route: 'GET /search', query: 'q=hello' },
  { route: 'GET /presence' },
  { route: 'GET /presence/:userId/location' },
  { route: 'GET /emoji' },
  { route: 'POST /emoji', body: { name: 'shipit' } },
  { route: 'GET /emoji/:id/image' },
  { route: 'DELETE /emoji/:id' },
];

/**
 * The server side of the workspace chat setting
 * (docs/design/chat-first-workspace.md § Chat is opt-in): with chat off no
 * route, API key, MCP tool, bot or share posts or reads chat, nobody is
 * notified, and nothing stored is touched, so turning it on restores it.
 */
describeDb('Workspace chat turned off', () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let jwtService: JwtService;
  let createUser: ReturnType<typeof createUserFactory>;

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
    return (method: Method, url: string) =>
      request(app.getHttpServer())
        [method](url)
        .set('Cookie', `wafflebase_session=${token}`);
  }

  const withKey = (key: string) => (method: Method, url: string) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${key}`);

  const setChat = (user: TestUser, wid: string, chatEnabled: boolean) =>
    as(user)('patch', `/workspaces/${wid}`).send({ chatEnabled }).expect(200);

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
        getEditors: () => Promise.resolve(new Map()),
        getSummaries: () => Promise.resolve(new Map()),
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    applyGlobalBootstrap(app);
    await app.listen(0, '127.0.0.1');
    prisma = moduleRef.get(PrismaService);
    jwtService = moduleRef.get(JwtService);
    createUser = createUserFactory(prisma, 'chat-off');
  });

  beforeEach(async () => {
    await clearDatabase(prisma);
  });

  afterAll(async () => {
    await clearDatabase(prisma);
    await app.close();
    await moduleRef.close();
  });

  /** An owner and a member in a channel holding one message by the owner. */
  async function scene() {
    const owner = await createUser();
    const member = await createUser();
    const { id: wid } = await createWorkspace(prisma, owner.id);
    await prisma.workspaceMember.create({
      data: { workspaceId: wid, userId: member.id, role: 'member' },
    });
    const channel = await prisma.chatChannel.create({
      data: {
        workspaceId: wid,
        kind: 'public',
        name: 'room',
        createdBy: owner.id,
        lastSeq: 1,
        members: {
          create: [{ userId: owner.id }, { userId: member.id }],
        },
      },
    });
    const message = await prisma.chatMessage.create({
      data: {
        channelId: channel.id,
        seq: 1,
        authorId: owner.id,
        body: 'hello',
      },
    });
    return { owner, member, wid, cid: channel.id, mid: message.id };
  }

  it('lists every workspace chat route the app registers', () => {
    const prefix = '/workspaces/:workspaceId/chat';
    const { router } = app.getHttpAdapter().getInstance() as {
      router: {
        stack: Array<{
          route?: { path: string; methods: Record<string, boolean> };
        }>;
      };
    };
    const registered = router.stack.flatMap(({ route }) =>
      route?.path.startsWith(prefix)
        ? Object.keys(route.methods).map(
            (m) => `${m.toUpperCase()} ${route.path.slice(prefix.length)}`,
          )
        : [],
    );
    // A new route fails here until it is listed, and so refused, below.
    expect(registered.sort()).toEqual(ROUTES.map((r) => r.route).sort());
  });

  it('refuses every route with CHAT_DISABLED and changes nothing', async () => {
    const { owner, member, wid, cid, mid } = await scene();
    await setChat(owner, wid, false);
    const before = await prisma.chatMessage.findMany();

    for (const { route, query, body } of ROUTES) {
      const [method, path] = route.split(' ');
      const url = path
        .replace(':channelId', cid)
        .replace(':messageId', mid)
        .replace(':documentId', 'doc-1')
        .replace(':userId', String(member.id))
        .replace(':code', THUMBS_UP)
        .replace(':id', 'emoji-1');
      const req = as(owner)(
        method.toLowerCase() as Method,
        `/workspaces/${wid}/chat${url}${query ? `?${query}` : ''}`,
      );
      const res = await (body ? req.send(body) : req);
      expect({ route, status: res.status, body: res.body as unknown }).toEqual({
        route,
        status: 403,
        body: DISABLED_BODY,
      });
    }

    expect(await prisma.chatMessage.findMany()).toEqual(before);
    expect(await prisma.chatChannel.count()).toBe(1);
    expect(await prisma.chatChannelMember.count()).toBe(2);
  });

  it('stays a 404 for somebody outside the workspace', async () => {
    const { owner, wid, cid } = await scene();
    const stranger = await createUser();
    await setChat(owner, wid, false);
    const get = as(stranger);
    await get('get', `/workspaces/${wid}/chat/channels`).expect(404);
    await get('get', `/workspaces/${wid}/chat/channels/${cid}/messages`).expect(
      404,
    );
  });

  it('notifies nobody while off, and restores messages when back on', async () => {
    const { owner, member, wid, cid, mid } = await scene();
    const url = `/workspaces/${wid}/chat/channels/${cid}/messages`;
    const mention = { body: `@[x](${member.id}) look` };
    await setChat(owner, wid, false);

    await as(owner)('post', url).send(mention).expect(403);
    // A post already past the gate when chat went off reaches nobody either.
    const notifications = moduleRef.get(NotificationService);
    const inFlight = {
      workspaceId: wid,
      actorId: owner.id,
      channelId: cid,
      messageId: mid,
      preview: 'hello',
    };
    await notifications.createChatMention({
      ...inFlight,
      threadRootId: null,
      recipients: [member.id],
    });
    await notifications.createChatDm({ ...inFlight, excludeUserIds: [] });
    await prisma.chatMessage.create({
      data: {
        channelId: cid,
        seq: 2,
        authorId: member.id,
        body: 'a reply',
        threadRootId: mid,
      },
    });
    await notifications.createChatThreadReply({
      ...inFlight,
      threadRootId: mid,
      excludeUserIds: [],
    });
    expect(await prisma.notification.count()).toBe(0);

    await setChat(owner, wid, true);
    const { body: page } = await as(member)('get', url).expect(200);
    expect((page as Array<{ body: string }>).map((m) => m.body)).toEqual([
      'hello',
    ]);
    await prisma.chatChannel.update({
      where: { id: cid },
      data: { lastSeq: 2 },
    });
    await as(owner)('post', url).send(mention).expect(201);
    expect(
      await prisma.notification.count({
        where: { recipientId: member.id, type: 'chat_mention' },
      }),
    ).toBe(1);
  });

  it('refuses an API key and the MCP tools with a message they can show', async () => {
    const { owner, wid, cid } = await scene();
    const { body: created } = await as(owner)(
      'post',
      `/workspaces/${wid}/api-keys`,
    )
      .send({ name: 'k', scopes: ['read', 'write'] })
      .expect(201);
    const key = (created as { key: string }).key;
    const channels = `/api/v1/workspaces/${wid}/chat/channels`;
    const v1 = new V1Client({
      baseUrl: await app.getUrl(),
      workspaceId: wid,
      token: key,
    });
    const tool = (name: string, args: Record<string, unknown>) =>
      runTool(TOOLS.find((t) => t.name === name)!, args, { v1 });
    const post = { channel_id: cid, text: 'from an agent' };

    await setChat(owner, wid, false);
    const list = await withKey(key)('get', channels).expect(403);
    expect(list.body).toEqual(DISABLED_BODY);
    const sent = await withKey(key)('post', `${channels}/${cid}/messages`)
      .send({ text: 'hi' })
      .expect(403);
    expect(sent.body).toEqual(DISABLED_BODY);
    for (const result of [
      await tool('list_chat_channels', {}),
      await tool('chat_send_message', post),
    ]) {
      expect(result).toEqual({
        isError: true,
        content: [
          {
            type: 'text',
            text: `Wafflebase API error 403: ${CHAT_DISABLED_MESSAGE}`,
          },
        ],
      });
    }
    expect(await prisma.chatMessage.count()).toBe(1);

    await setChat(owner, wid, true);
    expect((await tool('list_chat_channels', {})).isError).toBeUndefined();
    expect((await tool('chat_send_message', post)).isError).toBeUndefined();
    expect(await prisma.chatMessage.count()).toBe(2);
  });

  it('gives a bot no work and takes no reply, and resumes when back on', async () => {
    const { owner, wid, cid } = await scene();
    const { body: bot } = await as(owner)('post', `/workspaces/${wid}/bots`)
      .send({ name: 'deck-bot' })
      .expect(201);
    const { id: botId } = bot as { id: number };
    const { body: code } = await as(owner)(
      'post',
      `/workspaces/${wid}/bots/${botId}/pairing-codes`,
    ).expect(201);
    const { body: paired } = await request(app.getHttpServer())
      .post('/auth/pair')
      .send({ code: (code as { code: string }).code, hostName: 'host' })
      .expect(200);
    const host = withKey((paired as { apiKey: string }).apiKey);
    const tasks = `/api/v1/workspaces/${wid}/agent/tasks`;
    const messages = `/workspaces/${wid}/chat/channels/${cid}/messages`;
    const ask = () =>
      as(owner)('post', messages)
        .send({ body: `@[deck-bot](${botId}) go` })
        .expect(201);
    await ask();
    const { body: next } = await host('get', `${tasks}/next`).expect(200);
    const claimed = (next as { task: { id: string } }).task.id;
    await ask();

    // Parked before chat goes off: it wakes to nothing rather than a task.
    await prisma.agentTask.updateMany({
      where: { status: 'queued' },
      data: { status: 'claimed' },
    });
    const parked = host('get', `${tasks}/next?wait=2`).then((r) => r);
    await new Promise((resolve) => setTimeout(resolve, 500));
    await setChat(owner, wid, false);
    await prisma.agentTask.updateMany({
      where: { id: { not: claimed } },
      data: { status: 'queued' },
    });
    const woken = await parked;
    expect(woken.status).toBe(200);
    expect(woken.body).toEqual({ task: null });

    for (const res of [
      await host('get', `${tasks}/next`),
      await host('get', `${tasks}/${claimed}/thread`),
      await host('post', `${tasks}/${claimed}/reply`).send({ body: 'done' }),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body).toEqual(DISABLED_BODY);
    }
    // Closing a task posts nothing, so a host can still finish up.
    await host('post', `${tasks}/${claimed}/complete`)
      .send({ status: 'failed' })
      .expect(204);

    await setChat(owner, wid, true);
    const { body: resumed } = await host('get', `${tasks}/next`).expect(200);
    expect((resumed as { task: unknown }).task).not.toBeNull();
  });

  it('offers the share sheet no channels and refuses a channel share', async () => {
    const { owner, wid, cid } = await scene();
    const share = moduleRef.get(ShareService);
    const toChannel = () =>
      share.upload(owner.id, wid, [], {
        target: 'channel',
        channelId: cid,
        text: 'shared',
      });
    await setChat(owner, wid, false);
    expect(await share.channelsOf(owner.id, wid)).toEqual([]);
    // Folders load beside the channels, and must keep working.
    expect(await share.foldersOf(owner.id, wid)).toEqual([]);
    await expect(toChannel()).rejects.toBeInstanceOf(ChatDisabledException);

    await setChat(owner, wid, true);
    expect(
      (await share.channelsOf(owner.id, wid)).map((c) => c.name),
    ).toContain('room');
    await expect(toChannel()).resolves.toMatchObject({
      message: { channelId: cid },
    });
  });
});
