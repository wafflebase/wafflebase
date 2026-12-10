import { Injectable, NestMiddleware } from '@nestjs/common';
import { createHmac, randomBytes } from 'node:crypto';
import type { CookieOptions, NextFunction, Request, Response } from 'express';
import type { CliAuthMode } from './cli-auth.store';
import {
  cliLoginAvailable,
  mobileSignInEnabled,
  parseCliAuthMode,
  parseCliChallenge,
  parseCliNonce,
  parseCliPort,
  parseFetchSite,
  refusedFetchSite,
} from './github-auth.guard';
import { appleAuthConfigured } from './oauth-providers';
import {
  hostPrefixedCookieName,
  timingSafeEqualStr,
  useSecureCookies,
} from './oauth-state';

/**
 * Confirmation gate in front of `GET /auth/github?mode=cli`.
 *
 * That URL is unauthenticated and takes the loopback port off the query
 * string, so without a gate any page the victim visits can top-level
 * navigate them to
 * `…/auth/github?mode=cli&port=<attacker's>&nonce=<attacker's>` and have
 * the backend mint an auth code **for the victim** and post it to a
 * 127.0.0.1 port of the attacker's choosing. The loopback nonce does not
 * help in that direction: the attacker picked the nonce.
 *
 * What an attacker cannot forge is a click. So a CLI login is answered
 * with a confirmation page instead of a redirect to GitHub, and only the
 * "Continue" link on that page — carrying a one-time secret that also
 * went out as an httpOnly cookie — starts the OAuth flow. The attacker
 * can navigate the victim here, but the page merely says a sign-in was
 * requested; they cannot read the secret out of the victim's response,
 * and a secret minted against their own cookie will not match the
 * victim's. `X-Frame-Options: DENY` keeps the click from being stolen by
 * framing it.
 *
 * `?mode=desktop` (the desktop app's sign-in, `docs/design/desktop-app.md`
 * §3) goes through the same gate for the same reason; only the page's
 * wording changes, to name the app instead of the command line.
 *
 * `?mode=mobile` (the iOS app) does too, and needs it as much: its code is
 * delivered to a URL scheme rather than a port, and the attacker who chose
 * the nonce and challenge can register that scheme in an app of their own.
 * Its page names no port, because there is none; what the click consents to
 * is a sign-in completing in an app on this device. A mobile start that
 * arrives from any other origin (`Sec-Fetch-Site: cross-site` or
 * `same-site`) is not shown the page at all (see `use`), since that page is
 * the only control against an app that started the login itself
 * (`docs/design/desktop-app.md` §11). Nor is any mobile start on a
 * deployment that has not opted in (`mobileSignInEnabled`).
 */
const CLI_CONFIRM_COOKIE_BASE = 'wafflebase_cli_confirm';

/**
 * `__Host-` prefixed in production, for the same reason the OAuth state
 * cookie is (`oauth-state.ts`): the click is proven by possession of
 * this cookie alone, so a foothold on any sibling subdomain that can
 * write `wafflebase_cli_confirm=<its own secret>; Domain=<parent>` also
 * holds the `?confirm=` half and can walk itself through the gate. The
 * prefix forbids `Domain`, and requires `Secure` and `Path=/` with it,
 * so the name and the options move together and only the name a
 * plain-HTTP dev server can actually set is used there.
 */
export function cliConfirmCookieName(): string {
  return hostPrefixedCookieName(CLI_CONFIRM_COOKIE_BASE);
}

/** Long enough to read the page, short enough not to linger. */
const CONFIRM_COOKIE_MAX_AGE_MS = 5 * 60 * 1000;

function confirmCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    // Must agree with `cliConfirmCookieName()`, which takes the `__Host-`
    // prefix on exactly the same condition — a browser rejects a prefixed
    // cookie set without `Secure`, so the two answers come from one place.
    secure: useSecureCookies(),
    sameSite: 'lax',
    // `/`, not `/auth`: `__Host-` is honoured only with `Path=/`. The
    // cookie is httpOnly, single-use and lives five minutes.
    path: '/',
    maxAge: CONFIRM_COOKIE_MAX_AGE_MS,
  };
}

/** Set by this middleware; `GitHubAuthGuard` mints CLI state only with it. */
export interface CliConfirmedRequest extends Request {
  __cliConfirmed?: boolean;
}

