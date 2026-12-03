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

interface SearchPage {
  results: Array<{
    messageId: string;
    channelId: string;
    seq: number;
    threadRootId: string | null;
    author: { id: number } | null;
    snippet: string;
  }>;
  cursor: string | null;
}

/**
 * `GET …/chat/search` against a real database (docs/design/chat.md §
 * Search): the member-channel scope, literal wildcards, deleted messages,
 * the cursor, and the `pg_trgm` index the `ILIKE` relies on.
 */
describeDb('Chat message search', () => {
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
    createUser = createUserFactory(prisma, 'chatsearch');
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

  const START = Date.parse('2026-10-01T09:00:00Z');

  /**
   * A workspace with `owner` and `peer`. `joined` is a public channel both
   * are in, `unjoined` a public channel only the peer is in, and `secret`
   * a private channel only the peer is in. Each gets the given bodies, one
   * minute apart, by the peer.
   */
  async function seed(bodies: {
    joined?: string[];
    unjoined?: string[];
    secret?: string[];
  }) {
    const owner = await createUser();
    const peer = await createUser();
    const workspace = await createWorkspace(prisma, owner.id);
    await prisma.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: peer.id, role: 'member' },
    });
    let minute = 0;
    const ids: Record<string, string> = {};
    const channel = async (
      name: string,
      kind: 'public' | 'private',
      members: number[],
      texts: string[],
    ) => {
      const c = await prisma.chatChannel.create({
        data: {
          workspaceId: workspace.id,
          kind,
          name,
          createdBy: peer.id,
          lastSeq: texts.length,
          members: { create: members.map((userId) => ({ userId })) },
        },
      });
      for (const [i, body] of texts.entries()) {
        const m = await prisma.chatMessage.create({
          data: {
            channelId: c.id,
            seq: i + 1,
            authorId: peer.id,
            body,
            createdAt: new Date(START + minute++ * 60_000),
          },
        });
        ids[body] = m.id;
      }
      return c;
    };
    const joined = await channel('joined', 'public', [owner.id, peer.id], bodies.joined ?? []);
    await channel('unjoined', 'public', [peer.id], bodies.unjoined ?? []);
    await channel('secret', 'private', [peer.id], bodies.secret ?? []);
    const url = `/workspaces/${workspace.id}/chat/search`;
    return { owner, peer, workspace, joined, ids, url };
  }

  const bodies = (page: SearchPage) => page.results.map((r) => r.snippet);

  it('finds messages only in channels the caller is a member of', async () => {
    const { owner, peer, url } = await seed({
      joined: ['Q4 plan draft'],
      unjoined: ['Q4 plan public'],
      secret: ['Q4 plan secret'],
    });
    const mine = (await as(owner)(`${url}?q=plan`)).body as SearchPage;
    expect(bodies(mine)).toEqual(['Q4 plan draft']);
    const theirs = (await as(peer)(`${url}?q=PLAN`)).body as SearchPage;
    // Newest first, case-insensitive.
    expect(bodies(theirs)).toEqual([
      'Q4 plan secret',
      'Q4 plan public',
      'Q4 plan draft',
    ]);
  });

  it('takes % and _ literally and skips deleted messages', async () => {
    const { owner, ids, url } = await seed({
      joined: ['50% off', '500 off', 'a_b', 'axb', 'gone 50% off'],
    });
    await prisma.chatMessage.update({
      where: { id: ids['gone 50% off'] },
      data: { deletedAt: new Date() },
    });
    let page = (await as(owner)(`${url}?q=${encodeURIComponent('50%')}`))
      .body as SearchPage;
    expect(bodies(page)).toEqual(['50% off']);
    page = (await as(owner)(`${url}?q=a_b`)).body as SearchPage;
    expect(bodies(page)).toEqual(['a_b']);
  });

  it('pages with the cursor until it runs out', async () => {
    const { owner, url } = await seed({
      joined: ['note 1', 'note 2', 'note 3'],
    });
    const first = (await as(owner)(`${url}?q=note&limit=2`))
      .body as SearchPage;
    expect(bodies(first)).toEqual(['note 3', 'note 2']);
    expect(first.cursor).toBe(first.results[1].messageId);
    const second = (
      await as(owner)(`${url}?q=note&limit=2&before=${first.cursor}`)
    ).body as SearchPage;
    expect(bodies(second)).toEqual(['note 1']);
    expect(second.cursor).toBeNull();
  });

  it('does not page past a cursor the caller cannot read', async () => {
    const { owner, ids, url } = await seed({
      joined: ['note joined'],
      secret: ['note secret'],
    });
    const page = (
      await as(owner)(`${url}?q=note&before=${ids['note secret']}`)
    ).body as SearchPage;
    expect(page.results).toEqual([]);
  });

  it('refuses a short query and a caller outside the workspace', async () => {
    const { url } = await seed({ joined: ['hello'] });
    const outsider = await createUser();
    expect((await as(outsider)(`${url}?q=hello`)).status).toBe(404);
    const stranger = await seed({});
    expect((await as(stranger.owner)(`${url}?q=hello`)).status).toBe(404);
    expect((await as(stranger.owner)(`${stranger.url}?q=h`)).status).toBe(400);
    expect((await as(stranger.owner)(stranger.url)).status).toBe(400);
  });

  it('can serve the ILIKE from the trigram index', async () => {
    await seed({ joined: ['hello world'] });
    // A seeded table is tiny, so scans are priced out for this one plan.
    const text = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
      const plan = await tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
        `EXPLAIN SELECT id FROM "ChatMessage" WHERE body ILIKE '%world%'`,
      );
      return plan.map((r) => r['QUERY PLAN']).join('\n');
    });
    expect(text).toContain('ChatMessage_body_idx');
  });
});
