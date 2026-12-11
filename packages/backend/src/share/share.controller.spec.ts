import {
  BadRequestException,
  INestApplication,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { existsSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as request from 'supertest';
import { UserThrottlerGuard } from '../notification/user-throttler.guard';
import { ShareController } from './share.controller';
import { ShareTokenGuard } from './share-token.guard';
import { ShareTokenService } from './share-token.service';
import { ShareService } from './share.service';

// The upload route spools to `os.tmpdir()`; give it a directory of its own
// so the spec can see what is left behind.
jest.mock('os', () => {
  const actual = jest.requireActual<typeof import('os')>('os');
  const fs = jest.requireActual<typeof import('fs')>('fs');
  const path = jest.requireActual<typeof import('path')>('path');
  const dir = fs.mkdtempSync(
    path.join(actual.tmpdir(), 'share-controller-spec-'),
  );
  return { ...actual, tmpdir: () => dir };
});

/** Resolves once the spool directory is empty; the cleanup is async. */
async function spoolEmptied(): Promise<void> {
  for (let i = 0; i < 50; i++) {
    if (readdirSync(tmpdir()).length === 0) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  expect(readdirSync(tmpdir())).toEqual([]);
}

const TOKEN = 'wfs_good';
const FOLDER = '0f6b8c9e-2d4a-4b1c-9e7f-123456789abc';

describe('ShareController', () => {
  let app: INestApplication;
  const tokens = {
    validate: jest.fn((raw: string) =>
      raw === TOKEN
        ? Promise.resolve({
            tokenId: 'tok-1',
            user: { id: 7, username: 'alice', email: 'a@example.com' },
          })
        : Promise.reject(new UnauthorizedException('Invalid share token')),
    ),
  };
  const service = {
    me: jest.fn().mockResolvedValue({ user: {}, workspaces: [] }),
    channelsOf: jest.fn().mockResolvedValue([]),
    foldersOf: jest.fn().mockResolvedValue([]),
    upload: jest.fn().mockResolvedValue({ documents: [] }),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ShareController],
      providers: [
        ShareTokenGuard,
        { provide: ShareTokenService, useValue: tokens },
        { provide: ShareService, useValue: service },
      ],
    })
      .overrideGuard(UserThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    // The production pipe from `main.ts`.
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
    await app.close();
    rmSync(tmpdir(), { recursive: true, force: true });
  });

  beforeEach(() => jest.clearAllMocks());
  afterEach(spoolEmptied);

  const auth = { Authorization: `Bearer ${TOKEN}` };

  it('takes a share token only, then bounds each user', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      ShareController,
    ) as unknown[];
    expect(guards).toEqual([ShareTokenGuard, UserThrottlerGuard]);
  });

  it.each([
    ['no credential', {}],
    ['a session JWT', { Authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.x' }],
    ['an API key', { Authorization: 'Bearer wfb_abc' }],
    ['an unknown share token', { Authorization: 'Bearer wfs_bad' }],
  ])('refuses %s', async (_label, headers) => {
    await request(app.getHttpServer())
      .get('/share/me')
      .set(headers)
      .expect(401);
    expect(service.me).not.toHaveBeenCalled();
  });

  it('GET /share/me answers for the token’s user', async () => {
    await request(app.getHttpServer()).get('/share/me').set(auth).expect(200);
    expect(service.me).toHaveBeenCalledWith(
      expect.objectContaining({ id: 7, isShareToken: true }),
    );
  });

  it('GET channels and folders pass the workspace through', async () => {
    await request(app.getHttpServer())
      .get('/share/workspaces/acme/channels')
      .set(auth)
      .expect(200);
    await request(app.getHttpServer())
      .get('/share/workspaces/acme/folders')
      .set(auth)
      .expect(200);
    expect(service.channelsOf).toHaveBeenCalledWith(7, 'acme');
    expect(service.foldersOf).toHaveBeenCalledWith(7, 'acme');
  });

  it('POST uploads hands the files and fields to the service', async () => {
    await request(app.getHttpServer())
      .post('/share/workspaces/ws-1/uploads')
      .set(auth)
      .field('target', 'folder')
      .field('folderId', FOLDER)
      .attach('files', Buffer.from('%PDF'), 'a.pdf')
      .attach('files', Buffer.from('png'), {
        filename: 'b.png',
        contentType: 'image/png',
      })
      .expect(201);

    const [userId, workspaceId, files, body] = service.upload.mock.calls[0] as [
      number,
      string,
      Express.Multer.File[],
      Record<string, unknown>,
    ];
    expect([userId, workspaceId]).toEqual([7, 'ws-1']);
    expect(files.map((f) => f.originalname)).toEqual(['a.pdf', 'b.png']);
    expect(files[1].mimetype).toBe('image/png');
    expect(body).toEqual({ target: 'folder', folderId: FOLDER });
  });

  it('POST uploads spools files to disk and removes them afterwards', async () => {
    let seen: { path: string; existed: boolean; buffered: boolean }[] = [];
    service.upload.mockImplementationOnce(
      (_u: number, _w: string, files: Express.Multer.File[]) => {
        seen = files.map((f) => ({
          path: f.path,
          existed: existsSync(f.path),
          buffered: f.buffer !== undefined,
        }));
        return Promise.resolve({ documents: [] });
      },
    );

    await request(app.getHttpServer())
      .post('/share/workspaces/ws-1/uploads')
      .set(auth)
      .field('target', 'folder')
      .attach('files', Buffer.from('%PDF'), 'a.pdf')
      .attach('files', Buffer.from('png'), 'b.png')
      .expect(201);

    expect(seen).toHaveLength(2);
    for (const file of seen) {
      expect(file.path.startsWith(tmpdir())).toBe(true);
      expect(file).toMatchObject({ existed: true, buffered: false });
    }
    await spoolEmptied();
  });

  it('POST uploads removes the spooled files when the service refuses', async () => {
    service.upload.mockRejectedValueOnce(
      new BadRequestException('File too large'),
    );
    await request(app.getHttpServer())
      .post('/share/workspaces/ws-1/uploads')
      .set(auth)
      .field('target', 'folder')
      .attach('files', Buffer.from('x'), 'a.txt')
      .expect(400);
    await spoolEmptied();
  });

  it('POST uploads with text only passes no files', async () => {
    await request(app.getHttpServer())
      .post('/share/workspaces/ws-1/uploads')
      .set(auth)
      .field('target', 'channel')
      .field('channelId', 'ch-1')
      .field('text', 'https://example.com')
      .field('clientId', 'c-1')
      .expect(201);

    expect(service.upload).toHaveBeenCalledWith(7, 'ws-1', [], {
      target: 'channel',
      channelId: 'ch-1',
      text: 'https://example.com',
      clientId: 'c-1',
    });
  });

  it.each([
    ['an unknown target', { target: 'email' }],
    ['a folderId that is not a UUID', { target: 'folder', folderId: 'root' }],
    ['a malformed clientId', { target: 'channel', clientId: 'a b' }],
    ['an unknown field', { target: 'folder', userId: '1' }],
  ])('POST uploads refuses %s', async (_label, fields) => {
    const req = request(app.getHttpServer())
      .post('/share/workspaces/ws-1/uploads')
      .set(auth);
    for (const [k, v] of Object.entries(fields)) req.field(k, v);
    await req.attach('files', Buffer.from('x'), 'a.txt').expect(400);
    expect(service.upload).not.toHaveBeenCalled();
  });

  it('POST uploads refuses more than ten files while parsing', async () => {
    const req = request(app.getHttpServer())
      .post('/share/workspaces/ws-1/uploads')
      .set(auth)
      .field('target', 'folder');
    for (let i = 0; i < 11; i++)
      req.attach('files', Buffer.from('x'), `${i}.txt`);
    await req.expect(400);
    expect(service.upload).not.toHaveBeenCalled();
  });

  it('POST uploads refuses an unauthenticated multipart body', async () => {
    await request(app.getHttpServer())
      .post('/share/workspaces/ws-1/uploads')
      .field('target', 'folder')
      .attach('files', Buffer.from('x'), 'a.txt')
      .expect(401);
    expect(service.upload).not.toHaveBeenCalled();
  });
});