/**
 * The `?confirm=` value that belongs to one confirmation page.
 *
 * Deliberately not a bare copy of the cookie. A bare copy proves only that
 * this browser was shown *some* confirmation page in the last five minutes —
 * not the page naming port 49152. That is the wrong claim: the entire
 * defence is that a person read the port on the page they clicked, so a
 * confirmation obtained for one set of parameters must not be spendable
 * against another (an attacker-owned loopback listener, say) without a
 * second page being shown. Signing the parameters into the token binds it to
 * what was displayed, and the middleware recomputes it from the *request's
 * own* `port`, `nonce` and `challenge`, so changing any of them invalidates
 * the confirmation.
 *
 * The cookie secret is the key, so there is no server key to configure or
 * rotate: a crafted link still cannot pre-supply the token, because
 * computing it needs the httpOnly cookie the page itself set.
 *
 * Each part is length-prefixed so no combination of values can be re-cut
 * into a different one that signs the same (`"9|87,6"` vs `"98|7,6"`).
 * A `mobile` login has no port and signs an empty one in its place.
 *
 * The mode is signed in too: the page names the program the sign-in is for
 * (command line or desktop app), and the code the login ends in redeems only
 * through that program's endpoint, so a click on one must not start the
 * other. So is the provider: the page's button names the provider the click
 * continues to, so a click on the Apple page does not start a GitHub login.
 */
export function cliConfirmToken(
  cookieSecret: string,
  port: number | undefined,
  nonce?: string,
  challenge?: string,
  mode: CliAuthMode = 'cli',
  provider: NativeSignInProvider = 'github',
): string {
  const parts = [
    provider,
    mode,
    port === undefined ? '' : String(port),
    nonce ?? '',
    challenge ?? '',
  ];
  return createHmac('sha256', cookieSecret)
    .update(parts.map((part) => `${part.length}:${part}`).join('|'))
    .digest('base64url');
}

/**
 * The providers whose start route this gate stands in front of:
 * `GET /auth/github` and `GET /auth/apple`. The page and its Continue link
 * name the provider, and the rest of the gate is identical.
 */
export type NativeSignInProvider = 'github' | 'apple';

@Injectable()
export class CliLoginConfirmMiddleware implements NestMiddleware {
  /** Which start route this instance guards; see `NativeSignInProvider`. */
  protected readonly provider: NativeSignInProvider = 'github';

  /**
   * Whether this provider runs `mode` at all on this deployment. A start it
   * does not is handed on unconfirmed, and the route's guard answers it
   * (with the 404 or 400 that says why) instead of a consent page for a
   * login that could only fail. GitHub runs all three modes.
   */
  protected handles(mode: CliAuthMode): boolean {
    void mode;
    return true;
  }

