import { Request, Response } from 'express';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isAdminUser } from '../admin/admin-ids';
import { Throttle } from '@nestjs/throttler';
import { User } from '@prisma/client';
import { AuthService } from './auth.service';
import { CliExchangeDto } from './auth.dto';
import {
  AccountSuspendedError,
  BotSignInRefusedError,
  EmailProviderConflictError,
  UserService,
} from '../user/user.service';
import {
  type SignUpAdmission,
  SignUpRestrictedError,
} from '../user/sign-up-policy';
import { JwtAuthGuard } from './jwt-auth.guard';
import {
  AuthenticatedRequest,
  oauthRefusal,
  type OAuthProfile,
} from './auth.types';
import {
  CliAuthMode,
  CliAuthStore,
  MOBILE_CALLBACK_URL,
} from './cli-auth.store';
import {
  cliLoginAvailable,
  GitHubAuthGuard,
  GitHubCallbackGuard,
  mobileSignInEnabled,
} from './github-auth.guard';
import { GoogleAuthGuard, GoogleCallbackGuard } from './google-auth.guard';
import {
  AppleAuthGuard,
  AppleCallbackGuard,
  type AppleStartRequest,
} from './apple-auth.guard';
import {
  appleDisplayName,
  type AppleIdentity,
  appleNonceFor,
  AppleSignInError,
  AppleSignInService,
  appleStateCookieName,
  appleStateCookieOptions,
  sealAppleRefreshToken,
} from './apple-signin';
import {
  appleAuthConfigured,
  githubAuthConfigured,
  googleAuthConfigured,
  oidcAuthConfigured,
  oidcProviderName,
} from './oauth-providers';
import {
  describeOidcError,
  OidcEmailError,
  OidcIdentityConflictError,
  OidcSignInService,
  oidcStateCookieName,
} from './oidc-signin';
import { localLoginEnabled, LocalLoginService } from './local-login.service';
import { LocalThrottleFilter } from './local-throttle.filter';
import { consumeWebOAuthState } from './web-oauth-login';
import {
  cliStateCookieName,
  cliStateCookieOptions,
  createWebOAuthState,
  isWebOAuthState,
  oauthStateCookieOptions,
  refreshCookieName,
  sessionCookieName,
  webOAuthStateMatches,
} from './oauth-state';
import { clearSessionCookies, sessionCookieBaseOptions } from './auth-cookies';
import {
  inviteTokenOf,
  loginRedirectUrl,
  loginReturnCookieName,
  loginReturnCookieOptions,
  safeReturnPath,
} from './login-return-path';
import { frontendOrigin } from '../oauth/oauth-config';
import {
  activeReviewAccounts,
  REVIEW_AUTH_PROVIDER,
  reviewAccessAllowed,
  reviewLoginConfigured,
  verifyReviewCredentials,
} from './review-login';

