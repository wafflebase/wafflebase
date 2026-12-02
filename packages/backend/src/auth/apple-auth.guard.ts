import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { CliAuthStore } from './cli-auth.store';
import {
  appleNonceFor,
  AppleSignInService,
  appleStateCookieName,
  appleStateCookieOptions,
} from './apple-signin';
import { nativeLoginStart, parseCliAuthMode } from './github-auth.guard';
import {
  loginReturnCookieName,
  loginReturnCookieOptions,
  safeReturnPath,
} from './login-return-path';
import { appleAuthConfigured } from './oauth-providers';
import { createWebOAuthState } from './oauth-state';

/**
 * Refuse the routes where this deployment has no Apple configuration —
 * `404`, as for Google (`google-auth.guard.ts`): on this install the
 * endpoint does not exist, and `GET /auth/providers` keeps the button off.
 */
function assertAppleConfigured() {
  if (!appleAuthConfigured()) {
    throw new NotFoundException('Sign in with Apple is not enabled');
  }
}

/** Set by `AppleAuthGuard`; the start handler redirects to it. */
export interface AppleStartRequest extends Request {
  __appleAuthorizeUrl?: string;
  __cliConfirmed?: boolean;
}

/**
 * `GET /auth/apple` — mint the login's binding and the authorize URL.
 *
 * Two shapes, the same two GitHub has:
 *
 * - **Browser** — a web `state` (`createWebOAuthState`), whose secret goes
 *   in the Apple state cookie, plus the `returnTo` cookie.
 * - **Native** (`?mode=desktop|mobile&…`) — exactly the gates and the
 *   `CliAuthStore` state a GitHub start gets (`nativeLoginStart`, after
 *   `AppleLoginConfirmMiddleware`'s consent page), with the store's csrf
 *   secret in the Apple state cookie in place of the CLI state cookie.
 *   `?mode=cli` is refused: `wafflebase login` is a GitHub flow.
 *
 * Either way the cookie is the Apple one (`appleStateCookieName`), because
 * the callback is a cross-site POST that withholds the `Lax` ones, and the
 * ID token's `nonce` is derived from the same secret (`appleNonceFor`).
 */
@Injectable()
export class AppleAuthGuard implements CanActivate {
  private readonly logger = new Logger(AppleAuthGuard.name);

  constructor(
    private readonly cliAuthStore: CliAuthStore,
    private readonly apple: AppleSignInService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    assertAppleConfigured();
    const http = context.switchToHttp();
    const req = http.getRequest<AppleStartRequest>();
    const res = http.getResponse<Response>();

    if (parseCliAuthMode(req.query?.mode) === 'cli') {
      throw new BadRequestException(
        'Command-line sign-in uses GitHub. Run `wafflebase login`, which ' +
          'opens the GitHub sign-in.',
      );
    }

    const start = nativeLoginStart(req, this.logger);
    let secret: string;
    let state: string;
    if (start) {
      const minted = this.cliAuthStore.createState(
        start.mode,
        start.port,
        start.nonce,
        start.challenge,
      );
      secret = minted.csrf;
      state = minted.stateToken;
    } else {
      const minted = createWebOAuthState();
      secret = minted.secret;
      state = minted.state;
      // The `returnTo` cookie has to survive the same cross-site POST, so it
      // is written `SameSite=None` here; its value is re-validated on use
      // (`finishWebLogin`), exactly as for GitHub and Google.
      const returnTo = safeReturnPath(req.query?.returnTo);
      if (returnTo) {
        res.cookie(loginReturnCookieName(), returnTo, {
          ...loginReturnCookieOptions(),
          secure: true,
          sameSite: 'none',
        });
      }
    }

    res.cookie(appleStateCookieName(), secret, appleStateCookieOptions());
    req.__appleAuthorizeUrl = this.apple.authorizationUrl(
      state,
      appleNonceFor(secret),
    );
    return true;
  }
}

/**
 * `POST /auth/apple/callback` — the same 404, nothing else. The state, token
 * and nonce checks live in the controller, where a refusal can be routed to
 * the sign-in page or the app rather than thrown.
 */
@Injectable()
export class AppleCallbackGuard implements CanActivate {
  canActivate(): boolean {
    assertAppleConfigured();
    return true;
  }
}
