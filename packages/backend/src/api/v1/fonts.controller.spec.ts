import type { INestApplication } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import type { App } from 'supertest/types';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { MAX_FONT_UPLOAD_BYTES } from '../../image/image.constants';
import { ImageService } from '../../image/image.service';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { ApiV1FontsController } from './fonts.controller';
import { ApiV1ImagesController } from './images.controller';
import { WorkspaceScopeGuard } from './workspace-scope.guard';

/** A synthetic sfnt holding only an OS/2 table with the given `fsType`. */
function sfnt(fsType = 0): Buffer {
  const b = Buffer.alloc(12 + 16 + 96);
  b.writeUInt32BE(0x00010000, 0);
  b.writeUInt16BE(1, 4);
  b.write('OS/2', 12, 'latin1');
  b.writeUInt32BE(28, 20);
  b.writeUInt32BE(96, 24);
  b.writeUInt16BE(fsType, 28 + 8);
  return b;
}

describe('ApiV1FontsController', () => {
  const stored = {
    id: '0b9f3f0e-1111-4222-8333-444455556666.ttf',
    url: '/fonts/0b9f3f0e-1111-4222-8333-444455556666.ttf',
  };
  const putFont = jest.fn();
  // Which guard refuses, if any.
  let refusing = '';
  let app: INestApplication;

  beforeAll(async () => {
    const guard = (name: string) => ({
      canActivate: () => refusing !== name,
    });
    const moduleRef = await Test.createTestingModule({
      controllers: [ApiV1FontsController],
      providers: [{ provide: ImageService, useValue: { putFont } }],
    })
      .overrideGuard(CombinedAuthGuard)
      .useValue(guard('auth'))
      .overrideGuard(WorkspaceScopeGuard)
      .useValue(guard('workspace'))
      .overrideGuard(ApiKeyWriteScopeGuard)
      .useValue(guard('write'))
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => {
    refusing = '';
    putFont.mockReset().mockResolvedValue(stored);
  });

  const post = (bytes: Buffer) =>
    request(app.getHttpServer() as App)
      .post('/api/v1/workspaces/ws-1/fonts')
      .attach('file', bytes, { filename: 'f', contentType: 'text/html' });

  it('stores an embeddable font under the public font route', async () => {
    const res = await post(sfnt());
    expect(res.status).toBe(201);
    expect(res.body).toEqual(stored);
    expect(putFont).toHaveBeenCalledWith(sfnt(), 'font/ttf');
  });

  it.each([
    ['not a font', Buffer.from('<svg/>'.repeat(40))],
    ['restricted', sfnt(0x0002)],
    ['preview & print only', sfnt(0x0004)],
  ])('refuses a file that is %s', async (_name, bytes) => {
    expect((await post(bytes)).status).toBe(400);
    expect(putFont).not.toHaveBeenCalled();
  });

  it('refuses an oversized body and a missing file', async () => {
    const big = Buffer.concat([sfnt(), Buffer.alloc(MAX_FONT_UPLOAD_BYTES)]);
    expect((await post(big)).status).toBe(413);
    const none = await request(app.getHttpServer() as App).post(
      '/api/v1/workspaces/ws-1/fonts',
    );
    expect(none.status).toBe(400);
  });

  it.each(['auth', 'workspace', 'write'])(
    'stores nothing when the %s guard refuses',
    async (name) => {
      refusing = name;
      expect((await post(sfnt())).status).toBe(403);
      expect(putFont).not.toHaveBeenCalled();
    },
  );

  it('is guarded and throttled exactly like the image route', () => {
    const metadata = (controller: object) =>
      [GUARDS_METADATA, 'THROTTLER:LIMITdefault', 'THROTTLER:TTLdefault'].map(
        (key) => Reflect.getMetadata(key, controller) as unknown,
      );
    expect(metadata(ApiV1FontsController)).toEqual(
      metadata(ApiV1ImagesController),
    );
    expect(metadata(ApiV1FontsController)).not.toContain(undefined);
  });
});
