import { CanActivate, ExecutionContext, Logger } from '@nestjs/common';
import {
  cliLoginAvailable,
  GitHubAuthGuard,
  insecureProductionOrigin,
  loopbackCallback,
  parseCliAuthMode,
  parseCliChallenge,
  parseCliNonce,
  parseFetchSite,
  refusedFetchSite,
} from './github-auth.guard';
import { CliAuthStore } from './cli-auth.store';

describe('parseCliNonce', () => {
  it('accepts a hex nonce of a sane length', () => {
    const nonce = 'a1b2c3d4'.repeat(8); // 64 chars
    expect(parseCliNonce(nonce)).toBe(nonce);
    expect(parseCliNonce('f'.repeat(32))).toBe('f'.repeat(32));
  });

  it('rejects anything that could smuggle a query param into the redirect', () => {
    expect(parseCliNonce('f'.repeat(32) + '&code=evil')).toBeUndefined();
    expect(parseCliNonce('../callback')).toBeUndefined();
    expect(parseCliNonce('F'.repeat(32))).toBeUndefined(); // uppercase
    expect(parseCliNonce('f'.repeat(31))).toBeUndefined(); // too short
    expect(parseCliNonce('f'.repeat(129))).toBeUndefined(); // too long
  });

  it('rejects non-string input', () => {
    expect(parseCliNonce(undefined)).toBeUndefined();
    expect(parseCliNonce(['f'.repeat(32)])).toBeUndefined();
    expect(parseCliNonce(42)).toBeUndefined();
  });
});

describe('parseCliAuthMode', () => {
  it('accepts exactly the three native modes', () => {
    expect(parseCliAuthMode('cli')).toBe('cli');
    expect(parseCliAuthMode('desktop')).toBe('desktop');
    expect(parseCliAuthMode('mobile')).toBe('mobile');
    expect(parseCliAuthMode('Desktop')).toBeUndefined();
    expect(parseCliAuthMode('ios')).toBeUndefined();
    expect(parseCliAuthMode(undefined)).toBeUndefined();
    expect(parseCliAuthMode(['desktop'])).toBeUndefined();
  });
});

describe('parseCliChallenge', () => {
  it('accepts a 43-character base64url digest', () => {
    const challenge = 'c'.repeat(43);
    expect(parseCliChallenge(challenge)).toBe(challenge);
    expect(parseCliChallenge('-_' + 'a'.repeat(41))).toBe(
      '-_' + 'a'.repeat(41),
    );
  });

  it('rejects anything outside the base64url digest vocabulary', () => {
    expect(parseCliChallenge('c'.repeat(42))).toBeUndefined();
    expect(parseCliChallenge('c'.repeat(44))).toBeUndefined();
    expect(parseCliChallenge('c'.repeat(42) + '&')).toBeUndefined();
    expect(parseCliChallenge('c'.repeat(42) + '=')).toBeUndefined();
    expect(parseCliChallenge(undefined)).toBeUndefined();
    expect(parseCliChallenge(['c'.repeat(43)])).toBeUndefined();
  });
});

/**
 * The CSRF binding runs query param -> stored state -> loopback
 * `state`, and this guard is its entry point. Testing `parseCliNonce`
 * alone leaves the wiring unpinned: read the nonce from the wrong query
 * key, or drop the argument, and every other test in the chain still
 * passes, because they hand `createState` a nonce directly.
 */
