import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { sha256Hex } from '../oauth/oauth-crypto';
import { DocsRenderError, rendererBusy } from './docs-render.errors';
import {
  PDF_LINK_TTL_MS,
  PDF_LINK_USES,
  PdfExportLinkService,
} from './pdf-export-link.service';
import { PdfExportController } from './pdf-export.controller';
import { PdfExportService } from './pdf-export.service';

type Link = {
  tokenHash: string;
  documentId: string;
  userId: number;
  expiresAt: Date;
  usesLeft: number;
};

const DOC = {
  id: 'doc-1',
  title: '정보공개 청구서 (1/2)',
  type: 'doc',
  workspaceId: 'ws-1',
};

/** The rows the service reads, in memory. */
function database() {
  const links = new Map<string, Link>();
  const state = {
    links,
    document: { ...DOC, deletedAt: null as Date | null },
    user: {
      authProvider: 'github',
      email: 'ada@example.com',
      disabledAt: null as Date | null,
    },
    member: true,
  };
  const pdfExportLink = {
    create: ({ data }: { data: Link }) => {
      links.set(data.tokenHash, { ...data });
      return Promise.resolve(data);
    },
    findUnique: ({ where }: { where: { tokenHash: string } }) => {
      const link = links.get(where.tokenHash);
      return Promise.resolve(
        link ? { ...link, user: state.user, document: state.document } : null,
      );
    },
    updateMany: ({
      where,
      data,
    }: {
      where: { tokenHash: string; usesLeft?: { gt?: number; lt?: number } };
      data: { usesLeft: { decrement?: number; increment?: number } };
    }) => {
      const link = links.get(where.tokenHash);
      const { gt = -Infinity, lt = Infinity } = where.usesLeft ?? {};
      if (!link || link.usesLeft <= gt || link.usesLeft >= lt) {
        return Promise.resolve({ count: 0 });
      }
      link.usesLeft +=
        (data.usesLeft.increment ?? 0) - (data.usesLeft.decrement ?? 0);
      return Promise.resolve({ count: 1 });
    },
    deleteMany: jest.fn(() => Promise.resolve({ count: 0 })),
  };
  const prisma = {
    pdfExportLink,
    workspaceMember: {
      findUnique: () => Promise.resolve(state.member ? { userId: 1 } : null),
    },
    $transaction: (run: (tx: unknown) => unknown) => run(prisma),
  };
  return { state, prisma };
}

