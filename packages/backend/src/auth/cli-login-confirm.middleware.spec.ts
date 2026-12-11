import type { NextFunction, Request, Response } from 'express';
import {
  cliConfirmCookieName,
  cliConfirmToken,
  CliLoginConfirmMiddleware,
} from './cli-login-confirm.middleware';

/**
 * `GET /auth/github?mode=cli&port=…` is unauthenticated and takes the
 * loopback port off the query string, so a page the victim visits can
 * navigate them to it and have the backend mint an auth code for the
 * *victim* addressed at a port the attacker picked. The loopback nonce
 * cannot cover that direction — the attacker chose the nonce — so the
 * gate is a click the attacker cannot forge.
 */
describe('CliLoginConfirmMiddleware', () => {
  const middleware = new CliLoginConfirmMiddleware();

  // The middleware shows nothing at all where the confirm cookie is
  // plantable (`cliLoginAvailable`), and that now needs positive evidence of
  // a trustworthy origin rather than merely the absence of a cleartext one.
  // Loopback is that evidence, and it is where the flow is actually run;
  // pinning it also keeps a developer's own `.env` out of the verdict.
  const originalEnv = {
    GITHUB_CALLBACK_URL: process.env.GITHUB_CALLBACK_URL,
    COOKIE_SECURE: process.env.COOKIE_SECURE,
  };

  beforeEach(() => {
    process.env.GITHUB_CALLBACK_URL =
      'http://localhost:3000/auth/github/callback';
    delete process.env.COOKIE_SECURE;
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  function run(
    query: Record<string, unknown>,
    cookies: Record<string, string> = {},
    headers: Record<string, string> = {},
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

  it('lets a browser login through untouched', () => {
    const { res, next } = run({});

    expect(next).toHaveBeenCalled();
    expect(res.send).not.toHaveBeenCalled();
  });

  it('answers an unconfirmed CLI login with the confirmation page', () => {
    const { res, next } = run({ mode: 'cli', port: '49152' });

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    const [html] = res.send.mock.calls[0] as [string];
    expect(html).toContain('Continue');
    // Clickjacking would turn the confirmation back into a silent click.
    expect(res.setHeader).toHaveBeenCalledWith('X-Frame-Options', 'DENY');
    // The `?confirm=` in the page is derived from the cookie *and* the
    // parameters displayed: an attacker who mints one against their own
    // cookie cannot pass the victim's check, and a token minted for one
    // port does not verify against another (see `cliConfirmToken`).
    const [, secret] = res.cookie.mock.calls[0] as [string, string];
    expect(html).toContain(
      `confirm=${encodeURIComponent(cliConfirmToken(secret, 49152))}`,
    );
    expect(html).not.toContain(encodeURIComponent(secret));
  });

  /**
   * The Continue link is the only way the login's parameters survive the
   * confirmation hop: the click re-enters `/auth/github`, and whatever
   * the href omits is simply gone by the time the guard runs. Drop the
   * `nonce` and the CLI's loopback server refuses every genuine redirect
   * ("the redirect carried no `state`") until the wait times out; drop
   * the `port` and the callback has nowhere to redirect. Neither shows
   * up as a failure anywhere else, so it is asserted here.
   */
  it('carries the CLI port, nonce and challenge into the Continue link', () => {
    const nonce = 'a'.repeat(64);
    const challenge = 'c'.repeat(43);
    const { res } = run({ mode: 'cli', port: '49152', nonce, challenge });

    const [html] = res.send.mock.calls[0] as [string];
    // The href is HTML-escaped in the attribute (`&` → `&amp;`); read
    // the URL a browser would actually navigate to.
    const href = (
      /class="button" href="([^"]+)"/.exec(html)?.[1] ?? ''
    ).replace(/&amp;/g, '&');
    const params = new URLSearchParams(href.split('?')[1] ?? '');

    expect(href.startsWith('/auth/github?')).toBe(true);
    expect(params.get('mode')).toBe('cli');
    expect(params.get('port')).toBe('49152');
    expect(params.get('nonce')).toBe(nonce);
    // Dropped here, the guard registers no PKCE challenge and the
    // callback refuses to mint a code at all.
    expect(params.get('challenge')).toBe(challenge);
  });

  it('proceeds when the confirm param matches the cookie', () => {
    const nonce = 'a'.repeat(64);
    const { req, res, next } = run(
      {
        mode: 'cli',
        port: '49152',
        nonce,
        confirm: cliConfirmToken('secret-value', 49152, nonce),
      },
      { [cliConfirmCookieName()]: 'secret-value' },
    );

    expect(next).toHaveBeenCalled();
    expect(req.__cliConfirmed).toBe(true);
    // Single use.
    expect(res.clearCookie).toHaveBeenCalledWith(
      cliConfirmCookieName(),
      expect.any(Object),
    );
  });

  // Equal lengths on both sides, so the refusal has to come from
  // comparing the contents rather than from a length check standing in
  // for the comparison.
  it('re-prompts when the confirm param does not match the cookie', () => {
    const { req, res, next } = run(
      { mode: 'cli', port: '49152', confirm: 'a'.repeat(43) },
      { [cliConfirmCookieName()]: 'b'.repeat(43) },
    );

    expect(next).not.toHaveBeenCalled();
    expect(req.__cliConfirmed).toBeUndefined();
    expect(res.send).toHaveBeenCalled();
  });

  /**
   * The whole defence is that a person read the port on the page they
   * clicked. A confirmation that verified against *any* parameters would
   * let an attacker who obtained one legitimate click re-point the same
   * link at a loopback listener of their own without the victim ever
   * being shown the new port.
   */
  it('re-prompts when a confirmation is replayed against another port', () => {
    const nonce = 'a'.repeat(64);
    const confirm = cliConfirmToken('secret-value', 49152, nonce);
    const { req, res, next } = run(
      { mode: 'cli', port: '49153', nonce, confirm },
      { [cliConfirmCookieName()]: 'secret-value' },
    );

    expect(next).not.toHaveBeenCalled();
    expect(req.__cliConfirmed).toBeUndefined();
    expect(res.send).toHaveBeenCalled();
  });

  it('re-prompts when a confirmation is replayed against another challenge', () => {
    const nonce = 'a'.repeat(64);
    const confirm = cliConfirmToken(
      'secret-value',
      49152,
      nonce,
      'c'.repeat(43),
    );
    const { req, next } = run(
      {
        mode: 'cli',
        port: '49152',
        nonce,
        challenge: 'd'.repeat(43),
        confirm,
      },
      { [cliConfirmCookieName()]: 'secret-value' },
    );

    expect(next).not.toHaveBeenCalled();
    expect(req.__cliConfirmed).toBeUndefined();
  });

  it('re-prompts when the confirm param arrives with no cookie', () => {
    const { req, next } = run({
      mode: 'cli',
      port: '49152',
      confirm: 'attacker-minted',
    });

    expect(next).not.toHaveBeenCalled();
    expect(req.__cliConfirmed).toBeUndefined();
  });

  /**
   * The desktop app's sign-in (`?mode=desktop`) runs the same gate. The page
   * has to name the app — a person who launched no `wafflebase login` would
   * otherwise be told to close a page for a sign-in they did start — and the
   * link has to keep `mode=desktop`, or the code would be minted as a CLI
   * code that the app's handoff cannot redeem.
   */
  describe('mode=desktop', () => {
    const nonce = 'd'.repeat(64);
    const challenge = 'c'.repeat(43);

    function continueHref(html: string) {
      return (/class="button" href="([^"]+)"/.exec(html)?.[1] ?? '').replace(
        /&amp;/g,
        '&',
      );
    }

    it('answers with a confirmation page that names the desktop app', () => {
      const { res, next } = run({
        mode: 'desktop',
        port: '51234',
        nonce,
        challenge,
      });

      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.setHeader).toHaveBeenCalledWith('X-Frame-Options', 'DENY');
      const [html] = res.send.mock.calls[0] as [string];
      expect(html).toContain('<title>Wafflebase desktop app sign-in</title>');
      expect(html).toContain(
        'Continue signing in to the Wafflebase desktop app?',
      );
      expect(html).toContain('port 51234');
      expect(html).not.toContain('wafflebase login');
      expect(html).not.toContain('command-line');

      const href = continueHref(html);
      const params = new URLSearchParams(href.split('?')[1] ?? '');
      expect(href.startsWith('/auth/github?')).toBe(true);
      expect(params.get('mode')).toBe('desktop');
      expect(params.get('port')).toBe('51234');
      expect(params.get('nonce')).toBe(nonce);
      expect(params.get('challenge')).toBe(challenge);
      const [, secret] = res.cookie.mock.calls[0] as [string, string];
      expect(params.get('confirm')).toBe(
        cliConfirmToken(secret, 51234, nonce, challenge, 'desktop'),
      );
    });

    it('proceeds when the confirm param matches the cookie', () => {
      const { req, next } = run(
        {
          mode: 'desktop',
          port: '51234',
          nonce,
          challenge,
          confirm: cliConfirmToken(
            'secret-value',
            51234,
            nonce,
            challenge,
            'desktop',
          ),
        },
        { [cliConfirmCookieName()]: 'secret-value' },
      );

      expect(next).toHaveBeenCalled();
      expect(req.__cliConfirmed).toBe(true);
    });

    it('does not let a click consented for one mode start the other', () => {
      const cliToken = cliConfirmToken('secret-value', 51234, nonce, challenge);
      const asDesktop = run(
        { mode: 'desktop', port: '51234', nonce, challenge, confirm: cliToken },
        { [cliConfirmCookieName()]: 'secret-value' },
      );
      expect(asDesktop.next).not.toHaveBeenCalled();
      expect(asDesktop.req.__cliConfirmed).toBeUndefined();

      const desktopToken = cliConfirmToken(
        'secret-value',
        51234,
        nonce,
        challenge,
        'desktop',
      );
      const asCli = run(
        { mode: 'cli', port: '51234', nonce, challenge, confirm: desktopToken },
        { [cliConfirmCookieName()]: 'secret-value' },
      );
      expect(asCli.next).not.toHaveBeenCalled();
      expect(asCli.req.__cliConfirmed).toBeUndefined();
    });

    it('shows no confirmation page where the cookie is plantable', () => {
      process.env.GITHUB_CALLBACK_URL =
        'http://wafflebase.example.com/auth/github/callback';

      const { res, next } = run({ mode: 'desktop', port: '51234' });

      expect(next).toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
      expect(res.cookie).not.toHaveBeenCalled();
    });

    it('lets an unknown mode through as an ordinary browser login', () => {
      const { res, next } = run({ mode: 'tablet', port: '51234' });

      expect(next).toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
    });
  });

  /**
   * The iOS app's start has no port, so the page names none and the link
   * carries none — but it is consent all the same, and signed over the
   * mode, nonce and challenge it shows.
   */
  describe('mode=mobile', () => {
    const nonce = 'e'.repeat(64);
    const challenge = 'c'.repeat(43);
    // What the system browser sends for a start the app handed it; iOS 16.4
    // (the app's floor) always sends one.
    const fromApp = { 'sec-fetch-site': 'none' };
    const runMobile = (
      query: Record<string, unknown>,
      cookies: Record<string, string> = {},
      headers: Record<string, string> = fromApp,
    ) => run(query, cookies, headers);
    const savedMobileSignIn = process.env.WAFFLEBASE_MOBILE_SIGNIN;

    beforeEach(() => {
      process.env.WAFFLEBASE_MOBILE_SIGNIN = 'true';
    });

    afterEach(() => {
      if (savedMobileSignIn === undefined) {
        delete process.env.WAFFLEBASE_MOBILE_SIGNIN;
      } else {
        process.env.WAFFLEBASE_MOBILE_SIGNIN = savedMobileSignIn;
      }
    });

    function continueHref(html: string) {
      return (/class="button" href="([^"]+)"/.exec(html)?.[1] ?? '').replace(
        /&amp;/g,
        '&',
      );
    }

    it('answers with a confirmation page that names the app and no port', () => {
      const { res, next } = runMobile({ mode: 'mobile', nonce, challenge });

      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.setHeader).toHaveBeenCalledWith('X-Frame-Options', 'DENY');
      const [html] = res.send.mock.calls[0] as [string];
      expect(html).toContain('<title>Wafflebase app sign-in</title>');
      expect(html).toContain('Continue signing in to the Wafflebase app?');
      expect(html).toContain('in the Wafflebase app on this device');
      expect(html).toContain(
        'If you did not tap Sign in inside the Wafflebase app a moment ago',
      );
      expect(html).not.toMatch(/port \d/);

      const href = continueHref(html);
      const params = new URLSearchParams(href.split('?')[1] ?? '');
      expect(params.get('mode')).toBe('mobile');
      expect(params.has('port')).toBe(false);
      expect(params.get('nonce')).toBe(nonce);
      expect(params.get('challenge')).toBe(challenge);
      const [, secret] = res.cookie.mock.calls[0] as [string, string];
      expect(params.get('confirm')).toBe(
        cliConfirmToken(secret, undefined, nonce, challenge, 'mobile'),
      );
    });

    it('proceeds when the confirm param matches the cookie', () => {
      const { req, next } = runMobile(
        {
          mode: 'mobile',
          nonce,
          challenge,
          confirm: cliConfirmToken(
            'secret-value',
            undefined,
            nonce,
            challenge,
            'mobile',
          ),
        },
        { [cliConfirmCookieName()]: 'secret-value' },
      );

      expect(next).toHaveBeenCalled();
      expect(req.__cliConfirmed).toBe(true);
    });

    it('does not let a desktop click start a mobile login', () => {
      const desktopToken = cliConfirmToken(
        'secret-value',
        51234,
        nonce,
        challenge,
        'desktop',
      );
      const { req, next } = runMobile(
        { mode: 'mobile', nonce, challenge, confirm: desktopToken },
        { [cliConfirmCookieName()]: 'secret-value' },
      );
      expect(next).not.toHaveBeenCalled();
      expect(req.__cliConfirmed).toBeUndefined();
    });

    /**
     * The page is the only gate against an app that starts its own login and
     * claims the scheme the code comes back on, so a start another site
     * navigated the browser into must not reach it. Handed on unconfirmed,
     * the guard answers it with its cross-site 400.
     */
    it('shows no confirmation page for a cross-site mobile start', () => {
      const { req, res, next } = runMobile(
        { mode: 'mobile', nonce, challenge },
        {},
        { 'sec-fetch-site': 'cross-site' },
      );
      expect(next).toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
      expect(res.cookie).not.toHaveBeenCalled();
      expect(req.__cliConfirmed).toBeUndefined();
    });

    it('shows no confirmation page for a mobile start with no Sec-Fetch-Site', () => {
      // Safari before 16.4 sends none, so it cannot say whether another
      // site navigated it here.
      const { req, res, next } = runMobile(
        { mode: 'mobile', nonce, challenge },
        {},
        {},
      );
      expect(next).toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
      expect(res.cookie).not.toHaveBeenCalled();
      expect(req.__cliConfirmed).toBeUndefined();
    });

    /**
     * A sibling subdomain is not this origin: a page there one tap from a
     * mobile code is the same attack as a cross-site one, so it gets no
     * page either.
     */
    it('shows no confirmation page for a same-site mobile start', () => {
      const { req, res, next } = runMobile(
        { mode: 'mobile', nonce, challenge },
        {},
        { 'sec-fetch-site': 'same-site' },
      );
      expect(next).toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
      expect(res.cookie).not.toHaveBeenCalled();
      expect(req.__cliConfirmed).toBeUndefined();
    });

    /**
     * Off unless the deployment opts in: no page to click through, and
     * handed on unconfirmed so the guard answers the 400 that says so.
     */
    it('shows no confirmation page where mobile sign-in is not enabled', () => {
      for (const value of [undefined, 'false', 'yes']) {
        if (value === undefined) {
          delete process.env.WAFFLEBASE_MOBILE_SIGNIN;
        } else {
          process.env.WAFFLEBASE_MOBILE_SIGNIN = value;
        }
        const { req, res, next } = runMobile({
          mode: 'mobile',
          nonce,
          challenge,
        });
        expect(next).toHaveBeenCalled();
        expect(res.send).not.toHaveBeenCalled();
        expect(res.cookie).not.toHaveBeenCalled();
        expect(req.__cliConfirmed).toBeUndefined();
      }
    });

    it('still shows the page to a start the system browser opened', () => {
      const { res, next } = runMobile(
        { mode: 'mobile', nonce, challenge },
        {},
        { 'sec-fetch-site': 'none' },
      );
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.cookie).toHaveBeenCalled();
    });

    /**
     * `same-origin` is the Continue click's verdict, and that click carries
     * the confirm token. A start without one from a same-origin page is a
     * link on this deployment (a hyperlink in a shared document) and must
     * not reach the page.
     */
    it('shows no confirmation page for a same-origin start with no confirm token', () => {
      const { req, res, next } = runMobile(
        { mode: 'mobile', nonce, challenge },
        {},
        { 'sec-fetch-site': 'same-origin' },
      );
      expect(next).toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
      expect(res.cookie).not.toHaveBeenCalled();
      expect(req.__cliConfirmed).toBeUndefined();
    });

    it('still confirms the same-origin Continue click', () => {
      const { req, next } = runMobile(
        {
          mode: 'mobile',
          nonce,
          challenge,
          confirm: cliConfirmToken(
            'secret-value',
            undefined,
            nonce,
            challenge,
            'mobile',
          ),
        },
        { [cliConfirmCookieName()]: 'secret-value' },
        { 'sec-fetch-site': 'same-origin' },
      );
      expect(next).toHaveBeenCalled();
      expect(req.__cliConfirmed).toBe(true);
    });

    it('passes a start missing its nonce or challenge to the guard', () => {
      for (const query of [
        { mode: 'mobile', nonce },
        { mode: 'mobile', challenge },
      ]) {
        const { res, next } = runMobile(query);
        expect(next).toHaveBeenCalled();
        expect(res.send).not.toHaveBeenCalled();
      }
    });
  });

  it('passes an unusable CLI port through to the ordinary browser login', () => {
    const { res, next } = run({ mode: 'cli', port: '80' });

    expect(next).toHaveBeenCalled();
    expect(res.send).not.toHaveBeenCalled();
  });

  /**
   * On a cleartext non-loopback origin this cookie cannot be `Secure`, so
   * anything on the path or on a sibling subdomain can plant it and walk
   * itself through the gate. There is no consent to obtain there: the
   * request falls through to `GitHubAuthGuard`, which refuses the CLI login
   * outright, rather than being shown a page that proves nothing.
   */
  it('shows no confirmation page where the cookie is plantable', () => {
    const previousUrl = process.env.GITHUB_CALLBACK_URL;
    process.env.GITHUB_CALLBACK_URL =
      'http://wafflebase.example.com/auth/github/callback';
    try {
      const { res, next } = run({ mode: 'cli', port: '49152' });

      expect(next).toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
      expect(res.cookie).not.toHaveBeenCalled();
    } finally {
      if (previousUrl === undefined) delete process.env.GITHUB_CALLBACK_URL;
      else process.env.GITHUB_CALLBACK_URL = previousUrl;
    }
  });

  /**
   * The click is proven by possession of this cookie alone, so it needs
   * the same host binding as the OAuth state cookie: without `__Host-`,
   * a foothold on any sibling subdomain can write one with `Domain=` set
   * and walk itself through the gate with the `?confirm=` it minted. The
   * prefix is only honoured with `Secure` and `Path=/`, so all three are
   * asserted together — a prefixed cookie missing either is dropped by
   * the browser, which would break every CLI login instead.
   */
  it('prefixes the confirm cookie with __Host- where cookies are Secure', () => {
    const previous = process.env.NODE_ENV;
    const previousUrl = process.env.GITHUB_CALLBACK_URL;
    process.env.NODE_ENV = 'production';
    // `useSecureCookies()` reads the callback URL ahead of `NODE_ENV`, so a
    // developer's own `.env` (`http://localhost:3000/...`) would otherwise
    // decide this assertion and the suite would pass only in CI.
    delete process.env.GITHUB_CALLBACK_URL;
    try {
      const { res } = run({ mode: 'cli', port: '49152' });

      expect(res.cookie).toHaveBeenCalledWith(
        '__Host-wafflebase_cli_confirm',
        expect.any(String),
        expect.objectContaining({
          httpOnly: true,
          sameSite: 'lax',
          secure: true,
          path: '/',
        }),
      );
      const [, , options] = res.cookie.mock.calls[0] as [
        string,
        string,
        Record<string, unknown>,
      ];
      expect(options.domain).toBeUndefined();
    } finally {
      process.env.NODE_ENV = previous;
      if (previousUrl === undefined) delete process.env.GITHUB_CALLBACK_URL;
      else process.env.GITHUB_CALLBACK_URL = previousUrl;
    }
  });
});
