/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- supertest bodies and the Nest HTTP server are untyped */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { PrismaService } from '../database/prisma.service';
import { OAuthModule } from './oauth.module';

/** The module wired over HTTP, with Prisma stubbed. */
describe('OAuthModule over HTTP', () => {
  let app: INestApplication;
  const savedEnv = { ...process.env };
  const prisma = {
    oAuthClient: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
  };

  beforeAll(async () => {
    process.env = { ...savedEnv, PUBLIC_API_URL: 'https://api.example.com' };
    const moduleRef = await Test.createTestingModule({
      imports: [OAuthModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    process.env = savedEnv;
  });

  it.each([
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/mcp',
  ])('serves %s', async (path) => {
    const res = await request(app.getHttpServer()).get(path).expect(200);
    expect(res.body.resource).toBe('https://api.example.com/mcp');
    expect(res.headers['access-control-allow-origin']).toBe('*');
  });

  it('serves authorization server metadata', async () => {
    const res = await request(app.getHttpServer())
      .get('/.well-known/oauth-authorization-server')
      .expect(200);
    expect(res.body.issuer).toBe('https://api.example.com');
  });

  it('shows an error page for an unknown client instead of redirecting', async () => {
    const res = await request(app.getHttpServer())
      .get('/oauth/authorize')
      .query({ client_id: 'nope', redirect_uri: 'https://evil.example/cb' })
      .expect(400);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.headers['content-security-policy']).toContain(
      "frame-ancestors 'none'",
    );
    expect(res.headers.location).toBeUndefined();
  });

  it('answers a form-encoded token request with an OAuth error body', async () => {
    const res = await request(app.getHttpServer())
      .post('/oauth/token')
      .type('form')
      .send({ grant_type: 'authorization_code', client_id: 'nope' })
      .expect(401);
    expect(res.body).toEqual({
      error: 'invalid_client',
      error_description: 'client authentication failed',
    });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('accepts JSON on the token endpoint too', async () => {
    const res = await request(app.getHttpServer())
      .post('/oauth/token')
      .send({ grant_type: 'refresh_token', client_id: 'nope' })
      .expect(401);
    expect(res.body.error).toBe('invalid_client');
  });
});
