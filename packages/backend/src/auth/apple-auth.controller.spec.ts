import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { User } from '@prisma/client';
import type { Request, Response } from 'express';
import { EmailProviderConflictError, UserService } from 'src/user/user.service';
import type { LocalLoginService } from './local-login.service';
import type { OidcSignInService } from './oidc-signin';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import {
  appleNonceFor,
  AppleSignInError,
  AppleSignInService,
  openAppleRefreshToken,
} from './apple-signin';
import { CliAuthStore, hashCliVerifier } from './cli-auth.store';
import { createWebOAuthState, useSecureCookies } from './oauth-state';

/**
 * `POST /auth/apple/callback`: Apple's cross-site `form_post`. The binding
 * is the Apple state cookie (`SameSite=None`), checked before the code is
 * redeemed; the ID token's own checks are `apple-signin.spec.ts`'s.
 */

const APPLE_ENV = {
  APPLE_SIGNIN_CLIENT_ID: 'io.wafflebase.web',
  APPLE_SIGNIN_TEAM_ID: 'WRGGVTC2RN',
  APPLE_SIGNIN_KEY_ID: 'KEY123',
  APPLE_SIGNIN_PRIVATE_KEY: 'pem',
  APPLE_SIGNIN_CALLBACK_URL: 'https://api.example.com/auth/apple/callback',
};

const COOKIE = '__Host-wafflebase_apple_state';
const FRONTEND = 'https://app.example.com';
const VERIFIER = 'v'.repeat(43);
const CHALLENGE = hashCliVerifier(VERIFIER);
const NONCE = 'a'.repeat(64);

function person(overrides: Partial<User> = {}): User {
  return {
    id: 7,
    authProvider: 'apple',
    username: 'Ada Lovelace',
    email: 'ada@privaterelay.appleid.com',
    photo: null,
    emailVerifiedAt: new Date(),
    appleSub: null,
    appleRefreshToken: null,
    kind: 'person',
    botOwnerId: null,
    botWorkspaceId: null,
    botInvokers: null,
    botLastSeenAt: null,
    presenceAway: false,
    presenceShowDocument: true,
    analyticsRecordViews: true,
    locale: null,
    onboardingUseCase: null,
    onboardingPromptedAt: null,
    onboardingChecklistDismissedAt: null,
    onboardingTemplateUsedAt: null,
    disabledAt: null,
    ...overrides,
  };
}

function mockResponse() {
  return {
    cookie: jest.fn(),
    clearCookie: jest.fn(),
    redirect: jest.fn(),
  };
}

