/**
 * The welcome sample seed against a real Postgres and a real Yorkie
 * (docs/design/onboarding.md § 2): the `@@unique([workspaceId, sampleKey])`
 * index really makes a second seed a no-op, and the note's markdown really
 * lands in the `note-` Yorkie document the editor attaches to.
 *
 * Needs both `RUN_DB_INTEGRATION_TESTS=true` (with `DATABASE_URL` pointing at
 * a scratch database) and `RUN_YORKIE_INTEGRATION_TESTS=true`, plus
 * `docker compose up -d`.
 */
import { ConfigService } from '@nestjs/config';
import { PrismaService } from 'src/database/prisma.service';
import { YorkieService } from 'src/yorkie/yorkie.service';
import { YORKIE_DOC_KEY_PREFIXES } from 'src/yorkie/yorkie-doc-key';
import { NoteYorkieRoot, readNoteRoot } from 'src/yorkie/note-content';
import { SampleSeedService } from 'src/sample/sample-seed.service';
import {
  SAMPLE_WELCOME_KEY,
  welcomeNoteMarkdown,
} from 'src/sample/welcome-note';
import {
  clearDatabase,
  createUserFactory,
  createWorkspace,
  setIntegrationEnvDefaults,
} from './helpers/integration-helpers';

const describeDbAndYorkie =
  process.env.RUN_DB_INTEGRATION_TESTS === 'true' &&
  process.env.RUN_YORKIE_INTEGRATION_TESTS === 'true'
    ? describe
    : describe.skip;

describeDbAndYorkie('SampleSeedService (Postgres + Yorkie)', () => {
  let prisma: PrismaService;
  let yorkie: YorkieService;
  let seeder: SampleSeedService;

  beforeAll(async () => {
    setIntegrationEnvDefaults();
    process.env.YORKIE_RPC_ADDR ??= 'http://localhost:8080';
    prisma = new PrismaService();
    await prisma.$connect();
    yorkie = new YorkieService({
      get: (key: string): string | undefined => process.env[key],
    } as unknown as ConfigService);
    seeder = new SampleSeedService(prisma, yorkie);
  });

  beforeEach(async () => {
    await clearDatabase(prisma);
  });

  afterAll(async () => {
    await clearDatabase(prisma);
    await prisma.$disconnect();
  });

  it('seeds one welcome note per workspace, with its markdown', async () => {
    const user = await createUserFactory(prisma, 'sample')();
    const workspace = await createWorkspace(prisma, user.id);

    await seeder.seedWelcome(workspace.id);
    await seeder.seedWelcome(workspace.id);

    const rows = await prisma.document.findMany({
      where: { workspaceId: workspace.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: 'note',
      authorID: null,
      sampleKey: SAMPLE_WELCOME_KEY,
      deletedAt: null,
    });

    const content = await yorkie.withDocument<
      ReturnType<typeof readNoteRoot>,
      NoteYorkieRoot
    >(rows[0].id, (doc) => readNoteRoot(doc.getRoot()), {
      docKeyPrefix: YORKIE_DOC_KEY_PREFIXES.note,
      syncMode: 'readonly',
    });
    expect(content.content).toBe(
      welcomeNoteMarkdown({ workspaceSlug: workspace.slug }),
    );
  });

  it('keeps ordinary documents out of the unique index', async () => {
    const user = await createUserFactory(prisma, 'sample')();
    const workspace = await createWorkspace(prisma, user.id);
    // Many null `sampleKey`s in one workspace: Postgres treats NULLs as
    // distinct, so the index never constrains what people create.
    await prisma.document.createMany({
      data: [1, 2, 3].map((n) => ({
        title: `Doc ${n}`,
        type: 'note',
        workspaceId: workspace.id,
        authorID: user.id,
      })),
    });

    await seeder.seedWelcome(workspace.id);

    expect(
      await prisma.document.count({ where: { workspaceId: workspace.id } }),
    ).toBe(4);
  });
});
