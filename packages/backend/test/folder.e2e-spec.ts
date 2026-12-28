import { INestApplication } from '@nestjs/common';
import { AuditService } from 'src/audit/audit.service';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { AppModule } from 'src/app.module';
import { PrismaService } from 'src/database/prisma.service';
import { YorkieService } from 'src/yorkie/yorkie.service';
import { YorkieAdminService } from 'src/yorkie/yorkie-admin.service';
import { DocumentService } from 'src/document/document.service';
import { FolderService } from 'src/folder/folder.service';
import { loadWebhookConfig } from 'src/webhook/webhook-config';
import { WebhookEventService } from 'src/webhook/webhook-event.service';
import {
  applyGlobalBootstrap,
  describeDb,
  clearDatabase,
  createUserFactory,
  createWorkspace,
  setIntegrationEnvDefaults,
  setAuthEnvDefaults,
} from './helpers/integration-helpers';

describeDb('FolderService integration (Prisma-backed)', () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let folderService: FolderService;
  let documentService: DocumentService;
  let jwtService: JwtService;
  let createUser: ReturnType<typeof createUserFactory>;

  let userId: number;
  let workspaceId: string;
  let user: {
    id: number;
    username: string;
    email: string;
    photo: string | null;
  };

  function authCookie(u: {
    id: number;
    username: string;
    email: string;
    photo: string | null;
  }) {
    const token = jwtService.sign(
      {
        tokenType: 'access',
        sub: u.id,
        username: u.username,
        email: u.email,
        photo: u.photo,
      },
      {
        secret: process.env.JWT_SECRET!,
        expiresIn: '1h',
      },
    );

    return `wafflebase_session=${token}`;
  }

  beforeAll(async () => {
    setIntegrationEnvDefaults();
    setAuthEnvDefaults();

    const yorkieStub = {
      onModuleInit: () => Promise.resolve(),
      onModuleDestroy: () => Promise.resolve(),
      withDocument: () => Promise.resolve(null),
    };

    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(YorkieService)
      .useValue(yorkieStub)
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
    folderService = moduleRef.get(FolderService);
    documentService = moduleRef.get(DocumentService, { strict: false });
    jwtService = moduleRef.get(JwtService);
    createUser = createUserFactory(prisma, 'folder');
    await prisma.$connect();
  });

  beforeEach(async () => {
    await clearDatabase(prisma);

    user = await createUser();
    const workspace = await createWorkspace(prisma, user.id);
    userId = user.id;
    workspaceId = workspace.id;
  });

  afterAll(async () => {
    await clearDatabase(prisma);
    await app.close();
    await moduleRef.close();
  });

  it('rejects moving a folder into its own descendant', async () => {
    const a = await folderService.create({
      name: 'A',
      workspaceId,
      parentId: null,
      authorID: userId,
    });
    const b = await folderService.create({
      name: 'B',
      workspaceId,
      parentId: a.id,
      authorID: userId,
    });
    await expect(folderService.assertNoCycle(a.id, b.id)).rejects.toThrow();
  });

  it('deleting a parent folder returns its documents to the workspace root', async () => {
    const f = await folderService.create({
      name: 'F',
      workspaceId,
      parentId: null,
      authorID: userId,
    });
    const doc = await prisma.document.create({
      data: { title: 'D', workspaceId, authorID: userId, folderId: f.id },
    });
    await folderService.delete(f);
    const after = await prisma.document.findUnique({ where: { id: doc.id } });
    expect(after?.folderId).toBeNull();
  });

  it('cascade-deletes descendant folders', async () => {
    const a = await folderService.create({
      name: 'A',
      workspaceId,
      parentId: null,
      authorID: userId,
    });
    const b = await folderService.create({
      name: 'B',
      workspaceId,
      parentId: a.id,
      authorID: userId,
    });
    await folderService.delete(a);
    expect(await prisma.folder.findUnique({ where: { id: b.id } })).toBeNull();
  });

  it('POST creates a folder and GET lists it', async () => {
    const created = await request(app.getHttpServer())
      .post(`/workspaces/${workspaceId}/folders`)
      .set('Cookie', authCookie(user))
      .send({ name: 'Reports' })
      .expect(201);
    const list = await request(app.getHttpServer())
      .get(`/workspaces/${workspaceId}/folders`)
      .set('Cookie', authCookie(user))
      .expect(200);
    expect(list.body.map((f: any) => f.id)).toContain(created.body.id);
  });

  it('PATCH rejects a cycle-forming move with 400', async () => {
    const a = await request(app.getHttpServer())
      .post(`/workspaces/${workspaceId}/folders`)
      .set('Cookie', authCookie(user))
      .send({ name: 'A' });
    const b = await request(app.getHttpServer())
      .post(`/workspaces/${workspaceId}/folders`)
      .set('Cookie', authCookie(user))
      .send({ name: 'B', parentId: a.body.id });
    await request(app.getHttpServer())
      .patch(`/folders/${a.body.id}`)
      .set('Cookie', authCookie(user))
      .send({ parentId: b.body.id })
      .expect(400);
  });

  it('moves a document into a folder and lists it under that folder only', async () => {
    const folder = await request(app.getHttpServer())
      .post(`/workspaces/${workspaceId}/folders`)
      .set('Cookie', authCookie(user))
      .send({ name: 'F' });
    const doc = await prisma.document.create({
      data: { title: 'D', workspaceId, authorID: user.id },
    });
    await request(app.getHttpServer())
      .patch(`/documents/${doc.id}`)
      .set('Cookie', authCookie(user))
      .send({ folderId: folder.body.id })
      .expect(200);

    const inFolder = await request(app.getHttpServer())
      .get(`/workspaces/${workspaceId}/documents?folderId=${folder.body.id}`)
      .set('Cookie', authCookie(user))
      .expect(200);
    expect(inFolder.body.map((d: any) => d.id)).toContain(doc.id);

    const atRoot = await request(app.getHttpServer())
      .get(`/workspaces/${workspaceId}/documents`)
      .set('Cookie', authCookie(user))
      .expect(200);
    expect(atRoot.body.map((d: any) => d.id)).not.toContain(doc.id);
  });

  it('rejects moving a document into a folder from another workspace with 400', async () => {
    const otherWs = await createWorkspace(prisma, user.id);
    const otherFolder = await request(app.getHttpServer())
      .post(`/workspaces/${otherWs.id}/folders`)
      .set('Cookie', authCookie(user))
      .send({ name: 'X' });
    const doc = await prisma.document.create({
      data: { title: 'D2', workspaceId, authorID: user.id },
    });
    await request(app.getHttpServer())
      .patch(`/documents/${doc.id}`)
      .set('Cookie', authCookie(user))
      .send({ folderId: otherFolder.body.id })
      .expect(400);
  });

  it('rejects folder deletion by a non-manager member with 403', async () => {
    const member = await createUser();
    await prisma.workspaceMember.create({
      data: { workspaceId, userId: member.id, role: 'member' },
    });
    const folder = await request(app.getHttpServer())
      .post(`/workspaces/${workspaceId}/folders`)
      .set('Cookie', authCookie(user)) // created by owner
      .send({ name: 'Owned' })
      .expect(201);
    await request(app.getHttpServer())
      .delete(`/folders/${folder.body.id}`)
      .set('Cookie', authCookie(member))
      .expect(403);
  });

  it('creates a document directly into a same-workspace folder', async () => {
    const folder = await request(app.getHttpServer())
      .post(`/workspaces/${workspaceId}/folders`)
      .set('Cookie', authCookie(user))
      .send({ name: 'F' });
    const created = await request(app.getHttpServer())
      .post(`/workspaces/${workspaceId}/documents`)
      .set('Cookie', authCookie(user))
      .send({ title: 'D', folderId: folder.body.id })
      .expect(201);
    const inFolder = await request(app.getHttpServer())
      .get(`/workspaces/${workspaceId}/documents?folderId=${folder.body.id}`)
      .set('Cookie', authCookie(user))
      .expect(200);
    expect(inFolder.body.map((d: any) => d.id)).toContain(created.body.id);
  });

  it('rejects creating a document into a folder from another workspace with 400', async () => {
    const otherWs = await createWorkspace(prisma, user.id);
    const otherFolder = await request(app.getHttpServer())
      .post(`/workspaces/${otherWs.id}/folders`)
      .set('Cookie', authCookie(user))
      .send({ name: 'X' });
    await request(app.getHttpServer())
      .post(`/workspaces/${workspaceId}/documents`)
      .set('Cookie', authCookie(user))
      .send({ title: 'D2', folderId: otherFolder.body.id })
      .expect(400);
  });

  it('drops the folder when moving a document to another workspace', async () => {
    const folder = await request(app.getHttpServer())
      .post(`/workspaces/${workspaceId}/folders`)
      .set('Cookie', authCookie(user))
      .send({ name: 'F' });
    const doc = await prisma.document.create({
      data: {
        title: 'D',
        workspaceId,
        authorID: user.id,
        folderId: folder.body.id,
      },
    });
    const otherWs = await createWorkspace(prisma, user.id);
    // Move to another workspace WITHOUT a folderId: the old folder belongs to
    // the source workspace, so it must be dropped (folderId → null), not kept.
    await request(app.getHttpServer())
      .patch(`/documents/${doc.id}`)
      .set('Cookie', authCookie(user))
      .send({ workspaceId: otherWs.id })
      .expect(200);
    const after = await prisma.document.findUnique({ where: { id: doc.id } });
    expect(after?.workspaceId).toBe(otherWs.id);
    expect(after?.folderId).toBeNull();
  });

  it('moves a sample document into a workspace that has its own sample', async () => {
    const otherWs = await createWorkspace(prisma, user.id);
    const sample = { title: 'Welcome', type: 'note', sampleKey: 'welcome' };
    const doc = await prisma.document.create({
      data: { ...sample, workspaceId },
    });
    await prisma.document.create({
      data: { ...sample, workspaceId: otherWs.id },
    });
    await request(app.getHttpServer())
      .patch(`/documents/${doc.id}`)
      .set('Cookie', authCookie(user))
      .send({ workspaceId: otherWs.id })
      .expect(200);
    const after = await prisma.document.findUnique({ where: { id: doc.id } });
    expect(after).toMatchObject({ workspaceId: otherWs.id, sampleKey: null });
  });

  describe('moving a folder to another workspace', () => {
    let otherId: string;
    let member: typeof user;

    beforeEach(async () => {
      otherId = (await createWorkspace(prisma, user.id)).id;
      member = await createUser();
      for (const id of [workspaceId, otherId]) {
        await prisma.workspaceMember.create({
          data: { workspaceId: id, userId: member.id, role: 'member' },
        });
      }
    });

    const folder = (
      name: string,
      over: { parentId?: string; authorID?: number; workspaceId?: string } = {},
    ) =>
      prisma.folder.create({
        data: { name, workspaceId, authorID: userId, ...over },
      });
    const document = (
      title: string,
      over: Record<string, unknown> & { folderId: string },
    ) =>
      prisma.document.create({
        data: { title, workspaceId, authorID: userId, ...over },
      });
    const move = (id: string, body: object, as = user) =>
      request(app.getHttpServer())
        .patch(`/folders/${id}`)
        .set('Cookie', authCookie(as))
        .send(body);
    const docRow = (id: string) =>
      prisma.document.findUniqueOrThrow({ where: { id } });
    const folderRow = (id: string) =>
      prisma.folder.findUniqueOrThrow({ where: { id } });

    it('takes sub-folders and documents along and keeps the tree', async () => {
      const outer = await folder('Outer');
      const a = await folder('A', { parentId: outer.id });
      const b = await folder('B', { parentId: a.id });
      const sibling = await folder('Sibling', { parentId: outer.id });
      const inA = await document('in A', { folderId: a.id });
      const inB = await document('in B', { folderId: b.id });
      const stays = await document('stays', { folderId: sibling.id });

      // No parentId: the target's root, not the old parent.
      const res = await move(a.id, { workspaceId: otherId }).expect(200);
      expect(res.body).toMatchObject({ workspaceId: otherId, parentId: null });

      expect(await folderRow(b.id)).toMatchObject({
        workspaceId: otherId,
        parentId: a.id,
      });
      expect(await docRow(inA.id)).toMatchObject({
        workspaceId: otherId,
        folderId: a.id,
        updatedAt: inA.updatedAt,
      });
      expect(await docRow(inB.id)).toMatchObject({
        workspaceId: otherId,
        folderId: b.id,
      });
      expect((await folderRow(sibling.id)).workspaceId).toBe(workspaceId);
      expect((await docRow(stays.id)).workspaceId).toBe(workspaceId);
    });

    it('renames the folder in the same request', async () => {
      const a = await folder('A');
      await move(a.id, { workspaceId: otherId, name: 'B' }).expect(200);
      expect(await folderRow(a.id)).toMatchObject({
        workspaceId: otherId,
        name: 'B',
      });
    });

    it('reads a null workspace as none named', async () => {
      const a = await folder('A');
      await move(a.id, { workspaceId: null, name: 'B' }).expect(200);
      expect(await folderRow(a.id)).toMatchObject({ workspaceId, name: 'B' });
    });

    it('asks to try again when the subtree changed while it waited', async () => {
      const a = await folder('A');
      const sub = await folder('Sub', { parentId: a.id });
      let racing: Promise<unknown> = Promise.resolve();
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "Folder" WHERE "id" = ${sub.id} FOR UPDATE`;
        await tx.folder.update({
          where: { id: sub.id },
          data: { parentId: null },
        });
        racing = move(a.id, { workspaceId: otherId }).then((r) => r.status);
        await new Promise((r) => setTimeout(r, 300));
      });
      expect(await racing).toBe(409);
      expect((await folderRow(a.id)).workspaceId).toBe(workspaceId);
      expect((await folderRow(sub.id)).workspaceId).toBe(workspaceId);
    });

    it('files the folder under a folder of the target workspace', async () => {
      const a = await folder('A');
      const dest = await folder('Dest', { workspaceId: otherId });
      await move(a.id, { workspaceId: otherId, parentId: dest.id }).expect(200);
      expect((await folderRow(a.id)).parentId).toBe(dest.id);
    });

    it('refuses a parent outside the target workspace and moves nothing', async () => {
      const a = await folder('A');
      const local = await folder('Local');
      const doc = await document('D', { folderId: a.id });
      await move(a.id, { workspaceId: otherId, parentId: local.id }).expect(
        400,
      );
      expect((await folderRow(a.id)).workspaceId).toBe(workspaceId);
      expect((await docRow(doc.id)).workspaceId).toBe(workspaceId);
    });

    it('refuses a folder holding what the caller does not manage, moving nothing', async () => {
      const a = await folder('A', { authorID: member.id });
      const theirs = await folder('Theirs', { parentId: a.id });
      const mine = await document('mine', {
        folderId: a.id,
        authorID: member.id,
      });
      await document('not mine', { folderId: theirs.id });

      const res = await move(a.id, { workspaceId: otherId }, member).expect(
        403,
      );
      expect(res.body.message).toContain('1 document and 1 folder');
      expect((await folderRow(a.id)).workspaceId).toBe(workspaceId);
      expect((await docRow(mine.id)).workspaceId).toBe(workspaceId);

      // The owner manages everything in the workspace.
      await move(a.id, { workspaceId: otherId }).expect(200);
    });

    it('lets a member move a folder that is wholly theirs', async () => {
      const a = await folder('A', { authorID: member.id });
      const doc = await document('D', { folderId: a.id, authorID: member.id });
      await move(a.id, { workspaceId: otherId }, member).expect(200);
      expect((await docRow(doc.id)).workspaceId).toBe(otherId);
    });

    it('refuses a caller who is not in the target workspace', async () => {
      const outsider = await createWorkspace(prisma, member.id);
      const a = await folder('A');
      await move(a.id, { workspaceId: outsider.id }).expect(403);
      expect((await folderRow(a.id)).workspaceId).toBe(workspaceId);
    });

    it('leaves trashed documents in the source trash, outside any folder', async () => {
      const a = await folder('A', { authorID: member.id });
      // Somebody else's: it stays, so it does not block the move either.
      const trashed = await document('T', {
        folderId: a.id,
        deletedAt: new Date(),
      });
      await move(a.id, { workspaceId: otherId }, member).expect(200);
      expect(await docRow(trashed.id)).toMatchObject({
        workspaceId,
        folderId: null,
      });
    });

    // Each write passed its workspace check before the move, waits on the
    // move's lock, and must not land in a folder that has since left.
    it.each<[string, (folderId: string, docId: string) => Promise<unknown>]>([
      [
        'filing a document',
        (folderId, docId) =>
          documentService.updateDocument(
            {
              where: { id: docId },
              data: { folder: { connect: { id: folderId } } },
            },
            userId,
          ),
      ],
      [
        'a bulk move',
        (folderId, docId) =>
          documentService.moveDocuments(
            [{ id: docId, data: { folder: { connect: { id: folderId } } } }],
            userId,
          ),
      ],
      [
        'creating a document',
        (folderId) =>
          documentService.createDocument(
            {
              title: 'New',
              workspace: { connect: { id: workspaceId } },
              folder: { connect: { id: folderId } },
            },
            null,
          ),
      ],
      [
        'creating a sub-folder',
        (folderId) =>
          folderService.create({
            name: 'New',
            workspaceId,
            parentId: folderId,
            authorID: userId,
          }),
      ],
    ])('refuses %s that raced the move', async (_name, file) => {
      const a = await folder('A');
      const loose = await prisma.document.create({
        data: { title: 'loose', workspaceId, authorID: userId },
      });
      let racing: Promise<unknown> = Promise.resolve();
      await prisma.$transaction(async (tx) => {
        await tx.folder.update({
          where: { id: a.id },
          data: { workspaceId: otherId },
        });
        // `FOR UPDATE` as the move takes it: a plain update of a non-key
        // column would not make a foreign key wait.
        await tx.$queryRaw`SELECT 1 FROM "Folder" WHERE "id" = ${a.id} FOR UPDATE`;
        racing = file(a.id, loose.id).then(
          () => 'filed',
          (e: Error) => e.message,
        );
        await new Promise((r) => setTimeout(r, 300));
      });
      expect(await racing).toBe('Folder must belong to the same workspace');
      expect(await prisma.document.count({ where: { folderId: a.id } })).toBe(
        0,
      );
      expect(await prisma.folder.count({ where: { parentId: a.id } })).toBe(0);
    });

    // Same shape, for writes to the moved folder itself: the caller was
    // authorized in the workspace the folder is leaving.
    it.each<
      [string, (f: { id: string; workspaceId: string }) => Promise<unknown>]
    >([
      ['delete', (f) => folderService.delete(f, userId)],
      ['rename', (f) => folderService.update(f, { name: 'New' }, userId)],
      [
        'move elsewhere',
        (f) =>
          folderService.moveToWorkspace(f, {
            workspaceId: workspaceId,
            parentId: null,
            actor: { userId, role: 'owner' },
          }),
      ],
    ])('refuses a %s that raced the move', async (_name, write) => {
      const a = await folder('A');
      let racing: Promise<unknown> = Promise.resolve();
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "Folder" WHERE "id" = ${a.id} FOR UPDATE`;
        await tx.folder.update({
          where: { id: a.id },
          data: { workspaceId: otherId },
        });
        racing = write(a).then(
          () => 'written',
          (e: Error) => e.message,
        );
        await new Promise((r) => setTimeout(r, 300));
      });
      expect(await racing).toBe('Folder not found');
      expect(await folderRow(a.id)).toMatchObject({
        name: 'A',
        workspaceId: otherId,
      });
    });

    it('moves a sample document out of its sample slot', async () => {
      const a = await folder('A');
      const sample = { type: 'note', sampleKey: 'welcome' };
      const doc = await document('Welcome', { folderId: a.id, ...sample });
      await prisma.document.create({
        data: { title: 'Welcome', workspaceId: otherId, ...sample },
      });
      await move(a.id, { workspaceId: otherId }).expect(200);
      expect(await docRow(doc.id)).toMatchObject({
        workspaceId: otherId,
        sampleKey: null,
      });
    });

    it('tells each workspace its own side of the move', async () => {
      const parent = await folder('Parent');
      const a = await folder('A', { parentId: parent.id });
      const sub = await folder('Sub', { parentId: a.id });
      const doc = await document('D', { folderId: sub.id });
      const hook = (id: string) =>
        prisma.webhook.create({
          data: {
            workspaceId: id,
            createdBy: userId,
            name: 'hook',
            url: 'https://example.test/hook',
            secretEnc: 'unused',
          },
        });
      const source = await hook(workspaceId);
      const target = await hook(otherId);
      const service = new FolderService(
        prisma,
        new WebhookEventService(
          loadWebhookConfig({ WAFFLEBASE_WEBHOOKS_ENABLED: 'true' }),
          prisma,
        ),
        new AuditService(prisma),
      );
      await service.moveToWorkspace(a, {
        workspaceId: otherId,
        parentId: null,
        actor: { userId, role: 'owner' },
      });

      const sent = async (webhookId: string) => {
        const rows = await prisma.webhookDelivery.findMany({
          where: { webhookId },
        });
        return new Map(
          rows.map((r) => [
            r.eventType,
            (r.payload as { data: Record<string, any> }).data,
          ]),
        );
      };
      const left = await sent(source.id);
      expect([...left.keys()].sort()).toEqual([
        'document.moved',
        'folder.deleted',
      ]);
      expect(left.get('folder.deleted')?.folder.id).toBe(a.id);
      expect(left.get('document.moved')).toMatchObject({
        from_folder: { id: sub.id },
        to_folder: null,
      });
      const entered = await sent(target.id);
      expect([...entered.keys()].sort()).toEqual([
        'document.moved',
        'folder.created',
      ]);
      expect(entered.get('document.moved')).toMatchObject({
        document: { id: doc.id },
        from_folder: null,
        to_folder: { id: sub.id },
      });
    });

    it('treats the folder’s own workspace as a move within it', async () => {
      const a = await folder('A', { authorID: member.id });
      const dest = await folder('Dest');
      // Somebody else's document does not block a move nobody loses access to.
      await document('not mine', { folderId: a.id });
      await move(a.id, { workspaceId, parentId: dest.id }, member).expect(200);
      expect((await folderRow(a.id)).parentId).toBe(dest.id);
    });
  });
});