  use(req: Request, res: Response, next: NextFunction) {
    const mode = parseCliAuthMode(req.query?.mode);
    if (!mode) {
      return next();
    }
    const provider = this.provider;
    if (!this.handles(mode)) {
      return next();
    }

    // A deployment whose cookies cannot be `Secure` has no consent gate to
    // show — this cookie is the gate, and there it is plantable
    // (`cliLoginAvailable`). Falling through hands the request to
    // `GitHubAuthGuard`, which answers the documented 400 instead of walking
    // someone through a page that proves nothing.
    if (!cliLoginAvailable()) {
      return next();
    }

    // Likewise a mobile start where the deployment has not opted in
    // (`mobileSignInEnabled`): unconfirmed, it reaches the guard, which
    // answers the 400 that says so.
    if (mode === 'mobile' && !mobileSignInEnabled()) {
      return next();
    }

    // `mobile` has no loopback port, so one on its start is ignored here
    // exactly as the guard ignores it.
    const port = mode === 'mobile' ? undefined : parseCliPort(req.query?.port);
    const nonce = parseCliNonce(req.query?.nonce);
    const challenge = parseCliChallenge(req.query?.challenge);
    if (mode !== 'mobile' && port === undefined) {
      // Not a usable CLI request. The guard ignores it too, so it falls
      // through to an ordinary browser login rather than 404-ing here.
      return next();
    }
    if (mode === 'mobile' && (!nonce || !challenge)) {
      // Not a usable mobile request. The guard answers it with a 400 that
      // says what is missing, rather than a consent page for a login that
      // could only fail.
      return next();
    }
    if (
      mode === 'mobile' &&
      refusedFetchSite(req.headers?.['sec-fetch-site'], mode) !== undefined
    ) {
      // A mobile start another origin navigated the browser into — another
      // site, or a sibling subdomain (`same-site`) — or one from a browser
      // too old to say (no `Sec-Fetch-Site`), gets no
      // consent page: handed on unconfirmed, the guard refuses it with its
      // cross-site 400. The guard alone cannot catch this, because the only
      // request it would ever see is the same-origin Continue click on the
      // page this middleware served.
      //
      // That matters more here than on the loopback modes. A desktop or CLI
      // code goes to a port on the victim's own machine; a mobile code goes
      // to a URL scheme an attacker's app can claim, and that app can redeem
      // it at `POST /auth/desktop/session` from native code with any
      // `Origin` it likes. So a phishing link carrying the attacker's own
      // nonce and challenge must not reach a page one tap from a session.
      // Only mobile is checked here: the app opens the start URL straight in
      // the system browser, which reports `none` (and the Continue click on
      // this page reports `same-origin`), whereas a desktop start
      // arrives through the loopback `/launch/<token>` redirect, where the
      // verdict is not one this check could rely on
      // (`docs/design/desktop-app.md` §3).
      return next();
    }

    const confirm = req.query?.confirm;
    // Only the name this build would mint is read: honouring an
    // unprefixed leftover in production would re-admit the very cookie
    // tossing the prefix blocks.
    const confirmCookie = cliConfirmCookieName();
    const cookie = (req as Request & { cookies?: Record<string, unknown> })
      .cookies?.[confirmCookie];
    if (
      typeof confirm === 'string' &&
      typeof cookie === 'string' &&
      // Recomputed from *this* request's parameters, so a click consented
      // for one loopback port does not authorize another — see
      // `cliConfirmToken`.
      timingSafeEqualStr(
        confirm,
        cliConfirmToken(cookie, port, nonce, challenge, mode, provider),
      )
    ) {
      // Single use: the cookie is what makes the secret unforgeable, so
      // it is spent here rather than left to be replayed.
      res.clearCookie(confirmCookie, {
        ...confirmCookieOptions(),
        maxAge: undefined,
      });
      (req as CliConfirmedRequest).__cliConfirmed = true;
      return next();
    }

    if (
      mode === 'mobile' &&
      parseFetchSite(req.headers?.['sec-fetch-site']) !== 'none'
    ) {
      // The page itself is shown only to the app's own start, which the
      // system browser reports as `none`. `same-origin` passes the gate
      // above for the Continue click, which carries the confirm token; a
      // start with no token from a same-origin page is a link on this
      // deployment (a hyperlink in a shared document, say) pointing the
      // victim one tap from a code an attacker's app would receive. Handed
      // on unconfirmed, the guard refuses it.
      return next();
    }

    const secret = randomBytes(32).toString('base64url');
    res.cookie(confirmCookie, secret, confirmCookieOptions());
    const confirmToken = cliConfirmToken(
      secret,
      port,
      nonce,
      challenge,
      mode,
      provider,
    );
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res
      .status(200)
      .send(
        renderConfirmPage(port, nonce, confirmToken, challenge, mode, provider),
      );
  }
}

/**
 * The same gate in front of `GET /auth/apple`: a native Apple sign-in
 * (`?mode=desktop|mobile`) is shown the same consent page, minted against
 * the same cookie, and its Continue link leads back to `/auth/apple`.
 */
@Injectable()
export class AppleLoginConfirmMiddleware extends CliLoginConfirmMiddleware {
  protected readonly provider: NativeSignInProvider = 'apple';

  /**
   * Only where Apple is configured, and only for the apps: `wafflebase
   * login` is a GitHub flow, so `?mode=cli` here is refused by the guard.
   */
  protected handles(mode: CliAuthMode): boolean {
    return appleAuthConfigured() && mode !== 'cli';
  }
}

/**
 * Every value interpolated below is already constrained — `port` is an
 * integer, `nonce` is `[0-9a-f]{32,128}`, `challenge` is a 43-character
 * base64url digest, `confirmToken` is base64url — but they are escaped
 * anyway: the page must stay inert even if a future caller loosens one of
 * those parsers.
 *
 * `challenge` has to survive this hop: the guard reads it off the request
 * that gets through the gate, and dropping it here would leave every
 * confirmed CLI login without the binding `cliExchange` requires. It is
 * also signed into `confirmToken`, so the link cannot be re-pointed at
 * another port or another challenge without a second page being shown.
 *
 * `mode` picks the wording and is carried into the link (and signed into
 * `confirmToken`), so a desktop start stays a desktop start through the hop.
 * A `mobile` page has no `port` to name or carry.
 *
 * `provider` picks the route the link continues to and the mark on its
 * button; both come from the fixed table below, never off the request.
 */
