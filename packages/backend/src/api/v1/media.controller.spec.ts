import type { INestApplication } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import type { App } from 'supertest/types';
import { Readable } from 'stream';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { DocumentService } from '../../document/document.service';
import { FileService } from '../../file/file.service';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { ApiV1MediaController } from './media.controller';
import { WorkspaceScopeGuard } from './workspace-scope.guard';

const ID = '0b9f3f0e-1111-4222-8333-444455556666.mp4';

describe('ApiV1MediaController', () => {
  const upload = jest.fn().mockResolvedValue({ id: ID });
  const getDocumentOrThrow = jest.fn().mockResolvedValue({ id: 'd1' });
  let app: INestApplication;

  beforeAll(async () => {
    const pass = { canActivate: () => true };
    const moduleRef = await Test.createTestingModule({
      controllers: [ApiV1MediaController],
      providers: [
        {
          provide: FileService,
          useValue: {
            upload,
            openObject: () =>
              Promise.resolve({ body: Readable.from([Buffer.from('film')]) }),
          },
        },
        {
          provide: DocumentService,
          useValue: { getDocumentOrThrow, ownsFile: () => false },
        },
      ],
    })
      .overrideGuard(CombinedAuthGuard)
      .useValue(pass)
      .overrideGuard(WorkspaceScopeGuard)
      .useValue(pass)
      .overrideGuard(ApiKeyWriteScopeGuard)
      .useValue(pass)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());

  const post = (filename: string) =>
    request(app.getHttpServer() as App)
      .post('/api/v1/workspaces/ws-1/media')
      .attach('file', Buffer.from('film'), {
        filename,
        contentType: 'text/html',
      });

  it('stores a video under the type of its extension', async () => {
    const res = await post('a.mp4');
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id: ID, url: `/media/${ID}` });
    expect(upload).toHaveBeenCalledWith(
      Buffer.from('film'),
      'video/mp4',
      'a.mp4',
    );
  });

  it('refuses anything else', async () => {
    upload.mockClear();
    expect((await post('a.html')).status).toBe(400);
    expect((await post('a')).status).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });

  it('reads it through a document of the workspace', async () => {
    const res = await request(app.getHttpServer() as App).get(
      `/api/v1/workspaces/ws-1/documents/d1/media/${ID}`,
    );
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('video/mp4');
    expect(getDocumentOrThrow).toHaveBeenCalledWith({
      id: 'd1',
      workspaceId: 'ws-1',
    });
  });

  it('is behind the workspace guards', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, ApiV1MediaController)).toEqual([
      CombinedAuthGuard,
      WorkspaceScopeGuard,
      ApiKeyWriteScopeGuard,
    ]);
  });
});
