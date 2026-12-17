import { BadRequestException, Logger, ValidationPipe } from '@nestjs/common';
import type { Response } from 'express';
import type { AccountDeletionService } from '../user/account-deletion.service';
import type { UserService } from '../user/user.service';
import { SetLocaleDto } from './account-locale.dto';
import { encryptSecret } from '../webhook/webhook-secret';
import { AccountController } from './account.controller';
import type { AppleSignInService } from './apple-signin';
import type { AuthenticatedRequest } from './auth.types';

function setup() {
  const accountDeletion = {
    preview: jest.fn().mockResolvedValue({
      deleteWorkspaces: [],
      leaveWorkspaces: [],
      blockingWorkspaces: [],
    }),
    deleteAccount: jest.fn().mockResolvedValue({ appleRefreshToken: null }),
  };
  const apple = { revoke: jest.fn().mockResolvedValue(undefined) };
  const users = { updateUser: jest.fn().mockResolvedValue({}) };
  const controller = new AccountController(
    accountDeletion as unknown as AccountDeletionService,
    apple as unknown as AppleSignInService,
    users as unknown as UserService,
  );
  const res = { clearCookie: jest.fn<void, [string, unknown]>() };
  const req = { user: { id: 7 } } as unknown as AuthenticatedRequest;
  return { accountDeletion, apple, users, controller, res, req };
}

/** Runs the global ValidationPipe's settings over a `PUT /users/me/locale` body. */
async function validateLocaleBody(body: unknown): Promise<unknown> {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  return pipe.transform(body, { type: 'body', metatype: SetLocaleDto });
}

describe('AccountController locale', () => {
  it("saves the signed-in user's UI language", async () => {
    const { users, controller, req } = setup();
    await controller.setLocale(req, { locale: 'ko' });
    expect(users.updateUser).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { locale: 'ko' },
    });
  });

  it('clears it back to following the browser', async () => {
    const { users, controller, req } = setup();
    await controller.setLocale(req, { locale: null });
    expect(users.updateUser).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { locale: null },
    });
  });

  it.each([{ locale: 'en' }, { locale: 'ko' }, { locale: null }])(
    'accepts %j',
    async (body) => {
      await expect(validateLocaleBody(body)).resolves.toEqual(body);
    },
  );

  it.each([{ locale: 'fr' }, { locale: 'ko-KR' }, { locale: 3 }, {}])(
    'refuses %j',
    async (body) => {
      await expect(validateLocaleBody(body)).rejects.toThrow(
        BadRequestException,
      );
    },
  );
});

const APPLE_ENV = {
  APPLE_SIGNIN_CLIENT_ID: 'io.wafflebase.web',
  APPLE_SIGNIN_TEAM_ID: 'WRGGVTC2RN',
  APPLE_SIGNIN_KEY_ID: 'KEY123',
  APPLE_SIGNIN_PRIVATE_KEY: 'pem',
  APPLE_SIGNIN_CALLBACK_URL: 'https://api.example.com/auth/apple/callback',
  WAFFLEBASE_SECRETS_ENCRYPTION_KEY: '11'.repeat(32),
};

describe('AccountController', () => {
  it('previews the deletion for the signed-in user', async () => {
    const { accountDeletion, controller, req } = setup();
    await controller.deletionPreview(req);
    expect(accountDeletion.preview).toHaveBeenCalledWith(7);
  });

  it('deletes the signed-in account and expires the session cookies', async () => {
    const { accountDeletion, controller, res, req } = setup();

    await controller.deleteMe(
      req,
      { confirmation: 'ada@example.com' },
      res as unknown as Response,
    );

    expect(accountDeletion.deleteAccount).toHaveBeenCalledWith(
      7,
      'ada@example.com',
    );
    const cleared = res.clearCookie.mock.calls.map(([name]) => name);
    expect(cleared).toEqual(
      expect.arrayContaining(['wafflebase_session', 'wafflebase_refresh']),
    );
  });

  it('keeps the session when the deletion is refused', async () => {
    const { accountDeletion, controller, res, req } = setup();
    accountDeletion.deleteAccount.mockRejectedValue(
      new BadRequestException('wrong confirmation'),
    );

    await expect(
      controller.deleteMe(
        req,
        { confirmation: 'nope' },
        res as unknown as Response,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(res.clearCookie).not.toHaveBeenCalled();
  });

  describe('Sign in with Apple', () => {
    const saved = { ...process.env };
    beforeEach(() => {
      Object.assign(process.env, APPLE_ENV);
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => {
      process.env = { ...saved };
      jest.restoreAllMocks();
    });

    const deleteMe = (ctx: ReturnType<typeof setup>) =>
      ctx.controller.deleteMe(
        ctx.req,
        { confirmation: 'ada@example.com' },
        ctx.res as unknown as Response,
      );

    it('revokes the stored refresh token after the rows are gone', async () => {
      const ctx = setup();
      const order: string[] = [];
      ctx.accountDeletion.deleteAccount.mockImplementation(() => {
        order.push('delete');
        return Promise.resolve({
          appleRefreshToken: encryptSecret('r.apple-refresh'),
        });
      });
      ctx.apple.revoke.mockImplementation(() => {
        order.push('revoke');
        return Promise.resolve();
      });

      await deleteMe(ctx);

      expect(ctx.apple.revoke).toHaveBeenCalledWith('r.apple-refresh');
      expect(order).toEqual(['delete', 'revoke']);
      expect(ctx.res.clearCookie).toHaveBeenCalled();
    });

    it('still succeeds when Apple refuses the revocation', async () => {
      const ctx = setup();
      ctx.accountDeletion.deleteAccount.mockResolvedValue({
        appleRefreshToken: encryptSecret('r.apple-refresh'),
      });
      ctx.apple.revoke.mockRejectedValue(new Error('invalid_client'));
      await expect(deleteMe(ctx)).resolves.toBeUndefined();
      expect(ctx.res.clearCookie).toHaveBeenCalled();
    });

    it('does not call Apple for an account without a token', async () => {
      const ctx = setup();
      await deleteMe(ctx);
      expect(ctx.apple.revoke).not.toHaveBeenCalled();
    });

    it('does not call Apple when Sign in with Apple is not configured', async () => {
      const ctx = setup();
      ctx.accountDeletion.deleteAccount.mockResolvedValue({
        appleRefreshToken: encryptSecret('r.apple-refresh'),
      });
      delete process.env.APPLE_SIGNIN_CLIENT_ID;
      await expect(deleteMe(ctx)).resolves.toBeUndefined();
      expect(ctx.apple.revoke).not.toHaveBeenCalled();
    });

    it('does not call Apple when the deletion is refused', async () => {
      const ctx = setup();
      ctx.accountDeletion.deleteAccount.mockRejectedValue(
        new BadRequestException('wrong confirmation'),
      );
      await expect(deleteMe(ctx)).rejects.toThrow(BadRequestException);
      expect(ctx.apple.revoke).not.toHaveBeenCalled();
    });
  });
});
