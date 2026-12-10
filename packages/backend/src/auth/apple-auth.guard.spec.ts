import {
  BadRequestException,
  ExecutionContext,
  NotFoundException,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AppleAuthGuard, AppleCallbackGuard } from './apple-auth.guard';
import { appleNonceFor, AppleSignInService } from './apple-signin';
import { CliAuthStore } from './cli-auth.store';
import {
  AppleLoginConfirmMiddleware,
  cliConfirmCookieName,
  cliConfirmToken,
} from './cli-login-confirm.middleware';
import { hashSecret, WEB_STATE_PREFIX } from './oauth-state';

/** A deployment with Sign in with Apple configured, on https. */
const APPLE_ENV = {
  APPLE_SIGNIN_CLIENT_ID: 'io.wafflebase.web',
  APPLE_SIGNIN_TEAM_ID: 'WRGGVTC2RN',
  APPLE_SIGNIN_KEY_ID: 'KEY123',
  APPLE_SIGNIN_PRIVATE_KEY: 'pem',
  APPLE_SIGNIN_CALLBACK_URL: 'https://api.example.com/auth/apple/callback',
};

const NONCE = 'a'.repeat(64);
const CHALLENGE = 'c'.repeat(43);

const saved = { ...process.env };

function configureApple() {
  Object.assign(process.env, APPLE_ENV);
  process.env.GITHUB_CALLBACK_URL =
    'https://api.example.com/auth/github/callback';
  process.env.WAFFLEBASE_MOBILE_SIGNIN = 'true';
  delete process.env.COOKIE_SECURE;
}

afterEach(() => {
  process.env = { ...saved };
});

describe('AppleAuthGuard', () => {
  const store = new CliAuthStore();
  const apple = new AppleSignInService();

  function activate(
    query: Record<string, unknown>,
    extra: Record<string, unknown> = {},
  ) {
    const req: Record<string, unknown> = {
      query,
      headers: { 'sec-fetch-site': 'none' },
      ...extra,
    };
    const res = { cookie: jest.fn() };
    const context = {
      switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
    } as unknown as ExecutionContext;
    const result = new AppleAuthGuard(store, apple).canActivate(context);
    return { req, res, result };
  }

  /** The Apple state cookie's value, from the guard's `res.cookie` calls. */
  function appleCookie(res: { cookie: jest.Mock }) {
    const call = res.cookie.mock.calls.find(
      ([name]) => name === '__Host-wafflebase_apple_state',
    ) as [string, string, Record<string, unknown>] | undefined;
    expect(call).toBeDefined();
    return { value: call![1], options: call![2] };
  }

  beforeEach(configureApple);

  it('answers 404 where Apple is not configured', () => {
    delete process.env.APPLE_SIGNIN_PRIVATE_KEY;
    expect(() => activate({})).toThrow(NotFoundException);
    expect(() => new AppleCallbackGuard().canActivate()).toThrow(
      NotFoundException,
    );
  });

  it('answers 404 where the callback URL is not https', () => {
    process.env.APPLE_SIGNIN_CALLBACK_URL =
      'http://api.example.com/auth/apple/callback';
    expect(() => activate({})).toThrow(NotFoundException);
  });

  it('lets the callback through where Apple is configured', () => {
    expect(new AppleCallbackGuard().canActivate()).toBe(true);
  });

  it('binds a browser login to a SameSite=None cookie, state and nonce', () => {
    const { req, res, result } = activate({ returnTo: '/t/abc' });
    expect(result).toBe(true);

    const cookie = appleCookie(res);
    expect(cookie.options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/',
    });

    const url = new URL(req.__appleAuthorizeUrl as string);
    expect(url.searchParams.get('response_mode')).toBe('form_post');
    expect(url.searchParams.get('state')).toBe(
      WEB_STATE_PREFIX + hashSecret(cookie.value),
    );
    expect(url.searchParams.get('nonce')).toBe(appleNonceFor(cookie.value));

    // `returnTo` survives the cross-site POST only as `SameSite=None`.
    const returnCall = res.cookie.mock.calls.find(([name]) =>
      String(name).includes('wafflebase_login_return'),
    ) as [string, string, Record<string, unknown>];
    expect(returnCall[1]).toBe('/t/abc');
    expect(returnCall[2]).toMatchObject({ sameSite: 'none', secure: true });
  });

  it('drops a returnTo that is not a same-origin path', () => {
    const { res } = activate({ returnTo: '//evil.example' });
    expect(
      res.cookie.mock.calls.some(([name]) =>
        String(name).includes('wafflebase_login_return'),
      ),
    ).toBe(false);
  });

  it('mints a CliAuthStore state for a confirmed mobile start', () => {
    const createState = jest.spyOn(store, 'createState');
    const { req, res } = activate(
      { mode: 'mobile', nonce: NONCE, challenge: CHALLENGE },
      { __cliConfirmed: true },
    );
    expect(createState).toHaveBeenCalledWith(
      'mobile',
      undefined,
      NONCE,
      CHALLENGE,
    );
    const { stateToken, csrf } = createState.mock.results[0].value as {
      stateToken: string;
      csrf: string;
    };
    // The store's csrf secret rides the Apple cookie, not the Lax CLI one.
    expect(appleCookie(res).value).toBe(csrf);
    const url = new URL(req.__appleAuthorizeUrl as string);
    expect(url.searchParams.get('state')).toBe(stateToken);
    expect(url.searchParams.get('nonce')).toBe(appleNonceFor(csrf));
    createState.mockRestore();
  });

  it('runs the GitHub gates on a native start', () => {
    // Not confirmed by the consent page.
    expect(() =>
      activate({ mode: 'mobile', nonce: NONCE, challenge: CHALLENGE }),
    ).toThrow(BadRequestException);
    // Another site navigated the browser into it.
    expect(() =>
      activate(
        { mode: 'mobile', nonce: NONCE, challenge: CHALLENGE },
        {
          __cliConfirmed: true,
          headers: { 'sec-fetch-site': 'cross-site' },
        },
      ),
    ).toThrow(BadRequestException);
    // The deployment has not opted in to mobile sign-in.
    delete process.env.WAFFLEBASE_MOBILE_SIGNIN;
    expect(() =>
      activate(
        { mode: 'mobile', nonce: NONCE, challenge: CHALLENGE },
        { __cliConfirmed: true },
      ),
    ).toThrow(/WAFFLEBASE_MOBILE_SIGNIN/);
  });

  it('refuses mode=cli, which stays a GitHub flow', () => {
    expect(() =>
      activate(
        { mode: 'cli', port: '49152', nonce: NONCE, challenge: CHALLENGE },
        { __cliConfirmed: true },
      ),
    ).toThrow(/wafflebase login/);
  });
});

