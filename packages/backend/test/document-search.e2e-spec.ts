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
  documents: Array<{ id: string; title: string; folderId: string | null }>;
  hasMore: boolean;
}

/**
 * `GET …/documents/search` against a real database
 * (docs/design/document-search.md): the ranking, the folder subtree scope
 * and its workspace binding, trashed documents, literal wildcards, NFD
 * titles, and the `pg_trgm` index the `ILIKE` relies on.
 */
describeDb('Document title search', () => {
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
    createUser = createUserFactory(prisma, 'docsearch');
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

  /** A workspace and its owner, with a helper to add titled documents. */
  async function seed() {
    const owner = await createUser();
    const workspace = await createWorkspace(prisma, owner.id);
    let minute = 0;
    const doc = (title: string, folderId: string | null = null) =>
      prisma.document.create({
        data: {
          title,
          type: 'doc',
          workspaceId: workspace.id,
          authorID: owner.id,
          folderId,
          updatedAt: new Date(START + minute++ * 60_000),
        },
      });
    const folder = (name: string, parentId: string | null = null) =>
      prisma.folder.create({
        data: { name, workspaceId: workspace.id, parentId, authorID: owner.id },
      });
    const url = `/workspaces/${workspace.id}/documents/search`;
    return { owner, workspace, doc, folder, url };
  }

  const titles = (page: SearchPage) => page.documents.map((d) => d.title);

  it('ranks exact, then prefix, then substring, newest first within each', async () => {
    const { owner, doc, url } = await seed();
    await doc('Old plan notes');
    await doc('Plan');
    await doc('Planning A');
    await doc('Planning B');
    await doc('New plan notes');
    const page = (await as(owner)(`${url}?q=plan`)).body as SearchPage;
    expect(titles(page)).toEqual([
      'Plan',
      'Planning B',
      'Planning A',
      'New plan notes',
      'Old plan notes',
    ]);
    expect(page.hasMore).toBe(false);
  });

  it('scopes to a folder and everything under it, not its siblings', async () => {
    const { owner, doc, folder, url } = await seed();
    const projects = await folder('Projects');
    const notes = await folder('Notes', projects.id);
    const other = await folder('Other');
    await doc('Budget root');
    await doc('Budget projects', projects.id);
    await doc('Budget notes', notes.id);
    await doc('Budget other', other.id);
    const page = (await as(owner)(`${url}?q=budget&folderId=${projects.id}`))
      .body as SearchPage;
    expect(titles(page).sort()).toEqual(['Budget notes', 'Budget projects']);
  });

  it("scopes another workspace's folder id to nothing", async () => {
    const mine = await seed();
    const theirs = await seed();
    const theirFolder = await theirs.folder('Secret');
    await theirs.doc('Budget secret', theirFolder.id);
    await mine.doc('Budget mine');
    const page = (
      await as(mine.owner)(`${mine.url}?q=budget&folderId=${theirFolder.id}`)
    ).body as SearchPage;
    expect(page.documents).toEqual([]);
  });

  it('skips trashed documents and takes % and _ literally', async () => {
    const { owner, doc, url } = await seed();
    await doc('50% off');
    await doc('500 off');
    await doc('a_b');
    await doc('axb');
    const gone = await doc('gone 50% off');
    await prisma.document.update({
      where: { id: gone.id },
      data: { deletedAt: new Date() },
    });
    let page = (await as(owner)(`${url}?q=${encodeURIComponent('50%')}`))
      .body as SearchPage;
    expect(titles(page)).toEqual(['50% off']);
    page = (await as(owner)(`${url}?q=a_b`)).body as SearchPage;
    expect(titles(page)).toEqual(['a_b']);
  });

  it('finds a decomposed (NFD) title with a composed query', async () => {
    const { owner, doc, url } = await seed();
    await doc('회의록 정리'.normalize('NFD'));
    const page = (await as(owner)(`${url}?q=${encodeURIComponent('회의')}`))
      .body as SearchPage;
    expect(page.documents).toHaveLength(1);
  });

  it('caps at the limit and says there is more', async () => {
    const { owner, doc, url } = await seed();
    await doc('note 1');
    await doc('note 2');
    await doc('note 3');
    const page = (await as(owner)(`${url}?q=note&limit=2`)).body as SearchPage;
    expect(titles(page)).toEqual(['note 3', 'note 2']);
    expect(page.hasMore).toBe(true);
  });

  it('refuses a caller outside the workspace and a bad query', async () => {
    const { doc, url } = await seed();
    await doc('hello');
    const outsider = await createUser();
    // The same answer the folder list gives a non-member (`assertMember`).
    expect((await as(outsider)(`${url}?q=hello`)).status).toBe(403);
    const stranger = await seed();
    expect((await as(stranger.owner)(stranger.url)).status).toBe(400);
    expect(
      (await as(stranger.owner)(`${stranger.url}?q=x&types=spreadsheet`))
        .status,
    ).toBe(400);
  });

  it('can serve the ILIKE from the trigram index', async () => {
    const { doc } = await seed();
    await doc('hello world');
    // A seeded table is tiny, so scans are priced out for this one plan.
    const text = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
      const plan = await tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
        `EXPLAIN SELECT id FROM "Document" WHERE title ILIKE '%world%'`,
      );
      return plan.map((r) => r['QUERY PLAN']).join('\n');
    });
    expect(text).toContain('Document_title_idx');
  });
});
