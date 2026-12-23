import type { INestApplication } from '@nestjs/common';
import { UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import type { App } from 'supertest/types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { FontController } from './font.controller';
import { MAX_FONT_UPLOAD_BYTES } from './image.constants';
import { ImageService } from './image.service';

/** A synthetic sfnt holding only an OS/2 table with the given `fsType`. */
function sfnt(fsType = 0, magic = 0x00010000): Buffer {
  const b = Buffer.alloc(12 + 16 + 96);
  b.writeUInt32BE(magic, 0);
  b.writeUInt16BE(1, 4);
  b.write('OS/2', 12, 'latin1');
  b.writeUInt32BE(28, 20);
  b.writeUInt32BE(96, 24);
  b.writeUInt16BE(fsType, 28 + 8);
  return b;
}

const ID = '0b9f3f0e-1111-4222-8333-444455556666';

describe('FontController', () => {
  const service = { putFont: jest.fn(), getObject: jest.fn() };
  let signedIn = true;
  let app: INestApplication;
  const server = () => app.getHttpServer() as App;
  const post = (bytes: Buffer) =>
    request(server())
      .post('/fonts')
      .attach('file', bytes, { filename: 'f', contentType: 'text/html' });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [FontController],
      providers: [{ provide: ImageService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: () => {
          if (!signedIn) throw new UnauthorizedException();
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => {
    signedIn = true;
    service.putFont.mockReset().mockResolvedValue({
      id: `${ID}.ttf`,
      url: `/fonts/${ID}.ttf`,
    });
    service.getObject.mockReset();
  });

  it('stores an embeddable font, typed by its bytes and not by the client', async () => {
    const res = await post(sfnt());
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id: `${ID}.ttf`, url: `/fonts/${ID}.ttf` });
    expect(service.putFont).toHaveBeenCalledWith(sfnt(), 'font/ttf');
    await post(sfnt(0x0008, 0x4f54544f));
    expect(service.putFont).toHaveBeenLastCalledWith(
      expect.anything(),
      'font/otf',
    );
  });

  it.each([
    ['not a font', Buffer.from('<script>alert(1)</script>'.repeat(9))],
    ['restricted', sfnt(0x0002)],
    ['preview & print only', sfnt(0x0004)],
    ['bitmap only', sfnt(0x0200)],
  ])('refuses a file that is %s', async (_name, bytes) => {
    expect((await post(bytes)).status).toBe(400);
    expect(service.putFont).not.toHaveBeenCalled();
  });

  it('requires a session to upload, and a file', async () => {
    expect((await request(server()).post('/fonts')).status).toBe(400);
    signedIn = false;
    expect((await post(sfnt())).status).toBe(401);
  });

  it('accepts exactly the cap and stops reading above it', async () => {
    const pad = (size: number) =>
      Buffer.concat([sfnt(), Buffer.alloc(size - sfnt().length)]);
    expect((await post(pad(MAX_FONT_UPLOAD_BYTES))).status).toBe(201);
    expect((await post(pad(MAX_FONT_UPLOAD_BYTES + 1))).status).toBe(413);
  });

  it('serves a font with a fixed type and nosniff, without a session', async () => {
    signedIn = false;
    service.getObject.mockResolvedValue({
      body: sfnt(),
      contentType: 'text/html',
    });
    const res = await request(server()).get(`/fonts/${ID}.otf`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('font/otf');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toContain('immutable');
  });

  it('never reads a key that is not a font id', async () => {
    for (const id of [`${ID}.png`, 'x.ttf', `ws%2F${ID}.ttf`]) {
      expect((await request(server()).get(`/fonts/${id}`)).status).toBe(400);
    }
    expect(service.getObject).not.toHaveBeenCalled();
  });

  it('answers 404 for a missing font', async () => {
    service.getObject.mockRejectedValue(
      Object.assign(new Error('gone'), { name: 'NoSuchKey' }),
    );
    expect((await request(server()).get(`/fonts/${ID}.ttf`)).status).toBe(404);
  });
});
