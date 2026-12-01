import { CookieOptions, Response } from 'express';
import {
  refreshCookieName,
  sessionCookieName,
  UNPREFIXED_SESSION_COOKIE_NAMES,
  useSecureCookies,
} from './oauth-state';

/**
 * The options every session cookie (access and refresh) is written and
 * expired with. Shared by `AuthController` and `AccountController`, which
 * both end a session.
 */
export function sessionCookieBaseOptions(): CookieOptions {
  // SameSite=Lax for CSRF defense; assumes frontend + backend share eTLD+1.
  return {
    httpOnly: true,
    // One answer for every login cookie (`oauth-state.ts`): the
    // deployment's own callback scheme, with `NODE_ENV` only as the
    // fallback when no callback URL is configured.
    secure: useSecureCookies(),
    sameSite: 'lax',
    // Explicit, because it is load-bearing rather than a default: the
    // `__Host-` prefix `sessionCookieName()` applies is honoured only on a
    // cookie with `Path=/` and no `Domain`, and a prefixed cookie set
    // without them is rejected outright.
    path: '/',
  };
}

/**
 * Expire the session cookies — in every shape this deployment may have
 * written them.
 *
 * One `clearCookie` with the configured options is not enough, in two
 * independent ways, and both of them end with a session surviving its own
 * sign-out.
 *
 * A `Set-Cookie` carrying `Secure` is discarded by the browser when the
 * connection is not, so on an origin actually served over plain http —
 * `COOKIE_SECURE=true` set by hand, or set for a TLS-terminating proxy that
 * is no longer in front — the expiring cookie never lands, `POST
 * /auth/logout` answers 200, and the cookie set under the previous config is
 * still there. The insecure variant is therefore emitted too: over https
 * both land (a cookie's identity is name/domain/path, so the non-`Secure`
 * one overwrites and expires the `Secure` one), and over http the one that
 * can arrive does.
 *
 * The name follows `__Host-` as well, so a cookie written before this
 * deployment turned `Secure` on answers to the bare name. Both names are
 * expired for the same reason: a deletion carries no credential, so the
 * blunt sweep is free, whereas *accepting* both names would re-admit the
 * sibling-subdomain planting the prefix exists to stop.
 */
export function clearSessionCookies(res: Response): void {
  const base = sessionCookieBaseOptions();
  const names = new Set([
    sessionCookieName(),
    refreshCookieName(),
    ...UNPREFIXED_SESSION_COOKIE_NAMES,
  ]);
  for (const name of names) {
    for (const secure of [true, false]) {
      res.clearCookie(name, { ...base, secure });
    }
  }
}
