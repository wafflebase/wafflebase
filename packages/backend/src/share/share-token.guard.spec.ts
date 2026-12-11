import {
  Controller,
  ExecutionContext,
  Get,
  INestApplication,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { ApiKeyAuthGuard } from '../api-key/api-key-auth.guard';
import { ApiKeyService } from '../api-key/api-key.service';
import { ApiKeyStrategy } from '../api-key/api-key.strategy';
import { CombinedAuthGuard } from '../api-key/combined-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtStrategy } from '../auth/jwt.strategy';
import { UserService } from '../user/user.service';
import { ShareTokenGuard } from './share-token.guard';
import { ShareTokenService } from './share-token.service';

const OWNER = {
  tokenId: 'tok-1',
  user: { id: 7, username: 'alice', email: 'a@example.com' },
};

function contextWith(authorization?: string) {
  const req: Record<string, unknown> = {
    headers: authorization ? { authorization } : {},
  };
  const ctx = {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
  return { req, ctx };
}

describe('ShareTokenGuard', () => {
  let tokens: { validate: jest.Mock };
  let guard: ShareTokenGuard;

  beforeEach(() => {
    tokens = { validate: jest.fn().mockResolvedValue(OWNER) };
    guard = new ShareTokenGuard(tokens as unknown as ShareTokenService);
  });

  it('puts the token’s owner on the request, with `id` as other routes read it', async () => {
    const { req, ctx } = contextWith('Bearer wfs_abc');

    await expect(guard.canActivate(ctx)).resolves.toBe(true);

    expect(tokens.validate).toHaveBeenCalledWith('wfs_abc');
    expect(req.user).toEqual({
      id: 7,
      username: 'alice',
      email: 'a@example.com',
      isShareToken: true,
      shareTokenId: 'tok-1',
    });
  });

  it('accepts a lowercase scheme and extra whitespace', async () => {
    const { ctx } = contextWith('bearer   wfs_abc');
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(tokens.validate).toHaveBeenCalledWith('wfs_abc');
  });

  it.each([
    ['no Authorization header', undefined],
    ['an API key', 'Bearer wfb_abc'],
    ['a session JWT', 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.x'],
    ['another scheme', 'Basic wfs_abc'],
  ])('refuses %s without looking anything up', async (_label, header) => {
    const { ctx } = contextWith(header);

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    expect(tokens.validate).not.toHaveBeenCalled();
  });

  it('passes on a revoked or expired token’s refusal', async () => {
    tokens.validate.mockRejectedValue(
      new UnauthorizedException('Share token has expired'),
    );
    const { ctx } = contextWith('Bearer wfs_abc');

    await expect(guard.canActivate(ctx)).rejects.toThrow('expired');
  });
});

@Controller('probe')
class ProbeController {
  @Get('jwt')
  @UseGuards(JwtAuthGuard)
  jwt() {
    return { ok: true };
  }

  @Get('combined')
  @UseGuards(CombinedAuthGuard)
  combined() {
    return { ok: true };
  }
}

/**
 * The other direction: a share token opens nothing but `/share`. Run through
 * the real passport strategies, so a change to either guard's routing or to
 * the JWT extractor that started accepting a `wfs_` bearer fails here.
 */
describe('a share token on the session and API-key guards', () => {
  let app: INestApplication;
  const apiKeys = { validateKey: jest.fn() };
  const users = { user: jest.fn().mockResolvedValue({ kind: 'person' }) };
  const jwt = new JwtService({ secret: 'test-secret' });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ProbeController],
      providers: [
        JwtStrategy,
        ApiKeyStrategy,
        JwtAuthGuard,
        ApiKeyAuthGuard,
        CombinedAuthGuard,
        {
          provide: ConfigService,
          useValue: {
            get: (k: string) =>
              k === 'JWT_SECRET' ? 'test-secret' : undefined,
          },
        },
        { provide: UserService, useValue: users },
        { provide: ApiKeyService, useValue: apiKeys },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each(['/probe/jwt', '/probe/combined'])(
    '%s refuses a wfs_ bearer',
    async (path) => {
      await request(app.getHttpServer())
        .get(path)
        .set(
          'Authorization',
          'Bearer wfs_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
        )
        .expect(401);
      expect(apiKeys.validateKey).not.toHaveBeenCalled();
    },
  );

  // The probe would pass vacuously if these routes refused everything.
  it.each(['/probe/jwt', '/probe/combined'])(
    '%s still accepts a session access token',
    async (path) => {
      const token = jwt.sign({ sub: 7, tokenType: 'access' });
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
    },
  );
});
