import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UserThrottlerGuard } from '../notification/user-throttler.guard';
import { PushController } from './push.controller';
import { createApnsClient } from './push.module';
import { PushService } from './push.service';

const TOKEN = 'ab'.repeat(32);

describe('PushController', () => {
  let app: INestApplication;
  const service = {
    register: jest.fn().mockResolvedValue(undefined),
    unregister: jest.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PushController],
      providers: [{ provide: PushService, useValue: service }],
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
      PushController,
    ) as unknown[];
    expect(guards).toEqual([JwtAuthGuard, UserThrottlerGuard]);
  });

  it('registers the caller’s device', async () => {
    await request(app.getHttpServer())
      .post('/push/devices')
      .send({ token: TOKEN, platform: 'ios', environment: 'sandbox' })
      .expect(204);

    expect(service.register).toHaveBeenCalledWith(7, {
      token: TOKEN,
      platform: 'ios',
      environment: 'sandbox',
    });
  });

  it.each([
    ['an uppercase token', { token: TOKEN.toUpperCase() }],
    ['a non-hex token', { token: 'zz'.repeat(32) }],
    ['an odd-length token', { token: `${TOKEN}a` }],
    ['an oversized token', { token: 'ab'.repeat(101) }],
    ['an unknown platform', { platform: 'android' }],
    ['an unknown environment', { environment: 'staging' }],
    ['an extra field', { userId: 1 }],
  ])('refuses %s', async (_label, over) => {
    await request(app.getHttpServer())
      .post('/push/devices')
      .send({
        token: TOKEN,
        platform: 'ios',
        environment: 'production',
        ...over,
      })
      .expect(400);

    expect(service.register).not.toHaveBeenCalled();
  });

  it('unregisters the caller’s device', async () => {
    await request(app.getHttpServer())
      .delete(`/push/devices/${TOKEN}`)
      .expect(204);

    expect(service.unregister).toHaveBeenCalledWith(7, TOKEN);
  });

  it('refuses to unregister a malformed token', async () => {
    await request(app.getHttpServer())
      .delete('/push/devices/not-a-token')
      .expect(400);

    expect(service.unregister).not.toHaveBeenCalled();
  });
});

describe('createApnsClient', () => {
  function configWith(values: Record<string, string>) {
    return { get: (name: string) => values[name] } as unknown as ConfigService;
  }

  it('is disabled and logs once, quietly, when nothing is set', () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    expect(createApnsClient(configWith({}))).toBeNull();

    expect(log).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
    jest.restoreAllMocks();
  });

  it('warns, naming what is missing, when half set', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    expect(createApnsClient(configWith({ APNS_KEY_ID: 'K' }))).toBeNull();

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('APNS_TEAM_ID, APNS_PRIVATE_KEY not set'),
    );
    jest.restoreAllMocks();
  });
});