describe('PDF export links', () => {
  let app: INestApplication;
  let db: ReturnType<typeof database>;
  let links: PdfExportLinkService;
  const audit = {
    record: jest.fn<Promise<void>, [entry: unknown, tx?: unknown]>(),
  };
  const render = jest.fn();
  const logged: string[] = [];
  const log = (...parts: unknown[]) => void logged.push(parts.join(' '));

  beforeEach(async () => {
    jest.resetAllMocks();
    logged.length = 0;
    render.mockResolvedValue({
      bytes: new Uint8Array(Buffer.from('%PDF-1.7')),
    });
    process.env.PUBLIC_API_URL = 'https://api.example.com/backend';
    db = database();
    const moduleRef = await Test.createTestingModule({
      controllers: [PdfExportController],
      providers: [
        PdfExportLinkService,
        { provide: PrismaService, useValue: db.prisma },
        { provide: AuditService, useValue: audit },
        { provide: PdfExportService, useValue: { render } },
      ],
    })
      .setLogger({ log, warn: log, error: log })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    links = moduleRef.get(PdfExportLinkService);
  });
  afterEach(async () => {
    delete process.env.PUBLIC_API_URL;
    await app.close();
  });

  const create = async () => {
    const { url } = await links.create(DOC, 1);
    return new URL(url).pathname.replace('/backend', '');
  };
  const open = (path: string) => request(app.getHttpServer()).get(path);
  const left = () => [...db.state.links.values()][0].usesLeft;

  async function expectNotFound(path: string) {
    const res = await open(path).expect(404);
    const unknown = await open(`/exports/pdf/${'A'.repeat(43)}`).expect(404);
    expect(res.text).toBe(unknown.text);
    expect(res.headers['content-type']).toBe(unknown.headers['content-type']);
    expect(res.headers['content-disposition']).toBeUndefined();
  }

  it('stores only the hash, and records who made the link', async () => {
    const before = Date.now();
    const { url, expiresAt } = await links.create(DOC, 1);
    expect(url).toMatch(
      /^https:\/\/api\.example\.com\/backend\/exports\/pdf\/[\w-]{43}$/,
    );
    const token = url.split('/').pop()!;
    expect(expiresAt.getTime() - before).toBeGreaterThanOrEqual(
      PDF_LINK_TTL_MS,
    );
    const [row] = db.state.links.values();
    expect(row).toMatchObject({
      tokenHash: sha256Hex(token),
      documentId: DOC.id,
      userId: 1,
      usesLeft: PDF_LINK_USES,
    });
    expect(JSON.stringify(row)).not.toContain(token);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'pdf_link.created',
        actorUserId: 1,
        workspaceId: DOC.workspaceId,
        targetId: DOC.id,
      }),
      db.prisma,
    );
    const recorded = JSON.stringify(audit.record.mock.calls[0][0]);
    expect(recorded).not.toContain(token);
    expect(recorded).not.toContain(sha256Hex(token));
  });

  it('downloads the document as it is now, with headers that keep it private', async () => {
    const res = await open(await create())
      .buffer(true)
      .parse((stream, done) => {
        const chunks: Buffer[] = [];
        stream.on('data', (c: Buffer) => chunks.push(c));
        stream.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect((res.body as Buffer).toString()).toBe('%PDF-1.7');
    expect(render).toHaveBeenCalledWith({
      id: DOC.id,
      title: DOC.title,
      workspaceId: DOC.workspaceId,
    });
    expect(res.headers).toMatchObject({
      'content-type': 'application/pdf',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex',
      'x-content-type-options': 'nosniff',
    });
    const name = encodeURIComponent('정보공개 청구서 ');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="document.pdf"; filename*=UTF-8''${name}%281%202%29.pdf`,
    );
  });

  it('works a fixed number of times', async () => {
    const path = await create();
    for (let i = 0; i < PDF_LINK_USES; i++) await open(path).expect(200);
    await expectNotFound(path);
    expect(render).toHaveBeenCalledTimes(PDF_LINK_USES);
  });

  it('never gives back more uses than a link starts with', async () => {
    const token = (await create()).split('/').pop()!;
    await links.giveBack(token);
    expect(left()).toBe(PDF_LINK_USES);
  });

  it('looks nothing up for what is not a token', async () => {
    const lookup = jest.spyOn(db.prisma.pdfExportLink, 'findUnique');
    await open('/exports/pdf/short').expect(404);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('answers HEAD without rendering or spending a use', async () => {
    const path = await create();
    const res = await request(app.getHttpServer()).head(path).expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    await request(app.getHttpServer())
      .head(`/exports/pdf/${'A'.repeat(43)}`)
      .expect(404);
    expect(render).not.toHaveBeenCalled();
    expect(left()).toBe(PDF_LINK_USES);
  });

  it.each<[string, (s: ReturnType<typeof database>['state']) => void]>([
    [
      'an expired link',
      (s) => {
        [...s.links.values()][0].expiresAt = new Date(Date.now() - 1);
      },
    ],
    ['a maker who left the workspace', (s) => (s.member = false)],
    ['a suspended maker', (s) => (s.user.disabledAt = new Date())],
    [
      'a review account that has ended',
      (s) => (s.user.authProvider = 'review'),
    ],
    ['a document in the trash', (s) => (s.document.deletedAt = new Date())],
    ['a document of another type', (s) => (s.document.type = 'sheet')],
  ])('gives the same 404 for %s', async (_label, change) => {
    const path = await create();
    change(db.state);
    await expectNotFound(path);
    expect(render).not.toHaveBeenCalled();
    expect(left()).toBe(PDF_LINK_USES);
  });

  it('answers 503 when the renderer is busy, and gives the use back', async () => {
    const path = await create();
    render.mockRejectedValueOnce(rendererBusy());
    const res = await open(path).expect(503);
    expect(res.headers['retry-after']).toBe('5');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(left()).toBe(PDF_LINK_USES);
  });

  it('says only that it failed, and keeps token and text out of the log', async () => {
    const path = await create();
    const token = path.split('/').pop()!;
    render.mockRejectedValueOnce(new Error('홍길동 cannot be drawn'));
    const failed = await open(path).expect(500);
    expect(failed.text).toContain('could not be made');
    expect(failed.text).not.toContain('홍길동');
    expect(left()).toBe(PDF_LINK_USES - 1);
    render.mockRejectedValueOnce(new DocsRenderError('RENDER_TIMEOUT', 'slow'));
    await open(path).expect(500);
    const all = logged.join('\n');
    expect(all).toContain('document=doc-1 RENDER_TIMEOUT');
    expect(all).not.toContain(token);
    expect(all).not.toContain(sha256Hex(token));
    expect(all).not.toContain('홍길동');
  });

  it('prunes what has expired', async () => {
    const now = new Date('2026-12-31T12:00:00Z');
    await links.prune(now);
    expect(db.prisma.pdfExportLink.deleteMany).toHaveBeenCalledWith({
      where: { expiresAt: { lt: now } },
    });
  });
});
