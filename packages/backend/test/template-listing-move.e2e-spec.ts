import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AppModule } from 'src/app.module';
import { PrismaService } from 'src/database/prisma.service';
import { loadWebhookConfig } from 'src/webhook/webhook-config';
import {
  WEBHOOK_CONFIG,
  WebhookEventService,
} from 'src/webhook/webhook-event.service';
import { YorkieService } from 'src/yorkie/yorkie.service';
import { YorkieAdminService } from 'src/yorkie/yorkie-admin.service';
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
 * A published document's `TemplateListing` carries a denormalized
 * `workspaceId` whose FK cascades on the workspace's delete. Moving the
 * document to another workspace must re-point that column in the move's
 * transaction; otherwise deleting the workspace the document already left
 * silently unpublishes it.
 *
 * Runs once with webhook events off (the default: a batch `$transaction` /
 * plain write) and once on (the interactive-transaction path that also
 * emits `document.moved`), since the two take different code paths.
 */
describeDb.each([
  { label: 'webhooks disabled', webhooks: false },
  { label: 'webhooks enabled', webhooks: true },
])(
  'TemplateListing follows its document across a move ($label)',
  ({ webhooks }) => {
    let app: INestApplication;
    let moduleRef: TestingModule;
    let prisma: PrismaService;
    let jwtService: JwtService;
    let createUser: ReturnType<typeof createUserFactory>;

    function authCookie(user: {
      id: number;
      username: string;
      email: string;
      photo: string | null;
    }) {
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
      return `wafflebase_session=${token}`;
    }

    beforeAll(async () => {
      setIntegrationEnvDefaults();
      setAuthEnvDefaults();

      const builder = Test.createTestingModule({ imports: [AppModule] })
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
        // Both entries pin the config, so an ambient
        // WAFFLEBASE_WEBHOOKS_ENABLED cannot flip the disabled run.
        .overrideProvider(WEBHOOK_CONFIG)
        .useValue(
          loadWebhookConfig({
            WAFFLEBASE_WEBHOOKS_ENABLED: webhooks ? 'true' : 'false',
          }),
        );
      moduleRef = await builder.compile();

      app = moduleRef.createNestApplication();
      app.use(cookieParser());
      applyGlobalBootstrap(app);
      await app.init();

      // Guard the matrix: the override must actually flip the write path.
      expect(moduleRef.get(WebhookEventService).enabled).toBe(webhooks);

      prisma = moduleRef.get(PrismaService);
      jwtService = moduleRef.get(JwtService);
      createUser = createUserFactory(
        prisma,
        webhooks ? 'tl-move-wh' : 'tl-move',
      );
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

    /** An owner of workspaces A and B, with a document published from A. */
    async function publishedInA() {
      const owner = await createUser();
      const a = await createWorkspace(prisma, owner.id, 'source');
      const b = await createWorkspace(prisma, owner.id, 'destination');
      const doc = await prisma.document.create({
        data: { title: 'Weekly notes', authorID: owner.id, workspaceId: a.id },
      });
      const listing = await prisma.templateListing.create({
        data: {
          documentId: doc.id,
          workspaceId: a.id,
          createdBy: owner.id,
          title: 'Weekly notes',
        },
      });
      return { owner, a, b, doc, listing };
    }

    /** Delete A through the real route, then the listing must still be B's. */
    async function expectListingSurvivesDeleteOf(
      owner: Awaited<ReturnType<typeof publishedInA>>['owner'],
      a: { id: string },
      b: { id: string },
      listingId: string,
      docId: string,
    ) {
      const moved = await prisma.templateListing.findUnique({
        where: { id: listingId },
      });
      expect(moved?.workspaceId).toBe(b.id);

      await request(app.getHttpServer())
        .delete(`/workspaces/${a.id}`)
        .set('Cookie', authCookie(owner))
        .expect(200);
      expect(
        await prisma.workspace.findUnique({ where: { id: a.id } }),
      ).toBeNull();

      const survivor = await prisma.templateListing.findUnique({
        where: { id: listingId },
      });
      expect(survivor).not.toBeNull();
      expect(survivor!.workspaceId).toBe(b.id);
      expect(survivor!.documentId).toBe(docId);
      const doc = await prisma.document.findUnique({ where: { id: docId } });
      expect(doc?.workspaceId).toBe(b.id);
    }

    it('keeps the listing after a bulk move and the source workspace delete', async () => {
      const { owner, a, b, doc, listing } = await publishedInA();

      await request(app.getHttpServer())
        .patch('/documents/move')
        .set('Cookie', authCookie(owner))
        .send({ ids: [doc.id], workspaceId: b.id })
        .expect(200);

      await expectListingSurvivesDeleteOf(owner, a, b, listing.id, doc.id);
    });

    it('keeps the listing after a single-document move and the source workspace delete', async () => {
      const { owner, a, b, doc, listing } = await publishedInA();

      await request(app.getHttpServer())
        .patch(`/documents/${doc.id}`)
        .set('Cookie', authCookie(owner))
        .send({ workspaceId: b.id })
        .expect(200);

      await expectListingSurvivesDeleteOf(owner, a, b, listing.id, doc.id);
    });

    it('leaves the listing alone on a rename (no workspace change)', async () => {
      const { owner, a, doc, listing } = await publishedInA();

      await request(app.getHttpServer())
        .patch(`/documents/${doc.id}`)
        .set('Cookie', authCookie(owner))
        .send({ title: 'Renamed' })
        .expect(200);

      const after = await prisma.templateListing.findUnique({
        where: { id: listing.id },
      });
      expect(after?.workspaceId).toBe(a.id);
    });
  },
);
