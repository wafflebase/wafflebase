import { INestApplication, ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UserThrottlerGuard } from '../notification/user-throttler.guard';
import { ShareTokenController } from './share-token.controller';
import { ShareTokenService } from './share-token.service';

const DEVICE = '0f6b8c9e-2d4a-4b1c-9e7f-123456789abc';

describe('ShareTokenController', () => {
  let app: INestApplication;
  const service = {
    mint: jest.fn().mockResolvedValue({
      token: 'wfs_abc',
      expiresAt: '2027-01-10T00:00:00.000Z',
    }),
    revoke: jest.fn().mockResolvedValue(undefined),
    revokeAll: jest.fn().mockResolvedValue(2),
    list: jest.fn().mockResolvedValue([
      {
        deviceId: DEVICE,
        prefix: 'wfs_abcd',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        lastUsedAt: null,
        expiresAt: new Date('2026-12-31T00:00:00.000Z'),
      },
    ]),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ShareTokenController],
      providers: [{ provide: ShareTokenService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: {
          switchToHttp: () => { getRequest: () => { user?: unknown } };
        }) => {
          ctx.switchToHttp().getRequest().user = { id: 7 };
          return true;
        },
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
  });

  beforeEach(() => jest.clearAllMocks());

  it('requires a signed-in session and bounds each user', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      ShareTokenController,
    ) as unknown[];
    expect(guards).toEqual([JwtAuthGuard, UserThrottlerGuard]);
  });

  it('mints a token for the caller’s device', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/share-tokens')
      .send({ deviceId: DEVICE })
      .expect(201);

    expect(res.body).toEqual({
      token: 'wfs_abc',
      expiresAt: '2027-01-10T00:00:00.000Z',
    });
    expect(service.mint).toHaveBeenCalledWith(7, DEVICE);
  });

  it.each([
    ['no device id', {}],
    ['a device id that is not a UUID', { deviceId: 'phone' }],
    ['an extra field', { deviceId: DEVICE, userId: 1 }],
  ])('refuses %s', async (_label, body) => {
    await request(app.getHttpServer())
      .post('/auth/share-tokens')
      .send(body)
      .expect(400);

    expect(service.mint).not.toHaveBeenCalled();
  });

  it('revokes the caller’s token for a device', async () => {
    await request(app.getHttpServer())
      .delete(`/auth/share-tokens/${DEVICE}`)
      .expect(204);

    expect(service.revoke).toHaveBeenCalledWith(7, DEVICE);
  });

  it('lists the caller’s live tokens', async () => {
    const res = await request(app.getHttpServer())
      .get('/auth/share-tokens')
      .expect(200);

    expect(res.body).toEqual([
      {
        deviceId: DEVICE,
        prefix: 'wfs_abcd',
        createdAt: '2026-12-01T00:00:00.000Z',
        lastUsedAt: null,
        expiresAt: '2026-12-31T00:00:00.000Z',
      },
    ]);
    expect(service.list).toHaveBeenCalledWith(7);
  });

  it('revokes every token of the caller', async () => {
    const res = await request(app.getHttpServer())
      .delete('/auth/share-tokens')
      .expect(204);

    expect(res.text).toBe('');
    expect(service.revokeAll).toHaveBeenCalledWith(7);
    expect(service.revoke).not.toHaveBeenCalled();
  });

  it('refuses to revoke a malformed device id', async () => {
    await request(app.getHttpServer())
      .delete('/auth/share-tokens/not-a-uuid')
      .expect(400);

    expect(service.revoke).not.toHaveBeenCalled();
  });

  // A `wfs_` token lives 30 days; a review account is temporary
  // (auth/review-login.ts), so it cannot mint one.
  it('refuses to mint for a review account', async () => {
    const controller = new ShareTokenController(service as never);
    service.mint.mockClear();
    const req = { user: { id: '7', authProvider: 'review' } } as never;
    await expect(
      Promise.resolve().then(() => controller.mint(req, { deviceId: DEVICE })),
    ).rejects.toThrow(/Review accounts cannot create/);
    expect(service.mint).not.toHaveBeenCalled();
  });
});
