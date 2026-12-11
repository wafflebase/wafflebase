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

interface Ctx {
  messages: Array<{ id: string; seq: number; threadRootId: string | null }>;
  anchor: {
    messageId: string;
    threadRootId: string | null;
    targetSeq: number | null;
  } | null;
  hasOlder: boolean;
  hasNewer: boolean;
}

/**
 * `GET …/channels/:cid/context` against a real database
 * (docs/design/chat-message-links.md): anchors by message, `seq` and
 * instant, the `+1` row that answers `hasOlder` / `hasNewer`, the 404s that
 * must look alike, and the `(channelId, createdAt)` index the date lookup
 * relies on.
 */
describeDb('Chat context windows', () => {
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
        photo: user.photo,
      },
      { secret: process.env.JWT_SECRET!, expiresIn: '1h' },
    );
    const cookie = `wafflebase_session=${token}`;
    return (url: string) =>
      request(app.getHttpServer()).get(url).set('Cookie', cookie);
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
    createUser = createUserFactory(prisma, 'chatctx');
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

  const DAY = 24 * 60 * 60 * 1000;
  const START = Date.parse('2026-10-01T09:00:00Z');

  /**
   * A workspace with `owner` and `peer`, and a public channel of `count`
   * top-level messages, one per day from Oct 1, by the owner. Every 10th
   * seq (10, 20, …) is instead a thread-only reply to the message before
   * it, so channel flow is not `seq`-contiguous.
   */
  async function seed(count: number, kind: 'public' | 'private' = 'public') {
    const owner = await createUser();
    const peer = await createUser();
    const workspace = await createWorkspace(prisma, owner.id);
    await prisma.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: peer.id, role: 'member' },
    });
    const channel = await prisma.chatChannel.create({
      data: {
        workspaceId: workspace.id,
        kind,
        name: 'general',
        createdBy: owner.id,
        lastSeq: count,
        members: { create: { userId: owner.id } },
      },
    });
    const ids: string[] = [];
    for (let seq = 1; seq <= count; seq += 1) {
      const reply = seq % 10 === 0;
      const m = await prisma.chatMessage.create({
        data: {
          channelId: channel.id,
          seq,
          authorId: owner.id,
          body: `m${seq}`,
          threadRootId: reply ? ids[seq - 2] : null,
          createdAt: new Date(START + (seq - 1) * DAY),
        },
      });
      ids.push(m.id);
    }
    const url = `/workspaces/${workspace.id}/chat/channels/${channel.id}/context`;
    return { owner, peer, workspace, channel, ids, url };
  }

  const seqs = (body: Ctx) => body.messages.map((m) => m.seq);

  it('centres a message with older and newer on each side', async () => {
    const { owner, ids, url } = await seed(30);
    const res = await as(owner)(`${url}?message=${ids[14]}&limit=5`);
    expect(res.status).toBe(200);
    const body = res.body as Ctx;
    // Flow skips seq 10 and 20 (thread-only replies).
    expect(seqs(body)).toEqual([13, 14, 15, 16, 17]);
    expect(body.anchor).toEqual({
      messageId: ids[14],
      threadRootId: null,
      targetSeq: 15,
    });
    expect(body.hasOlder).toBe(true);
    expect(body.hasNewer).toBe(true);
  });

  it('flags the ends exactly, by the spare row', async () => {
    const { owner, ids, url } = await seed(9);
    // limit 5: 2 older + anchor + 2 newer. Anchor seq 3 has exactly 2 older.
    let body = (await as(owner)(`${url}?message=${ids[2]}&limit=5`))
      .body as Ctx;
    expect(seqs(body)).toEqual([1, 2, 3, 4, 5]);
    expect(body.hasOlder).toBe(false);
    expect(body.hasNewer).toBe(true);
    // Anchor seq 7: newer side 7, 8, 9 is exactly 3.
    body = (await as(owner)(`${url}?message=${ids[6]}&limit=5`)).body as Ctx;
    expect(seqs(body)).toEqual([5, 6, 7, 8, 9]);
    expect(body.hasOlder).toBe(true);
    expect(body.hasNewer).toBe(false);
    // Even limit leans newer.
    body = (await as(owner)(`${url}?message=${ids[4]}&limit=4`)).body as Ctx;
    expect(seqs(body)).toEqual([4, 5, 6, 7]);
  });

  it('anchors a thread-only reply on its root and names the thread', async () => {
    const { owner, ids, url } = await seed(25);
    const res = await as(owner)(`${url}?message=${ids[19]}&limit=3`);
    expect(res.status).toBe(200);
    const body = res.body as Ctx;
    expect(body.anchor).toEqual({
      messageId: ids[18],
      threadRootId: ids[18],
      targetSeq: 20,
    });
    expect(seqs(body)).toEqual([18, 19, 21]);
  });

  it('with thread, windows the thread around a reply in it', async () => {
    const { owner, ids, url } = await seed(25);
    const body = (
      await as(owner)(`${url}?message=${ids[19]}&thread=${ids[18]}`)
    ).body as Ctx;
    expect(seqs(body)).toEqual([19, 20]);
    expect(body.anchor?.threadRootId).toBeNull();
    expect(body.anchor?.targetSeq).toBe(20);
  });

  it('a message outside the thread, unknown, or in another channel is one 404', async () => {
    const { owner, ids, url, workspace } = await seed(25);
    const other = await prisma.chatChannel.create({
      data: {
        workspaceId: workspace.id,
        kind: 'public',
        name: 'random',
        createdBy: owner.id,
        lastSeq: 1,
      },
    });
    const elsewhere = await prisma.chatMessage.create({
      data: { channelId: other.id, seq: 1, authorId: owner.id, body: 'x' },
    });
    const answers = await Promise.all([
      as(owner)(`${url}?message=${ids[3]}&thread=${ids[18]}`),
      as(owner)(`${url}?message=nope`),
      as(owner)(`${url}?message=${elsewhere.id}`),
    ]);
    for (const res of answers) {
      expect(res.status).toBe(404);
      expect(res.body.message).toBe('Message not found');
    }
    const thread = await as(owner)(
      `${url}?message=${ids[3]}&thread=${ids[3]}x`,
    );
    expect(thread.status).toBe(404);
    expect(thread.body.message).toBe('Thread not found');
  });

  it('an unreadable channel is the same 404 as an unknown one', async () => {
    const { peer, ids, url, workspace } = await seed(5, 'private');
    const hidden = await as(peer)(`${url}?message=${ids[0]}`);
    const unknown = await as(peer)(
      `/workspaces/${workspace.id}/chat/channels/nope/context?message=${ids[0]}`,
    );
    expect(hidden.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(hidden.body.message).toBe(unknown.body.message);
  });

  it('a deleted target, an archived channel and a public non-member are 200', async () => {
    const { owner, peer, ids, url, channel } = await seed(5);
    await prisma.chatMessage.update({
      where: { id: ids[2] },
      data: { body: '', deletedAt: new Date() },
    });
    await prisma.chatChannel.update({
      where: { id: channel.id },
      data: { archivedAt: new Date() },
    });
    for (const user of [owner, peer]) {
      const res = await as(user)(`${url}?message=${ids[2]}`);
      expect(res.status).toBe(200);
      const target = (res.body as Ctx).messages.find((m) => m.id === ids[2]);
      expect(target).toMatchObject({ deleted: true, body: '' });
    }
  });

  it('around is a position: the first flow row at or after it', async () => {
    const { owner, ids, url } = await seed(25);
    const body = (await as(owner)(`${url}?around=10&limit=3`)).body as Ctx;
    expect(body.anchor).toEqual({
      messageId: ids[10],
      threadRootId: null,
      targetSeq: null,
    });
    expect(seqs(body)).toEqual([9, 11, 12]);
  });

  it('around past the end is the newest page with no anchor', async () => {
    const { owner, url } = await seed(8);
    const body = (await as(owner)(`${url}?around=100&limit=3`)).body as Ctx;
    expect(body.anchor).toBeNull();
    expect(seqs(body)).toEqual([6, 7, 8]);
    expect(body.hasOlder).toBe(true);
    expect(body.hasNewer).toBe(false);
  });

  it('at lands on the first flow message of that day or after', async () => {
    const { owner, ids, url } = await seed(25);
    // Oct 3 00:00Z is before seq 3 (Oct 3 09:00Z).
    let body = (await as(owner)(`${url}?at=2026-10-03T00:00:00Z&limit=3`))
      .body as Ctx;
    expect(body.anchor?.messageId).toBe(ids[2]);
    // Oct 10 holds only a thread-only reply (seq 10): lands on seq 11.
    body = (await as(owner)(`${url}?at=2026-10-10T00:00:00Z&limit=3`))
      .body as Ctx;
    expect(body.anchor?.messageId).toBe(ids[10]);
    // Before the first message: the beginning.
    body = (await as(owner)(`${url}?at=1970-01-01T00:00:00Z&limit=3`))
      .body as Ctx;
    expect(body.anchor?.messageId).toBe(ids[0]);
    expect(body.hasOlder).toBe(false);
    // After the last: newest page, no anchor.
    body = (await as(owner)(`${url}?at=2027-01-01T00:00:00Z&limit=3`))
      .body as Ctx;
    expect(body.anchor).toBeNull();
    expect(seqs(body)).toEqual([23, 24, 25]);
  });

  it.each([
    [''],
    ['?message=a&around=3'],
    ['?around=3&at=2026-10-01T00:00:00Z'],
    ['?at=yesterday'],
    ['?at=2026-02-30T00:00:00Z'],
    ['?message=a&limit=0'],
    ['?message=a&limit=101'],
    ['?around=-1'],
  ])('%s is a 400', async (qs) => {
    const { owner, url } = await seed(3);
    const res = await as(owner)(`${url}${qs}`);
    expect(res.status).toBe(400);
  });

  it('the date lookup uses the (channelId, createdAt) index', async () => {
    const { channel } = await seed(30);
    // Enough rows that a scan is not cheaper for the planner either way.
    await prisma.$executeRawUnsafe('ANALYZE "ChatMessage"');
    // A seeded table is tiny, so the planner would scan it whatever indexes
    // exist; with scans priced out, a missing index shows as a different
    // index (or a sort), never as this name.
    const text = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
      const plan = await tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
        `EXPLAIN SELECT seq FROM "ChatMessage"
         WHERE "channelId" = $1 AND "createdAt" >= $2
           AND ("threadRootId" IS NULL OR "alsoInChannel")
         ORDER BY "createdAt", seq LIMIT 1`,
        channel.id,
        new Date('2026-10-05T00:00:00Z'),
      );
      return plan.map((r) => r['QUERY PLAN']).join('\n');
    });
    expect(text).toContain('ChatMessage_channelId_createdAt_idx');
  });
});