describe('AuthController — Sign in with Apple', () => {
  const saved = { ...process.env };

  const authService = {
    createTokens: jest.fn(() => ({
      accessToken: 'access',
      refreshToken: 'refresh',
    })),
  } as unknown as AuthService;

  const userService = {
    user: jest.fn(),
    findOrCreateUser: jest.fn(),
    updateUser: jest.fn(),
    claimGithubWorkspaces: jest.fn(),
  };

  const configService = {
    get: jest.fn((key: string) =>
      key === 'FRONTEND_URL' ? FRONTEND : undefined,
    ),
  } as unknown as ConfigService;

  const identify = jest.fn();
  const apple = { identify } as unknown as AppleSignInService;

  let store: CliAuthStore;
  let controller: AuthController;

  beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(process.env, APPLE_ENV);
    process.env.GITHUB_CALLBACK_URL =
      'https://api.example.com/auth/github/callback';
    process.env.WAFFLEBASE_MOBILE_SIGNIN = 'true';
    delete process.env.COOKIE_SECURE;
    store = new CliAuthStore();
    controller = new AuthController(
      authService,
      userService as unknown as UserService,
      configService,
      store,
      apple,
      {} as LocalLoginService,
      {} as OidcSignInService,
    );
    identify.mockResolvedValue({
      sub: 'apple-sub',
      email: 'ada@privaterelay.appleid.com',
      emailVerified: true,
    });
    userService.user.mockResolvedValue(null);
    userService.findOrCreateUser.mockResolvedValue(person());
    userService.updateUser.mockImplementation(
      ({ data }: { data: Partial<User> }) => Promise.resolve(person(data)),
    );
  });

  afterEach(() => {
    process.env = { ...saved };
  });

  function callback(
    body: Record<string, unknown>,
    cookies: Record<string, string> = {},
  ) {
    const req = { body, cookies, headers: {} } as unknown as Request;
    const res = mockResponse();
    const done = controller.appleAuthCallback(req, res as unknown as Response);
    return { res, done };
  }

  /** A browser login this test's "browser" started. */
  function webLogin() {
    const { secret, state } = createWebOAuthState();
    return { secret, state, cookies: { [COOKIE]: secret } };
  }

  /** An iOS-app login, as `AppleAuthGuard` mints it. */
  function mobileLogin() {
    const { stateToken, csrf } = store.createState(
      'mobile',
      undefined,
      NONCE,
      CHALLENGE,
    );
    return { state: stateToken, cookies: { [COOKIE]: csrf }, csrf };
  }

  describe('GET /auth/providers', () => {
    it('reports Apple off until it is configured', () => {
      delete process.env.APPLE_SIGNIN_KEY_ID;
      const off = controller.authProviders();
      expect(off.apple).toBe(false);
      expect(off.desktop.apple).toBe(false);
      expect(off.mobile.apple).toBe(false);

      process.env.APPLE_SIGNIN_KEY_ID = 'KEY123';
      const on = controller.authProviders();
      expect(on.apple).toBe(true);
      expect(on.desktop.apple).toBe(true);
      expect(on.mobile.apple).toBe(true);
    });

    it('reports mobile Apple only where mobile sign-in is opted in', () => {
      delete process.env.WAFFLEBASE_MOBILE_SIGNIN;
      expect(controller.authProviders().mobile).toEqual({
        github: false,
        apple: false,
      });
      expect(controller.authProviders().apple).toBe(true);
    });

    it('reports native Apple only where the CLI gate allows it', () => {
      process.env.GITHUB_CALLBACK_URL =
        'http://wafflebase.example.com/auth/github/callback';
      const providers = controller.authProviders();
      expect(providers.apple).toBe(true);
      expect(providers.desktop.apple).toBe(false);
      expect(providers.mobile.apple).toBe(false);
    });

    it('reports Apple off on an http callback URL', () => {
      process.env.APPLE_SIGNIN_CALLBACK_URL =
        'http://api.example.com/auth/apple/callback';
      expect(controller.authProviders().apple).toBe(false);
    });
  });

  describe('browser login', () => {
    it('signs a new user in by verified email and links the sub', async () => {
      const login = webLogin();
      const { res, done } = callback(
        {
          state: login.state,
          code: 'the-code',
          user: JSON.stringify({ name: { firstName: 'Ada', lastName: 'L' } }),
        },
        login.cookies,
      );
      await done;

      expect(identify).toHaveBeenCalledWith(
        'the-code',
        appleNonceFor(login.secret),
      );
      expect(userService.user).toHaveBeenCalledWith({ appleSub: 'apple-sub' });
      expect(userService.findOrCreateUser).toHaveBeenCalledWith(
        {
          authProvider: 'apple',
          username: 'Ada L',
          email: 'ada@privaterelay.appleid.com',
          photo: undefined,
        },
        { inviteToken: null },
      );
      expect(userService.updateUser).toHaveBeenCalledWith({
        where: { id: 7 },
        data: { appleSub: 'apple-sub' },
      });
      expect(res.cookie).toHaveBeenCalledWith(
        '__Host-wafflebase_session',
        'access',
        expect.anything(),
      );
      expect(res.redirect).toHaveBeenCalledWith(303, FRONTEND);
      // The cookie is spent whatever the outcome.
      expect(res.clearCookie).toHaveBeenCalledWith(
        COOKIE,
        expect.objectContaining({ sameSite: 'none', secure: true }),
      );
    });

    // `useSecureCookies()` reads `GITHUB_CALLBACK_URL`, not Apple's; on an
    // install whose GitHub URL is http (or unset, outside production) it
    // says no. The Apple flow only runs on an https callback, so its session
    // must be `Secure` anyway — and the shared answer must not move, since it
    // gates the GitHub and CLI flows too.
    it.each([
      ['an http GitHub callback URL', 'http://api.example.com/cb'],
      ['no GitHub callback URL', undefined],
    ])(
      'mints Secure session cookies with %s',
      async (_label, githubCallback) => {
        if (githubCallback === undefined) {
          delete process.env.GITHUB_CALLBACK_URL;
        } else {
          process.env.GITHUB_CALLBACK_URL = githubCallback;
        }
        process.env.NODE_ENV = 'development';
        expect(useSecureCookies()).toBe(false);

        const login = webLogin();
        const { res, done } = callback(
          { state: login.state, code: 'c' },
          login.cookies,
        );
        await done;

        expect(res.redirect).toHaveBeenCalledWith(303, FRONTEND);
        for (const name of ['wafflebase_session', 'wafflebase_refresh']) {
          expect(res.cookie).toHaveBeenCalledWith(
            name,
            expect.any(String),
            expect.objectContaining({
              secure: true,
              httpOnly: true,
              sameSite: 'lax',
            }),
          );
        }
        // The deployment-wide answer is untouched by the Apple flow.
        expect(useSecureCookies()).toBe(false);
      },
    );

    it('keeps COOKIE_SECURE=true sessions Secure and __Host- named', async () => {
      process.env.COOKIE_SECURE = 'true';
      const login = webLogin();
      const { res, done } = callback(
        { state: login.state, code: 'c' },
        login.cookies,
      );
      await done;
      expect(res.cookie).toHaveBeenCalledWith(
        '__Host-wafflebase_session',
        'access',
        expect.objectContaining({ secure: true }),
      );
    });

    it('finds a linked user by sub, with or without an email', async () => {
      userService.user.mockResolvedValue(person({ appleSub: 'apple-sub' }));
      identify.mockResolvedValue({ sub: 'apple-sub', emailVerified: false });
      const login = webLogin();
      const { res, done } = callback(
        { state: login.state, code: 'c' },
        login.cookies,
      );
      await done;
      expect(userService.findOrCreateUser).not.toHaveBeenCalled();
      expect(userService.updateUser).not.toHaveBeenCalled();
      expect(res.redirect).toHaveBeenCalledWith(303, FRONTEND);
    });

    it('keeps the refresh token, sealed, for revocation on deletion', async () => {
      process.env.WAFFLEBASE_SECRETS_ENCRYPTION_KEY = '33'.repeat(32);
      userService.user.mockResolvedValue(person({ appleSub: 'apple-sub' }));
      identify.mockResolvedValue({
        sub: 'apple-sub',
        emailVerified: false,
        refreshToken: 'r.apple',
      });
      const login = webLogin();
      const { res, done } = callback(
        { state: login.state, code: 'c' },
        login.cookies,
      );
      await done;
      expect(userService.updateUser).toHaveBeenCalledTimes(1);
      const [{ where, data }] = userService.updateUser.mock.calls[0] as [
        { where: { id: number }; data: { appleRefreshToken: string } },
      ];
      expect(where).toEqual({ id: 7 });
      expect(data.appleRefreshToken).not.toContain('r.apple');
      expect(openAppleRefreshToken(data.appleRefreshToken)).toBe('r.apple');
      expect(res.redirect).toHaveBeenCalledWith(303, FRONTEND);
    });

    it('keeps the sign-in when linking the sub fails', async () => {
      userService.updateUser.mockRejectedValue(new Error('P2002'));
      const login = webLogin();
      const { res, done } = callback(
        { state: login.state, code: 'c' },
        login.cookies,
      );
      await done;
      expect(res.redirect).toHaveBeenCalledWith(303, FRONTEND);
    });

    it.each([
      ['no state', undefined],
      ['an empty state', ''],
      ['a repeated state', ['web.a', 'web.b']],
    ])('refuses %s before touching the code', async (_label, state) => {
      const login = webLogin();
      const { res, done } = callback({ state, code: 'c' }, login.cookies);
      await done;
      expect(identify).not.toHaveBeenCalled();
      expect(res.redirect).toHaveBeenCalledWith(
        303,
        `${FRONTEND}/login?error=oauth_state`,
      );
    });

    it('refuses a state this browser did not start (login CSRF)', async () => {
      const attacker = webLogin();
      const victim = webLogin();
      const { res, done } = callback(
        { state: attacker.state, code: 'attackers-code' },
        victim.cookies,
      );
      await done;
      expect(identify).not.toHaveBeenCalled();
      expect(res.redirect).toHaveBeenCalledWith(
        303,
        `${FRONTEND}/login?error=oauth_state`,
      );
    });

    it('refuses a replayed state once its cookie is spent', async () => {
      const login = webLogin();
      const first = callback({ state: login.state, code: 'c' }, login.cookies);
      await first.done;
      expect(first.res.clearCookie).toHaveBeenCalledWith(
        COOKIE,
        expect.anything(),
      );
      // The browser no longer has the cookie; the POST is replayed.
      const replay = callback({ state: login.state, code: 'c' });
      await replay.done;
      expect(identify).toHaveBeenCalledTimes(1);
      expect(replay.res.redirect).toHaveBeenCalledWith(
        303,
        `${FRONTEND}/login?error=oauth_state`,
      );
    });

    it('reports a bad ID token on the sign-in page', async () => {
      identify.mockRejectedValue(new AppleSignInError('id_token aud'));
      const login = webLogin();
      const { res, done } = callback(
        { state: login.state, code: 'c' },
        login.cookies,
      );
      await done;
      expect(res.redirect).toHaveBeenCalledWith(
        303,
        `${FRONTEND}/login?error=apple_failed`,
      );
      expect(userService.findOrCreateUser).not.toHaveBeenCalled();
      expect(res.cookie).not.toHaveBeenCalled();
    });

    it('reports a cancelled authorization without redeeming anything', async () => {
      const login = webLogin();
      const { res, done } = callback(
        { state: login.state, error: 'user_cancelled_authorize' },
        login.cookies,
      );
      await done;
      expect(identify).not.toHaveBeenCalled();
      expect(res.redirect).toHaveBeenCalledWith(
        303,
        `${FRONTEND}/login?error=oauth_denied`,
      );
    });

    it('refuses a callback with no code', async () => {
      const login = webLogin();
      const { res, done } = callback({ state: login.state }, login.cookies);
      await done;
      expect(res.redirect).toHaveBeenCalledWith(
        303,
        `${FRONTEND}/login?error=apple_failed`,
      );
    });

    it.each([
      ['no email', { sub: 's' }, 'no_email'],
      [
        'an unverified email',
        { sub: 's', email: 'a@example.com', emailVerified: false },
        'unverified_email',
      ],
    ])(
      'refuses an unlinked identity with %s',
      async (_label, identity, error) => {
        identify.mockResolvedValue({ emailVerified: false, ...identity });
        const login = webLogin();
        const { res, done } = callback(
          { state: login.state, code: 'c' },
          login.cookies,
        );
        await done;
        expect(userService.findOrCreateUser).not.toHaveBeenCalled();
        expect(res.redirect).toHaveBeenCalledWith(
          303,
          `${FRONTEND}/login?error=${error}`,
        );
      },
    );

    it('applies the cross-provider merge rule', async () => {
      userService.findOrCreateUser.mockRejectedValue(
        new EmailProviderConflictError('github'),
      );
      const login = webLogin();
      const { res, done } = callback(
        { state: login.state, code: 'c' },
        login.cookies,
      );
      await done;
      expect(res.redirect).toHaveBeenCalledWith(
        303,
        `${FRONTEND}/login?error=email_conflict`,
      );
    });

    it('never signs in a bot linked to the sub', async () => {
      userService.user.mockResolvedValue(
        person({ appleSub: 'apple-sub', kind: 'bot' }),
      );
      const login = webLogin();
      const { res, done } = callback(
        { state: login.state, code: 'c' },
        login.cookies,
      );
      await done;
      expect(res.redirect).toHaveBeenCalledWith(
        303,
        `${FRONTEND}/login?error=bot_account`,
      );
      expect(res.cookie).not.toHaveBeenCalled();
    });
  });

  describe('iOS app login (mode=mobile)', () => {
    it('sends a PKCE-bound code to the app scheme with its nonce', async () => {
      const login = mobileLogin();
      const { res, done } = callback(
        { state: login.state, code: 'c' },
        login.cookies,
      );
      await done;

      expect(identify).toHaveBeenCalledWith('c', appleNonceFor(login.csrf));
      const [status, target] = res.redirect.mock.calls[0] as [number, string];
      expect(status).toBe(303);
      const url = new URL(target);
      expect(`${url.protocol}//${url.host}${url.pathname}`).toBe(
        'wafflebase://auth/callback',
      );
      expect(url.searchParams.get('state')).toBe(NONCE);
      // No session on the browser: the code redeems in the app's webview.
      expect(res.cookie).not.toHaveBeenCalled();

      // Redeemable exactly once, with the verifier, at the session endpoint.
      const code = url.searchParams.get('code')!;
      expect(store.consumeCode(code, VERIFIER, ['desktop', 'mobile'])).toBe(7);
      expect(store.consumeCode(code, VERIFIER, ['desktop', 'mobile'])).toBe(
        undefined,
      );
    });

    it('reports a refusal to the app scheme', async () => {
      identify.mockResolvedValue({ sub: 's', emailVerified: false });
      const login = mobileLogin();
      const { res, done } = callback(
        { state: login.state, code: 'c' },
        login.cookies,
      );
      await done;
      expect(res.redirect).toHaveBeenCalledWith(
        303,
        `wafflebase://auth/callback?error=no_email&state=${NONCE}`,
      );
    });

    it('reports a bad ID token to the app scheme', async () => {
      identify.mockRejectedValue(new AppleSignInError('nonce'));
      const login = mobileLogin();
      const { res, done } = callback(
        { state: login.state, code: 'c' },
        login.cookies,
      );
      await done;
      expect(res.redirect).toHaveBeenCalledWith(
        303,
        `wafflebase://auth/callback?error=apple_failed&state=${NONCE}`,
      );
    });

    it('refuses a native state without the cookie that started it', async () => {
      const login = mobileLogin();
      const { done } = callback({ state: login.state, code: 'c' });
      await expect(done).rejects.toThrow(BadRequestException);
      expect(identify).not.toHaveBeenCalled();
    });

    it('refuses a replayed native state', async () => {
      const login = mobileLogin();
      await callback({ state: login.state, code: 'c' }, login.cookies).done;
      await expect(
        callback({ state: login.state, code: 'c' }, login.cookies).done,
      ).rejects.toThrow(BadRequestException);
      expect(identify).toHaveBeenCalledTimes(1);
    });

    it('refuses a CLI state, which only a GitHub start mints', async () => {
      const { stateToken, csrf } = store.createState(
        'cli',
        49152,
        NONCE,
        CHALLENGE,
      );
      await expect(
        callback({ state: stateToken, code: 'c' }, { [COOKIE]: csrf }).done,
      ).rejects.toThrow(BadRequestException);
      expect(identify).not.toHaveBeenCalled();
    });
  });

  it('redirects GET /auth/apple to the URL the guard minted', async () => {
    const res = mockResponse();
    await controller.appleAuth(
      {
        __appleAuthorizeUrl: 'https://appleid.apple.com/auth/authorize?x',
      } as never,
      res as unknown as Response,
    );
    expect(res.redirect).toHaveBeenCalledWith(
      'https://appleid.apple.com/auth/authorize?x',
    );
  });
});