describe('GitHubAuthGuard.canActivate', () => {
  // The guard answers 404 without an OAuth app (`oauth-providers.spec.ts`).
  const oauthApp = { ...process.env };
  beforeAll(() => {
    process.env.GITHUB_CLIENT_ID = 'id';
    process.env.GITHUB_CLIENT_SECRET = 'secret';
  });
  afterAll(() => {
    process.env = oauthApp;
  });

  const createState = jest
    .fn()
    .mockReturnValue({ stateToken: 'state-token', csrf: 'csrf' });
  const store = { createState } as unknown as CliAuthStore;

  // `super.canActivate()` would run the real passport strategy.
  const passportProto = Object.getPrototypeOf(
    GitHubAuthGuard.prototype,
  ) as CanActivate;
  let superSpy: jest.SpyInstance;

  // Every CLI branch below now runs through `cliLoginAvailable()`, which
  // reads these. Pinning them keeps the suite from being decided by a
  // developer's own `packages/backend/.env` (or by a case above leaking
  // one), which would pass in CI and fail on their machine.
  const originalEnv = {
    NODE_ENV: process.env.NODE_ENV,
    GITHUB_CALLBACK_URL: process.env.GITHUB_CALLBACK_URL,
    COOKIE_SECURE: process.env.COOKIE_SECURE,
  };

  function restoreEnv() {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  beforeEach(() => {
    createState.mockClear();
    // A CLI login is available only on an origin whose consent cookie can be
    // trusted, so the cases below that expect one to start need an origin
    // saying so. Loopback is that origin, and it is the one every developer
    // actually runs the flow on.
    process.env.GITHUB_CALLBACK_URL =
      'http://localhost:3000/auth/github/callback';
    delete process.env.COOKIE_SECURE;
    superSpy = jest.spyOn(passportProto, 'canActivate').mockReturnValue(true);
  });

  afterEach(() => {
    superSpy.mockRestore();
    restoreEnv();
  });

  function activate(
    query: Record<string, unknown>,
    extra: Record<string, unknown> = { __cliConfirmed: true },
  ) {
    const req: Record<string, unknown> = { query, ...extra };
    const res = { cookie: jest.fn() };
    const context = {
      switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
    } as unknown as ExecutionContext;
    const result = new GitHubAuthGuard(store).canActivate(context);
    return { req, res, result };
  }

  it('binds the request nonce and challenge into the stored state', () => {
    const nonce = 'a'.repeat(64);
    const challenge = 'c'.repeat(43);
    const { req, result } = activate({
      mode: 'cli',
      port: '49152',
      nonce,
      challenge,
    });

    expect(result).toBe(true);
    expect(createState).toHaveBeenCalledWith('cli', 49152, nonce, challenge);
    expect(req.__oauthState).toBe('state-token');
  });

  /**
   * The state token goes through GitHub in a URL, so on its own it is
   * transferable: an attacker clicks through the confirmation page in
   * their own browser and hands the victim a bare `authorize` URL
   * carrying the state. The cookie is what the callback checks it
   * against, so if it is not minted here the whole binding is gone.
   */
  it('binds the CLI state to this browser with a cookie', () => {
    const { res } = activate({ mode: 'cli', port: '49152' });

    expect(res.cookie).toHaveBeenCalledWith(
      'wafflebase_cli_state',
      'csrf',
      expect.objectContaining({ httpOnly: true, sameSite: 'lax', path: '/' }),
    );
  });

  it('stores no nonce when the query carries none or a malformed one', () => {
    activate({ mode: 'cli', port: '49152' });
    expect(createState).toHaveBeenCalledWith(
      'cli',
      49152,
      undefined,
      undefined,
    );

    createState.mockClear();
    activate({ mode: 'cli', port: '49152', nonce: 'not-hex&code=evil' });
    expect(createState).toHaveBeenCalledWith(
      'cli',
      49152,
      undefined,
      undefined,
    );
  });

  /**
   * A malformed challenge must not degrade into an *unbound* code: the
   * state stores none, and the callback refuses rather than minting a
   * bearer-only code.
   */
  it('stores no challenge when the query carries a malformed one', () => {
    activate({ mode: 'cli', port: '49152', challenge: 'short' });
    expect(createState).toHaveBeenCalledWith(
      'cli',
      49152,
      undefined,
      undefined,
    );
  });

  it('mints no CLI state for an out-of-range port', () => {
    activate({ mode: 'cli', port: '80' });
    activate({ mode: 'cli', port: 'not-a-port' });
    expect(createState).not.toHaveBeenCalled();
  });

  /**
   * The confirmation page is the only thing standing between
   * `?mode=cli&port=<attacker's>` and an auth code minted for whoever
   * navigated the victim here. If that gate is ever unwired, the guard
   * must not mint the CLI state anyway — it degrades to a browser login.
   */
  it('mints no CLI state for an unconfirmed CLI request', () => {
    const { req } = activate({ mode: 'cli', port: '49152' }, {});

    expect(createState).not.toHaveBeenCalled();
    expect(req.__oauthState).toMatch(/^web\./);
  });

  /**
   * `?mode=desktop` is the CLI branch for the desktop app. The mode has to
   * reach the stored state, or the callback mints a CLI code that the app's
   * handoff (`POST /auth/desktop/session`) refuses.
   */
  describe('mode=desktop', () => {
    it('binds the mode, nonce and challenge into the stored state', () => {
      const nonce = 'd'.repeat(64);
      const challenge = 'c'.repeat(43);
      const { req, res, result } = activate({
        mode: 'desktop',
        port: '51234',
        nonce,
        challenge,
      });

      expect(result).toBe(true);
      expect(createState).toHaveBeenCalledWith(
        'desktop',
        51234,
        nonce,
        challenge,
      );
      expect(req.__oauthState).toBe('state-token');
      expect(res.cookie).toHaveBeenCalledWith(
        'wafflebase_cli_state',
        'csrf',
        expect.objectContaining({ httpOnly: true }),
      );
    });

    it('mints no desktop state for an unconfirmed request', () => {
      const { req } = activate({ mode: 'desktop', port: '51234' }, {});

      expect(createState).not.toHaveBeenCalled();
      expect(req.__oauthState).toMatch(/^web\./);
    });

    it('refuses a desktop login navigated in from another site', () => {
      expect(() =>
        activate(
          { mode: 'desktop', port: '51234' },
          { __cliConfirmed: true, headers: { 'sec-fetch-site': 'cross-site' } },
        ),
      ).toThrow(/Start the login from the Wafflebase desktop app/);
      expect(createState).not.toHaveBeenCalled();
    });

    it('refuses a desktop login where the CLI login is refused', () => {
      process.env.GITHUB_CALLBACK_URL =
        'http://wafflebase.example.com/auth/github/callback';

      expect(() => activate({ mode: 'desktop', port: '51234' })).toThrow(
        /Desktop sign-in requires an https server/,
      );
      expect(createState).not.toHaveBeenCalled();
    });

    it('treats an unknown mode as a browser login', () => {
      const { req } = activate({ mode: 'tablet', port: '51234' });

      expect(createState).not.toHaveBeenCalled();
      expect(req.__oauthState).toMatch(/^web\./);
    });
  });

  /**
   * `?mode=mobile` is the desktop branch for the iOS app, with no loopback
   * port: its code comes back on the app's URL scheme. That scheme is one
   * any app may claim, so the nonce and challenge are required at the start
   * rather than left for the callback to notice.
   */
  describe('mode=mobile', () => {
    const nonce = 'e'.repeat(64);
    const challenge = 'c'.repeat(43);
    // What the system browser sends for a start the app handed it; iOS 16.4
    // (the app's floor) always sends one.
    const fromApp = { 'sec-fetch-site': 'none' };
    const activateMobile = (
      query: Record<string, unknown>,
      extra: Record<string, unknown> = { __cliConfirmed: true },
    ) => activate(query, { headers: fromApp, ...extra });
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

    it('binds the mode, nonce and challenge into a state with no port', () => {
      const { req, res, result } = activateMobile({
        mode: 'mobile',
        nonce,
        challenge,
      });

      expect(result).toBe(true);
      expect(createState).toHaveBeenCalledWith(
        'mobile',
        undefined,
        nonce,
        challenge,
      );
      expect(req.__oauthState).toBe('state-token');
      expect(res.cookie).toHaveBeenCalledWith(
        'wafflebase_cli_state',
        'csrf',
        expect.objectContaining({ httpOnly: true }),
      );
    });

    it('ignores a port on a mobile start', () => {
      activateMobile({ mode: 'mobile', port: '51234', nonce, challenge });
      expect(createState).toHaveBeenCalledWith(
        'mobile',
        undefined,
        nonce,
        challenge,
      );
    });

    it('refuses a mobile start without a challenge', () => {
      expect(() => activateMobile({ mode: 'mobile', nonce })).toThrow(
        /Mobile sign-in requires a nonce and a proof-of-possession/,
      );
      expect(() =>
        activateMobile({ mode: 'mobile', nonce, challenge: 'short' }),
      ).toThrow(/Mobile sign-in requires/);
      expect(createState).not.toHaveBeenCalled();
    });

    it('refuses a mobile start without a nonce', () => {
      expect(() => activateMobile({ mode: 'mobile', challenge })).toThrow(
        /Mobile sign-in requires/,
      );
      expect(createState).not.toHaveBeenCalled();
    });

    it('refuses an unconfirmed mobile request instead of a browser login', () => {
      // The middleware withheld its page (a start some page pointed the
      // browser at); the app is waiting on its scheme, so a browser login
      // would only mislead.
      expect(() =>
        activateMobile({ mode: 'mobile', nonce, challenge }, {}),
      ).toThrow(/Start the login from the Wafflebase app/);
      expect(createState).not.toHaveBeenCalled();
    });

    it('refuses a mobile start that sends no Sec-Fetch-Site', () => {
      // Safari before 16.4 sends none, so it cannot say whether another
      // site navigated it here; the app's iOS floor guarantees the header.
      expect(() =>
        activateMobile(
          { mode: 'mobile', nonce, challenge },
          { __cliConfirmed: true, headers: {} },
        ),
      ).toThrow(/Start the login from the Wafflebase app/);
      expect(createState).not.toHaveBeenCalled();
    });

    it('refuses a mobile login navigated in from another site', () => {
      expect(() =>
        activateMobile(
          { mode: 'mobile', nonce, challenge },
          { __cliConfirmed: true, headers: { 'sec-fetch-site': 'cross-site' } },
        ),
      ).toThrow(/Start the login from the Wafflebase app/);
      expect(createState).not.toHaveBeenCalled();
    });

    it('refuses a mobile login where the CLI login is refused', () => {
      process.env.GITHUB_CALLBACK_URL =
        'http://wafflebase.example.com/auth/github/callback';

      expect(() =>
        activateMobile({ mode: 'mobile', nonce, challenge }),
      ).toThrow(/Mobile sign-in requires an https server/);
      expect(createState).not.toHaveBeenCalled();
    });

    it('refuses a mobile login navigated in from a sibling subdomain', () => {
      expect(() =>
        activateMobile(
          { mode: 'mobile', nonce, challenge },
          { __cliConfirmed: true, headers: { 'sec-fetch-site': 'same-site' } },
        ),
      ).toThrow(/Start the login from the Wafflebase app/);
      expect(createState).not.toHaveBeenCalled();
    });

    it('accepts the same-origin Continue click', () => {
      const { result } = activateMobile(
        { mode: 'mobile', nonce, challenge },
        { __cliConfirmed: true, headers: { 'sec-fetch-site': 'same-origin' } },
      );
      expect(result).toBe(true);
      expect(createState).toHaveBeenCalled();
    });

    it.each([undefined, '', 'false', '1', 'yes'])(
      'refuses a mobile start where WAFFLEBASE_MOBILE_SIGNIN is %p',
      (value) => {
        if (value === undefined) {
          delete process.env.WAFFLEBASE_MOBILE_SIGNIN;
        } else {
          process.env.WAFFLEBASE_MOBILE_SIGNIN = value;
        }

        expect(() =>
          activateMobile({ mode: 'mobile', nonce, challenge }),
        ).toThrow(
          /has not enabled sign-in from the Wafflebase app.*WAFFLEBASE_MOBILE_SIGNIN=true/,
        );
        expect(createState).not.toHaveBeenCalled();
      },
    );

    it('accepts any casing or padding of true', () => {
      process.env.WAFFLEBASE_MOBILE_SIGNIN = ' TRUE ';
      activateMobile({ mode: 'mobile', nonce, challenge });
      expect(createState).toHaveBeenCalled();
    });
  });

  /**
   * A browser login with no `state` is login CSRF: the callback would
   * set session cookies for any code presented to it.
   */
  it('mints a cookie-bound state for a browser login', () => {
    const { req, res } = activate({}, {});

    expect(createState).not.toHaveBeenCalled();
    expect(req.__oauthState).toMatch(/^web\.[0-9a-f]{64}$/);
    expect(res.cookie).toHaveBeenCalledWith(
      'wafflebase_oauth_state',
      expect.any(String),
      expect.objectContaining({ httpOnly: true, sameSite: 'lax' }),
    );
    // The state is the *hash*; the secret never leaves the cookie.
    const [, secret] = (res.cookie as jest.Mock).mock.calls[0] as [
      string,
      string,
    ];
    expect(req.__oauthState).not.toContain(secret);
  });

  /**
   * Neither state mechanism covers a CLI login a hostile *page* navigated
   * the victim's browser into: the navigation that carries the attack is
   * also the one that mints the state and sets its cookie.
   * `Sec-Fetch-Site` is what tells the two apart, and only the browser
   * can set it.
   */
  describe('cross-site initiation', () => {
    it('refuses a CLI login navigated in from another site', () => {
      expect(() =>
        activate(
          { mode: 'cli', port: '49152' },
          { __cliConfirmed: true, headers: { 'sec-fetch-site': 'cross-site' } },
        ),
      ).toThrow(/Start the login from Wafflebase/);
      expect(createState).not.toHaveBeenCalled();
    });

    /**
     * The web login link lives on the frontend origin and points at
     * `VITE_BACKEND_API_URL`, which need not share a site with it. That
     * navigation is `cross-site` on such a deployment, and refusing it
     * would 400 every sign-in. The double-submit state cookie is set and
     * read on the backend's own origin, so it covers this flow on its
     * own.
     */
    it('serves a cross-site-initiated browser login', () => {
      const { req, res, result } = activate(
        {},
        { headers: { 'sec-fetch-site': 'cross-site' } },
      );

      expect(result).toBe(true);
      expect(req.__oauthState).toMatch(/^web\.[0-9a-f]{64}$/);
      expect(res.cookie).toHaveBeenCalledWith(
        'wafflebase_oauth_state',
        expect.any(String),
        expect.objectContaining({ httpOnly: true }),
      );
    });

    it.each(['none', 'same-origin', 'same-site'])(
      'allows a CLI login started %s',
      (site) => {
        // `none` is the CLI's shape (the OS opener), `same-origin` the
        // confirmation-page click, `same-site` the same click on a
        // sibling host.
        const { result } = activate(
          { mode: 'cli', port: '49152' },
          { __cliConfirmed: true, headers: { 'sec-fetch-site': site } },
        );
        expect(result).toBe(true);
        expect(createState).toHaveBeenCalled();
      },
    );

    /**
     * A client that sends no `Sec-Fetch-Site` at all is not the attack
     * shape — the attack needs the victim's browser, and every browser
     * that can be steered cross-site sends this header.
     */
    it('allows a request that sends no Sec-Fetch-Site', () => {
      const { result } = activate({ mode: 'cli', port: '49152' });
      expect(result).toBe(true);
    });

    /**
     * Only a browser sets this header, so a duplicated or empty value is
     * a hop artefact rather than an attack — reading it as an unknown
     * value would refuse a legitimate CLI login.
     */
    it('reads a duplicated or empty Sec-Fetch-Site as its first token', () => {
      for (const header of [
        ['same-origin', 'same-origin'],
        'same-origin, same-origin',
        'Same-Origin',
        '',
        '   ',
      ]) {
        createState.mockClear();
        const { result } = activate(
          { mode: 'cli', port: '49152' },
          { __cliConfirmed: true, headers: { 'sec-fetch-site': header } },
        );
        expect(result).toBe(true);
        expect(createState).toHaveBeenCalled();
      }
    });

    it('still refuses a duplicated cross-site header', () => {
      expect(() =>
        activate(
          { mode: 'cli', port: '49152' },
          {
            __cliConfirmed: true,
            headers: { 'sec-fetch-site': 'cross-site, same-origin' },
          },
        ),
      ).toThrow(/Start the login from Wafflebase/);
    });
  });

  /**
   * A CLI login's only defence against a page navigating a victim into it
   * is the consent click, and that click is proven by a cookie. Where the
   * cookie cannot be `Secure` (a cleartext non-loopback origin) anything on
   * the path or on a sibling subdomain can plant it, so the login is refused
   * rather than gated by a page that proves nothing.
   *
   * `COOKIE_SECURE` decides this now, in both directions — it is read ahead
   * of the callback URL's scheme — so both of its answers are pinned here:
   * without them, the gate could be wired to `NODE_ENV`, or to the callback
   * URL alone, and every other test in the file would still pass.
   */
  describe('CLI login availability', () => {
    it('refuses a CLI login on a plain-http non-loopback origin', () => {
      process.env.GITHUB_CALLBACK_URL =
        'http://wafflebase.example.com/auth/github/callback';

      expect(() => activate({ mode: 'cli', port: '49152' })).toThrow(
        /Command-line sign-in requires an https server/,
      );
      expect(createState).not.toHaveBeenCalled();
    });

    it('starts one on that origin when COOKIE_SECURE says it is https', () => {
      process.env.GITHUB_CALLBACK_URL =
        'http://wafflebase.internal:3000/auth/github/callback';
      process.env.COOKIE_SECURE = 'true';

      const { result } = activate({ mode: 'cli', port: '49152' });

      expect(result).toBe(true);
      expect(createState).toHaveBeenCalled();
    });

    /**
     * The install that configures no callback URL at all is a *working*
     * deployment — `github.strategy.ts` passes `callbackURL: undefined` and
     * GitHub uses the URL registered on the OAuth app — so this process
     * cannot see its scheme. Exempting it turned the gate off on exactly the
     * cleartext origin it exists for, where the consent cookie is neither
     * `Secure` nor `__Host-` and whoever plants it can compute the matching
     * `?confirm=` from it.
     */
    it('refuses one when no callback URL says the origin is secure', () => {
      delete process.env.GITHUB_CALLBACK_URL;

      expect(() => activate({ mode: 'cli', port: '49152' })).toThrow(
        /Command-line sign-in requires an https server/,
      );
      expect(createState).not.toHaveBeenCalled();
    });

    it('refuses one on an https origin when COOKIE_SECURE=false', () => {
      process.env.GITHUB_CALLBACK_URL =
        'https://wafflebase.example.com/auth/github/callback';
      process.env.COOKIE_SECURE = 'false';

      expect(() => activate({ mode: 'cli', port: '49152' })).toThrow(
        /Command-line sign-in requires an https server/,
      );
    });

    it('starts one against an https callback URL', () => {
      process.env.GITHUB_CALLBACK_URL =
        'https://wafflebase.example.com/auth/github/callback';

      expect(activate({ mode: 'cli', port: '49152' }).result).toBe(true);
      expect(createState).toHaveBeenCalled();
    });

    it.each([
      'http://localhost:3000/auth/github/callback',
      'http://127.0.0.1:3000/auth/github/callback',
      'http://[::1]:3000/auth/github/callback',
    ])('starts one against the loopback callback %s', (url) => {
      // Loopback is a secure context in the browser, and it is how the
      // whole flow is developed — refusing it would refuse `wafflebase
      // login` on the only origin that exercises it end to end.
      process.env.GITHUB_CALLBACK_URL = url;

      expect(activate({ mode: 'cli', port: '49152' }).result).toBe(true);
      expect(createState).toHaveBeenCalled();
    });

    /**
     * The browser login has to survive the refusal: its state is a
     * double-submit pair on the backend's own origin, and refusing it would
     * leave a cleartext deployment with no way in at all.
     */
    it('still serves a browser login there', () => {
      process.env.GITHUB_CALLBACK_URL =
        'http://wafflebase.example.com/auth/github/callback';

      const { req, result } = activate({}, {});

      expect(result).toBe(true);
      expect(req.__oauthState).toMatch(/^web\./);
    });
  });

  /**
   * The downgrade the docs promise a warning for: `NODE_ENV=production` with
   * session cookies going out in the clear. It is logged at the first login,
   * once per process.
   */
  describe('insecure production origin warning', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    });

    afterEach(() => warn.mockRestore());

    it('warns once on a production non-loopback http origin', () => {
      process.env.NODE_ENV = 'production';
      process.env.GITHUB_CALLBACK_URL =
        'http://wafflebase.example.com/auth/github/callback';

      const guard = new GitHubAuthGuard(store);
      const context = {
        switchToHttp: () => ({
          getRequest: () => ({ query: {} }),
          getResponse: () => ({ cookie: jest.fn() }),
        }),
      } as unknown as ExecutionContext;

      guard.canActivate(context);
      guard.canActivate(context);

      const downgrades = warn.mock.calls.filter(([message]) =>
        String(message).includes('without `Secure`'),
      );
      expect(downgrades).toHaveLength(1);
    });

    /**
     * `COOKIE_SECURE=false` states the origin's scheme; it does not make
     * cleartext session cookies in production any less of a finding, so it
     * must not silence the warning.
     */
    it('warns even when COOKIE_SECURE=false said so explicitly', () => {
      process.env.NODE_ENV = 'production';
      process.env.GITHUB_CALLBACK_URL =
        'https://wafflebase.example.com/auth/github/callback';
      process.env.COOKIE_SECURE = 'false';

      activate({}, {});

      expect(
        warn.mock.calls.some(([message]) =>
          String(message).includes('without `Secure`'),
        ),
      ).toBe(true);
    });

    it('stays quiet on an https origin and on loopback', () => {
      process.env.NODE_ENV = 'production';
      process.env.GITHUB_CALLBACK_URL =
        'https://wafflebase.example.com/auth/github/callback';
      activate({}, {});

      process.env.GITHUB_CALLBACK_URL =
        'http://localhost:3000/auth/github/callback';
      activate({}, {});

      expect(
        warn.mock.calls.some(([message]) =>
          String(message).includes('without `Secure`'),
        ),
      ).toBe(false);
    });
  });
});

