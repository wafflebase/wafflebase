import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import type { OAuthAuthorizeService } from './oauth-authorize.service';
import type { OAuthClientService } from './oauth-client.service';
import type { OAuthTokenService } from './oauth-token.service';
import { OAuthController } from './oauth.controller';

describe('OAuthController', () => {
  const savedEnv = { ...process.env };
  const authorizeService = {
    decide: jest.fn().mockResolvedValue({ redirectUrl: 'https://c/cb?code=x' }),
  };
  const clients = { authenticate: jest.fn().mockResolvedValue({ id: 'c1' }) };
  const tokens = {
    exchangeCode: jest.fn().mockResolvedValue({ access_token: 'wfo_x' }),
    refresh: jest.fn().mockResolvedValue({ access_token: 'wfo_y' }),
  };
  const controller = new OAuthController(
    authorizeService as unknown as OAuthAuthorizeService,
    clients as unknown as OAuthClientService,
    tokens as unknown as OAuthTokenService,
  );
  const req = { user: { id: 7 } } as unknown as AuthenticatedRequest;
  const body = { requestId: 'r', approve: true, workspaceId: 'ws-1' };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...savedEnv, FRONTEND_URL: 'https://app.example.com' };
  });

  afterAll(() => {
    process.env = savedEnv;
  });

  describe('decision Origin check', () => {
    it('accepts the SPA origin', async () => {
      await expect(
        controller.decide(body, 'https://app.example.com', req),
      ).resolves.toEqual({ redirectUrl: 'https://c/cb?code=x' });
      expect(authorizeService.decide).toHaveBeenCalledWith(body, 7);
    });

    it.each([
      undefined,
      'https://evil.example',
      'null',
      'https://app.example.com.evil',
    ])('refuses Origin %s', (origin) => {
      expect(() => controller.decide(body, origin, req)).toThrow(
        ForbiddenException,
      );
      expect(authorizeService.decide).not.toHaveBeenCalled();
    });
  });

  describe('token', () => {
    it('dispatches on grant_type after authenticating the client', async () => {
      await controller.token(
        { grant_type: 'authorization_code', client_id: 'c1', code: 'x' },
        undefined,
      );
      expect(clients.authenticate).toHaveBeenCalledWith({
        authorization: undefined,
        clientId: 'c1',
        clientSecret: undefined,
      });
      expect(tokens.exchangeCode).toHaveBeenCalled();
      await controller.token({ grant_type: 'refresh_token' }, 'Basic abc');
      expect(tokens.refresh).toHaveBeenCalled();
    });

    it('refuses unknown and missing grant types', async () => {
      await expect(
        controller.token({ grant_type: 'password' }, undefined),
      ).rejects.toMatchObject({ error: 'unsupported_grant_type' });
      await expect(controller.token({}, undefined)).rejects.toMatchObject({
        error: 'invalid_request',
      });
    });
  });
});