export function renderConfirmPage(
  port: number | undefined,
  nonce: string | undefined,
  confirmToken: string,
  challenge?: string,
  mode: CliAuthMode = 'cli',
  provider: NativeSignInProvider = 'github',
): string {
  const params = new URLSearchParams({ mode });
  if (port !== undefined) params.set('port', String(port));
  if (nonce) params.set('nonce', nonce);
  if (challenge) params.set('challenge', challenge);
  params.set('confirm', confirmToken);
  const href = `/auth/${provider}?${params.toString()}`;
  const copy = CONFIRM_COPY[mode];
  const mark = PROVIDER_MARK_SVG[provider];

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>${copy.title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${BRAND_FONTS_URL}">
<style>
  :root {
    --bg: #FAF9F6; --paper: #FFFFFF; --ink: #1C1B19; --sub: #5F5B55;
    --rule: #E7E4DE; --wash: #F1EEE8; --syrup: #B8651A;
    --primary: #9E5614; --primary-hover: #8A4A12; --on-primary: #FFFAF0;
    --edge: #8A4A12; --warn: oklch(0.555 0.163 48.998);
    --shadow: 0 1px 0 rgba(42,30,18,0.04), 0 30px 60px -32px rgba(42,30,18,0.22);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #161615; --paper: #1F1F1D; --ink: #F5F4F1; --sub: #A8A49C;
      --rule: #2E2D2A; --wash: #2A2927; --syrup: #E08A3A;
      --primary: #E08A3A; --primary-hover: #C97A30; --on-primary: #1C1610;
      --edge: #C97A30; --warn: oklch(0.769 0.188 70.08);
      --shadow: 0 1px 0 rgba(0,0,0,0.2), 0 30px 60px -32px rgba(0,0,0,0.6);
    }
  }
  * { box-sizing: border-box; }
  html { background: var(--bg); }
  body {
    margin: 0; min-height: 100vh; min-height: 100svh;
    display: flex; flex-direction: column;
    background: var(--bg); color: var(--ink);
    font: 400 14.5px/1.55 Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  ::selection { background: rgba(244, 201, 93, 0.45); color: var(--ink); }
  header { padding: 14px 16px; }
  @media (min-width: 768px) { header { padding: 14px 48px; } }
  .lockup {
    display: inline-flex; align-items: center; gap: 10px;
    font-family: Fraunces, ui-serif, Georgia, serif; font-weight: 500;
    font-size: 19px; letter-spacing: -0.025em;
    font-variation-settings: "opsz" 144; color: var(--ink);
  }
  .lockup svg { fill: var(--syrup); flex: none; }
  main {
    flex: 1; display: flex; align-items: center; justify-content: center;
    padding: 24px 16px 64px;
  }
  .card {
    width: 100%; max-width: 440px; padding: 32px 28px 28px;
    background: var(--paper); border: 1px solid var(--rule);
    border-radius: 16px; box-shadow: var(--shadow);
  }
  @media (min-width: 768px) { .card { padding: 40px 36px 36px; } }
  h1 {
    margin: 0 0 12px; text-align: center; text-wrap: balance;
    font-family: Fraunces, ui-serif, Georgia, serif; font-weight: 600;
    font-size: 28px; line-height: 1.15; letter-spacing: -0.02em;
    font-feature-settings: "ss01" on, "ss02" on;
  }
  .lead { margin: 0; text-align: center; text-wrap: pretty; color: var(--sub); }
  .port {
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 13px; color: var(--ink); white-space: nowrap;
    background: var(--wash); border-radius: 4.8px; padding: 1px 6px;
  }
  .note {
    display: flex; gap: 10px; align-items: flex-start;
    margin: 24px 0; padding: 12px 14px;
    border: 1px solid var(--rule); border-radius: 8.8px;
    font-size: 13.5px; line-height: 1.5; color: var(--sub);
  }
  .note svg { flex: none; margin-top: 1px; stroke: var(--warn); }
  .note strong { color: var(--ink); font-weight: 600; }
  code {
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.92em; color: var(--ink);
  }
  a.button {
    display: flex; align-items: center; justify-content: center; gap: 8px;
    width: 100%; padding: 13px 22px; border-radius: 9999px;
    background: var(--primary); color: var(--on-primary);
    border: 1px solid var(--edge);
    box-shadow: 0 1px 0 var(--edge), inset 0 1px 0 color-mix(in srgb, white 25%, transparent);
    font-size: 15px; font-weight: 500; text-decoration: none;
    transition: background-color 150ms, transform 150ms;
    outline: none;
  }
  a.button:hover { background: var(--primary-hover); transform: translateY(-1px); }
  a.button:active { transform: none; }
  a.button:focus-visible {
    box-shadow: 0 0 0 2px var(--paper), 0 0 0 5px color-mix(in srgb, var(--syrup) 50%, transparent);
  }
  a.button svg { width: 16px; height: 16px; fill: currentColor; }
  @media (prefers-reduced-motion: reduce) { a.button { transition: none; } a.button:hover { transform: none; } }
</style>
</head>
<body>
  <header>
    <span class="lockup">${WAFFLE_MARK_SVG}Wafflebase</span>
  </header>
  <main>
    <div class="card">
      <h1>${copy.heading}</h1>
      <p class="lead">${
        port === undefined
          ? `${copy.request} is asking to complete in the Wafflebase app on this device.`
          : `${copy.request} is asking to complete on this computer,
         <span class="port">port ${escapeHtml(String(port))}</span>.`
      }</p>
      <p class="note">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2.5 20h19L12 3Z"/><path d="M12 10v4"/><path d="M12 17.5h.01"/></svg>
        <span><strong>${copy.ifNot}, close this page.</strong>
        Continuing would hand a sign-in for your account to whoever asked
        for it.</span>
      </p>
      <a class="button" href="${escapeHtml(href)}">${mark}Continue</a>
    </div>
  </main>
</body>
</html>`;
}

/** Fixed, trusted HTML fragments per mode — nothing here comes off a request. */
const CONFIRM_COPY: Record<
  CliAuthMode,
  { title: string; heading: string; request: string; ifNot: string }
> = {
  cli: {
    title: 'Wafflebase CLI sign-in',
    heading: 'Continue signing in to the Wafflebase CLI?',
    request: 'A command-line sign-in',
    ifNot: 'If you did not just run <code>wafflebase login</code>',
  },
  desktop: {
    title: 'Wafflebase desktop app sign-in',
    heading: 'Continue signing in to the Wafflebase desktop app?',
    request: 'A sign-in from the Wafflebase desktop app',
    ifNot: 'If you did not just sign in from the Wafflebase desktop app',
  },
  mobile: {
    title: 'Wafflebase app sign-in',
    heading: 'Continue signing in to the Wafflebase app?',
    request: 'A sign-in from the Wafflebase app',
    // Sharper than the loopback modes' wording: this page is the only
    // control against an app that started the login itself and claims the
    // scheme the code returns on (`docs/design/desktop-app.md` §11), and a
    // link tapped in another app looks to Safari like the real app's start.
    ifNot: 'If you did not tap Sign in inside the Wafflebase app a moment ago',
  },
};

/**
 * The brand faces the web sign-in page loads (`packages/frontend/src/lib/
 * brand-fonts.ts`), so this page reads as the same surface. `display=swap`
 * keeps the system stack on screen until they arrive; the page works without
 * them.
 */
const BRAND_FONTS_URL =
  'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600&amp;family=Inter:wght@400;500;600&amp;family=JetBrains+Mono:wght@400&amp;display=swap';

/**
 * The "Facet" mark (`WaffleLogo` in the frontend; `DESIGN.md` → Mark): a
 * 3×3 grid of pockets turned 45°, filled by the page's `--syrup`.
 */
const WAFFLE_MARK_SVG = (() => {
  const pocket = 5.6;
  const step = pocket + 1.4;
  const rects: string[] = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const u = (i - 1) * step;
      const v = (j - 1) * step;
      const cx = +(16 + (u - v) / Math.SQRT2).toFixed(3);
      const cy = +(16 + (u + v) / Math.SQRT2).toFixed(3);
      rects.push(
        `<rect x="${+(cx - pocket / 2).toFixed(3)}" y="${+(cy - pocket / 2).toFixed(3)}" width="${pocket}" height="${pocket}" rx="1" transform="rotate(45 ${cx} ${cy})"/>`,
      );
    }
  }
  return `<svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">${rects.join('')}</svg>`;
})();

/** GitHub's mark, as on the web sign-in button: the click goes there next. */
const GITHUB_MARK_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>';

/** Apple's mark, as on the web sign-in button: the click goes there next. */
const APPLE_MARK_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z"/></svg>';

/** The mark on the Continue button, per provider. */
const PROVIDER_MARK_SVG: Record<NativeSignInProvider, string> = {
  github: GITHUB_MARK_SVG,
  apple: APPLE_MARK_SVG,
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