describe('cliLoginAvailable', () => {
  const originalEnv = {
    NODE_ENV: process.env.NODE_ENV,
    GITHUB_CALLBACK_URL: process.env.GITHUB_CALLBACK_URL,
    COOKIE_SECURE: process.env.COOKIE_SECURE,
  };

  beforeEach(() => {
    delete process.env.GITHUB_CALLBACK_URL;
    delete process.env.COOKIE_SECURE;
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  /**
   * The gate needs positive evidence that the consent cookie can be
   * *trusted*, not evidence that it cannot. An absent callback URL is not
   * "no deployment" — passport passes `callbackURL: undefined` and GitHub
   * uses the OAuth app's registered URL — so it is an origin whose scheme
   * this process simply cannot see, and reading it as safe is what left the
   * refusal bypassed on the cleartext deployment it was written for.
   */
  it('refuses when no callback URL is configured', () => {
    process.env.NODE_ENV = 'development';

    expect(cliLoginAvailable()).toBe(false);
  });

  /**
   * ...with one exception that is not an exemption: `NODE_ENV=production`
   * with no callback URL already makes every login cookie `Secure`
   * (`useSecureCookies()`), so the consent cookie really is host-bound. If
   * that origin turns out to be cleartext the browser drops the cookie and
   * the gate fails closed, never open.
   */
  it('allows the production install whose cookies are already Secure', () => {
    process.env.NODE_ENV = 'production';

    expect(cliLoginAvailable()).toBe(true);
  });

  it('reads a malformed callback URL as no evidence of a secure origin', () => {
    process.env.NODE_ENV = 'development';
    process.env.GITHUB_CALLBACK_URL = 'not a url';

    expect(loopbackCallback()).toBe(false);
    expect(cliLoginAvailable()).toBe(false);
  });

  it('treats a *.localhost callback as loopback', () => {
    process.env.GITHUB_CALLBACK_URL = 'http://app.localhost:3000/callback';

    expect(loopbackCallback()).toBe(true);
    expect(cliLoginAvailable()).toBe(true);
  });
});

describe('insecureProductionOrigin', () => {
  const original = {
    NODE_ENV: process.env.NODE_ENV,
    GITHUB_CALLBACK_URL: process.env.GITHUB_CALLBACK_URL,
    COOKIE_SECURE: process.env.COOKIE_SECURE,
  };

  beforeEach(() => {
    delete process.env.GITHUB_CALLBACK_URL;
    delete process.env.COOKIE_SECURE;
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('is the production cleartext non-loopback shape only', () => {
    process.env.NODE_ENV = 'production';
    process.env.GITHUB_CALLBACK_URL = 'http://example.com/auth/github/callback';
    expect(insecureProductionOrigin()).toBe(true);

    process.env.NODE_ENV = 'development';
    expect(insecureProductionOrigin()).toBe(false);

    process.env.NODE_ENV = 'production';
    process.env.GITHUB_CALLBACK_URL = 'http://localhost:3000/callback';
    expect(insecureProductionOrigin()).toBe(false);

    process.env.GITHUB_CALLBACK_URL = 'https://example.com/callback';
    expect(insecureProductionOrigin()).toBe(false);
  });
});

describe('parseFetchSite', () => {
  it('normalises what a proxy or express may hand back', () => {
    expect(parseFetchSite('same-origin')).toBe('same-origin');
    expect(parseFetchSite('Same-Origin')).toBe('same-origin');
    expect(parseFetchSite(' cross-site ')).toBe('cross-site');
    expect(parseFetchSite('none, none')).toBe('none');
    expect(parseFetchSite(['same-site', 'none'])).toBe('same-site');
  });

  it('treats an absent or empty value as no verdict', () => {
    expect(parseFetchSite(undefined)).toBeUndefined();
    expect(parseFetchSite('')).toBeUndefined();
    expect(parseFetchSite('  ')).toBeUndefined();
    expect(parseFetchSite([])).toBeUndefined();
    expect(parseFetchSite(42)).toBeUndefined();
  });
});

describe('refusedFetchSite', () => {
  it('returns the verdict a native start is refused for', () => {
    expect(refusedFetchSite('cross-site')).toBe('cross-site');
    expect(refusedFetchSite(['Cross-Site', 'none'])).toBe('cross-site');
    expect(refusedFetchSite('something-new')).toBe('something-new');
  });

  it('lets a missing header through except on a mobile start', () => {
    expect(refusedFetchSite(undefined)).toBeUndefined();
    expect(refusedFetchSite(undefined, 'cli')).toBeUndefined();
    expect(refusedFetchSite('', 'desktop')).toBeUndefined();
    expect(refusedFetchSite(undefined, 'mobile')).toBe('missing');
    expect(refusedFetchSite('', 'mobile')).toBe('missing');
    expect(refusedFetchSite('none', 'mobile')).toBeUndefined();
    expect(refusedFetchSite('cross-site', 'mobile')).toBe('cross-site');
  });

  it('refuses a same-site mobile start but not a same-site cli or desktop one', () => {
    expect(refusedFetchSite('same-site', 'mobile')).toBe('same-site');
    expect(refusedFetchSite('Same-Site', 'mobile')).toBe('same-site');
    expect(refusedFetchSite('same-origin', 'mobile')).toBeUndefined();
    expect(refusedFetchSite('same-site', 'cli')).toBeUndefined();
    expect(refusedFetchSite('same-site', 'desktop')).toBeUndefined();
    expect(refusedFetchSite('same-site')).toBeUndefined();
  });

  it('lets an allowed or missing verdict through', () => {
    for (const site of ['none', 'same-origin', 'same-site', undefined, '']) {
      expect(refusedFetchSite(site)).toBeUndefined();
    }
  });
});
