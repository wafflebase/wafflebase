import {
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import type { Server } from 'http';
import * as request from 'supertest';
import { ApiV1TemplatesController } from './templates.controller';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { TemplateService } from '../../template/template.service';

const WS = 'ws-1';
const USER = 7;
const TEMPLATE = 'a3bb189e-8bf9-4888-9912-ace4e6543002';
const FOLDER = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

/**
 * Exercised over real HTTP so the global `ValidationPipe` (configured as in
 * `main.ts`) runs: the query and body DTOs are part of the contract.
 */
describe('ApiV1TemplatesController', () => {
  let app: INestApplication;
  const templateService = {
    browse: jest.fn(),
    use: jest.fn(),
    fillableIds: jest.fn(),
  };

  beforeAll(async () => {
    const allow = { canActivate: () => true };
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1000 }])],
      controllers: [ApiV1TemplatesController],
      providers: [{ provide: TemplateService, useValue: templateService }],
    })
      .overrideGuard(CombinedAuthGuard)
      .useValue({
        canActivate: (ctx: {
          switchToHttp: () => { getRequest: () => { user?: unknown } };
        }) => {
          ctx.switchToHttp().getRequest().user = { id: USER, isApiKey: true };
          return true;
        },
      })
      .overrideGuard(WorkspaceScopeGuard)
      .useValue(allow)
      .overrideGuard(ApiKeyWriteScopeGuard)
      .useValue(allow)
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    templateService.browse.mockReset();
    templateService.use.mockReset();
    templateService.fillableIds.mockReset();
    templateService.fillableIds.mockResolvedValue(new Set());
    templateService.browse.mockResolvedValue({ items: [], nextCursor: null });
  });

  const base = `/api/v1/workspaces/${WS}/templates`;
  const server = (): Server => app.getHttpServer() as Server;

  describe('GET (list)', () => {
    it("defaults to the workspace's own gallery, bound to the route's workspace", async () => {
      const page = {
        items: [{ id: TEMPLATE, title: 'Weekly report' }],
        nextCursor: null,
      };
      templateService.browse.mockResolvedValue(page);
      const res = await request(server()).get(base);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        items: [{ id: TEMPLATE, title: 'Weekly report', fillable: false }],
        nextCursor: null,
      });
      expect(templateService.browse).toHaveBeenCalledWith(
        expect.objectContaining({ scope: 'workspace', workspaceId: WS }),
        USER,
      );
    });

    it('marks the templates that start a fillable form', async () => {
      templateService.browse.mockResolvedValue({
        items: [{ id: TEMPLATE }, { id: 'other' }],
        nextCursor: null,
      });
      templateService.fillableIds.mockResolvedValue(new Set([TEMPLATE]));
      const res = await request(server()).get(base);
      expect(res.body).toMatchObject({
        items: [
          { id: TEMPLATE, fillable: true },
          { id: 'other', fillable: false },
        ],
      });
      expect(templateService.fillableIds).toHaveBeenCalledWith([
        TEMPLATE,
        'other',
      ]);
    });

    it('passes the public scope and the filters through', async () => {
      const res = await request(server()).get(base).query({
        scope: 'public',
        type: 'slides',
        locale: 'ko',
        q: 'pitch',
        sort: 'recent',
        limit: '5',
      });
      expect(res.status).toBe(200);
      expect(templateService.browse).toHaveBeenCalledWith(
        expect.objectContaining({
          scope: 'public',
          workspaceId: WS,
          type: 'slides',
          locale: 'ko',
          q: 'pitch',
          sort: 'recent',
          limit: 5,
        }),
        USER,
      );
    });

    it.each([
      ['an unknown scope', { scope: 'unlisted' }],
      ['an unknown locale', { locale: 'fr' }],
      ['a limit over 50', { limit: '51' }],
      ['a non-UUID cursor', { cursor: 'nope' }],
      // The workspace comes from the route; a query override would let a
      // caller browse another workspace's gallery under this one's guard.
      ['a workspaceId override', { workspaceId: 'other' }],
    ])('rejects %s', async (_label, query) => {
      const res = await request(server()).get(base).query(query);
      expect(res.status).toBe(400);
      expect(templateService.browse).not.toHaveBeenCalled();
    });
  });

  describe('POST :templateId/use', () => {
    it('creates the document in the route workspace and returns it', async () => {
      templateService.use.mockResolvedValue({
        id: 'doc-new',
        title: 'Weekly report',
        type: 'doc',
        workspaceId: WS,
        folderId: null,
      });
      const res = await request(server()).post(`${base}/${TEMPLATE}/use`);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        id: 'doc-new',
        type: 'doc',
        fillable: false,
      });
      expect(templateService.use).toHaveBeenCalledWith(
        TEMPLATE,
        USER,
        { workspaceId: WS, folderId: undefined },
        // The credential's workspace bounds what it may read
        // (TemplateService.use — credential workspace scope).
        { readerWorkspaceId: WS },
      );
    });

    it('files the copy into a folder when asked', async () => {
      templateService.use.mockResolvedValue({ id: 'doc-new', type: 'sheet' });
      const res = await request(server())
        .post(`${base}/${TEMPLATE}/use`)
        .send({ folderId: FOLDER });
      expect(res.status).toBe(201);
      expect(templateService.use).toHaveBeenCalledWith(
        TEMPLATE,
        USER,
        { workspaceId: WS, folderId: FOLDER },
        { readerWorkspaceId: WS },
      );
    });

    it.each([
      ['a non-UUID folderId', { folderId: 'f-1' }],
      ['a workspaceId override', { workspaceId: 'other' }],
    ])('rejects %s', async (_label, body) => {
      const res = await request(server())
        .post(`${base}/${TEMPLATE}/use`)
        .send(body);
      expect(res.status).toBe(400);
      expect(templateService.use).not.toHaveBeenCalled();
    });

    it('answers 404 for a template the caller may not see', async () => {
      templateService.use.mockRejectedValue(
        new NotFoundException('Template not found'),
      );
      const res = await request(server()).post(`${base}/${TEMPLATE}/use`);
      expect(res.status).toBe(404);
    });
  });
});