const DEFAULT_ACCESS_COOKIE_MAX_AGE_MS = 60 * 60 * 1000;
const DEFAULT_REFRESH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The webview origin Tauri serves the desktop app's bundled pages from on
 * macOS and Linux — and the iOS app's too: Tauri 2 serves a custom protocol
 * from `<scheme>://localhost` everywhere but Windows and Android
 * (`tauri::protocol::origin`), so the iOS handoff page posts from this same
 * origin and needs no entry of its own. `https://tauri.localhost` (Tauri's `useHttpsScheme`) is not accepted
 * in either direction, because neither app uses it.
 */
const DESKTOP_CUSTOM_ORIGIN = 'tauri://localhost';

/**
 * The same, on Windows — where the webview has no custom scheme and Tauri
 * falls back to a plain `http://` origin.
 *
 * Unlike `tauri://localhost`, this one is a name an ordinary browser can
 * reach: Chrome and Firefox resolve RFC 6761 `.localhost` to loopback, and
 * `tauri.localhost` is also a real DNS name somebody else controls. So a
 * process listening on the user's port 80, or a resolver that answers for
 * the name, can serve a page whose `Origin` this allowlist trusts (login
 * CSRF — `docs/design/desktop-app.md` § Risks). That is accepted so Windows
 * can sign in, and `WAFFLEBASE_DESKTOP_WINDOWS_ORIGIN=false` is how a
 * deployment with no Windows desktop users declines to accept it at all.
 */
const DESKTOP_WINDOWS_ORIGIN = 'http://tauri.localhost';

/**
 * Whether `http://tauri.localhost` is a trusted handoff origin on this
 * deployment. The literal `false` — trimmed, case-insensitive, the same
 * reading `YORKIE_AUTH_WEBHOOK_ENFORCE` gets — turns it off; anything else,
 * unset included, leaves it on, so an existing install changes nothing.
 *
 * Turning it off costs the Windows app its in-webview sign-in (the handoff
 * POST answers `403`); macOS and Linux keep theirs on `tauri://localhost`,
 * which no browser can produce.
 */
function windowsDesktopOriginAllowed(): boolean {
  return (
    (process.env.WAFFLEBASE_DESKTOP_WINDOWS_ORIGIN ?? '')
      .trim()
      .toLowerCase() !== 'false'
  );
}

/**
 * The origins `POST /auth/desktop/session` answers, in this deployment's
 * configuration. These origins are not Wafflebase's alone: every Tauri app
 * on the machine serves its pages from them. The check stops web pages, not
 * another installed app, and the design doc lists that as an accepted risk.
 */
function desktopOrigins(): ReadonlySet<string> {
  const origins = new Set([DESKTOP_CUSTOM_ORIGIN]);
  if (windowsDesktopOriginAllowed()) {
    origins.add(DESKTOP_WINDOWS_ORIGIN);
  }
  return origins;
}

/**
 * Whether a request's `Origin` is the desktop (or iOS) app's bundled
 * handoff page.
 *
 * `POST /auth/desktop/session` signs in *the browser that sent it*, so
 * without this check any web page could auto-submit a form carrying the
 * code and verifier from the attacker's own unfinished desktop login and
 * sign the visitor into the attacker's account (login CSRF). A browser
 * always sends `Origin` on a cross-site POST and a page cannot forge it.
 *
 * Exact match only. A missing header is refused, and so is `null`, which a
 * sandboxed iframe on any site can send. A repeated header arrives joined
 * (`a, b`) or as an array and matches nothing.
 */
export function isDesktopOrigin(raw: unknown): boolean {
  return typeof raw === 'string' && desktopOrigins().has(raw);
}

/**
 * Whether `{ code, verifier }` passes the same rules as `CliExchangeDto`.
 * Run by hand after the origin check, see `desktopSession`.
 */
function isValidDesktopRedemption(code: unknown, verifier: unknown): boolean {
  const dto = plainToInstance(CliExchangeDto, { code, verifier });
  return validateSync(dto).length === 0;
}

/**
 * Whether this user may be issued a session JWT. A bot never may: it acts
 * only through the API key a pairing minted for its host. The OAuth callback
 * already refuses one (`BotSignInRefusedError`), so a CLI or desktop code
 * can never name a bot; these checks keep the redeeming and refresh paths
 * from relying on that.
 *
 * Nor may a review account whose `REVIEW_LOGIN_ACCOUNTS` entry has expired
 * or been removed: that is what stops its refresh token outliving it.
 *
 * Nor may a suspended account.
 */
function canHoldSession(
  user: Pick<User, 'kind' | 'authProvider' | 'email' | 'disabledAt'>,
): boolean {
  return user.kind !== 'bot' && !user.disabledAt && reviewAccessAllowed(user);
}

/**
 * The code a refused sign-in is reported under (`/login?error=`, or a native
 * login's callback), or `undefined` for a failure that is not a refusal.
 */
function signInRefusal(error: unknown): string | undefined {
  if (error instanceof EmailProviderConflictError) return 'email_conflict';
  if (error instanceof BotSignInRefusedError) return 'bot_account';
  if (error instanceof AccountSuspendedError) return 'account_suspended';
  if (error instanceof SignUpRestrictedError) return 'signup_restricted';
  if (error instanceof OidcIdentityConflictError) {
    return 'oidc_identity_conflict';
  }
  if (error instanceof OidcEmailError) return error.code;
  return undefined;
}

/**
 * What a browser login brings to a restricted sign-up: the invite it started
 * from, if any. A native login has no return path of its own, so it brings
 * nothing: a new user of a restricted server signs up in the browser first.
 */
function webAdmission(req: Request): SignUpAdmission {
  const cookie: unknown = req.cookies?.[loginReturnCookieName()];
  return { inviteToken: inviteTokenOf(safeReturnPath(cookie)) };
}

/** Where a native login (`cli`, `desktop`, `mobile`) is told how it ended. */
interface NativeCallbackTarget {
  mode: CliAuthMode;
  /** The loopback listener, or the iOS app's scheme. */
  callbackUrl: string;
  /** `&state=<nonce>`, or empty for a CLI too old to send one. */
  stateParam: string;
  challenge: string;
  /** The callback URL reporting refusal `error`. */
  refusal(error: string): string;
}

/**
 * Read a consumed `CliAuthStore` state into where its login's result goes.
 * Shared by the GitHub and Apple callbacks, which end a native login the
 * same way.
 */
function nativeCallbackTarget(state: {
  mode: CliAuthMode;
  port?: number;
  nonce?: string;
  challenge?: string;
}): NativeCallbackTarget {
  let callbackUrl: string;
  if (state.mode === 'mobile') {
    callbackUrl = MOBILE_CALLBACK_URL;
  } else {
    const port = state.port;
    if (port === undefined || port < 1024 || port > 65535) {
      throw new BadRequestException('Invalid CLI port');
    }
    callbackUrl = `http://127.0.0.1:${port}/callback`;
  }
  // No challenge, no code. The code is delivered as plaintext in a
  // loopback URL, so on its own it is a bearer credential worth a
  // full session; the challenge is what makes redeeming it require
  // the verifier only the CLI process holds. A CLI that did not
  // send one is older than this server, and is told so rather than
  // handed a weaker credential.
  if (!state.challenge) {
    throw new BadRequestException(
      state.mode === 'desktop'
        ? 'Desktop sign-in is missing its proof-of-possession ' +
          'challenge. Update the Wafflebase desktop app and sign ' +
          'in again.'
        : state.mode === 'mobile'
          ? 'Mobile sign-in is missing its proof-of-possession ' +
            'challenge. Update the Wafflebase app and sign in again.'
          : 'CLI login is missing its proof-of-possession challenge. ' +
            'Update the wafflebase CLI and run `wafflebase login` again.',
    );
  }
  // Echo the CLI's per-attempt nonce back as `state`: the CLI's
  // loopback callback server only accepts a callback that carries it,
  // which is what stops a web page from feeding the CLI a code for
  // someone else's account (login CSRF). It rides refusals too, for
  // the same reason.
  const stateParam = state.nonce
    ? `&state=${encodeURIComponent(state.nonce)}`
    : '';
  return {
    mode: state.mode,
    callbackUrl,
    stateParam,
    challenge: state.challenge,
    refusal: (error) =>
      `${callbackUrl}?error=${encodeURIComponent(error)}${stateParam}`,
  };
}

/**
 * A native state token was provided but is invalid, expired, or came from
 * another browser — a native login that failed. An error rather than a fall
 * through to the web flow. Which program started it is unknown here — the
 * state is gone — so the message names them all.
 */
function nativeStateRefused(): BadRequestException {
  return new BadRequestException(
    'CLI login state expired, invalid, or completed in a different ' +
      'browser. Please run `wafflebase login` again (or sign in again ' +
      'from the Wafflebase desktop or mobile app).',
  );
}

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly authService: AuthService,
    private readonly userService: UserService,
    private readonly configService: ConfigService,
    private readonly cliAuthStore: CliAuthStore,
    private readonly appleSignIn: AppleSignInService,
    private readonly localLogin: LocalLoginService,
    private readonly oidc: OidcSignInService,
  ) {}

  /**
   * The signed-in user, plus `isAdmin` so the client can show the way into
   * `/admin/*`. Display only: every admin route is still gated by
   * `AdminGuard`.
   */
  @Get('me')
  @UseGuards(JwtAuthGuard)
  async getMe(@Req() req: AuthenticatedRequest) {
    return {
      ...req.user,
      isAdmin: isAdminUser(this.configService, req.user.id),
    };
  }

  /**
   * Mint a short-lived token for the Yorkie client's `authTokenInjector`. The
   * session JWT lives in an httpOnly cookie the browser can't read, so the
   * frontend fetches this instead (the cookie authenticates the call). The
   * Yorkie auth webhook resolves document access from the returned token.
   */
  @Get('yorkie-token')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async getYorkieToken(@Req() req: AuthenticatedRequest) {
    return { token: this.authService.issueYorkieUserToken(req.user.id) };
  }

  /**
   * Yorkie token for an anonymous share-link visitor (no session). Public: the
   * token only wraps the share token; the webhook does the real validation
   * (existence, expiry, document match, role) via `ShareLinkService`. Uses POST
   * with the share token in the body so the (access-granting) token stays out
   * of request URLs and access logs.
   */
  @Post('yorkie-token/share')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async getYorkieShareToken(@Body('token') shareToken: string | undefined) {
    if (!shareToken) {
      throw new BadRequestException('Missing share token');
    }
    return { token: this.authService.issueYorkieShareToken(shareToken) };
  }

  @Post('logout')
  async logout(@Res() res: Response) {
    clearSessionCookies(res);
    return res.sendStatus(200);
  }

  @Get('github')
  @UseGuards(GitHubAuthGuard)
  async githubAuth(
    @Query('mode') mode: string | undefined,
    @Query('port') port: string | undefined,
    @Req() req: Request,
  ) {
    // NOTE(hackerwins): Redirect to GitHub for authentication.
    // The guard attaches the OAuth `state` (via __oauthState) and handles
    // the redirect. A CLI login (`?mode=cli`) is answered by
    // CliLoginConfirmMiddleware with a confirmation page first, and only
    // reaches the guard once the user has clicked through it.
    void mode;
    void port;
    void req;
  }

  @Get('github/callback')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(GitHubCallbackGuard)
  async githubAuthCallback(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Query('state') stateToken: string | undefined,
  ) {
    const githubUser = req.user as unknown as OAuthProfile;

    // No `state` at all is never a login this server started: the guard
    // attaches one to every path, CLI and browser alike. Accepting a
    // stateless callback is login CSRF — an attacker replays a code they
    // obtained through the victim's browser and the victim ends up in
    // the attacker's account (session fixation).
    //
    // The refusal is a redirect back to the sign-in page, not a thrown
    // 400. This is reachable without any attacker — the state cookie
    // lives ten minutes, which a first-time sign-up with 2FA can
    // outlast, and a second login tab overwrites the first tab's cookie
    // — and a raw Nest error page on the *backend* origin leaves the
    // user staring at JSON with no way back. Refusing and returning them
    // somewhere they can retry are independent: no session is issued on
    // either path.
    //
    // A repeated `?state=` arrives as an array, which is likewise not a
    // login we started; it is normalized away here so it cannot reach
    // the string checks below as a 500.
    if (typeof stateToken !== 'string' || !stateToken) {
      return res.redirect(this.loginErrorUrl('oauth_state'));
    }

    if (isWebOAuthState(stateToken)) {
      // Browser flow: the state is the hash of a secret that only this
      // browser holds, in an httpOnly cookie. A code replayed with a
      // stolen or guessed `state` cannot bring the cookie with it. Shared
      // with the Google callback — see `web-oauth-login.ts`.
      if (!consumeWebOAuthState(req, res, stateToken)) {
        return res.redirect(this.loginErrorUrl('oauth_state'));
      }

      // Default web flow: set cookies and redirect to frontend. A profile
      // the strategy refused (no verified email) lands back on the sign-in
      // page saying so, like any other refusal — the strategy reports it as
      // a value precisely so it does not escape the guard as backend JSON.
      const result = await this.resolveOAuthUser(
        'github',
        githubUser,
        webAdmission(req),
      );
      if ('error' in result) {
        return res.redirect(this.loginErrorUrl(result.error));
      }
      return this.finishWebLogin(req, res, result.user);
    } else {
      // Otherwise it is a CLI state token; consume it. Like the browser
      // state, it counts only when the browser that started the login
      // presents the cookie secret minted alongside it — the token
      // itself travels through GitHub in a URL and is otherwise
      // transferable, so an attacker could click through the
      // confirmation page in their own browser, take the state out of
      // the redirect, and have the victim's callback mint a code for the
      // victim's account bound to the attacker's challenge and port.
      // Only the name this build mints is read, for the same reason the
      // web flow reads only its own (sibling-subdomain cookie tossing).
      const cliCookieName = cliStateCookieName();
      const cliCookieSecret = req.cookies?.[cliCookieName];
      res.clearCookie(cliCookieName, {
        ...cliStateCookieOptions(),
        maxAge: undefined,
      });
      // A desktop-app login (`?mode=desktop`) is this same branch: same
      // state, cookie and loopback redirect. Its mode is minted into the
      // code, which then redeems only at `POST /auth/desktop/session`. An
      // iOS-app login (`?mode=mobile`) is too, except that its code goes to
      // the app's URL scheme rather than a loopback port, and it redeems at
      // the same session endpoint as the desktop app's.
      const state = this.cliAuthStore.consumeState(stateToken, cliCookieSecret);
      if (state) {
        const target = nativeCallbackTarget(state);

        // A refused profile is reported to the loopback listener (or the
        // app's scheme) rather than thrown. `wafflebase login` is blocked on
        // that callback, and a backend 401 it never sees would leave it
        // waiting out the whole five-minute timeout with nothing to act on.
        const result = await this.resolveOAuthUser('github', githubUser, {});
        if ('error' in result) {
          return res.redirect(target.refusal(result.error));
        }
        return res.redirect(this.mintNativeCode(target, result.user));
      }

      throw nativeStateRefused();
    }
  }

  /**
   * Start Sign in with Apple. `AppleAuthGuard` has already minted the
   * binding (or answered the 404 / 400), and `AppleLoginConfirmMiddleware`
   * has shown a native start its consent page; all that is left is the
   * redirect to Apple.
   */
  @Get('apple')
  @UseGuards(AppleAuthGuard)
  appleAuth(@Req() req: AppleStartRequest, @Res() res: Response) {
    return res.redirect(req.__appleAuthorizeUrl!);
  }

  /**
   * Apple's return: a cross-site top-level `form_post` carrying `state`,
   * `code` and — on the first authorization only — `user` (the name).
   *
   * The order is the GitHub callback's, with the binding read from the
   * Apple state cookie (`appleStateCookieName`, `SameSite=None`, since the
   * `Lax` ones are withheld on this POST):
   *
   * 1. `state` must belong to this browser: a web state must hash to the
   *    cookie, a native one must be a live `CliAuthStore` entry whose csrf
   *    hash matches it. The cookie is cleared first, whatever happens, so
   *    a callback can be accepted once per login (state replay); a native
   *    state is single-use in the store as well.
   * 2. Only then is `code` redeemed at Apple and the ID token verified —
   *    including its `nonce`, which must be the one derived from the same
   *    cookie (`appleNonceFor`). A code from somebody else's Apple login,
   *    replayed into this callback with this browser's `state`, carries
   *    their nonce and is refused (code injection).
   * 3. The identity is resolved by `sub`, else by verified email
   *    (`resolveAppleUser`), and the login ends the way the state says:
   *    session cookies for a browser, a PKCE-bound code on the loopback
   *    port or the app's scheme for a native start.
   *
   * Every refusal past step 1 is reported where the login is waiting — the
   * sign-in page, or the app's callback with its nonce — never as JSON on
   * the backend origin.
   */
  @Post('apple/callback')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(AppleCallbackGuard)
  async appleAuthCallback(@Req() req: Request, @Res() res: Response) {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const cookieName = appleStateCookieName();
    const secret: unknown = req.cookies?.[cookieName];
    res.clearCookie(cookieName, {
      ...appleStateCookieOptions(),
      maxAge: undefined,
    });

    const stateToken = body.state;
    if (typeof stateToken !== 'string' || !stateToken) {
      return res.redirect(303, this.loginErrorUrl('oauth_state'));
    }

    let native: NativeCallbackTarget | undefined;
    if (isWebOAuthState(stateToken)) {
      if (!webOAuthStateMatches(stateToken, secret)) {
        return res.redirect(303, this.loginErrorUrl('oauth_state'));
      }
    } else {
      const state = this.cliAuthStore.consumeState(stateToken, secret);
      // `AppleAuthGuard` never mints a `cli` state; one arriving here was
      // minted by a GitHub start and has no business finishing at Apple.
      if (!state || state.mode === 'cli') {
        throw nativeStateRefused();
      }
      native = nativeCallbackTarget(state);
    }
    // Past the state check the secret is known to be a string.
    const nonce = appleNonceFor(secret as string);
    const refuse = (error: string) =>
      res.redirect(
        303,
        native ? native.refusal(error) : this.loginErrorUrl(error),
      );

    // The person cancelled at Apple (`user_cancelled_authorize`), or Apple
    // refused the request. Apple's text is not echoed; the code is ours.
    if (body.error !== undefined) {
      return refuse('oauth_denied');
    }
    const code = body.code;
    if (typeof code !== 'string' || !code) {
      return refuse('apple_failed');
    }

    let identity: AppleIdentity;
    try {
      identity = await this.appleSignIn.identify(code, nonce);
    } catch (error) {
      this.logger.warn(
        error instanceof AppleSignInError
          ? error.message
          : `Sign in with Apple failed: ${String(error)}`,
      );
      return refuse('apple_failed');
    }

    const result = await this.resolveAppleUser(
      identity,
      body.user,
      native ? {} : webAdmission(req),
    );
    if ('error' in result) {
      return refuse(result.error);
    }
    await this.storeAppleRefreshToken(result.user.id, identity.refreshToken);
    if (native) {
      return res.redirect(303, this.mintNativeCode(native, result.user));
    }
    // `Secure` regardless of `useSecureCookies()`: this route exists only
    // where `APPLE_SIGNIN_CALLBACK_URL` is https (`appleAuthConfigured`), so
    // this response is one Apple's `form_post` reached over https and a
    // `Secure` cookie lands. The shared answer is left alone, as for Google
    // (`isSecureCookie` in `oauth-state.ts`): it also gates the CLI login and
    // the GitHub flow's cookies, which this URL says nothing about.
    // 303 like every other answer here: this one too ends Apple's POST.
    return this.finishWebLogin(req, res, result.user, {
      secure: true,
      seeOther: true,
    });
  }

  /**
   * The user an Apple identity signs in as.
   *
   * By `sub` first: once linked, the person is found whatever address Apple
   * relays now, or whether it sends one at all. A first Apple sign-in is
   * matched on the verified email exactly like GitHub and Google — through
   * `resolveOAuthUser`, so the same cross-provider merge rule
   * (`email_conflict`) and bot refusal apply — and the `sub` is then linked
   * to whichever user that was. A user already linked to another `sub` keeps
   * its link; the verified email is still theirs, so the sign-in proceeds.
   */
  private async resolveAppleUser(
    identity: AppleIdentity,
    rawUser: unknown,
    admission: SignUpAdmission,
  ): Promise<{ user: User } | { error: string }> {
    const linked = await this.userService.user({ appleSub: identity.sub });
    if (linked) {
      if (linked.kind === 'bot') return { error: 'bot_account' };
      if (linked.disabledAt) return { error: 'account_suspended' };
      return { user: linked };
    }
    if (!identity.email) return { error: 'no_email' };
    if (!identity.emailVerified) return { error: 'unverified_email' };

    const result = await this.resolveOAuthUser(
      'apple',
      {
        authProvider: 'apple',
        username: appleDisplayName(rawUser, identity.email),
        email: identity.email,
      },
      admission,
    );
    if ('error' in result || result.user.appleSub) return result;

    // Losing the link costs nothing but the next sign-in matching by email
    // again, so a failure here (a concurrent first sign-in won the unique
    // `appleSub`) does not cost the person this one.
    try {
      const user = await this.userService.updateUser({
        where: { id: result.user.id },
        data: { appleSub: identity.sub },
      });
      return { user };
    } catch (error) {
      this.logger.warn(
        `Linking an Apple id to user ${result.user.id} failed: ${String(error)}`,
      );
      return result;
    }
  }

  /**
   * Keep the refresh token this Apple sign-in bought, replacing the last
   * one, so that deleting the account can revoke the app's authorization at
   * Apple. Best-effort: a sign-in never fails over it.
   */
  private async storeAppleRefreshToken(
    userId: number,
    refreshToken: string | undefined,
  ): Promise<void> {
    if (!refreshToken) return;
    const sealed = sealAppleRefreshToken(refreshToken);
    if (!sealed) {
      this.logger.warn(
        'No secrets encryption key (WAFFLEBASE_SECRETS_ENCRYPTION_KEY or ' +
          'DATASOURCE_ENCRYPTION_KEY): the Apple refresh token is not kept, ' +
          'so deleting this account cannot revoke Sign in with Apple',
      );
      return;
    }
    try {
      await this.userService.updateUser({
        where: { id: userId },
        data: { appleRefreshToken: sealed },
      });
    } catch (error) {
      this.logger.warn(
        `Storing the Apple refresh token of user ${userId} failed: ${String(error)}`,
      );
    }
  }

  /**
   * Mint the PKCE-bound code a native login ends in and say where it goes.
   * Workspace claims (GitHub) already ran when the user was resolved.
   */
  private mintNativeCode(target: NativeCallbackTarget, user: User): string {
    const code = this.cliAuthStore.createCode(
      user.id,
      target.challenge,
      target.mode,
    );
    return `${target.callbackUrl}?code=${encodeURIComponent(code)}${target.stateParam}`;
  }

  /**
   * Turn a provider profile into the user it signs in as — or into the code
   * a refusal is reported under.
   *
   * Several things can refuse here, and neither is an exception the caller should
   * let escape: the strategy may have declined the profile outright (no
   * verified email), and the address may belong to an account created through
   * the other provider that this deployment has never seen proven
   * (`EmailProviderConflictError`), or be suspended, or be a new one the
   * server's sign-up limits do not admit (`admission` says what the person
   * brought: an invite). All are things to tell the person, so
   * they come back as a code the caller routes — to the sign-in page for a
   * browser login, to the loopback listener for a CLI one.
   */
  private async resolveOAuthUser(
    authProvider: 'github' | 'google' | 'apple',
    profile: OAuthProfile,
    admission: SignUpAdmission,
  ): Promise<{ user: User } | { error: string }> {
    const refusal = oauthRefusal(profile);
    if (refusal) return { error: refusal };

    let user: User | null;
    try {
      user = await this.userService.findOrCreateUser(
        {
          authProvider,
          username: profile.username!,
          email: profile.email!,
          photo: profile.photo,
        },
        admission,
      );
    } catch (error) {
      const refused = signInRefusal(error);
      if (refused) return { error: refused };
      throw error;
    }

    if (!user) {
      throw new Error('User not found or created');
    }

    // A failure here must not cost the person their sign-in: the claims stay
    // unclaimed and the next sign-in tries again.
    if (authProvider === 'github' && profile.githubId) {
      try {
        await this.userService.claimGithubWorkspaces(
          user.id,
          String(profile.githubId),
        );
      } catch (error) {
        this.logger.warn(
          `Claiming workspaces for user ${user.id} failed: ${String(error)}`,
        );
      }
    }
    return { user };
  }

  /**
   * Which sign-in buttons the login page should offer.
   *
   * Google is optional (`oauth-providers.ts`), and whether it is configured
   * is a property of the *deployment*, not of the frontend bundle — a
   * self-hosted image is built once and configured per install, so a
   * build-time `VITE_` flag could not answer it. Unauthenticated, because
   * the login page is: the answer is exactly what a visitor learns by
   * clicking, and it names no secret.
   *
   * `desktop` says which of them the desktop app can run through the system
   * browser (`?mode=desktop`). GitHub can wherever the CLI login can
   * (`cliLoginAvailable()`), since it is the same gate; Google has no
   * loopback mode yet. A server that predates the field is how the app tells
   * "too old for desktop sign-in" apart from a login that never comes back.
   *
   * `desktop.windowsOrigin` is the second half of that answer, and only
   * Windows reads it: the handoff that ends a desktop sign-in POSTs from the
   * app's own webview, whose origin there is `http://tauri.localhost`, and a
   * deployment that set `WAFFLEBASE_DESKTOP_WINDOWS_ORIGIN=false` refuses it.
   * Reporting it here is what lets the Windows app say so before it opens a
   * browser, instead of after the user has signed in and the handoff 403s.
   * It stays a separate field rather than folding into `github`, because
   * macOS and Linux hand off from `tauri://localhost` and are unaffected.
   *
   * `mobile` is the same answer for the iOS app (`?mode=mobile`): GitHub
   * behind the same gate and, on top of it, only where the deployment opted
   * in (`mobileSignInEnabled`, `WAFFLEBASE_MOBILE_SIGNIN=true`); nothing for
   * Google, which has no native mode. iOS hands off from `tauri://localhost`,
   * so it needs no origin field.
   *
   * `apple` is Sign in with Apple, optional like Google (`APPLE_SIGNIN_*`).
   * Unlike Google it has the native modes, behind the same gates as GitHub's
   * (`AppleAuthGuard` runs `nativeLoginStart`), so `desktop.apple` and
   * `mobile.apple` are GitHub's answers with Apple's configuration on top.
   *
   * `review` says whether the reviewer email + password form is offered
   * (`REVIEW_LOGIN_ACCOUNTS`, see `reviewLogin`), and `local` whether
   * accounts with their own password are (`LOCAL_LOGIN_ENABLED`).
   *
   * `oidc` is the button for the configured OpenID Connect provider, by name,
   * or `null`. It is a browser login only: the released desktop and iOS apps
   * take over GitHub's and Apple's links and would let this one sign in the
   * system browser instead of the app.
   */
  @Get('providers')
  authProviders() {
    const apple = appleAuthConfigured();
    const github = githubAuthConfigured();
    return {
      github,
      google: googleAuthConfigured(),
      apple,
      oidc: oidcAuthConfigured() ? { name: oidcProviderName() } : null,
      desktop: {
        github: github && cliLoginAvailable(),
        google: false,
        apple: apple && cliLoginAvailable(),
        windowsOrigin: windowsDesktopOriginAllowed(),
      },
      mobile: {
        github: github && cliLoginAvailable() && mobileSignInEnabled(),
        apple: apple && cliLoginAvailable() && mobileSignInEnabled(),
      },
      review: reviewLoginConfigured(),
      local: localLoginEnabled(),
    };
  }

  /**
   * Email and password sign-in for local accounts
   * (`docs/design/self-hosting.md` § Sign-in without OAuth).
   *
   * A native form post answered with a `303`, like `reviewLogin`: `404`
   * while local accounts are off, `403` unless `Origin` is the frontend's
   * (login CSRF), and one answer for a wrong password, an unknown address
   * and an address another provider owns.
   */
  @Post('local/login')
  @UseFilters(LocalThrottleFilter)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async localSignIn(@Req() req: Request, @Res() res: Response) {
    const { body, returnPath } = this.readLocalForm(req);
    const user = await this.localLogin.verify(body.email, body.password);
    // Said only to somebody who knew the password.
    if (user?.disabledAt) {
      return res.redirect(303, this.loginErrorUrl('account_suspended'));
    }
    if (!user || !canHoldSession(user)) {
      return res.redirect(
        303,
        this.localErrorUrl('local_login_failed', returnPath),
      );
    }
    return this.finishWebLogin(req, res, user, { seeOther: true, returnPath });
  }

  /**
   * Create a local account from a workspace invite link. The live invite is
   * the only thing that opens this route: there is no public registration.
   * Lands on the invite page, where joining is still a deliberate click.
   */
  @Post('local/signup')
  @UseFilters(LocalThrottleFilter)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async localSignUp(@Req() req: Request, @Res() res: Response) {
    const { body } = this.readLocalForm(req);
    const { inviteToken } = body;
    const returnPath =
      typeof inviteToken === 'string' && inviteToken
        ? safeReturnPath(`/invite/${encodeURIComponent(inviteToken)}`)
        : null;
    const result = await this.localLogin.signUp({
      inviteToken,
      name: body.name,
      email: body.email,
      password: body.password,
    });
    if ('error' in result) {
      return res.redirect(303, this.localErrorUrl(result.error, returnPath));
    }
    return this.finishWebLogin(req, res, result.user, {
      seeOther: true,
      returnPath,
    });
  }

  /**
   * Reviewer-only email + password sign-in, for a connector directory's
   * pre-provisioned test users (`review-login.ts`,
   * `docs/design/remote-mcp.md` § Reviewer sign-in).
   *
   * The login page posts a native form here, so like `desktopSession` the
   * body is read off the request and every failure is a `303` back to the
   * sign-in page rather than JSON on the backend origin:
   *
   * - `404` while no account is configured — the route does not exist.
   * - `403` unless `Origin` is the frontend's. This signs in the browser
   *   that sent it, so a cross-site form post would be login CSRF.
   * - A wrong password, an unknown email, and an address that already
   *   belongs to a real (non-review) user all answer the same
   *   `?error=review_login_failed`: a review account never signs into, or
   *   merges with, somebody's real account.
   *
   * A first sign-in creates the user under `authProvider: 'review'` with
   * `emailVerifiedAt` left null, so no OAuth sign-in can merge into it
   * (`UserService.findOrCreateUser` refuses the cross-provider merge).
   */
  @Post('review/login')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async reviewLogin(@Req() req: Request, @Res() res: Response) {
    const accounts = activeReviewAccounts();
    if (accounts.size === 0) {
      throw new NotFoundException();
    }
    const expected = frontendOrigin();
    const origin = req.headers?.origin;
    if (!expected || typeof origin !== 'string' || origin !== expected) {
      throw new ForbiddenException('Cross-origin sign-in is not allowed');
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const returnPath = safeReturnPath(body.returnTo);
    const refuse = () =>
      res.redirect(303, this.reviewLoginErrorUrl(returnPath));

    const email = await verifyReviewCredentials(
      accounts,
      body.email,
      body.password,
    );
    if (!email) return refuse();

    let user: User;
    try {
      // Matched case-insensitively: a real account stored as `Ada@x` must
      // refuse the review address `ada@x` too, not sit beside it.
      const existing = await this.userService.users({
        where: { email: { equals: email, mode: 'insensitive' } },
        take: 2,
      });
      if (existing.length > 0) {
        if (
          existing.length > 1 ||
          existing[0].authProvider !== REVIEW_AUTH_PROVIDER ||
          !canHoldSession(existing[0])
        ) {
          this.logger.warn(
            'review login refused: the address belongs to a non-review user',
          );
          return refuse();
        }
        user = existing[0];
      } else {
        user = await this.userService.createUserWithWorkspace(
          {
            authProvider: REVIEW_AUTH_PROVIDER,
            username: email.slice(0, email.indexOf('@')),
            email,
            emailVerifiedAt: null,
          },
          { operatorConfigured: true },
        );
      }
    } catch (e) {
      this.logger.error(
        `review login: user lookup failed: ${e instanceof Error ? e.message : String(e)}`,
      );
      return refuse();
    }

    return this.finishWebLogin(req, res, user, {
      seeOther: true,
      returnPath,
    });
  }

  @Get('google')
  @UseGuards(GoogleAuthGuard)
  async googleAuth() {
    // The guard mints the `state`, sets its cookie and issues the redirect
    // to Google. There is no CLI variant: `?mode=cli` stays a GitHub flow.
  }

  @Get('google/callback')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(GoogleCallbackGuard)
  async googleAuthCallback(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Query('state') stateToken: string | undefined,
  ) {
    // Same refusal as the GitHub callback, and for the same reason: a
    // callback carrying no `state`, or one this browser did not start, is
    // login CSRF. Only the browser vocabulary is accepted here — a CLI
    // state token cannot have been minted by this route.
    //
    // Checked *before* the user is upserted, so a refused callback leaves no
    // row (and no workspace) behind for a sign-in that never happened.
    if (
      typeof stateToken !== 'string' ||
      !isWebOAuthState(stateToken) ||
      !consumeWebOAuthState(req, res, stateToken)
    ) {
      return res.redirect(this.loginErrorUrl('oauth_state'));
    }

    const googleUser = req.user as unknown as OAuthProfile;

    // Matched on email alone, like every other sign-in — so a Google
    // account whose address already has a Wafflebase user signs into *that*
    // user rather than creating a second one with a second workspace.
    // `GoogleStrategy.validate` is what makes that safe: it refuses an
    // address Google has not verified. The account it merges into has to
    // have been proven too, which is what `email_conflict` reports (see
    // `UserService.findOrCreateUser`).
    const result = await this.resolveOAuthUser(
      'google',
      googleUser,
      webAdmission(req),
    );
    if ('error' in result) {
      return res.redirect(this.loginErrorUrl(result.error));
    }

    return this.finishWebLogin(req, res, result.user);
  }

  /**
   * Start a sign-in at the configured OpenID Connect provider. Its metadata
   * is fetched on the first start, so an unreachable provider sends the
   * person back to the sign-in page and touches no other login.
   */
  @Get('oidc')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async oidcAuth(@Req() req: Request, @Res() res: Response) {
    this.assertOidcConfigured();
    const login = createWebOAuthState();
    let url: string;
    try {
      url = await this.oidc.authorizationUrl(login);
    } catch (error) {
      this.logger.warn(
        `OIDC sign-in could not start: ${describeOidcError(error)}. Check ` +
          'that OIDC_ISSUER is reachable and matches the issuer it reports',
      );
      return res.redirect(this.loginErrorUrl('oidc_unavailable'));
    }
    res.cookie(oidcStateCookieName(), login.secret, oauthStateCookieOptions());
    const returnTo = safeReturnPath(req.query?.returnTo);
    if (returnTo) {
      res.cookie(loginReturnCookieName(), returnTo, loginReturnCookieOptions());
    }
    return res.redirect(url);
  }

  /**
   * The provider's return. As in the other callbacks, `state` must hash to
   * the secret in this browser's cookie before the code is looked at, and
   * the cookie is cleared first, whatever happens. The ID token's nonce and
   * the PKCE verifier come from the same secret (`oidc-signin.ts`).
   */
  @Get('oidc/callback')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async oidcAuthCallback(@Req() req: Request, @Res() res: Response) {
    this.assertOidcConfigured();
    const secret: unknown = req.cookies?.[oidcStateCookieName()];
    res.clearCookie(oidcStateCookieName(), {
      ...oauthStateCookieOptions(),
      maxAge: undefined,
    });
    const state = req.query?.state;
    if (
      typeof state !== 'string' ||
      typeof secret !== 'string' ||
      !webOAuthStateMatches(state, secret)
    ) {
      return res.redirect(this.loginErrorUrl('oauth_state'));
    }
    if (req.query.error === 'access_denied') {
      return res.redirect(this.loginErrorUrl('oauth_denied'));
    }

    let user: User;
    try {
      const at = req.originalUrl.indexOf('?');
      const identity = await this.oidc.identify(
        at < 0 ? '' : req.originalUrl.slice(at),
        state,
        secret,
      );
      user = await this.oidc.resolveUser(identity, webAdmission(req));
    } catch (error) {
      const refused = signInRefusal(error);
      if (!refused) {
        this.logger.warn(`OIDC sign-in failed: ${describeOidcError(error)}`);
      }
      return res.redirect(this.loginErrorUrl(refused ?? 'oidc_failed'));
    }
    return this.finishWebLogin(req, res, user);
  }

  private assertOidcConfigured(): void {
    if (!oidcAuthConfigured()) {
      throw new NotFoundException('OIDC sign-in is not enabled');
    }
  }

  /**
   * Issue the session and send the browser back to the frontend — the tail
   * both browser logins share.
   *
   * The `returnTo` cookie is cleared on use and re-validated here rather
   * than trusted: it was written from an unauthenticated request, so this is
   * the read that decides a redirect and it does its own checking (see
   * `login-return-path.ts`).
   *
   * `secure: true` forces `Secure` session cookies for a flow known to be
   * on https; otherwise the deployment's `useSecureCookies()` decides.
   *
   * `seeOther: true` answers with 303 rather than the default 302, for a
   * login that ends on a POST (Apple's `form_post`): after a POST a 302 may
   * keep the method and re-POST to `FRONTEND_URL`; a 303 is always a GET.
   *
   * `returnPath`, when given, is an already-validated path that replaces the
   * cookie's (the reviewer form posts its own); a leftover cookie is still
   * cleared.
   */
  private finishWebLogin(
    req: Request,
    res: Response,
    user: User,
    options: {
      secure?: boolean;
      seeOther?: boolean;
      returnPath?: string | null;
    } = {},
  ) {
    const tokens = this.authService.createTokens(user);
    this.setAuthCookies(res, tokens.accessToken, tokens.refreshToken, options);

    const returnCookie = req.cookies?.[loginReturnCookieName()] as unknown;
    if (returnCookie !== undefined) {
      res.clearCookie(loginReturnCookieName(), loginReturnCookieOptions());
    }
    const target = loginRedirectUrl(
      this.configService.get('FRONTEND_URL')!,
      options.returnPath !== undefined
        ? options.returnPath
        : safeReturnPath(returnCookie),
    );
    return options.seeOther ? res.redirect(303, target) : res.redirect(target);
  }

  /**
   * Redeem a CLI authorization code for a session.
   *
   * The code is not sufficient on its own: it arrives at the CLI over
   * plaintext loopback HTTP, at a port taken off the login URL's query
   * string, so treating it as a bearer credential would mean anything
   * that observed that hop could mint access **and** refresh JWTs here
   * with no authentication at all. The caller must also present the
   * `verifier` whose SHA-256 it bound at login time (PKCE S256) — a value
   * that lives only in the CLI process and never appears in a URL.
   */
  @Post('cli/exchange')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async cliExchange(@Body() body: CliExchangeDto) {
    // A code minted for the desktop or iOS app is refused here as an unknown
    // one: those redeem only as session cookies, at `desktop/session`.
    const userId = this.cliAuthStore.consumeCode(
      body.code,
      body.verifier,
      'cli',
    );
    if (userId === undefined) {
      throw new UnauthorizedException('Invalid or expired code');
    }

    const user = await this.userService.user({ id: userId });
    if (!user || !canHoldSession(user)) {
      throw new UnauthorizedException('User not found');
    }

    const tokens = this.authService.createTokens(user);
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  /**
   * Turn a desktop-app login code into session cookies on the webview.
   *
   * The desktop app's bundled handoff page top-level POSTs
   * `application/x-www-form-urlencoded` `{ code, verifier }` here, so the
   * response that sets the cookies is one the webview itself receives and
   * the native shell never holds a JWT (`docs/design/desktop-app.md` §3).
   *
   * Unlike `cliExchange`, this signs in the browser that sent the request,
   * so the `Origin` check comes first and before the code is touched: from
   * any other origin it is a login-CSRF vector (`isDesktopOrigin`). That is
   * also why the body is read off the request rather than through a
   * validated DTO — the global `ValidationPipe` would answer a malformed
   * body with a 400 before the origin was ever looked at. The same DTO's
   * rules are applied after the check instead.
   *
   * An optional `returnTo` (the path the sign-in link carried) is
   * re-validated with `safeReturnPath`, as the web callback does with its
   * cookie.
   *
   * Every failure past the origin check is the same `303` to the sign-in
   * page with `?error=desktop_session`: the webview is the reader, and a
   * JSON error would strand it on the backend origin. A CLI code is refused
   * as an unknown one.
   *
   * The iOS app ends its sign-in here too: its handoff page is the same
   * bundled page on the same `tauri://localhost` origin, so a `mobile` code
   * redeems exactly as a `desktop` one does — but only while the deployment
   * still opts in (`mobileSignInEnabled`). A code minted before the switch
   * was turned off is then refused as an unknown one, so turning it off
   * closes the path rather than leaving codes already minted redeemable.
   */
  @Post('desktop/session')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async desktopSession(@Req() req: Request, @Res() res: Response) {
    if (!isDesktopOrigin(req.headers?.origin)) {
      throw new ForbiddenException('Desktop sign-in only');
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const { code, verifier } = body;
    if (!isValidDesktopRedemption(code, verifier)) {
      return res.redirect(303, this.loginErrorUrl('desktop_session'));
    }

    const userId = this.cliAuthStore.consumeCode(
      code as string,
      verifier as string,
      mobileSignInEnabled() ? ['desktop', 'mobile'] : ['desktop'],
    );
    if (userId === undefined) {
      return res.redirect(303, this.loginErrorUrl('desktop_session'));
    }
    // The code is spent from here on, so every failure below must still end
    // in the 303: the webview cannot retry, and a JSON 500 would strand it on
    // the backend origin.
    let user: Awaited<ReturnType<UserService['user']>>;
    try {
      user = await this.userService.user({ id: userId });
    } catch (e) {
      this.logger.error(
        `desktop session: user lookup failed: ${e instanceof Error ? e.message : String(e)}`,
      );
      return res.redirect(303, this.loginErrorUrl('desktop_session'));
    }
    if (!user || !canHoldSession(user)) {
      return res.redirect(303, this.loginErrorUrl('desktop_session'));
    }

    // The same session the OAuth callback issues. Workspace claims already
    // ran when the callback resolved this user. There is no `returnTo`
    // cookie (the webview never visited `/auth/github` itself), so the
    // handoff page posts the path instead.
    const tokens = this.authService.createTokens(user);
    this.setAuthCookies(res, tokens.accessToken, tokens.refreshToken);
    return res.redirect(
      303,
      loginRedirectUrl(
        this.configService.get<string>('FRONTEND_URL')!,
        safeReturnPath(body.returnTo),
      ),
    );
  }

  @Post('refresh')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async refresh(@Req() req: Request, @Res() res: Response) {
    const cookieToken = req.cookies?.[refreshCookieName()];
    const bodyToken =
      typeof req.body?.refreshToken === 'string'
        ? req.body.refreshToken
        : undefined;
    const fromBody = !cookieToken && !!bodyToken;
    const refreshToken = cookieToken ?? bodyToken;

    if (!refreshToken) {
      clearSessionCookies(res);
      throw new UnauthorizedException('Refresh token missing');
    }

    try {
      const payload = this.authService.verifyRefreshToken(refreshToken);
      const user = await this.userService.user({
        id: payload.sub,
      });

      if (!user || !canHoldSession(user)) {
        if (!fromBody) clearSessionCookies(res);
        throw new UnauthorizedException('User not found');
      }

      const tokens = this.authService.createTokens(user);

      if (fromBody) {
        return res.json({
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
        });
      }

      this.setAuthCookies(res, tokens.accessToken, tokens.refreshToken);
      return res.sendStatus(200);
    } catch (error) {
      if (!fromBody) clearSessionCookies(res);
      if (error instanceof UnauthorizedException) {
        throw error;
      }

      throw new UnauthorizedException('Invalid refresh token');
    }
  }

  /**
   * Where a browser login goes when it cannot be completed.
   *
   * The sign-in page reads `?error=` and says so, which is the whole
   * point of not throwing: the failure is reported on a page the user
   * can retry from, on the frontend origin, rather than as backend JSON.
   * The code is a fixed identifier, never upstream text.
   */
  private loginErrorUrl(code: string): string {
    const frontend = (
      this.configService.get<string>('FRONTEND_URL') ?? ''
    ).replace(/\/+$/, '');
    return `${frontend}/login?error=${encodeURIComponent(code)}`;
  }

  /**
   * The reviewer form's one refusal: back to the sign-in page with the form
   * open (`review=1`) and the validated return path still attached, so a
   * retry lands where the first attempt meant to.
   */
  private reviewLoginErrorUrl(returnPath: string | null): string {
    const returnParam = returnPath
      ? `&returnTo=${encodeURIComponent(returnPath)}`
      : '';
    return `${this.loginErrorUrl('review_login_failed')}&review=1${returnParam}`;
  }

  /** The gates both local forms share, then the posted fields. */
  private readLocalForm(req: Request): {
    body: Record<string, unknown>;
    returnPath: string | null;
  } {
    if (!localLoginEnabled()) throw new NotFoundException();
    const expected = frontendOrigin();
    if (!expected || req.headers?.origin !== expected) {
      throw new ForbiddenException('Cross-origin sign-in is not allowed');
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    return { body, returnPath: safeReturnPath(body.returnTo) };
  }

  /** Back to the sign-in page, keeping where the person was going. */
  private localErrorUrl(code: string, returnPath: string | null): string {
    const returnParam = returnPath
      ? `&returnTo=${encodeURIComponent(returnPath)}`
      : '';
    return `${this.loginErrorUrl(code)}${returnParam}`;
  }

  private setAuthCookies(
    res: Response,
    accessToken: string,
    refreshToken: string,
    { secure }: { secure?: boolean } = {},
  ) {
    // Only ever tightens: a flow that knows it is on https can add `Secure`,
    // never drop the one the deployment asks for. The cookie names stay
    // `sessionCookieName()`'s, which a `Secure` cookie may carry with or
    // without the `__Host-` prefix.
    const base = {
      ...sessionCookieBaseOptions(),
      ...(secure ? { secure: true } : {}),
    };
    res.cookie(sessionCookieName(), accessToken, {
      ...base,
      maxAge: this.cookieMaxAge(
        'JWT_ACCESS_COOKIE_MAX_AGE_MS',
        DEFAULT_ACCESS_COOKIE_MAX_AGE_MS,
      ),
    });

    res.cookie(refreshCookieName(), refreshToken, {
      ...base,
      maxAge: this.cookieMaxAge(
        'JWT_REFRESH_COOKIE_MAX_AGE_MS',
        DEFAULT_REFRESH_COOKIE_MAX_AGE_MS,
      ),
    });
  }

  private cookieMaxAge(key: string, fallback: number): number {
    const value = this.configService.get<string>(key);
    if (!value) {
      return fallback;
    }

    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return fallback;
    }

    return parsed;
  }
}
