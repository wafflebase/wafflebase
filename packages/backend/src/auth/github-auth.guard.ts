import {
  BadRequestException,
  ExecutionContext,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request, Response } from 'express';
import { CliAuthMode, CliAuthStore } from './cli-auth.store';
import {
  cliStateCookieName,
  cliStateCookieOptions,
  useSecureCookies,
} from './oauth-state';
import { githubAuthConfigured } from './oauth-providers';
import { startWebOAuthLogin } from './web-oauth-login';

/**
 * Refuse the route where this deployment has no GitHub OAuth app, for the
 * reason `assertGoogleConfigured` gives (`google-auth.guard.ts`).
 */
function assertGitHubConfigured() {
  if (!githubAuthConfigured()) {
    throw new NotFoundException('GitHub sign-in is not enabled');
  }
}

/** Hostnames the browser treats as a secure context over plain http. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Whether the configured callback URL points at this machine.
 *
 * A browser grants loopback origins the secure-context privileges an
 * `https://` origin gets, so `http://localhost:3000` is not the cleartext
 * deployment the checks below are about — it is how everyone develops, and
 * refusing a CLI login there would refuse it on the only origin where the
 * whole flow is routinely exercised.
 */
export function loopbackCallback(): boolean {
  const host = callbackHost();
  if (host === undefined) return false;
  return LOOPBACK_HOSTS.has(host) || host.endsWith('.localhost');
}

