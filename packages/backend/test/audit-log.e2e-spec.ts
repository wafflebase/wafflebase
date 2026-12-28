import { INestApplication, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AppModule } from 'src/app.module';
import {
  AuditRetentionService,
  PURGE_BATCH,
} from 'src/audit/audit-retention.service';
import { AuditService } from 'src/audit/audit.service';
import { PrismaService } from 'src/database/prisma.service';
import { FileService } from 'src/file/file.service';
import { UserService } from 'src/user/user.service';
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

type Person = { id: number; username: string; email: string };
type Event = {
  action: string;
  actor: { id: number; name: string | null; email: string | null } | null;
  via: { type: string; name: string | null } | null;
  target: { type: string; id: string | null; name: string | null };
  ownerName: string | null;
  metadata: Record<string, unknown> | null;
};

/**
 * The audit log over the real routes and a real database: what each write
 * records, who may read it, and what is left once an account is gone.
 */
describeDb('Audit log', () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let jwt: JwtService;
  let createUser: ReturnType<typeof createUserFactory>;
  let ada: Person;
  let bob: Person;
  let ws: string;

  const cookie = (user: Person) =>
    `wafflebase_session=${jwt.sign(
      {
        tokenType: 'access',
        sub: user.id,
        username: user.username,
        email: user.email,
        photo: null,
      },
      { secret: process.env.JWT_SECRET!, expiresIn: '1h' },
    )}`;

  function call(
    user: Person,
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    body?: object,
  ) {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Cookie', cookie(user));
    return body ? req.send(body) : req;
  }

  async function events(
    query = '',
    workspaceId = ws,
    user = ada,
  ): Promise<Event[]> {
    const res = await call(
      user,
      'get',
      `/workspaces/${workspaceId}/audit-log${query}`,
    ).expect(200);
    return (res.body as { events: Event[] }).events;
  }

  const newDocument = (title: string, over: object = {}) =>
    prisma.document.create({
      data: { title, type: 'doc', workspaceId: ws, authorID: ada.id, ...over },
    });

  beforeAll(async () => {
    setIntegrationEnvDefaults();
    setAuthEnvDefaults();
    process.env.WAFFLEBASE_WEBHOOKS_ENABLED = 'false';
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
      .overrideProvider(FileService)
      .useValue({
        onModuleInit: () => Promise.resolve(),
        delete: () => Promise.resolve(),
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    applyGlobalBootstrap(app);
    await app.init();
    prisma = moduleRef.get(PrismaService);
    jwt = moduleRef.get(JwtService);
    createUser = createUserFactory(prisma, 'audit');
  });

  async function reset() {
    await prisma.webhook.deleteMany();
    await prisma.folder.deleteMany();
    await clearDatabase(prisma);
  }

  beforeEach(async () => {
    await reset();
    ada = await createUser();
    bob = await createUser();
    ws = (await createWorkspace(prisma, ada.id)).id;
    await prisma.workspaceMember.create({
      data: { workspaceId: ws, userId: bob.id, role: 'member' },
    });
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await reset();
    await app.close();
    await moduleRef.close();
  });

  it('records a share link, a key and an invite without their secrets', async () => {
    const doc = await newDocument('Plan');
    const link = await call(ada, 'post', `/documents/${doc.id}/share-links`, {
      role: 'editor',
      expiration: '1h',
    }).expect(201);
    await call(ada, 'delete', `/share-links/${link.body.id}`).expect(200);
    const key = await call(bob, 'post', `/workspaces/${ws}/api-keys`, {
      name: 'CI',
    }).expect(201);
    await call(
      ada,
      'delete',
      `/workspaces/${ws}/api-keys/${key.body.id}`,
    ).expect(200);
    const invite = await call(ada, 'post', `/workspaces/${ws}/invites`, {
      role: 'owner',
      expiration: '7d',
    }).expect(201);
    const cyd = await createUser();
    await call(cyd, 'post', `/invites/${invite.body.token}/accept`).expect(201);
    await call(
      ada,
      'delete',
      `/workspaces/${ws}/invites/${invite.body.id}`,
    ).expect(200);

    const log = await events();
    expect(log.map((e) => e.action).sort()).toEqual([
      'api_key.created',
      'api_key.revoked',
      'invite.accepted',
      'invite.created',
      'invite.revoked',
      'member.joined',
      'share_link.created',
      'share_link.revoked',
    ]);
    const created = log.find((e) => e.action === 'share_link.created')!;
    expect(created).toMatchObject({
      actor: { id: ada.id, name: ada.username, email: ada.email },
      via: { type: 'session', name: null },
      target: { type: 'share_link', id: link.body.id, name: 'Plan' },
      metadata: { role: 'editor', expiresAt: expect.any(String) },
    });
    // An owner revoking somebody else's key: both are named.
    expect(log.find((e) => e.action === 'api_key.revoked')).toMatchObject({
      actor: { id: ada.id },
      ownerName: bob.username,
    });

    const stored = JSON.stringify(await prisma.auditLog.findMany());
    for (const secret of [link.body.token, key.body.key, invite.body.token]) {
      expect(typeof secret).toBe('string');
      expect(stored).not.toContain(secret);
    }
  });

  it('records an /api/v1 write under the key it came through', async () => {
    const doc = await newDocument('Plan');
    const key = await call(ada, 'post', `/workspaces/${ws}/api-keys`, {
      name: 'CI',
    }).expect(201);
    await request(app.getHttpServer())
      .delete(`/api/v1/workspaces/${ws}/documents/${doc.id}`)
      .set('Authorization', `Bearer ${key.body.key}`)
      .expect(200);
    const [trashed] = await events('?action=document.trashed');
    expect(trashed).toMatchObject({
      actor: { id: ada.id },
      via: { type: 'api_key', name: `CI (${key.body.prefix}…)` },
      target: { id: doc.id, name: 'Plan' },
    });
  });

  it('names each document of a bulk operation, and counts a folder', async () => {
    const folder = await prisma.folder.create({
      data: { name: 'Legal', workspaceId: ws, authorID: ada.id },
    });
    const sub = await prisma.folder.create({
      data: {
        name: 'Old',
        workspaceId: ws,
        authorID: ada.id,
        parentId: folder.id,
      },
    });
    const a = await newDocument('A', { folderId: folder.id });
    const b = await newDocument('B', { folderId: sub.id });
    const ids = [a.id, b.id];

    const other = (await createWorkspace(prisma, ada.id, 'other')).id;
    await call(ada, 'patch', `/folders/${folder.id}`, {
      workspaceId: other,
    }).expect(200);
    const moved = { documents: 2, subfolders: 1 };
    expect(await events('?action=folder')).toEqual([
      expect.objectContaining({
        action: 'folder.moved',
        target: { type: 'folder', id: folder.id, name: 'Legal' },
        metadata: { ...moved, toWorkspaceId: other },
      }),
    ]);
    expect(await events('', other)).toEqual([
      expect.objectContaining({
        action: 'folder.moved',
        metadata: { ...moved, fromWorkspaceId: ws },
      }),
    ]);

    await call(ada, 'patch', '/documents/move', {
      ids,
      workspaceId: ws,
    }).expect(200);
    await call(ada, 'delete', `/folders/${folder.id}`).expect(200);
    await call(ada, 'post', '/documents/delete', { ids }).expect(201);
    await call(ada, 'post', `/documents/${a.id}/restore`).expect(201);
    await call(ada, 'post', '/documents/delete', {
      ids: [b.id],
      permanent: true,
    }).expect(201);

    const titles = async (action: string, id = ws) =>
      (await events(`?action=${action}`, id)).map((e) => e.target.name).sort();
    expect(await titles('document.moved')).toEqual(['A', 'B']);
    expect(await titles('document.moved', other)).toEqual(['A', 'B']);
    expect(await titles('folder.deleted', other)).toEqual(['Legal']);
    expect(await titles('document.trashed')).toEqual(['A', 'B']);
    expect(await titles('document.restored')).toEqual(['A']);
    expect(await titles('document.deleted')).toEqual(['B']);
  });

  it('records members and settings', async () => {
    await call(bob, 'post', `/workspaces/${ws}/api-keys`, { name: 'Bob CI' });
    await call(ada, 'patch', `/workspaces/${ws}`, {
      name: 'Renamed',
      chatEnabled: false,
    }).expect(200);
    // Saying it again changes nothing.
    await call(ada, 'patch', `/workspaces/${ws}`, { name: 'Renamed' });
    await call(ada, 'delete', `/workspaces/${ws}/members/${bob.id}`).expect(
      200,
    );
    const log = await events();
    expect(log.map((e) => e.action).sort()).toEqual([
      'api_key.created',
      'api_key.revoked',
      'member.removed',
      'workspace.renamed',
      'workspace.settings_changed',
    ]);
    expect(
      log.find((e) => e.action === 'workspace.settings_changed')?.metadata,
    ).toEqual({ changes: { chatEnabled: { from: true, to: false } } });
    expect(log.find((e) => e.action === 'member.removed')).toMatchObject({
      target: { type: 'user', id: String(bob.id), name: bob.username },
      metadata: { role: 'member', email: bob.email },
    });
  });

  it('records a claimed workspace as a role change or a join', async () => {
    await prisma.workspaceClaim.create({
      data: { githubId: '42', workspaceId: ws },
    });
    await moduleRef
      .get(UserService, { strict: false })
      .claimGithubWorkspaces(bob.id, '42');
    expect(await events()).toEqual([
      expect.objectContaining({
        action: 'member.role_changed',
        metadata: expect.objectContaining({ from: 'member', to: 'owner' }),
      }),
    ]);
  });

  it('finishes the change and logs loudly when the row cannot be written', async () => {
    const doc = await newDocument('Plan');
    const errors = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const audit = moduleRef.get(AuditService, { strict: false });
    jest
      .spyOn(audit as unknown as { write: () => Promise<void> }, 'write')
      .mockRejectedValue(new Error('disk full'));
    await call(ada, 'post', `/documents/${doc.id}/share-links`, {
      role: 'viewer',
    }).expect(201);
    expect(errors.mock.calls.map(([m]) => String(m)).join()).toContain(
      'share_link.created',
    );
    // In a transaction the change goes with the row instead.
    await call(ada, 'delete', `/documents/${doc.id}`).expect(500);
    expect(
      (await prisma.document.findUnique({ where: { id: doc.id } }))?.deletedAt,
    ).toBeNull();
  });

  it('is for owners, as the other owner-only settings are', async () => {
    const eve = await createUser();
    for (const path of ['audit-log', 'audit-log/actors', 'audit-log/export']) {
      const at = `/workspaces/${ws}/${path}`;
      const invites = await call(bob, 'get', `/workspaces/${ws}/invites`);
      const member = await call(bob, 'get', at);
      expect([member.status, member.body]).toEqual([
        invites.status,
        invites.body,
      ]);
      await call(eve, 'get', at).expect(403);
      await request(app.getHttpServer()).get(at).expect(401);
      await call(ada, 'get', `/workspaces/nope/${path}`).expect(404);
    }
    // A key is not a person: a leaked one must not list the people here.
    const key = await call(ada, 'post', `/workspaces/${ws}/api-keys`, {
      name: 'CI',
    });
    await request(app.getHttpServer())
      .get(`/workspaces/${ws}/audit-log`)
      .set('Authorization', `Bearer ${key.body.key}`)
      .expect(401);
  });

  it('shows server-wide events to server admins only', async () => {
    const other = (await createWorkspace(prisma, ada.id, 'other')).id;
    await call(ada, 'delete', `/workspaces/${other}`).expect(200);
    await call(ada, 'patch', `/workspaces/${ws}`, { name: 'Mine' });
    await call(ada, 'get', '/admin/audit-log').expect(403);

    process.env.WAFFLEBASE_ADMIN_IDS = String(bob.id);
    try {
      const res = await call(bob, 'get', '/admin/audit-log').expect(200);
      expect((res.body as { events: Event[] }).events).toEqual([
        expect.objectContaining({
          action: 'workspace.deleted',
          target: { type: 'workspace', id: other, name: 'other' },
        }),
      ]);
      await call(bob, 'get', '/admin/audit-log/export').expect(200);
    } finally {
      delete process.env.WAFFLEBASE_ADMIN_IDS;
    }
  });

  describe('reading', () => {
    /** `n` rows sharing two instants, so pages split inside one. */
    async function seed(n: number, over: object = {}) {
      await prisma.auditLog.createMany({
        data: Array.from({ length: n }, (_, i) => ({
          workspaceId: ws,
          action: 'document.trashed',
          actorUserId: i % 2 ? ada.id : bob.id,
          targetType: 'document',
          targetId: `d${i}`,
          targetName: `=cmd ${i}`,
          createdAt: new Date(Date.UTC(2026, 0, 1 + (i % 2))),
          ...over,
        })),
      });
    }

    it('pages through ties without skipping or repeating', async () => {
      await seed(25);
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const res = await call(
          ada,
          'get',
          `/workspaces/${ws}/audit-log?limit=4${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        ).expect(200);
        const page = res.body as { events: Event[]; nextCursor: string | null };
        seen.push(...page.events.map((e) => e.target.id!));
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen).toHaveLength(25);
      expect(new Set(seen).size).toBe(25);
      await call(ada, 'get', `/workspaces/${ws}/audit-log?cursor=junk`).expect(
        400,
      );
    });

    it('filters by action, actor and date, and lists who acted', async () => {
      await seed(10);
      expect(await events('?action=document')).toHaveLength(10);
      expect(await events('?action=invite')).toHaveLength(0);
      expect(await events('?action=from.the_future')).toHaveLength(0);
      expect(await events(`?actorId=${bob.id}`)).toHaveLength(5);
      // `to` is exclusive: the second day starts at that instant.
      const day2 = '2026-01-02T00:00:00.000Z';
      expect(await events(`?to=${day2}`)).toHaveLength(5);
      expect(await events(`?from=${day2}`)).toHaveLength(5);
      await call(ada, 'get', `/workspaces/${ws}/audit-log?from=soon`).expect(
        400,
      );
      const actors = await call(
        ada,
        'get',
        `/workspaces/${ws}/audit-log/actors`,
      ).expect(200);
      expect(actors.body).toEqual(
        [ada, bob].map((u) => ({
          id: u.id,
          name: u.username,
          email: u.email,
        })),
      );
    });

    it('exports every matching row, across batches, with formulas defused', async () => {
      await seed(2300);
      const res = await call(
        ada,
        'get',
        `/workspaces/${ws}/audit-log/export?actorId=${ada.id}`,
      ).expect(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.headers['content-disposition']).toMatch(
        /^attachment; filename="audit-log-/,
      );
      expect(res.headers['x-audit-log-truncated']).toBe('false');
      const lines = res.text.trimEnd().split('\r\n');
      expect(lines).toHaveLength(1150 + 1);
      expect(new Set(lines).size).toBe(lines.length);
      expect(lines[1]).toContain(",'=cmd ");
    });
  });

  it('purges past the retention, in batches, and nothing younger', async () => {
    const now = new Date();
    const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
    const row = (createdAt: Date) => ({
      workspaceId: ws,
      action: 'document.trashed',
      targetType: 'document',
      createdAt,
    });
    await prisma.auditLog.createMany({
      data: [
        ...Array.from({ length: PURGE_BATCH + 5 }, () => row(daysAgo(366))),
        row(daysAgo(364)),
      ],
    });
    const purged = await moduleRef
      .get(AuditRetentionService, { strict: false })
      .purge(now);
    expect(purged).toBe(PURGE_BATCH + 5);
    expect(await prisma.auditLog.count()).toBe(1);
  });

  it('forgets the name and email of a deleted account, keeping the rows', async () => {
    const bobs = (await createWorkspace(prisma, bob.id, `${bob.username}s`)).id;
    await call(bob, 'patch', `/workspaces/${bobs}`, {
      name: `${bob.username}'s place`,
    });
    const doc = await newDocument('Plan', { authorID: bob.id });
    await call(bob, 'post', `/documents/${doc.id}/share-links`, {
      role: 'viewer',
    }).expect(201);
    const audit = moduleRef.get(AuditService, { strict: false });
    // What the account work will record: once before Bob was let in, once
    // about him, and once about somebody else.
    for (const email of [bob.email.toUpperCase(), 'other@example.com']) {
      await audit.record({
        action: 'signup.refused',
        actorUserId: null,
        workspaceId: null,
        targetType: 'user',
        targetId: null,
        targetName: email,
        metadata: { email, reason: 'domain' },
      });
    }
    await audit.record({
      action: 'account.suspended',
      actorUserId: ada.id,
      workspaceId: null,
      targetType: 'user',
      targetId: bob.id,
      targetName: bob.username,
      metadata: { email: bob.email, reason: 'left' },
    });

    await call(bob, 'delete', '/users/me', {
      confirmation: bob.email,
    }).expect(204);

    const rows = await prisma.auditLog.findMany();
    const stored = JSON.stringify(rows).toLowerCase();
    expect(stored).not.toContain(bob.username.toLowerCase());
    expect(stored).not.toContain(bob.email.toLowerCase());
    expect(stored).toContain('other@example.com');
    expect(rows.map((r) => r.action).sort()).toEqual([
      'account.suspended',
      'member.left',
      'share_link.created',
      'signup.refused',
      'signup.refused',
      'workspace.deleted',
      'workspace.renamed',
    ]);
    // Still attributable to one and the same person, just not named.
    expect(await events(`?actorId=${bob.id}`)).toHaveLength(2);
    expect(
      rows.find((r) => r.action === 'account.suspended')?.metadata,
    ).toEqual({ reason: 'left' });
  });
});
