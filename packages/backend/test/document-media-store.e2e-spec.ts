import {
  DeleteBucketCommand,
  HeadBucketCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { AuditService } from 'src/audit/audit.service';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import * as http from 'http';
import type { AddressInfo } from 'net';
import type { Readable } from 'stream';
import * as request from 'supertest';
import { ApiKeyWriteScopeGuard } from 'src/api/v1/api-key-write-scope.guard';
import { ApiV1MediaController } from 'src/api/v1/media.controller';
import { WorkspaceScopeGuard } from 'src/api/v1/workspace-scope.guard';
import { CombinedAuthGuard } from 'src/api-key/combined-auth.guard';
import { OptionalJwtAuthGuard } from 'src/auth/optional-jwt-auth.guard';
import { PrismaService } from 'src/database/prisma.service';
import { DocumentFileController } from 'src/document/document-file.controller';
import { DocumentService } from 'src/document/document.service';
import { fileConfig } from 'src/file/file.config';
import { FileService } from 'src/file/file.service';
import { ShareLinkService } from 'src/share-link/share-link.service';
import { WorkspaceService } from 'src/workspace/workspace.service';

/**
 * The routes that play a deck's videos and sounds against a real S3 store, as
 * ranges and dropped connections are the store's part of the work. It needs no
 * database. Run it with a bucket that does not exist yet; it is made, and
 * removed afterwards:
 *
 *   docker compose up -d minio
 *   MEDIA_STORE_TEST_BUCKET=media-test-$(date +%s) \
 *     pnpm backend test:e2e document-media-store
 */
const bucket = process.env.MEDIA_STORE_TEST_BUCKET;

(bucket ? describe : describe.skip)('media routes on a real store', () => {
  const SIZE = 24 * 1024 * 1024;
  const film = Buffer.alloc(
    SIZE,
    Buffer.from(Array.from({ length: 251 }, (_, i) => i)),
  );
  const stored: string[] = [];
  const opened: Readable[] = [];
  let made = false;
  let s3: S3Client;
  let app: INestApplication;
  let files: FileService;
  let filmId: string;
  let ownedId: string;

  beforeAll(async () => {
    const settings = { ...fileConfig(), bucket: bucket! };
    s3 = new S3Client({
      endpoint: settings.endpoint,
      region: settings.region,
      credentials: {
        accessKeyId: settings.accessKey,
        secretAccessKey: settings.secretKey,
      },
      forcePathStyle: true,
    });
    const exists = await s3
      .send(new HeadBucketCommand({ Bucket: bucket }))
      .then(
        () => true,
        () => false,
      );
    if (exists) throw new Error(`Bucket "${bucket}" is somebody's already`);

    const deck = { id: 'deck', workspaceId: 'w1' };
    const allow = { canActivate: () => true };
    const moduleRef = await Test.createTestingModule({
      controllers: [DocumentFileController, ApiV1MediaController],
      providers: [
        FileService,
        DocumentService,
        AuditService,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => settings[key.slice('file.'.length) as never],
          },
        },
        {
          provide: PrismaService,
          useValue: {
            document: {
              findUnique: ({ where }: { where: { id: string } }) =>
                Promise.resolve(where.id === deck.id ? deck : null),
              count: ({ where }: { where: { fileId: string } }) =>
                Promise.resolve(Number(where.fileId === ownedId)),
            },
          },
        },
        { provide: WorkspaceService, useValue: {} },
        {
          provide: ShareLinkService,
          useValue: {
            findByToken: () => Promise.resolve({ documentId: deck.id }),
          },
        },
      ],
    })
      .overrideGuard(OptionalJwtAuthGuard)
      .useValue(allow)
      .overrideGuard(CombinedAuthGuard)
      .useValue(allow)
      .overrideGuard(WorkspaceScopeGuard)
      .useValue(allow)
      .overrideGuard(ApiKeyWriteScopeGuard)
      .useValue(allow)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init(); // Makes the bucket.
    made = true;
    await app.listen(0, '127.0.0.1');
    files = moduleRef.get(FileService);
    const open = files.openObject.bind(files);
    jest.spyOn(files, 'openObject').mockImplementation(async (...args) => {
      const object = await open(...args);
      opened.push(object.body);
      return object;
    });
    filmId = (await files.upload(film, 'video/mp4', 'film.mp4')).id;
    ownedId = (
      await files.upload(Buffer.from('private'), 'video/mp4', 'own.mp4')
    ).id;
    stored.push(filmId, ownedId);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (!made) return;
    for (const id of stored) await files.delete(id);
    await s3.send(new DeleteBucketCommand({ Bucket: bucket }));
  }, 60_000);

  const url = (id: string) => `/documents/deck/media/${id}?token=t`;
  const get = (id: string, range?: string) => {
    const req = request(app.getHttpServer())
      .get(url(id))
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
    return range ? req.set('Range', range) : req;
  };

  it('sends the whole file', async () => {
    const res = await get(filmId).expect(200);
    expect(res.headers).toMatchObject({
      'content-type': 'video/mp4',
      'accept-ranges': 'bytes',
      'content-length': String(SIZE),
    });
    expect(film.equals(res.body as Buffer)).toBe(true);
  });

  it.each([
    ['the first bytes', 'bytes=0-1', 0, 1],
    [
      'from a place on, as a seek does',
      `bytes=${SIZE - 1000}-`,
      SIZE - 1000,
      SIZE - 1,
    ],
    [
      'the last bytes, where an mp4 may have its index',
      'bytes=-500',
      SIZE - 500,
      SIZE - 1,
    ],
    ['past the end', `bytes=${SIZE - 10}-${SIZE + 10}`, SIZE - 10, SIZE - 1],
  ])('sends %s', async (_, range, from, to) => {
    const res = await get(filmId, range).expect(206);
    expect(res.headers['content-range']).toBe(`bytes ${from}-${to}/${SIZE}`);
    expect(res.headers['content-length']).toBe(String(to - from + 1));
    expect(film.subarray(from, to + 1).equals(res.body as Buffer)).toBe(true);
  });

  it('refuses a range that starts after the end', async () => {
    await get(filmId, `bytes=${SIZE}-`).expect(416);
  });

  it.each(['bytes=0-1,5-6', 'chars=0-1', 'bytes=x-'])(
    'sends all of it for %s',
    async (range) => {
      await get(filmId, range)
        .expect(200)
        .expect('Content-Length', String(SIZE));
    },
  );

  it('lets go of the file when the viewer leaves, and goes on serving', async () => {
    opened.length = 0;
    const { port } = app.getHttpServer().address() as AddressInfo;
    await new Promise<void>((done, fail) => {
      const req = http.get(
        { port, host: '127.0.0.1', path: url(filmId) },
        (res) => {
          res.once('data', () => {
            res.destroy();
            done();
          });
        },
      );
      req.on('error', fail);
    });
    for (let i = 0; i < 100 && !opened[0]?.destroyed; i++)
      await new Promise((r) => setTimeout(r, 20));
    expect(opened).toHaveLength(1);
    expect(opened[0].destroyed).toBe(true);
    expect(opened[0].readableEnded).toBe(false);
    await get(filmId, 'bytes=5-9').expect(206);
  });

  it('never sends a file that is a document, nor one that is not there', async () => {
    await get(ownedId).expect(404);
    await get(`${randomUUID()}.mp4`).expect(404);
    await get(`${randomUUID()}.mp4`, 'bytes=0-1').expect(404);
  });

  it('takes and gives them over the API too', async () => {
    const wav = Buffer.from('RIFF tone');
    const res = await request(app.getHttpServer())
      .post('/api/v1/workspaces/w1/media')
      .attach('file', wav, 'tone.wav')
      .expect(201);
    const { id, url: src } = res.body as { id: string; url: string };
    stored.push(id);
    expect(src).toBe(`/media/${id}`);
    const at = `/api/v1/workspaces/w1/documents/deck/media/${id}`;
    await request(app.getHttpServer())
      .get(at)
      .set('Range', 'bytes=0-3')
      .expect(206)
      .expect('Content-Type', 'audio/wav');
    await request(app.getHttpServer()).get(at.replace(id, ownedId)).expect(404);
    await request(app.getHttpServer())
      .get(at.replace('deck', 'other'))
      .expect(404);
  });
});
