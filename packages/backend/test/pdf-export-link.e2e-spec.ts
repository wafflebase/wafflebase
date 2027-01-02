import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { createBlock } from '@wafflebase/docs';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AppModule } from 'src/app.module';
import { PrismaService } from 'src/database/prisma.service';
import {
  PDF_LINK_USES,
  PdfExportLinkService,
} from 'src/docs-render/pdf-export-link.service';
import { DocsRenderer } from 'src/docs-render/docs-render.types';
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

/**
 * PDF download links over the real routes and a real database: the counting,
 * the live access check and the cascades. Layout has its own tests.
 */
describeDb('PDF export links', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let createUser: ReturnType<typeof createUserFactory>;
  let user: { id: number; username: string; email: string };
  let workspaceId: string;
  let documentId: string;
  const exportPdf = jest.fn();

  beforeAll(async () => {
    setIntegrationEnvDefaults();
    setAuthEnvDefaults();
    process.env.WAFFLEBASE_WEBHOOKS_ENABLED = 'false';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(YorkieService)
      .useValue({
        withDocument: () =>
          Promise.resolve({ blocks: [createBlock('paragraph')] }),
      })
      .overrideProvider(DocsRenderer)
      .useValue({ exportPdf })
      .compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    applyGlobalBootstrap(app);
    // Listen up front: supertest otherwise opens the server on the first request
    // and closes it when that one ends, resetting the others still in flight.
    await app.listen(0, '127.0.0.1');
    prisma = moduleRef.get(PrismaService);
    jwt = moduleRef.get(JwtService);
    createUser = createUserFactory(prisma, 'pdf-link');
  });

  afterAll(async () => {
    await clearDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    exportPdf.mockReset().mockResolvedValue({
      bytes: new Uint8Array(Buffer.from('%PDF-1.7')),
      pages: 1,
      problems: [],
    });
    await clearDatabase(prisma);
    user = await createUser();
    workspaceId = (await createWorkspace(prisma, user.id)).id;
    documentId = (
      await prisma.document.create({
        data: { title: '청구서', type: 'doc', workspaceId, authorID: user.id },
      })
    ).id;
  });

  const http = () => request(app.getHttpServer());

  async function createLink(): Promise<string> {
    const token = jwt.sign(
      {
        tokenType: 'access',
        sub: user.id,
        username: user.username,
        email: user.email,
        photo: null,
      },
      { secret: process.env.JWT_SECRET!, expiresIn: '1h' },
    );
    const res = await http()
      .post(
        `/api/v1/workspaces/${workspaceId}/documents/${documentId}/exports/pdf`,
      )
      .set('Cookie', `wafflebase_session=${token}`)
      .expect(201);
    expect(res.body).toMatchObject({
      pages: 1,
      expectedPages: null,
      missingRequired: [],
      personOnly: [],
      problems: [],
    });
    return new URL((res.body as { url: string }).url).pathname;
  }

  it('makes a link for a member that anyone can open, and records it', async () => {
    const path = await createLink();
    const res = await http().get(path).expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');

    const rows = await prisma.auditLog.findMany({
      where: { action: 'pdf_link.created' },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorUserId: user.id,
      workspaceId,
      targetId: documentId,
    });
    expect(JSON.stringify(rows)).not.toContain(path.split('/').pop());
  });

  it('never gives more downloads than a link has, even at once', async () => {
    const path = await createLink();
    const statuses = await Promise.all(
      Array.from({ length: PDF_LINK_USES * 2 }, () =>
        http()
          .get(path)
          .then((res) => res.status),
      ),
    );
    expect(statuses.filter((s) => s === 200)).toHaveLength(PDF_LINK_USES);
    expect(statuses.filter((s) => s === 404)).toHaveLength(PDF_LINK_USES);
  });

  it('stops when its maker leaves the workspace', async () => {
    const path = await createLink();
    await prisma.workspaceMember.deleteMany({ where: { userId: user.id } });
    await http().get(path).expect(404);
  });

  it('goes with its document, and once expired', async () => {
    await createLink();
    await prisma.document.delete({ where: { id: documentId } });
    expect(await prisma.pdfExportLink.count()).toBe(0);

    documentId = (
      await prisma.document.create({
        data: { title: 'b', type: 'doc', workspaceId },
      })
    ).id;
    const path = await createLink();
    await prisma.pdfExportLink.updateMany({ data: { expiresAt: new Date(0) } });
    await http().get(path).expect(404);
    await app.get(PdfExportLinkService).prune();
    expect(await prisma.pdfExportLink.count()).toBe(0);
  });
});