describe('AppleLoginConfirmMiddleware', () => {
  const middleware = new AppleLoginConfirmMiddleware();

  function run(
    query: Record<string, unknown>,
    cookies: Record<string, string> = {},
    headers: Record<string, string> = { 'sec-fetch-site': 'none' },
  ) {
    const req = { query, cookies, headers } as unknown as Request;
    const res = {
      cookie: jest.fn(),
      clearCookie: jest.fn(),
      setHeader: jest.fn(),
      status: jest.fn(),
      send: jest.fn(),
    };
    res.status.mockReturnValue(res);
    const next = jest.fn() as unknown as NextFunction;
    middleware.use(req, res as unknown as Response, next);
    return { req: req as Request & { __cliConfirmed?: boolean }, res, next };
  }

  beforeEach(configureApple);

  it('shows a mobile start the consent page, continuing to /auth/apple', () => {
    const { res, next } = run({
      mode: 'mobile',
      nonce: NONCE,
      challenge: CHALLENGE,
    });
    expect(next).not.toHaveBeenCalled();
    const html = (res.send.mock.calls as string[][])[0][0];
    expect(html).toContain('href="/auth/apple?mode=mobile&amp;nonce=');
    expect(html).not.toContain('/auth/github');
  });

  it('confirms the Continue click with an Apple-bound token', () => {
    const secret = 'secret-value';
    const confirm = cliConfirmToken(
      secret,
      undefined,
      NONCE,
      CHALLENGE,
      'mobile',
      'apple',
    );
    const { req, next } = run(
      { mode: 'mobile', nonce: NONCE, challenge: CHALLENGE, confirm },
      { [cliConfirmCookieName()]: secret },
      { 'sec-fetch-site': 'same-origin' },
    );
    expect(next).toHaveBeenCalled();
    expect(req.__cliConfirmed).toBe(true);
  });

  it('does not accept a confirmation minted for the GitHub page', () => {
    const secret = 'secret-value';
    const githubToken = cliConfirmToken(
      secret,
      undefined,
      NONCE,
      CHALLENGE,
      'mobile',
    );
    const { req, res } = run(
      {
        mode: 'mobile',
        nonce: NONCE,
        challenge: CHALLENGE,
        confirm: githubToken,
      },
      { [cliConfirmCookieName()]: secret },
      { 'sec-fetch-site': 'same-origin' },
    );
    expect(req.__cliConfirmed).toBeUndefined();
    expect(res.send).not.toHaveBeenCalled();
  });

  it('hands every start on unshown where Apple is not configured', () => {
    delete process.env.APPLE_SIGNIN_CLIENT_ID;
    const { res, next } = run({
      mode: 'mobile',
      nonce: NONCE,
      challenge: CHALLENGE,
    });
    expect(next).toHaveBeenCalled();
    expect(res.send).not.toHaveBeenCalled();
  });

  it('shows no page for mode=cli, which the guard refuses', () => {
    const { res, next } = run({
      mode: 'cli',
      port: '49152',
      nonce: NONCE,
      challenge: CHALLENGE,
    });
    expect(next).toHaveBeenCalled();
    expect(res.send).not.toHaveBeenCalled();
  });
});