/** The configured callback URL's hostname, lowercased, or `undefined`. */
function callbackHost(): string | undefined {
  const raw = (process.env.GITHUB_CALLBACK_URL ?? '').trim();
  if (!raw) return undefined;
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

/**
 * Whether `wafflebase login` may be started against this deployment.
 *
 * The CLI login's one defence against a page navigating a victim into it is
 * the consent click, and that click is proven by a cookie
 * (`wafflebase_cli_confirm`). On a cleartext non-loopback origin that cookie
 * is worth nothing: it cannot carry `Secure` or the `__Host-` prefix, so
 * anything on the network path — and anything on a sibling subdomain — can
 * both read and plant it, and the gate walks itself through. The code the
 * flow then mints is a full session, delivered over a plaintext hop to a port
 * named in a query string.
 *
 * So such a deployment refuses to start one at all rather than serving a gate
 * that only looks like one. The browser login stays available: its state is a
 * double-submit pair whose failure mode is a refused login, not a stolen one,
 * and refusing it would leave the deployment with no way in.
 *
 * The test is *positive evidence that the cookie can be trusted* — the cookie
 * is `Secure` (and so `__Host-`-prefixed), or the origin is loopback, which the
 * browser treats as a secure context anyway. Anything else is refused,
 * deliberately including an install that configures **no** `GITHUB_CALLBACK_URL`
 * at all: `github.strategy.ts` passes an undefined `callbackURL` and GitHub
 * then falls back to the URL registered on the OAuth app, so that install is a
 * working deployment whose scheme this process cannot see, and exempting it
 * turned the gate off on exactly the cleartext origin it exists for. Such an
 * install still gets a CLI login by saying which it is — `GITHUB_CALLBACK_URL`
 * (whose https scheme answers this), or `COOKIE_SECURE=true`. A
 * `NODE_ENV=production` install with no callback URL is already answered:
 * `useSecureCookies()` reads it as https, so the confirm cookie really does go
 * out `Secure`, and if the origin turns out to be cleartext the browser
 * discards the cookie and the gate fails closed rather than open.
 *
 * Google sign-in does not move this answer. `GOOGLE_CALLBACK_URL` is
 * deliberately not one of the things `useSecureCookies()` reads (see
 * `oauth-state.ts`), so this gate — and the session cookies it shares its
 * answer with — sits exactly where it did before a second provider existed.
 */
export function cliLoginAvailable(): boolean {
  return useSecureCookies() || loopbackCallback();
}

/**
 * Whether this deployment accepts sign-in from the iOS app (`?mode=mobile`).
 * Only the literal `true` — trimmed, case-insensitive, the reading
 * `WAFFLEBASE_DESKTOP_WINDOWS_ORIGIN` gets for `false` — turns it on;
 * anything else, unset included, leaves it off.
 *
 * Off by default because a mobile code returns on a URL scheme, and any app
 * on the device can claim `wafflebase`: such an app can start its own login
 * and redeem the code from native code with whatever `Origin` it likes
 * (client impersonation, RFC 8252 §8.6 — `docs/design/desktop-app.md`
 * § Risks). That risk is accepted for a deployment whose users run the iOS
 * app, and not every deployment's users do, so an operator opts in rather
 * than every deployment carrying it unasked. It sits behind `cliLoginAvailable()`, not
 * in place of it: the consent page a mobile login needs is the same cookie.
 *
 * Read by `GitHubAuthGuard` (the start), `CliLoginConfirmMiddleware` (the
 * consent page), and `AuthController` (`GET /auth/providers` and the
 * redemption at `POST /auth/desktop/session`), so turning it off closes the
 * whole path, not only its front door.
 */
export function mobileSignInEnabled(): boolean {
  return (
    (process.env.WAFFLEBASE_MOBILE_SIGNIN ?? '').trim().toLowerCase() === 'true'
  );
}

/**
 * Whether this is a `NODE_ENV=production` install whose session cookies go
 * out without `Secure` — the shape a TLS-terminating proxy produces when the
 * backend is still configured with an `http://` callback URL.
 *
 * An explicit `COOKIE_SECURE=false` does not silence it. That variable states
 * the origin's scheme; it does not make cleartext session cookies in
 * production any less of a finding, and the only reading under which the
 * warning would be noise is a loopback origin, which is excluded already.
 */
export function insecureProductionOrigin(): boolean {
  return (
    process.env.NODE_ENV === 'production' &&
    !useSecureCookies() &&
    !loopbackCallback()
  );
}

/**
 * Accept only a hex nonce of a sane length. The value is echoed back on
 * a redirect to the CLI's loopback callback, so nothing but `[0-9a-f]`
 * is allowed through — no delimiters, no room to smuggle query params.
 */
export function parseCliNonce(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  return /^[0-9a-f]{32,128}$/.test(raw) ? raw : undefined;
}

/**
 * Accept only a base64url SHA-256 digest, which is exactly 43 characters.
 * This is the PKCE-style `challenge` half of the CLI login: the hash of a
 * verifier the CLI keeps in memory, redeemed at
 * `POST /auth/cli/exchange`. It is not a secret — it travels in the start
 * URL and through the confirmation page — but it is interpolated into
 * that page's link, so the vocabulary stays closed.
 */
export function parseCliChallenge(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  return /^[A-Za-z0-9_-]{43}$/.test(raw) ? raw : undefined;
}

/**
 * `Sec-Fetch-Site` values a CLI login may legitimately arrive with. See
 * `assertCliStartNotCrossSite`.
 */
const ALLOWED_FETCH_SITES = new Set(['none', 'same-origin', 'same-site']);

/**
 * The narrower set a mobile start may arrive with: `none` (the app opening
 * the system browser) and `same-origin` (the Continue click on the consent
 * page). `same-site` is not among them — see `refusedFetchSite`.
 */
const ALLOWED_MOBILE_FETCH_SITES = new Set(['none', 'same-origin']);

/**
 * The browser's `Sec-Fetch-Site` verdict, lowercased, or `undefined` when
 * the request carries nothing readable.
 *
 * Only a browser sets this header, so a value arriving twice (express
 * hands those back as an array) or folded into one comma-joined string by
 * a proxy is an artefact of the hop, not an attack: the first token is
 * taken rather than the whole thing being failed as an unknown value. An
 * empty value is treated as absent for the same reason.
 */
export function parseFetchSite(raw: unknown): string | undefined {
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (typeof first !== 'string') return undefined;
  const value = first.split(',')[0].trim().toLowerCase();
  return value === '' ? undefined : value;
}

/**
 * The `Sec-Fetch-Site` verdict a native start is refused for, or
 * `undefined` when the request may proceed: a value outside
 * `ALLOWED_FETCH_SITES` (in practice `cross-site`) is returned. A mobile
 * start is held to `ALLOWED_MOBILE_FETCH_SITES`, which also refuses
 * `same-site`: a page on a sibling subdomain is another origin, and a
 * mobile code is one tap from a session an attacker's app can redeem, so
 * nothing but the app itself (`none`) or this backend's own consent page
 * (`same-origin`) may start one. A missing
 * header passes a CLI or desktop start for the reason
 * `assertCliStartNotCrossSite` gives, but refuses a mobile
 * one as `missing`: the iOS app needs iOS 16.4, whose WebKit sends the
 * header on every navigation, so a mobile start without it came from a
 * browser that cannot say whether another site sent it (Safari before 16.4),
 * and the consent page is the only gate a mobile code has. Shared with
 * `CliLoginConfirmMiddleware`, which applies it to a mobile start before
 * showing that page, so the two cannot drift.
 */
export function refusedFetchSite(
  raw: unknown,
  mode?: CliAuthMode,
): string | undefined {
  const value = parseFetchSite(raw);
  if (value === undefined) return mode === 'mobile' ? 'missing' : undefined;
  const allowed =
    mode === 'mobile' ? ALLOWED_MOBILE_FETCH_SITES : ALLOWED_FETCH_SITES;
  if (allowed.has(value)) return undefined;
  return value;
}

/**
 * The native flow a `GET /auth/github` start asks for — `?mode=cli`
 * (`wafflebase login`), `?mode=desktop` (the desktop app) or `?mode=mobile`
 * (the iOS app) — or `undefined` for an ordinary browser login. The two
 * loopback modes take the same `port`, `nonce` and `challenge`; `mobile`
 * takes the `nonce` and `challenge` without a port. All three pass the same
 * gates, and the mode is recorded so the code they end in only redeems
 * through its own endpoint (see `CliAuthMode`).
 */
export function parseCliAuthMode(raw: unknown): CliAuthMode | undefined {
  return raw === 'cli' || raw === 'desktop' || raw === 'mobile'
    ? raw
    : undefined;
}

/** The loopback port, or `undefined` when it is not a usable one. */
export function parseCliPort(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return undefined;
  return port;
}

/**
 * Custom GitHub OAuth guard that attaches the `state` parameter
 * `GitHubStrategy.authenticate()` forwards to GitHub. Every login gets
 * one — there is no stateless path:
 *
 * - **CLI** (`?mode=cli&port=<port>&nonce=<hex>&challenge=<s256>`) — a
 *   token from `CliAuthStore` carrying the port, the CLI's nonce and its
 *   PKCE challenge, so the callback can redirect the code to the loopback
 *   server and bind it to the verifier only that CLI process holds (see
 *   `login.ts`). Minted
 *   only once `CliLoginConfirmMiddleware` has seen the user click through
 *   the confirmation page; without that flag this degrades to an ordinary
 *   browser login rather than silently minting a code for whoever framed
 *   the request. The token is paired with a cookie secret
 *   (`cliStateCookieName()`) so it is bound to this browser, exactly as
 *   the browser state is: the confirmation click gates the *mint*, and
 *   an attacker can perform it in their own browser, so without the
 *   cookie the resulting state could simply be handed to a victim.
 * - **Desktop** (`?mode=desktop&…`, same parameters) — the CLI branch
 *   verbatim, for the desktop app's system-browser sign-in
 *   (`docs/design/desktop-app.md` §3). The mode rides the state into the
 *   code, which then redeems only at `POST /auth/desktop/session`.
 * - **Mobile** (`?mode=mobile&nonce=<hex>&challenge=<s256>`, no port) —
 *   off unless the deployment opts in (`mobileSignInEnabled`, else a 400
 *   from `assertMobileSignInEnabled`); then
 *   the desktop branch for the iOS app, whose code comes back on its URL
 *   scheme (`MOBILE_CALLBACK_URL`) rather than to a loopback port. A
 *   scheme redirect is one any app on the device may have claimed, so the
 *   nonce and challenge that make an intercepted code useless are not
 *   optional here: a start missing either is refused with a 400
 *   (`assertMobileStartComplete`) instead of minting a state the callback
 *   would only refuse later, in a browser tab the app is not watching.
 * - **Browser** — a double-submit cookie pair (see `oauth-state.ts`).
 *   Without it, `/auth/github/callback` would set session cookies for any
 *   code presented to it, which is login CSRF / session fixation.
 *
 * Ahead of the native branches only, a `?mode=cli` (or `desktop`) start
 * another *site* navigated the browser into — or a `mobile` start another
 * *origin*, sibling subdomains included, navigated it into — is refused
 * outright (`assertCliStartNotCrossSite`). Neither state mechanism covers that on
 * its own — the navigation carrying the attack is also the navigation
 * that mints the state and sets its cookie. A CLI start is also refused
 * outright on a deployment where the consent cookie cannot be `Secure`
 * (`assertCliLoginAvailable`).
 */
@Injectable()
export class GitHubAuthGuard extends AuthGuard('github') {
  private readonly logger = new Logger(GitHubAuthGuard.name);

  constructor(private readonly cliAuthStore: CliAuthStore) {
    super();
  }

  /** One line per process, not one per login. */
  private warnedInsecureOrigin = false;

  canActivate(context: ExecutionContext) {
    assertGitHubConfigured();
    const http = context.switchToHttp();
    // Typed rather than left as `any`: this method reads five different query
    // parameters off it, and an untyped request makes each read an unchecked
    // member access on a value that came straight off the wire.
    const req = http.getRequest<
      Request & { __cliConfirmed?: boolean; __oauthState?: string }
    >();
    const res = http.getResponse<Response>();
    this.warnIfInsecureOrigin();
    const start = nativeLoginStart(req, this.logger);

    if (start) {
      const { stateToken, csrf } = this.cliAuthStore.createState(
        start.mode,
        start.port,
        start.nonce,
        start.challenge,
      );
      // The state token alone is transferable — it goes through GitHub in
      // a URL. This cookie is what ties it to *this* browser, and the
      // callback will not consume the state without it.
      res.cookie(cliStateCookieName(), csrf, cliStateCookieOptions());
      req.__oauthState = stateToken;
    } else {
      // The browser branch, shared verbatim with `GoogleAuthGuard`: the
      // double-submit `state` and the `returnTo` cookie that survives the
      // round trip (see `web-oauth-login.ts`).
      startWebOAuthLogin(req, res);
    }

    return super.canActivate(context);
  }

  /**
   * Say so, once, when session cookies leave a production install in the
   * clear (`insecureProductionOrigin`).
   *
   * At the first login rather than at bootstrap: this is the code path that
   * actually writes the cookie, so the warning cannot claim a downgrade a
   * deployment never reaches, and it lands in the log next to the request it
   * is about.
   */
  private warnIfInsecureOrigin() {
    if (this.warnedInsecureOrigin || !insecureProductionOrigin()) return;
    this.warnedInsecureOrigin = true;
    this.logger.warn(
      'Session cookies are being issued without `Secure` on a ' +
        'NODE_ENV=production install: this origin reads as cleartext and is ' +
        'not loopback (GITHUB_CALLBACK_URL, or COOKIE_SECURE=false saying ' +
        'so). Point GITHUB_CALLBACK_URL at the https URL your users reach, ' +
        'or set COOKIE_SECURE=true if TLS terminates at a proxy.',
    );
  }
}

/** `GET /auth/github/callback`: the same 404, without minting a state. */
@Injectable()
export class GitHubCallbackGuard extends AuthGuard('github') {
  canActivate(context: ExecutionContext) {
    assertGitHubConfigured();
    return super.canActivate(context);
  }
}

/** A native start that passed every gate, and the parameters to mint for. */
export interface NativeLoginStart {
  mode: CliAuthMode;
  /** The loopback port; `undefined` for `mobile`. */
  port?: number;
  nonce?: string;
  challenge?: string;
}

/**
 * The provider-independent half of a login start: run every gate a native
 * start (`?mode=cli|desktop|mobile`) has to pass, and say whether this
 * request is one to mint a `CliAuthStore` state for.
 *
 * Returns the start's parameters when it is, and `undefined` when the
 * request is (or degrades to) an ordinary browser login. Throws the 400s
 * described on `GitHubAuthGuard`.
 *
 * Shared by `GitHubAuthGuard` and `AppleAuthGuard` (`apple-auth.guard.ts`),
 * so a native Apple sign-in passes exactly the gates a GitHub one does —
 * same cross-site refusal, same https requirement, same mobile opt-in, same
 * consent click — and a fix to one cannot miss the other. Each caller binds
 * the minted state to the browser with its own cookie.
 */
export function nativeLoginStart(
  req: Request & { __cliConfirmed?: boolean },
  logger: Logger,
): NativeLoginStart | undefined {
  const mode = parseCliAuthMode(req.query?.mode);
  if (mode) {
    assertCliStartNotCrossSite(req, mode, logger);
    assertCliLoginAvailable(mode, logger);
    if (mode === 'mobile') assertMobileSignInEnabled(logger);
  }
  const nonce = parseCliNonce(req.query?.nonce);
  const challenge = parseCliChallenge(req.query?.challenge);
  if (mode === 'mobile') {
    assertMobileStartComplete(nonce, challenge);
    assertMobileStartConfirmed(req);
  }
  // `mobile` has no loopback port; a `port` on its start is ignored.
  const port = mode === 'mobile' ? undefined : parseCliPort(req.query?.port);

  if (mode && (mode === 'mobile' || port !== undefined) && req.__cliConfirmed) {
    return { mode, port, nonce, challenge };
  }
  return undefined;
}

/**
 * Refuse to start a CLI login where its consent cookie is plantable.
 *
 * See `cliLoginAvailable`. The refusal is a 400 with the remedy in it
 * rather than a silent downgrade to a browser login, because the person
 * running `wafflebase login` is waiting on a loopback callback that would
 * otherwise never arrive and would time out five minutes later with
 * nothing to act on. The desktop and iOS apps wait on the same kind of
 * callback.
 */
function assertCliLoginAvailable(mode: CliAuthMode, logger: Logger) {
  if (cliLoginAvailable()) return;
  logger.warn(
    `Refused a ${mode} login: nothing says this origin is secure (no https ` +
      'GITHUB_CALLBACK_URL, no COOKIE_SECURE=true, not loopback), so the ' +
      'consent cookie cannot be trusted.',
  );
  if (mode === 'desktop' || mode === 'mobile') {
    throw new BadRequestException(
      `${mode === 'desktop' ? 'Desktop' : 'Mobile'} sign-in requires an ` +
        'https server. Serve Wafflebase over https and set ' +
        'GITHUB_CALLBACK_URL to that URL (or set COOKIE_SECURE=true if ' +
        'TLS terminates at a proxy in front of it).',
    );
  }
  throw new BadRequestException(
    'Command-line sign-in requires an https server. Serve Wafflebase ' +
      'over https and set GITHUB_CALLBACK_URL to that URL (or set ' +
      'COOKIE_SECURE=true if TLS terminates at a proxy in front of it). ' +
      'The browser sign-in still works, and `--api-key` needs no login.',
  );
}

/**
 * Refuse a `?mode=mobile` start on a deployment that has not opted in
 * (`mobileSignInEnabled`).
 *
 * A 400 with the remedy in it, for the reason `assertCliLoginAvailable`
 * gives: the app is waiting on a scheme callback that would otherwise
 * never come. Checked after that gate, so a cleartext deployment is told
 * about https first — opting in would not help it until that is fixed.
 */
function assertMobileSignInEnabled(logger: Logger) {
  if (mobileSignInEnabled()) return;
  logger.warn(
    'Refused a mobile login: WAFFLEBASE_MOBILE_SIGNIN is not true on this ' +
      'deployment.',
  );
  throw new BadRequestException(
    'This server has not enabled sign-in from the Wafflebase app. Ask its ' +
      'operator to set WAFFLEBASE_MOBILE_SIGNIN=true.',
  );
}

/**
 * Refuse a `?mode=mobile` start that does not carry both a well-formed
 * nonce and a PKCE challenge.
 *
 * The loopback modes tolerate a missing one at the start because an older
 * CLI is told what to do at the callback, where it is still listening. The
 * iOS app is newer than this server's support for it, so it always sends
 * both, and the scheme delivery is what makes them load-bearing: without
 * the challenge an intercepting app could redeem the code, and without
 * the nonce the app could not tell our redirect from a forged one.
 */
function assertMobileStartComplete(nonce?: string, challenge?: string) {
  if (nonce && challenge) return;
  throw new BadRequestException(
    'Mobile sign-in requires a nonce and a proof-of-possession ' +
      'challenge. Update the Wafflebase app and sign in again.',
  );
}

/**
 * Refuse a `?mode=mobile` request that `CliLoginConfirmMiddleware` did not
 * confirm. The middleware shows its consent page only to the app's own
 * start (`Sec-Fetch-Site: none`) and confirms only that page's Continue
 * click, so anything else reaching here unconfirmed is a start some page
 * pointed the browser at. A loopback mode falls through to an ordinary
 * browser login instead; a mobile one would only mislead, since the app
 * is waiting on its scheme.
 */
function assertMobileStartConfirmed(
  req: Request & { __cliConfirmed?: boolean },
) {
  if (req.__cliConfirmed) return;
  throw new BadRequestException('Start the login from the Wafflebase app.');
}

/**
 * Refuse a `?mode=cli` start another site navigated the browser into.
 *
 * How a CLI login may legitimately be started, as the browser reports
 * it:
 *
 * - `none` — typed, bookmarked, or opened by another program. This is
 *   the CLI's own shape: `wafflebase login` hands the URL to the OS
 *   opener.
 * - `same-origin` / `same-site` — the click through
 *   `CliLoginConfirmMiddleware`'s confirmation page, which this
 *   backend served itself.
 *
 * `cross-site` is refused: that is a hostile page navigating the
 * victim's browser into a CLI login it chose the parameters of, so a
 * code minted from the victim's GitHub session would be delivered to
 * an attacker-chosen loopback port.
 *
 * **Only the CLI branch is checked.** A browser login is routinely
 * cross-site by construction — the login link lives on the frontend
 * origin and points at `VITE_BACKEND_API_URL`, which need not share a
 * site with it — so refusing `cross-site` here would 400 every sign-in
 * on such a deployment. Nothing is lost by allowing it: the web flow's
 * double-submit `state` cookie is set and read on the *backend's* own
 * origin, so it neither depends on the frontend's site nor can be
 * completed by an attacker whose browser holds the other half. The
 * loopback delivery the CLI branch guards has no such equivalent.
 *
 * A missing `Sec-Fetch-Site` is allowed: it means a client that does
 * not send the header at all, which is not the attack shape — the
 * attack needs the victim's *browser*, carrying the victim's GitHub
 * session, and every browser that can be steered cross-site also sends
 * this.
 *
 * A desktop start has the CLI's shape exactly — the app hands a loopback
 * `/launch/<token>` URL to the OS opener — so it is held to the same rule.
 * A mobile start is held to a stricter one: the iOS app hands the start
 * URL to the system browser through the OS opener, which reports `none`,
 * and the Continue click reports `same-origin`, so `same-site` (a sibling
 * subdomain) is refused too, as is a missing header (`refusedFetchSite`).
 */
function assertCliStartNotCrossSite(
  req: Request,
  mode: CliAuthMode,
  logger: Logger,
) {
  const value = refusedFetchSite(req.headers?.['sec-fetch-site'], mode);
  if (value === undefined) return;
  logger.warn(
    `Refused a ${mode} login started from another page (Sec-Fetch-Site: ${value}).`,
  );
  throw new BadRequestException(
    mode === 'desktop'
      ? 'Start the login from the Wafflebase desktop app.'
      : mode === 'mobile'
        ? 'Start the login from the Wafflebase app.'
        : 'Start the login from Wafflebase itself (or run `wafflebase login`).',
  );
}
